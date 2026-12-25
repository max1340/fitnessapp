// Тестовая страница «Еда» (food.html): экран дня, частые блюда, цель и запуск.
// Живёт отдельно от основного приложения; из его данных читает meta, а для итогов недели ещё и тренировки.
import { h, clear, icon, iconBtn, sheet, toast, showUndoSnackbar, haptic, fmtNum, fmtShortDate } from "./ui.js";
import { waitForInitialAuth, onAuthChange } from "./auth.js";
import { activateUserSession, uid } from "./store.js";
import { watchCollection, saveDoc, removeDoc, flushOfflineQueue } from "./db.js";
import { getLang } from "./i18n.js";
import { FOOD_PREFIX, GOALS_ID, NUTRIENTS, cleanItem, totals, readMeal, isSameDay, addDays, mealsOfDay, frequentMeals } from "./food.js";
import { savePhoto, loadPhoto, prunePhotos } from "./foodPhotos.js";
import { access, expectShared, foodOpen, loadStatus, onAccess, watchAccess } from "./foodServer.js";
import { canCount } from "./foodKeys.js";
import { isRunning, pendingJobs, resumeJobs, startJobs } from "./foodJobs.js";
import { keyActions, onSettingsChange, openAiSettings } from "./foodSettings.js";
import { macros, numberField, openMeal } from "./foodMeal.js";
import { openAdmin } from "./foodAdmin.js";
import { openWeek } from "./foodWeek.js";
import { foodStrings } from "./foodStrings.js";

const view = document.getElementById("view");
const bar = document.getElementById("food-bar");
const head = document.getElementById("food-head");

let S = foodStrings();
let owner = null;
let meals = [];
let goals = {};
let weights = [];
let loaded = false;
let synced = false; // цели известны точно: ответила база или они есть в копии на устройстве
let late = false; // база долго не отвечает, открыт ли доступ
let day = null; // null — сегодня, поэтому страница, открытая с вечера, утром покажет новый день

const currentDay = () => day ?? Date.now();

/* ---------- Миниатюры ---------- */
const thumbs = new Map(); // id → Promise<url | null>

function thumbImage(id, cls) {
  const img = h("img", { class: cls, alt: "", hidden: true });
  if (!thumbs.has(id)) thumbs.set(id, loadPhoto(owner, id).then(b => (b ? URL.createObjectURL(b) : null)).catch(() => null));
  thumbs.get(id).then(url => { if (url) { img.src = url; img.hidden = false; } });
  return img;
}

function keepThumb(id, blob) {
  thumbs.set(id, Promise.resolve(URL.createObjectURL(blob)));
  savePhoto(owner, id, blob).catch(e => console.warn("food photo:", e));
}

/* ---------- Экран дня ---------- */
function dayTitle() {
  if (day === null) return S.today;
  return isSameDay(day, addDays(Date.now(), -1)) ? S.yesterday : fmtShortDate(day);
}

function showDay(t) {
  day = isSameDay(t, Date.now()) || t > Date.now() ? null : t;
  render();
}

function dayNav() {
  const next = iconBtn("chevronRight", S.nextDay, () => showDay(addDays(currentDay(), 1)));
  next.disabled = day === null;
  return h("div", { class: "fd-days" }, iconBtn("chevronLeft", S.prevDay, () => showDay(addDays(currentDay(), -1))),
    h("h2", { "aria-live": "polite" }, dayTitle()), next);
}

const meter = (value, goal) => h("span", { class: "fd-meter", "aria-hidden": "true" },
  h("span", { style: `width:${Math.min(100, Math.round(value / goal * 100))}%` }));

function summary(sum) {
  const diff = goals.kcal ? goals.kcal - sum.kcal : 0;
  const macro = (key, label) => h("div", { class: "fd-macro" },
    h("small", {}, label),
    h("strong", {}, fmtNum(sum[key]), h("small", {}, goals[key] ? ` / ${fmtNum(goals[key])} ${S.g}` : ` ${S.g}`)),
    goals[key] ? meter(sum[key], goals[key]) : null);
  // Из итогов недели открывается полдень выбранного дня: добавленная там еда получит обычное время.
  const week = () => openWeek(() => ({ meals, weights, goals }), t => showDay(t + 432e5));
  return h("section", { class: "panel fd-summary" },
    h("div", { class: "fd-kcal" },
      h("strong", {}, String(sum.kcal)),
      h("span", {}, goals.kcal ? S.ofGoal(goals.kcal) : S.kcal)),
    goals.kcal ? meter(sum.kcal, goals.kcal) : null,
    goals.kcal ? h("p", { class: "small muted" }, diff > 0 ? S.left(diff) : diff < 0 ? S.over(-diff) : S.exact) : null,
    h("div", { class: "fd-macros" }, macro("p", S.protein), macro("f", S.fat), macro("c", S.carbs)),
    h("div", { class: "fd-pair" },
      h("button", { class: "btn small", type: "button", onclick: openGoals }, NUTRIENTS.some(k => goals[k]) ? S.editGoal : S.setGoal),
      h("button", { class: "btn small", type: "button", onclick: week }, icon("week", 18), S.weekTitle)));
}

