// Общий ключ ИИ. Сам ключ лежит на сервере (worker/index.js) и сюда не приходит; кто допущен, записано в Firebase:
// admins/{uid} — владелец, foodAccess/{uid} — открыт доступ, foodRequests/{uid} — человек попросил доступ.
import { auth } from "./auth.js";
import { watchRoot, updateRoot, lsGetUser, lsSetUser } from "./db.js";
import { FOOD_SERVER } from "../firebase-config.js";
import { FoodAiError } from "./food.js";

const TIMEOUT = 100000; // чуть дольше, чем сам сервер ждёт ИИ
const OWNER_ONLY = ["key", "denied", "credit", "model"]; // чинит только владелец ключа

/** known — база ответила; server — { ready, service, … } или null, пока сервер не ответил. */
export const access = { admin: false, known: false, granted: false, requested: false, people: [], requests: [], server: null };
let user = null;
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

export const askServer = (request, signal) => call("POST", "/estimate", request, signal);

/** Есть ли чем считать без своего ключа. Пока сервер не ответил, считаем, что есть: ошибку покажет сам расчёт. */
export const sharedReady = () => (access.admin || access.granted) && access.server?.ready !== false;

export async function loadStatus() {
  if (!FOOD_SERVER || !(access.admin || access.granted)) return;
  access.server = await call("GET", "/status");
  changed();
}
export async function saveShared(config) { access.server = await call("PUT", "/key", config); changed(); }
export async function removeShared() { access.server = await call("DELETE", "/key"); changed(); }

const people = map => Object.entries(map || {}).map(([uid, p]) => ({ uid, name: String(p?.name || ""), email: String(p?.email || ""), t: Number(p?.t) || 0 })).sort((a, b) => a.t - b.t);

export function watchAccess(who) {
  user = who;
  if (!FOOD_SERVER) return;
  const apply = () => {
    lsSetUser(user.uid, "food:shared", access.admin || access.granted ? "1" : "");
    if (!access.server) loadStatus().catch(e => console.warn("food server:", e.code));
    changed();
  };
  watchRoot("admins/" + user.uid, v => {
    if (v === true && !access.admin) {
      watchRoot("foodAccess", map => { access.people = people(map); changed(); });
      watchRoot("foodRequests", map => { access.requests = people(map); changed(); });
    }
    access.admin = v === true;
    apply();
  });
  watchRoot("foodAccess/" + user.uid, v => { access.known = true; access.granted = v !== null; apply(); });
  watchRoot("foodRequests/" + user.uid, v => { access.requested = v !== null; changed(); });
}

/** База отвечает не сразу. Тому, у кого доступ уже был, не говорим «нужен ключ» раньше времени. */
export const expectShared = () => !!FOOD_SERVER && !access.known && lsGetUser(user?.uid, "food:shared") === "1";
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
