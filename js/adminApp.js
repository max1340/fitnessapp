// Управление (admin.html): люди, их тренировки, кому открыта «Еда» и во что она обходится. Открывается только владельцу
// (admins/{uid}), но защищает не она: права проверяют правила базы и сервер.
import { h, clear, icon, haptic, fmtRelativeDate } from "./ui.js";
import { watchLast } from "./db.js";
import { waitForInitialAuth, onAuthChange } from "./auth.js";
import { activateUserSession } from "./store.js";
import { findService } from "./foodAi.js";
import { access, allow, loadStatus, loadUsage, onAccess, refuse, watchAccess } from "./foodServer.js";
import { openSharedKey } from "./foodSettings.js";
import { group, row } from "./foodList.js";
import { avatar, called, failed, line, mail, money, monthName, openPerson } from "./adminPerson.js";
import { lastWorkout, spentIn, thisMonth } from "./adminStats.js";
import { foodStrings } from "./foodStrings.js";

const view = document.getElementById("view");
const head = document.getElementById("admin-head");
const SETTINGS = "./#/settings";
const MANY = 8; // поиск нужен, только когда список не помещается на экран

let S = foodStrings();
let owner = null;
let late = false; // база долго не отвечает, владелец ли это
let page = null;
const trained = new Map(); // uid → { live, t } последней тренировки; нет записи — база ещё не ответила или не пустила

/* ---------- Люди ---------- */
function watchTraining() {
  for (const { uid } of access.users) if (!trained.has(uid)) {
    trained.set(uid, null);
    watchLast(`users/${uid}/sessions`, "startedAt", 2, map => { trained.set(uid, lastWorkout(map, Date.now())); paint(); });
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
  const { server, trouble, usage } = access, ready = server?.ready, month = thisMonth(Date.now());
  const spent = usage && line(monthName(month), money(Object.values(usage).reduce((sum, days) => sum + spentIn(days, month), 0)));
  const key = server ? row(S.sharedKey, () => openSharedKey(), { value: ready ? findService(server.service).name : S.notSet })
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
  clear(view).append(h("div", { class: "empty stack" }, h("p", {}, text), label ? h("button", { class: "btn primary", type: "button", onclick }, label) : null));
}

function paint() {
  if (access.admin) {
    if (!page) { page = buildPage(); loadUsage(); }
    watchTraining();
    page.paint();
  }
  else if (access.known) message(S.adminOnly, S.adminLeave, () => location.replace("./"));
  else if (late) message(S.accessUnknown, S.reload, () => location.reload());
  else message(S.loading);
}

function buildHead() {
  document.title = S.adminTitle;
  const fromFood = history.state?.fromFood || (history.length > 1 && /\/food\.html$/.test(document.referrer.split(/[?#]/)[0]));
  if (fromFood) history.replaceState({ fromFood: true }, ""); // после обновления страницы referrer уже другой
  clear(head).append(h("a", { class: "btn icon", href: fromFood ? "food.html" : SETTINGS, "aria-label": S.goBack, title: S.goBack,
    onclick: e => { e.preventDefault(); if (fromFood) history.back(); else location.replace(SETTINGS); } }, icon("chevronLeft", 26)), h("h1", {}, S.adminTitle));
}

/* ---------- Запуск ---------- */
function start(user) {
  owner = user.uid;
  activateUserSession(user);
  S = foodStrings(); // язык аккаунта может отличаться от языка устройства
  buildHead();
  onAccess(paint);
  watchAccess(user, { page: true });
  setTimeout(() => { if (!access.known) { late = true; paint(); } }, 10000);
}

async function boot() {
  buildHead();
  message(S.loading);
  const user = await waitForInitialAuth();
  if (user) start(user);
  else message(S.adminLogin, S.loginBtn, () => location.replace("./"));
  onAuthChange(u => {
    if (!owner && u) start(u); // вход подтвердился позже, чем истекло ожидание
    else if (owner && u?.uid !== owner) location.reload(); // выход или другой аккаунт в соседней вкладке
  });
}

boot().catch(e => {
  console.error(e);
  message(S.loadError, S.reload, () => location.reload());
});