const clock = t => new Date(t).toLocaleTimeString(getLang(), { hour: "2-digit", minute: "2-digit" });

function mealRow(meal) {
  const sum = totals(meal.items);
  return h("button", { class: "list-item fd-meal", type: "button", onclick: () => openMeal({ meal }, app) },
    h("span", { class: "fd-thumb" }, icon("food", 20), thumbImage(meal.id, "")),
    h("span", { class: "grow" }, h("strong", {}, meal.title || S.untitled), h("small", { class: "muted" }, `${clock(meal.t)} · ${macros(S, sum)}`)),
    h("span", { class: "fd-row-kcal" }, h("strong", {}, String(sum.kcal)), h("small", { class: "muted" }, S.kcal)));
}

/** Расчёт, который ещё не стал записью: идёт, ждёт сеть или ключ, не удался. */
function jobRow(job) {
  const code = job.error?.code;
  const text = isRunning(job) ? S.jobRunning : job.answer ? S.jobNotFood : code === "nokey" ? S.jobNoKey : ["network", "timeout", "busy", "limit"].includes(code) ? S.jobWaits : S.jobFailed;
  return h("button", { class: "list-item fd-meal fd-job", type: "button", onclick: () => openMeal({ job }, app) },
    h("span", { class: "fd-thumb" + (isRunning(job) ? " busy" : "") }, icon(isRunning(job) ? "refresh" : "food", 20), isRunning(job) ? null : thumbImage(job.id, "")),
    h("span", { class: "grow" }, h("strong", {}, job.title || job.hint || S.untitled), h("small", { class: "muted" }, `${clock(job.t)} · ${text}`)),
    icon("chevronRight", 18));
}

/** «Еда» закрыта этому человеку. Пока база не ответила, так не говорим. */
function paintClosed() {
  if (access.known) {
    view.append(h("section", { class: "panel" }, h("h3", {}, S.closedTitle), h("p", { class: "small muted" }, S.closedText), keyActions()));
  } else if (late) showMessage(S.accessUnknown, S.reload, () => location.reload());
  else view.append(h("p", { class: "empty" }, S.loading));
}

function render() {
  const open = foodOpen();
  bar.hidden = gearBtn.hidden = !open || !owner;
  clear(view);
  if (!open) { paintClosed(); return; }
  if (!loaded) { view.append(h("p", { class: "empty" }, S.loading)); return; }
  const list = mealsOfDay(meals, currentDay()), jobs = mealsOfDay(pendingJobs(), currentDay());
  view.append(dayNav(), summary(totals(list.flatMap(m => m.items))));
  if (!canCount() && !expectShared()) {
    view.append(h("section", { class: "panel" }, h("h3", {}, S.connectTitle),
      h("p", { class: "small muted" }, access.admin ? S.connectAdmin : S.connectText), keyActions()));
  }
  view.append(list.length || jobs.length ? h("div", { class: "fd-list" }, list.map(mealRow), jobs.map(jobRow))
    : h("div", { class: "empty" }, h("strong", {}, S.empty), h("p", { class: "small" }, S.emptyHint)));
  paintQuick();
}

/* ---------- Шапка ---------- */
const adminBtn = iconBtn("people", S.adminTitle, () => openAdmin(), "fd-admin-btn");
const gearBtn = iconBtn("gear", S.aiTitle, () => openAiSettings());

function buildChrome() {
  document.title = S.page;
  head.append(
    h("a", { class: "btn icon", href: "./", "aria-label": S.back, title: S.back,
      onclick: e => { e.preventDefault(); location.replace("./"); } }, icon("arrowLeft")),
    h("h1", {}, S.page, " ", h("span", { class: "fd-beta" }, S.beta)));
}

function paintAdmin() {
  const waiting = access.users.filter(p => p.asked).length, label = waiting ? S.adminWaiting(waiting) : S.adminTitle;
  adminBtn.hidden = !access.admin;
  adminBtn.classList.toggle("has-news", waiting > 0);
  adminBtn.setAttribute("aria-label", label);
  adminBtn.title = label;
}

/* ---------- Нижняя панель ---------- */
/** Камера или галерея не открылись: старая версия Android-приложения или запрещённый доступ. */
function explainPicker() {
  const inApp = /; wv\)/.test(navigator.userAgent);
  const sh = sheet(h("div", { class: "stack" }, h("p", {}, inApp ? S.pickerApp : S.pickerBrowser),
    h("button", { class: "btn primary", type: "button", onclick: () => { sh.close(); openMeal({}, app); } }, S.manualLong)), { title: S.pickerTitle });
}

