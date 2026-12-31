// Управление (#/admin): люди, их тренировки, кому открыта «Еда» и во что она обходится. Открывается только владельцу
// (admins/{uid}), но защищает не она: права проверяют правила базы и сервер.
import { h, clear, icon, haptic, fmtRelativeDate } from "./ui.js";
import { lsGetUser, lsSetUser, watchLast } from "./db.js";
import { findService } from "./foodAi.js";
import { access, allow, loadStatus, loadUsage, onAccess, refuse, watchDetails } from "./foodServer.js";
import { openSharedKey } from "./foodSettings.js";
import { group, row } from "./foodList.js";
import { avatar, called, failed, line, mail, money, monthName, openPerson } from "./adminPerson.js";
import { lastWorkout, spentIn, thisMonth } from "./adminStats.js";
import { leavePage } from "./pages.js";
import { foodStrings } from "./foodStrings.js";

const view = document.getElementById("admin-view");
const head = document.getElementById("admin-head");
const MANY = 8; // поиск нужен, только когда список не помещается на экран

let S = null;
let shown = false; // страница на экране
let usageLater = false; // расходы спросим, когда база подтвердит, что это владелец
let owner = null;
let late = false; // база долго не отвечает, владелец ли это
let page = null;
const trained = new Map(); // uid → { live, t } последней тренировки; нет записи — база ещё не ответила или не пустила
const TRAINED = "food:trained"; // то же с прошлого раза, чтобы строки не менялись на глазах
const watched = new Map(); // uid → отписка

/* ---------- Люди ---------- */
function watchTraining() {
  for (const { uid } of access.users) if (!watched.has(uid)) {
    watched.set(uid, null); // ответ из памяти приходит раньше, чем вернётся отписка
    watched.set(uid, watchLast(`users/${uid}/sessions`, "startedAt", 2, map => {
      trained.set(uid, lastWorkout(map, Date.now()));
      lsSetUser(owner, TRAINED, JSON.stringify([...trained].map(([id, last]) => [id, { live: false, t: last.t }])));
      paint();
    }));
  }
}
/** «Это вы, тренировка вчера». Пока о тренировках ничего не известно, на их месте почта. */
function summary(p) {
  const last = trained.get(p.uid);
  const text = [p.me ? S.you : "", last ? (last.live ? S.trainingNow : last.t ? S.trainedAt(fmtRelativeDate(last.t)) : S.trainedNever) : ""].filter(Boolean).join(", ") || p.email;
  return last || p.me ? text[0].toUpperCase() + text.slice(1) : text;
}

function requestRow(p) {
  const act = (label, cls, task) => h("button", { class: "btn small " + cls, type: "button", "aria-label": `${label}: ${p.email}`, onclick: async e => {
    const btn = e.currentTarget;
    btn.disabled = true;
    try { await task(p); haptic("success"); }
    catch (err) { failed(err); }
    btn.disabled = false;
  } }, label);
  return h("div", { class: "fd-row ad-request" }, avatar(p), h("span", { class: "grow" }, h("span", {}, called(p)), h("small", {}, mail(p))),
    h("span", { class: "ad-actions" }, act(S.refuse, "", refuse), act(S.allow, "primary", allow)));
}

function userRow(p) {
  const el = row(called(p), () => openPerson(p.uid), { lead: avatar(p), sub: summary(p), value: p.open && access.usage ? money(spentIn(access.usage[p.uid], thisMonth(Date.now()))) : "" });
  el.dataset.uid = p.uid;
  return el;
}

/* ---------- Страница ---------- */
function keyGroup() {
  const { trouble, usage } = access, server = access.server || (trouble ? null : access.lastServer), ready = server?.ready, month = thisMonth(Date.now());
  const spent = usage && line(monthName(month), money(Object.values(usage).reduce((sum, days) => sum + spentIn(days, month), 0)));
  const key = server ? row(S.sharedKey, async () => { if (!access.server) await loadStatus(); if (access.server) openSharedKey(); }, { value: ready ? findService(server.service).name : S.notSet })
    : trouble ? row(S.sharedKey, e => { e.currentTarget.disabled = true; loadStatus(); loadUsage(); }, { value: S.retry, mark: null }) : line(S.sharedKey, "…");
  return group([spent, key], { title: S.spend, note: server ? (ready ? null : S.sharedNone) : trouble ? S.errors[trouble] || S.errors.request : null });
}

