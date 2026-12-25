// Управление (admin.html): кому открыта «Еда» и общий ключ ИИ. Открывается только владельцу (admins/{uid}),
// но защищает не она: права проверяют правила базы и сервер.
import { h, clear, icon, toast, haptic } from "./ui.js";
import { waitForInitialAuth, onAuthChange } from "./auth.js";
import { activateUserSession } from "./store.js";
import { findService } from "./foodAi.js";
import { access, allow, loadStatus, onAccess, refuse, revoke, watchAccess } from "./foodServer.js";
import { openSharedKey } from "./foodSettings.js";
import { group, row } from "./foodList.js";
import { foodStrings } from "./foodStrings.js";

const view = document.getElementById("view");
const head = document.getElementById("admin-head");
const SETTINGS = "./#/settings";
const MANY = 8; // поиск нужен, только когда список не помещается на экран

let S = foodStrings();
let owner = null;
let late = false; // база долго не отвечает, владелец ли это
let page = null;

const failed = err => { console.warn("admin:", err); haptic("error"); toast(S.adminFail); };

/* ---------- Люди ---------- */
const initials = p => (p.name || p.email).replace(/[^\p{L}\p{N}]/gu, "").slice(0, 2).toUpperCase() || "?";
const about = p => [h("span", { class: "ad-ava", "aria-hidden": "true" }, initials(p)),
  h("span", { class: "grow" }, h("span", { class: "fd-name" }, p.name || p.email), p.name ? h("small", {}, p.email) : null)];

function requestRow(p) {
  const act = (label, cls, task) => h("button", { class: "btn small " + cls, type: "button", "aria-label": `${label}: ${p.email}`, onclick: async e => {
    const btn = e.currentTarget;
    btn.disabled = true;
    try { await task(p); haptic("success"); }
    catch (err) { failed(err); }
    btn.disabled = false;
  } }, label);
  return h("div", { class: "fd-row ad-request" }, about(p), h("span", { class: "ad-actions" }, act(S.allow, "primary", allow), act(S.refuse, "", refuse)));
}

function userRow(p) {
  if (p.me) return h("div", { class: "fd-row" }, about(p), h("span", { class: "fd-value" }, S.you));
  const input = h("input", { type: "checkbox", class: "ios-switch", checked: !!p.open, dataset: { uid: p.uid }, "aria-label": S.accessFor(p.email || p.name), onchange: async () => {
    input.disabled = true;
    try { await (input.checked ? allow(p) : revoke(p)); haptic("success"); }
    catch (err) { input.checked = !input.checked; failed(err); }
    input.disabled = false;
  } });
  return h("div", { class: "fd-row" }, about(p), h("label", { class: "ad-switch" }, input));
}

/* ---------- Страница ---------- */
function keyGroup() {
  const { server, trouble } = access, ready = server?.ready;
  if (server) return group(row(S.sharedKey, () => openSharedKey(), { value: ready ? `${findService(server.service).name} …${server.tail}` : S.notSet }),
    { note: ready ? S.limitNow(server.limit) : S.sharedNone });
  if (trouble) return group(row(S.sharedKey, e => { e.currentTarget.disabled = true; loadStatus(); }, { value: S.retry, mark: null }), { note: S.errors[trouble] || S.errors.request });
  return group(h("div", { class: "fd-row" }, h("span", { class: "grow" }, S.sharedKey), h("span", { class: "fd-value" }, "…")));
}

function buildPage() {
  let query = "", keyFirst = null;
  const requests = h("div", {}), keyBox = h("div", {}), list = h("div", {});
  const search = h("input", { type: "search", class: "ad-search", autocomplete: "off", autocapitalize: "off", spellcheck: "false", enterkeyhint: "search", placeholder: S.searchUsers, "aria-label": S.searchUsers,
    oninput: () => { query = search.value.trim().toLowerCase(); paintUsers(); } });
  const people = h("div", { class: "stack" }, search, list);

  function paintUsers() {
    const users = access.users.filter(p => !p.asked), shown = users.filter(p => `${p.name} ${p.email}`.toLowerCase().includes(query));
    const focused = document.activeElement?.dataset?.uid; // список рисуется заново, а клавиатура остаётся на том же человеке
    search.hidden = users.length <= MANY && !query;
    clear(list).append(group(shown.length ? shown.map(userRow) : h("p", { class: "fd-row muted", role: "status" }, access.users.length ? S.nobody : S.loading),
      { title: S.users, note: S.usersHint, cls: "ad-users" }));
    if (focused) [...list.querySelectorAll("[data-uid]")].find(el => el.dataset.uid === focused)?.focus();
  }

  clear(view).append(requests, people, keyBox);
  return { paint() {
    const asked = access.users.filter(p => p.asked);
    requests.hidden = !asked.length;
    clear(requests).append(group(asked.map(requestRow), { title: S.requests }));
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
  if (access.admin) { page ||= buildPage(); page.paint(); }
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