const quick = h("div", { class: "fd-quick", role: "group", hidden: true });
let quickShown = "";
let shoot = () => {};

/** Частые блюда. Перерисовка только при изменении списка, чтобы не сбивать прокрутку. */
function paintQuick() {
  const list = frequentMeals(meals, Date.now()), key = JSON.stringify(list.map(m => [m.id, m.title, m.items]));
  if (key === quickShown) return;
  quickShown = key;
  quick.hidden = !list.length;
  quick.setAttribute("aria-label", S.frequent);
  clear(quick).append(...list.map(meal => {
    const { kcal } = totals(meal.items);
    return h("button", { class: "btn small", type: "button", "aria-label": S.repeatLabel(meal.title, kcal), onclick: () => repeatMeal(meal) },
      icon("plus", 16), h("span", {}, meal.title), h("small", {}, String(kcal)));
  }));
}

function repeatMeal(meal) {
  const copy = { ...meal, id: FOOD_PREFIX + uid(), t: currentDay(), comment: "", model: "", aiKcal: null, items: meal.items.map(cleanItem) };
  loadPhoto(owner, meal.id).then(blob => { if (blob && meals.some(m => m.id === copy.id)) { keepThumb(copy.id, blob); render(); } }).catch(() => {});
  storeMeal(copy);
  haptic("success");
  showUndoSnackbar(S.repeated(copy.title, totals(copy.items).kcal), S.undo, () => dropMeal(copy.id));
}

function buildBar() {
  let opened = 0;
  const picker = capture => {
    const input = h("input", { type: "file", accept: "image/*", capture: capture ? "environment" : null, hidden: true });
    input.addEventListener("cancel", () => { if (performance.now() - opened < 700) explainPicker(); }); // человек так быстро не отменяет
    input.addEventListener("change", () => {
      const file = input.files[0];
      input.value = ""; // тот же снимок можно выбрать ещё раз
      if (file) openMeal({ file }, app);
    });
    return input;
  };
  const camera = picker(true), gallery = picker(false);
  const open = input => () => { opened = performance.now(); input.click(); };
  shoot = open(camera);
  const side = (name, label, onclick) => h("button", { class: "btn fd-side", type: "button", onclick }, icon(name, 20), h("span", {}, label));
  bar.append(quick, camera, gallery,
    h("button", { class: "btn primary fd-shoot", type: "button", onclick: shoot }, icon("camera", 22), S.takePhoto),
    side("image", S.gallery, open(gallery)), side("pencil", S.manual, () => openMeal({}, app)));
  new ResizeObserver(() => document.documentElement.style.setProperty("--fd-bar", bar.offsetHeight + "px")).observe(bar);
  adminBtn.hidden = true;
  gearBtn.title = S.aiTitle; // язык аккаунта мог смениться
  gearBtn.setAttribute("aria-label", S.aiTitle);
  head.append(adminBtn, gearBtn);
}

/* ---------- Запуск с иконки ---------- */
/**
 * ?photo — Android-приложение уже сняло еду и отдаёт снимок по адресу native-photo.jpg.
 * ?shoot — ярлык PWA: браузер не разрешает открыть камеру без нажатия, поэтому показываем одну большую кнопку.
 */
async function openFromShortcut() {
  const query = new URLSearchParams(location.search);
  if (!query.has("photo") && !query.has("shoot")) return;
  history.replaceState(history.state, "", location.pathname);
  if (query.has("photo")) {
    try {
      const res = await fetch("native-photo.jpg", { cache: "no-store" });
      if (!res.ok) throw new Error("HTTP " + res.status);
      openMeal({ file: await res.blob() }, app);
    } catch (e) { console.warn("food photo from the app:", e); toast(S.errors.photo); }
    return;
  }
  const sh = sheet(h("button", { class: "btn primary fd-shoot-now", type: "button", onclick: () => { sh.close(); shoot(); } }, icon("camera", 56), S.takePhoto),
    { title: S.newMeal, full: true });
}

let entered = false;
/** Дождались доступа: снимок с иконки ждёт его, а панель из настроек открывается только владельцу. */
function enter() {
  if (access.admin && location.search === "?admin") {
    history.replaceState(history.state, "", location.pathname);
    openAdmin();
  }
  if (entered || !foodOpen()) return;
  entered = true;
  openFromShortcut();
}

/* ---------- Запись в дневник ---------- */
function storeMeal(meal) {
  meals = [...meals.filter(m => m.id !== meal.id), meal];
  saveDoc("meta", meal).catch(e => console.error("save meal", e));
  render();
}

function dropMeal(id) {
  meals = meals.filter(m => m.id !== id);
  removeDoc("meta", id).catch(e => console.error("remove meal", e));
  render();
}