function buildPage() {
  let query = "", keyFirst = null;
  const requests = h("div", {}), keyBox = h("div", {}), list = h("div", { class: "stack" });
  const search = h("input", { type: "search", class: "ad-search", autocomplete: "off", autocapitalize: "off", spellcheck: "false", enterkeyhint: "search", placeholder: S.searchUsers, "aria-label": S.searchUsers,
    oninput: () => { query = search.value.trim().toLowerCase(); paintUsers(); } });
  const people = h("div", { class: "stack" }, search, list);

  function paintUsers() {
    const users = access.users.filter(p => !p.asked), shown = users.filter(p => `${p.name} ${p.email}`.toLowerCase().includes(query));
    const focused = document.activeElement?.dataset?.uid; // список рисуется заново, а клавиатура остаётся на том же человеке
    search.hidden = users.length <= MANY && !query;
    const part = (title, people, note) => (people.length ? group(people.map(userRow), { title, note, cls: "ad-users" }) : null);
    const open = shown.filter(p => p.open), others = shown.filter(p => !p.open);
    const hint = [access.usage ? S.spentHint : "", others.length ? "" : S.usersHint].filter(Boolean).join(" ");
    clear(list).append(...(shown.length ? [part(S.users, open, hint), part(open.length ? S.otherUsers : S.allUsers, others, S.usersHint)].filter(Boolean)
      : [group(h("p", { class: "fd-row muted", role: "status" }, access.users.length ? S.nobody : S.loading), { title: S.allUsers })]));
    if (focused) [...list.querySelectorAll("[data-uid]")].find(el => el.dataset.uid === focused)?.focus();
  }

  clear(view).append(requests, people, keyBox);
  return { paint() {
    const asked = access.users.filter(p => p.asked);
    requests.hidden = !asked.length;
    clear(requests).append(group(asked.map(requestRow), { title: S.requests, note: S.checkEmail }));
    clear(keyBox).append(keyGroup());
    // Пока ключа нет, начинать нужно с него; введённый ключ открывают редко, и он уходит вниз.
    const first = !!access.server && !access.server.ready;
    if (first !== keyFirst) { keyFirst = first; if (first) people.before(keyBox); else people.after(keyBox); }
    paintUsers();
  } };
}

function message(text, label, onclick) {
  page = null;
  clear(view).append(h("div", { class: "pg-empty" }, h("p", {}, text), label ? h("button", { class: "btn primary", type: "button", onclick }, label) : null));
}

function paint() {
  if (!shown) return;
  if (access.admin) {
    page ??= buildPage();
    watchTraining();
    page.paint();
  }
  else if (access.known) message(S.adminOnly, S.adminLeave, () => leavePage());
  else if (late) message(S.accessUnknown, S.reload, () => location.reload());
  else message(S.loading);
}

function buildHead() {
  if (S === foodStrings()) return;
  S = foodStrings();
  page = null;
  clear(head).append(h("a", { class: "btn icon", href: "#/settings", "aria-label": S.goBack, title: S.goBack,
    onclick: e => { e.preventDefault(); leavePage("#/settings"); } }, icon("chevronLeft")), h("h1", {}, S.adminTitle));
}

export function show(user) {
  shown = true;
  buildHead();
  if (owner !== user.uid) {
    stop();
    const who = owner = user.uid;
    try { for (const [uid, last] of JSON.parse(lsGetUser(owner, TRAINED) || "[]")) trained.set(uid, last); } catch { /* испорченная копия не нужна */ }
    setTimeout(() => { if (owner === who && !access.known) { late = true; paint(); } }, 10000);
  }
  document.title = S.adminTitle;
  watchDetails();
  loadStatus();
  if (access.admin) loadUsage(); else usageLater = true;
  paint();
}

export function hide() { shown = false; }

/** Выход из аккаунта. */
export function stop() {
  for (const off of watched.values()) off?.();
  watched.clear();
  trained.clear();
  owner = page = null;
  late = usageLater = false;
}

onAccess(() => {
  if (!owner) return;
  if (usageLater && access.admin) { usageLater = false; loadUsage(); }
  paint();
});
