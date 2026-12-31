// Доступ к «Еде» и общий ключ ИИ. Сам ключ лежит на сервере (worker/index.js) и сюда не приходит; права записаны в Firebase:
// admins/{uid} — владелец, foodAccess/{uid} — «Еда» открыта, foodRequests/{uid} — человек попросил доступ,
// people/{uid} — кто пользуется приложением: строку о себе пишет сам человек, список видит только владелец.
import { auth } from "./auth.js";
import { watchRoot, updateRoot, lsGetUser, lsSetUser } from "./db.js";
import { FOOD_SERVER } from "../firebase-config.js";
import { FoodAiError } from "./food.js";

const TIMEOUT = 100000; // чуть дольше, чем сам сервер ждёт ИИ
const OWNER_ONLY = ["key", "denied", "credit", "model"]; // чинит только владелец ключа

/** known — база ответила; users — все пользователи (только у владельца); server — { ready, service, … } или null, пока сервер не ответил; trouble — код ошибки, если не смог;
    lastServer — ответ сервера с прошлого раза, только для показа; usage — расходы на общий ключ { uid: { "2026-12-26": { count, cost } } } или null, пока не загружены. */
const CLOSED = { admin: false, known: false, granted: false, requested: false, users: [], server: null, lastServer: null, trouble: "", usage: null };
export const access = { ...CLOSED };
let user = null, offs = [];
let details = false, listed = false, lists = {};
const listeners = new Set();
const changed = () => { for (const cb of [...listeners]) cb(); };
export function onAccess(cb) { listeners.add(cb); return () => listeners.delete(cb); }

async function call(method, path, body, signal) {
  const ctrl = new AbortController(), stop = () => ctrl.abort();
  let late = false;
  const timer = setTimeout(() => { late = true; stop(); }, TIMEOUT);
  signal?.addEventListener("abort", stop);
  try {
    if (signal?.aborted) stop();
    await auth.authStateReady?.(); // экран открывается раньше, чем Firebase подтвердит вход
    const token = await auth.currentUser.getIdToken();
    const res = await fetch(FOOD_SERVER + path, { method, signal: ctrl.signal, body: body && JSON.stringify(body),
      headers: { Authorization: "Bearer " + token, ...(body && { "Content-Type": "application/json" }) } });
    const json = await res.json();
    if (res.ok) return json;
    const { code = "busy", detail = "" } = json.error || {};
    throw new FoodAiError(!access.admin && OWNER_ONLY.includes(code) ? "sharedKey" : code, detail);
  } catch (e) {
    if (e instanceof FoodAiError) throw e;
    throw new FoodAiError(signal?.aborted ? "aborted" : late ? "timeout" : "network");
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", stop);
  }
}

export const askServer = (path, request, signal) => call("POST", path, request, signal);

/** Есть ли чем считать без своего ключа. Пока сервер не ответил, считаем, что есть: ошибку покажет сам расчёт. */
export const sharedReady = () => (access.admin || access.granted) && access.server?.ready !== false;

let asking = null;
export function loadStatus() {
  if (!FOOD_SERVER || !(access.admin || access.granted)) return Promise.resolve();
  return asking ||= call("GET", "/status").then(status => { access.server = status; access.trouble = ""; remember(); }, e => {
    access.trouble = e.code;
    console.warn("food server:", e.code);
  }).finally(() => { asking = null; changed(); });
}
/** Расходы нужны только странице владельца. */
export const loadUsage = () => call("GET", "/usage").then(usage => { access.usage = usage; remember(); changed(); }, e => console.warn("food usage:", e.code));
export async function saveShared(config) { access.server = await call("PUT", "/key", config); remember(); changed(); }
export async function removeShared() { access.server = await call("DELETE", "/key"); remember(); changed(); }

/**
 * Что владелец видел в «Управлении» в прошлый раз: страница сразу открывается с этими данными, а база и сервер их обновляют.
 * Прав это не даёт: их проверяют правила базы и сервер.
 */
const LAST = "food:owner";
function remember() {
  if (user && access.admin) lsSetUser(user.uid, LAST, JSON.stringify({ lists, usage: access.usage, server: access.server || access.lastServer }));
}
function recall() {
  try {
    const last = JSON.parse(lsGetUser(user.uid, LAST) || "null");
    if (!last) return;
    lists = last.lists || {};
    Object.assign(access, { admin: true, users: mergeUsers(lists), usage: last.usage || null, lastServer: last.server || null });
  } catch { /* испорченная копия не нужна */ }
}