function deleteMeal(meal) {
  dropMeal(meal.id);
  // Миниатюру уберёт prunePhotos при следующем запуске: до этого удаление можно отменить.
  showUndoSnackbar(S.removed, S.undo, () => storeMeal(meal));
}

/** Лист закрыли раньше, чем пришёл ответ: записываем сами и говорим об этом. */
function storeCounted({ id, t, title, answer }) {
  if (meals.some(m => m.id === id)) return; // уже сохранено руками, а расчёт не успел удалиться
  const items = answer.items.map(cleanItem), { kcal } = totals(items);
  const meal = { id, t, title: title || answer.title, comment: answer.comment, model: answer.model, aiKcal: kcal, items };
  storeMeal(meal);
  toast(S.counted(meal.title || S.untitled, kcal));
}

const app = { day: currentDay, save: storeMeal, remove: deleteMeal, thumb: thumbImage, keepThumb };

/* ---------- Цель на день ---------- */
function openGoals() {
  if (!synced) { toast(S.goalWait); return; } // иначе пустая форма затёрла бы сохранённые цели
  const next = {};
  const field = (key, label) => numberField(label, goals[key], v => { next[key] = Math.round(v); }).el;
  const sh = sheet(h("form", { class: "stack", onsubmit: e => {
    e.preventDefault();
    goals = { ...goals, ...next };
    saveDoc("meta", { id: GOALS_ID, ...goals }).catch(err => console.error("save goals", err));
    haptic("success");
    sh.close();
    render();
  } },
    field("kcal", S.kcal),
    h("div", { class: "fd-goal-macros" }, field("p", `${S.protein}, ${S.g}`), field("f", `${S.fat}, ${S.g}`), field("c", `${S.carbs}, ${S.g}`)),
    h("p", { class: "small muted" }, S.goalHint),
    h("button", { class: "btn primary", type: "submit" }, S.save)), { title: S.goalTitle });
}

/* ---------- Запуск ---------- */
function showMessage(text, label, onclick) {
  clear(view).append(h("div", { class: "empty stack" }, h("p", {}, text), h("button", { class: "btn primary", type: "button", onclick }, label)));
}

function watchDiary(jobsReady) {
  let shown = "", pruned = false;
  watchCollection("meta", (docs, fromCache) => {
    meals = docs.map(readMeal).filter(Boolean);
    const saved = docs.find(d => d.id === GOALS_ID) || {};
    goals = Object.fromEntries(NUTRIENTS.map(k => [k, Number(saved[k]) || 0]));
    weights = Object.values(docs.find(d => d.id === "bodyweight")?.items || {});
    loaded = true;
    synced ||= !fromCache || !!saved.id;
    if (!fromCache && !pruned) {
      pruned = true;
      jobsReady.then(() => prunePhotos(owner, new Set([...meals, ...pendingJobs()].map(m => m.id)))).catch(() => {});
    }
    const data = JSON.stringify([meals, goals]);
    if (data !== shown) { shown = data; render(); }
  }, err => {
    console.error("food diary:", err);
    if (!loaded) showMessage(S.loadError, S.reload, () => location.reload());
  });
  // Без сети и без сохранённой копии ответа не будет: показываем пустой день, записи уйдут из очереди позже.
  setTimeout(() => { if (!loaded) { loaded = true; render(); } }, 2500);
}

function start(user) {
  owner = user.uid;
  activateUserSession(user);
  if (S !== foodStrings()) { // язык аккаунта отличается от языка устройства
    S = foodStrings();
    clear(head);
    buildChrome();
  }
  buildBar();
  flushOfflineQueue();
  onSettingsChange(() => { render(); resumeJobs(); });
  onAccess(() => {
    paintAdmin();
    render();
    if (loaded) resumeJobs(); // доступ могли открыть, пока снимок ждал ключа
    enter();
  });
  watchAccess(user, { page: true });
  setTimeout(() => { if (!access.known && !foodOpen()) { late = true; render(); } }, 10000);
  watchDiary(startJobs(owner, { done: storeCounted, change: () => { if (loaded) render(); } }));
  document.addEventListener("visibilitychange", () => {
    if (document.hidden || !loaded) return;
    render();
    if (!access.server) loadStatus().catch(() => {});
  });
}

async function boot() {
  buildChrome();
  render();
  const user = await waitForInitialAuth();
  if (user) start(user);
  else showMessage(S.login, S.loginBtn, () => location.replace("./"));
  onAuthChange(u => {
    if (!owner && u) start(u); // вход подтвердился позже, чем истекло ожидание
    else if (owner && u?.uid !== owner) location.reload(); // выход или другой аккаунт в соседней вкладке
  });
}

boot().catch(e => {
  console.error(e);
  showMessage(S.loadError, S.reload, () => location.reload());
});