/** Один список из трёх: open — «Еда» открыта, asked — просит доступ, seen — когда последний раз входил. Владелец первый, дальше по имени. */
function mergeUsers({ people, foodAccess, foodRequests }) {
  const all = new Map();
  const add = (map, extra) => {
    for (const [uid, p] of Object.entries(map || {})) all.set(uid, { ...all.get(uid), uid, name: String(p?.name || ""), email: String(p?.email || ""), ...extra(p) });
  };
  add(foodRequests, () => ({ asked: true }));
  add(foodAccess, () => ({ asked: false, open: true }));
  add(people, p => ({ seen: Number(p?.t) || 0 }));
  const label = p => p.name || p.email;
  return [...all.values()].map(p => (p.uid === user.uid ? { ...p, me: true, open: true, asked: false } : p))
    .sort((a, b) => !!b.me - !!a.me || label(a).localeCompare(label(b)));
}

/** Строка о себе для панели управления: раз в день или когда сменилось имя. */
export function introduce(who) {
  if (!FOOD_SERVER || !who.email) return;
  const me = { name: who.displayName || "", email: who.email }, mark = JSON.stringify([me, new Date().toDateString()]);
  if (lsGetUser(who.uid, "introduced") === mark) return;
  updateRoot({ ["people/" + who.uid]: card(me) }).then(() => lsSetUser(who.uid, "introduced", mark)).catch(e => console.warn("people:", e));
}

export function stopAccess() {
  for (const off of offs) off?.();
  offs = [];
  user = null;
  details = listed = false;
  lists = {};
  Object.assign(access, CLOSED);
  changed();
}

const watch = (path, cb) => {
  const who = user;
  offs.push(watchRoot(path, v => { if (user === who) { cb(v); changed(); } }));
};

export function watchAccess(who) {
  stopAccess();
  user = who;
  if (!FOOD_SERVER) { changed(); return; }
  introduce(who);
  recall();
  const answered = new Set();
  const own = (path, cb) => watch(path + "/" + who.uid, v => {
    cb(v);
    access.known = answered.add(path).size === 2;
    if (access.known) lsSetUser(who.uid, "food:shared", access.admin || access.granted ? "1" : "");
    if (details && !access.server) loadStatus();
  });
  own("admins", v => {
    access.admin = v === true;
    if (access.admin) { remember(); watchLists(); }
    else { lsSetUser(who.uid, LAST, ""); Object.assign(access, { users: [], usage: null, lastServer: null }); }
  });
  own("foodAccess", v => { access.granted = v !== null; });
  changed();
}

function watchLists() {
  if (!details || listed) return;
  listed = true;
  for (const name of ["people", "foodAccess", "foodRequests"])
    watch(name, map => { lists[name] = map; access.users = mergeUsers(lists); remember(); });
}

/** Открыли «Еду» или «Управление»: им нужны ещё сервер, свой запрос доступа и, если это владелец, список людей. */
export function watchDetails() {
  if (details || !user || !FOOD_SERVER) return;
  details = true;
  watch("foodRequests/" + user.uid, v => { access.requested = v !== null; });
  if (access.admin) watchLists();
  loadStatus();
}

/** База отвечает не сразу. Тому, у кого доступ уже был, не говорим «закрыто» раньше времени. */
export const expectShared = () => !!FOOD_SERVER && !access.known && lsGetUser(user?.uid, "food:shared") === "1";
/** Открыта ли человеку «Еда». Без сервера нет и панели управления, поэтому она открыта всем. */
export const foodOpen = () => !FOOD_SERVER || access.admin || access.granted || expectShared();
export function accessSettled() {
  if (!expectShared()) return Promise.resolve();
  return new Promise(resolve => {
    const done = () => { off(); clearTimeout(timer); resolve(); };
    const off = onAccess(() => { if (access.known) done(); });
    const timer = setTimeout(done, 8000);
  });
}

/** Без сети Firebase ждёт бесконечно, а человеку нужен ответ. */
const write = updates => Promise.race([updateRoot(updates), new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), 10000))]);
const card = p => ({ name: p.name.slice(0, 80), email: p.email, t: Date.now() });

export const askAccess = () => write({ ["foodRequests/" + user.uid]: card({ name: user.displayName || "", email: user.email }) });
export const allow = person => write({ ["foodAccess/" + person.uid]: card(person), ["foodRequests/" + person.uid]: null });
export const refuse = person => write({ ["foodRequests/" + person.uid]: null });
export const revoke = person => write({ ["foodAccess/" + person.uid]: null });
