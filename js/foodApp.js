// Страница «Еда» (#/food): экран дня, меню «+» и настроек, цель. Показывает и прячет её app.js; вход, настройки и вес — общие
// с тренировками. После первого открытия продолжает работать и спрятанной: расчёты доходят до записи на любом экране.
import { h, clear, icon, iconBtn, toast, showUndoSnackbar, haptic, fmtNum, fmtShortDate, dismissUndo } from "./ui.js";
import { uid, state, logBodyweight, userUnit, unitLabel, fmtWeight } from "./store.js";
import { watchCollection, saveDoc, removeDoc, lsGetUser, lsSetUser } from "./db.js";
import { fromKg, bodyweightToKg, bodyweightLimits } from "./metrics.js";
import { getLang, t } from "./i18n.js";
import { FOOD_PREFIX, GOALS_ID, cleanItem, totals, readMeal, isSameDay, addDays, mealsOfDay, frequentMeals } from "./food.js";
import { savePhoto, loadPhoto, prunePhotos } from "./foodPhotos.js";
import { access, expectShared, foodOpen, loadStatus, onAccess, watchDetails } from "./foodServer.js";
import { canCount, ownKey, usesShared } from "./foodKeys.js";
import { isRunning, pendingJobs, resumeJobs, startJobs, stopJobs } from "./foodJobs.js";
import { keyActions, onSettingsChange, openAiSettings } from "./foodSettings.js";
import { openMeal } from "./foodMeal.js";
import { group, macroGrid, numberRow, pageSheet, row } from "./foodList.js";
import { openWeek } from "./foodWeek.js";
import { ageOf, aimKcal, aimOf, energyUse, planNews, readGoals, restUse, roughUse, trainingUse } from "./foodPlan.js";
import { openGoalSheet } from "./foodGoals.js";
import { openAdvice } from "./foodAdvice.js";
import { buildFacts } from "./foodReview.js";
import { DAYS_ID, dayKey, dayUse, isWhole, readDays, watchOf, watchTotals } from "./watchData.js";
import { leavePage, openPage } from "./pages.js";
import { foodStrings } from "./foodStrings.js";

const view = document.getElementById("food-view");
const bar = document.getElementById("food-bar");
const head = document.getElementById("food-head");

let S = null;
let shown = false; // страница на экране
let owner = null;
let meals = [];
let goals = readGoals();
let weights = [];
let sessions = []; // тренировки: нужны расчёту расхода и строке «Сожжено на тренировке»
let watchDays = {}; // расход по дням с часов
let loaded = false;
let synced = false; // цели известны точно: ответила база или они есть в копии на устройстве
let bodyKnown = false; // то же про вес тела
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

const RADIUS = 88, ROUND = 2 * Math.PI * RADIUS;
let ringShown = 0;

/** Кольцо дня: какая часть цели съедена. Доезжает до нового значения от прежнего. */
function ring(share) {
  const NS = "http://www.w3.org/2000/svg", svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", "0 0 200 200");
  svg.setAttribute("class", "fd-ring");
  svg.setAttribute("aria-hidden", "true");
  const [, arc] = [0, 1].map(() => {
    const circle = document.createElementNS(NS, "circle");
    for (const [k, v] of [["cx", 100], ["cy", 100], ["r", RADIUS]]) circle.setAttribute(k, v);
    svg.append(circle);
    return circle;
  });
  const draw = v => { arc.style.strokeDashoffset = ROUND * (1 - v); arc.style.opacity = v ? 1 : 0; };
  arc.setAttribute("class", "on");
  arc.style.strokeDasharray = ROUND;
  draw(ringShown);
  ringShown = share;
  requestAnimationFrame(() => { arc.getBoundingClientRect(); draw(share); });
  return svg;
}

function summary(sum) {
  const goal = goals.kcal;
  return h("section", { class: "pg-card fd-summary" },
    h("div", { class: "fd-kcal" + (goal ? " has-goal" : "") }, goal ? ring(Math.min(1, sum.kcal / goal)) : null,
      h("strong", {}, String(sum.kcal)), h("span", {}, goal ? S.ofGoal(goal) : S.kcal)),
    goal ? null : h("button", { class: "btn small", type: "button", onclick: () => openGoals() }, S.setGoal),
    sum.kcal || goals.p || goals.f || goals.c ? macroGrid(sum, goals) : null);
}

const round10 = n => Math.round(n / 10) * 10;

/** Расход дня t по часам: { use, move, whole }. whole — день закончился и часы были на руке. */
function spentOn(t) {
  const key = dayKey(t), data = watchDays[key];
  return data ? { ...dayUse(data, restUse(goals, lastKg(), Date.now())), whole: isWhole(key, data, Date.now()) } : { use: 0, move: 0, whole: false };
}

/** Расход этого дня и его тренировок по данным часов. К норме не прибавляем: в подсказанной цели он уже есть. */
function burnedRows() {
  const line = (cls, label, sub, kcal) => h("div", { class: "fd-row " + cls },
    h("span", { class: "grow" }, h("span", {}, label), h("small", {}, sub)), h("span", { class: "fd-value" }, `${kcal} ${S.kcal}`));
  const rows = [], { use, move, whole } = spentOn(currentDay());
  if (whole && use) rows.push(line("fd-spent", S.spent, S.spentMove(round10(move)), round10(use)));
  else if (round10(move)) rows.push(line("fd-spent", S.moved, day === null ? S.movedNow : whole ? S.movedNow.split(",")[0] : S.movedPart, round10(move)));
  const list = sessions.filter(s => s.status === "done" && watchOf(s).kcal && isSameDay(s.startedAt, currentDay())).sort((a, b) => a.startedAt - b.startedAt);
  const minutes = Math.round(list.reduce((sum, s) => sum + (Number(s.durationMin) || 0), 0));
  if (list.length) rows.push(line("fd-burned", S.burned(list.length), [...list.map(s => s.programName), minutes ? S.minutes(minutes) : ""].filter(Boolean).join(", "), watchTotals(list).kcal));
  return rows.length ? group(rows, { note: goals.aim ? S.burnedNote : null }) : null;
}

const clock = t => new Date(t).toLocaleTimeString(getLang(), { hour: "2-digit", minute: "2-digit" });

function mealRow(meal) {
  return h("button", { class: "fd-row fd-meal", type: "button", onclick: () => openMeal({ meal }, app) },
    h("span", { class: "fd-thumb" }, icon("food", 20), thumbImage(meal.id, "")),
    h("span", { class: "grow" }, h("span", { class: "fd-name" }, meal.title || S.untitled), h("small", {}, clock(meal.t))),
    h("span", { class: "fd-value" }, `${totals(meal.items).kcal} ${S.kcal}`));
}

/** Расчёт, который ещё не стал записью: идёт, ждёт сеть или ключ, не удался. */
function jobRow(job) {
  const code = job.error?.code;
  const text = isRunning(job) ? S.jobRunning : job.answer ? S.jobNotFood : code === "nokey" ? S.jobNoKey : ["network", "timeout", "busy", "limit"].includes(code) ? S.jobWaits : S.jobFailed;
  return h("button", { class: "fd-row fd-meal fd-job", type: "button", onclick: () => openMeal({ job }, app) },
    h("span", { class: "fd-thumb" + (isRunning(job) ? " busy" : "") }, icon(isRunning(job) ? "refresh" : "food", 20), isRunning(job) ? null : thumbImage(job.id, "")),
    h("span", { class: "grow" }, h("span", { class: "fd-name" }, job.title || job.hint || S.untitled), h("small", {}, text)));
}

/** «Еда» закрыта этому человеку. Пока база не ответила, так не говорим. */
function paintClosed() {
  if (access.known) {
    view.append(h("section", { class: "pg-card fd-connect" }, h("h3", {}, S.closedTitle), h("p", { class: "muted" }, S.closedText), keyActions()));
  } else if (late) showMessage(S.accessUnknown, S.reload, () => location.reload());
  else view.append(h("p", { class: "pg-empty" }, S.loading));
}

/** Строка на сегодняшнем экране: цель, вписанную руками, можно сверить с записями, а прежнюю подсказку пора уточнить. */
function planRow() {
  if (day !== null) return null;
  const plan = planOf(goals, lastKg()), watch = plan.rough === "watch";
  const news = plan.rough && !watch ? null : planNews(plan, goals, Number(lsGetUser(owner, watch ? WATCH_SEEN : PLAN_SEEN)), Date.now());
  if (!news) return null;
  return group(news === "first" ? row(S.planFirst, () => openGoals(), { sub: S.planFirstSub })
    : row(S.planUpdate, () => openGoals({}), { sub: watch ? S.planWatchSub : S.planUpdateSub, value: `${aimKcal(plan, goals.aim)} ${S.kcal}` }));
}

function render() {
  if (!shown) return; // нарисуем, когда страницу откроют
  const open = foodOpen();
  bar.hidden = gearBtn.hidden = weekBtn.hidden = !open || !owner;
  clear(view);
  if (!open) { paintClosed(); return; }
  if (!loaded) { view.append(h("p", { class: "pg-empty" }, S.loading)); return; }
  const list = mealsOfDay(meals, currentDay()), jobs = mealsOfDay(pendingJobs(), currentDay());
  view.append(dayNav(), summary(totals(list.flatMap(m => m.items))));
  if (!canCount() && !expectShared()) {
    view.append(h("section", { class: "pg-card fd-connect" }, h("h3", {}, S.connectTitle),
      h("p", { class: "muted" }, access.admin ? S.connectAdmin : S.connectText), keyActions()));
  }
  view.append(...[burnedRows(), planRow()].filter(Boolean), list.length || jobs.length ? group([...list.map(mealRow), ...jobs.map(jobRow)])
    : h("p", { class: "pg-empty" }, day === null ? S.emptyHint : S.empty));
}

/* ---------- Шапка ---------- */
const weekBtn = iconBtn("week", "", () => {
  watchSessions();
  openWeek(() => ({ meals, weights, goals, spentOn: t => { const d = spentOn(t); return d.whole ? d.use : 0; } }), t => showDay(t + 432e5), // полдень: добавленная там еда получит обычное время
    canCount() && planOf(goals, lastKg()).use ? () => advise(goals, lastKg(), factor => openGoals({ factor })) : null);
});
const gearBtn = iconBtn("gear", "", () => openMenu(), "fd-gear");

/** Шапка и нижняя панель. Заново — только если сменился язык. */
function buildChrome() {
  if (S === foodStrings()) return;
  S = foodStrings();
  weekBtn.title = S.weekTitle;
  weekBtn.setAttribute("aria-label", S.weekTitle);
  paintNews();
  clear(head).append(
    h("a", { class: "btn icon", href: "#/workout", "aria-label": S.back, title: S.back,
      onclick: e => { e.preventDefault(); leavePage(); } }, icon("chevronLeft")),
    h("h1", {}, S.page), weekBtn, gearBtn);
  buildBar();
}

const waiting = () => access.users.filter(p => p.asked).length;

/** Точка на шестерёнке: у владельца новый запрос доступа. */
function paintNews() {
  const label = waiting() ? `${S.settings}. ${S.requests}: ${waiting()}` : S.settings;
  gearBtn.classList.toggle("has-news", waiting() > 0);
  gearBtn.setAttribute("aria-label", label);
  gearBtn.title = label;
}

function openMenu() {
  dismissUndo(); // подсказка «Отменить» закрывала бы строки листа
  watchSessions();
  const go = task => () => { sh.close(); task(); };
  const manage = () => { openPage("admin", "food"); sh.close(); };
  const sh = pageSheet(h("div", { class: "stack fd-form" },
    group([row(S.goalTitle, go(() => openGoals()), { value: goalText() || S.notSet }),
      row(S.aiTitle, go(() => openAiSettings()), { value: usesShared() ? S.sharedKey : ownKey() ? S.ownKey : S.notSet })]),
    access.admin ? group(row(S.adminTitle, manage, { sub: S.adminSub, value: waiting() ? S.newRequests(waiting()) : "" })) : null), { title: S.settings });
}

/* ---------- Нижняя панель ---------- */
/** Камера или галерея не открылись: старая версия Android-приложения или запрещённый доступ. */
function explainPicker() {
  const inApp = /; wv\)/.test(navigator.userAgent);
  const sh = pageSheet(h("div", { class: "stack" }, h("p", {}, inApp ? S.pickerApp : S.pickerBrowser),
    h("button", { class: "btn primary", type: "button", onclick: () => { sh.close(); openMeal({}, app); } }, S.manualLong)), { title: S.pickerTitle });
}

let shoot = () => {};

/** Всё, кроме камеры: галерея, описание словами, вес тела и блюда, которые едят часто. */
function openAdd(pickPhoto) {
  dismissUndo();
  const go = task => () => { sh.close(); task(); }, often = frequentMeals(meals, Date.now());
  const sh = pageSheet(h("div", { class: "stack fd-form" },
    group([row(S.gallery, go(pickPhoto), { lead: icon("image") }), row(S.describe, go(() => openMeal({}, app)), { lead: icon("pencil") }),
      row(S.logWeight, go(openWeight), { lead: icon("scale"), value: weights.length ? fmtWeight(weights.at(-1).weight) : "" })]),
    often.length ? group(often.map(meal => {
      const { kcal } = totals(meal.items);
      return row(meal.title, go(() => repeatMeal(meal)), { value: `${kcal} ${S.kcal}`, mark: "plus", cls: "fd-often", aria: S.repeatLabel(meal.title, kcal) });
    }), { title: S.frequent }) : null), { title: S.addTitle });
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
  clear(bar).append(camera, gallery,
    h("button", { class: "btn primary fd-shoot", type: "button", onclick: shoot }, icon("camera", 22), S.takePhoto),
    h("button", { class: "btn icon pg-round fd-plus", type: "button", "aria-label": S.otherWays, title: S.otherWays, onclick: () => openAdd(open(gallery)) }, icon("plus", 26)));
}
new ResizeObserver(() => { if (bar.offsetHeight) view.style.setProperty("--fd-bar", bar.offsetHeight + "px"); }).observe(bar);

/* ---------- Запуск с иконки ---------- */
/**
 * ?photo — Android-приложение уже сняло еду и отдаёт снимок по адресу native-photo.jpg.
 * ?shoot — ярлык PWA: браузер не разрешает открыть камеру без нажатия, поэтому показываем одну большую кнопку.
 */
async function openFromShortcut() {
  const query = new URLSearchParams(location.search);
  if (!query.has("photo") && !query.has("shoot")) return;
  history.replaceState(history.state, "", location.pathname + location.hash);
  if (query.has("photo")) {
    try {
      const res = await fetch("native-photo.jpg", { cache: "no-store" });
      if (!res.ok) throw new Error("HTTP " + res.status);
      openMeal({ file: await res.blob() }, app);
    } catch (e) { console.warn("food photo from the app:", e); toast(S.errors.photo); }
    return;
  }
  const sh = pageSheet(h("button", { class: "btn primary fd-shoot-now", type: "button", onclick: () => { sh.close(); shoot(); } }, icon("camera", 56), S.takePhoto),
    { title: S.newMeal, full: true });
}

let entered = false;
/** Снимок с иконки ждёт, пока станет известно, что «Еда» открыта. */
function enter() {
  if (entered || !shown || !foodOpen()) return;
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

/* ---------- Цель ---------- */
const PLAN_SEEN = "food:planSeen", WATCH_SEEN = "food:watchPlanSeen";
const knownUse = () => energyUse({ meals, weights }, Date.now());
const lastKg = () => weights.at(-1)?.weight || Number(state.settings.bodyweightKg) || 0;

let sessionsOff = null, goalSheet = null;
function watchSessions() {
  const burned = () => JSON.stringify(sessions.filter(s => watchOf(s).kcal).map(s => [s.status, s.startedAt, s.durationMin, s.programName, s.watch.kcal]));
  sessionsOff ||= watchCollection("sessions", docs => {
    const before = burned();
    sessions = docs;
    goalSheet?.refresh();
    if (loaded && burned() !== before) render();
  }, e => { sessionsOff = null; console.warn("food sessions:", e); });
}

/** Сколько человек тратит в день: по записям, а пока их мало — примерно (rough). */
function planOf(who, kg) {
  const now = Date.now(), known = knownUse(), rough = roughUse(who, kg, now, trainingUse(sessions, kg, now), watchDays);
  return known.use ? { ...known, rest: rough.rest } : rough;
}

function advise(who, kg, apply) {
  const plan = planOf(who, kg), person = { sex: who.sex, age: ageOf(who.born), height: who.height, day: who.day, aim: who.aim, goal: who.kcal, protein: who.p };
  openAdvice({ plan, apply, facts: note => buildFacts({ person, plan, meals, weights, sessions, note }, Date.now()) });
}

/** «Похудеть · 2000 ккал». Для калорий, вписанных руками, направление видно по расходу. */
function goalText() {
  if (!goals.kcal) return "";
  const aim = goals.aim || aimOf(planOf(goals, lastKg()), goals.kcal);
  return [S.aims[aim], `${goals.kcal} ${S.kcal}`].filter(Boolean).join(" · ");
}

/** change — открыли, чтобы пересчитать цель: по свежим записям ({}) или по оценке ИИ ({ factor }). */
function openGoals(change = null) {
  dismissUndo();
  if (!synced) { toast(S.goalWait); return; } // иначе пустая форма затёрла бы сохранённую цель
  watchSessions();
  const kg = lastKg(), aim = goals.aim || (change && aimOf(planOf(goals, kg), goals.kcal)) || "";
  goalSheet = openGoalSheet({ goals: { ...goals, aim, ...change }, planOf, kg, fresh: !!change, advise: canCount() ? advise : null, onClose: () => { goalSheet = null; render(); }, save: (value, kg) => {
    goals = readGoals(value);
    saveDoc("meta", { id: GOALS_ID, ...goals }).catch(err => console.error("save goals", err));
    if (kg && bodyKnown) { logBodyweight(kg); weights = state.bodyweightLog; }
  } });
  if (knownUse().use) lsSetUser(owner, PLAN_SEEN, String(Date.now()));
  else if (planOf(goals, kg).rough === "watch") lsSetUser(owner, WATCH_SEEN, String(Date.now()));
}

/* ---------- Вес тела ---------- */
function openWeight() {
  dismissUndo();
  if (!bodyKnown) { toast(S.weightWait); return; } // журнал веса пишется целиком: без прежних записей он бы их затёр
  const unit = userUnit(), last = weights.at(-1)?.weight;
  let value = last ? Math.round(fromKg(last, unit) * 10) / 10 : 0;
  const field = numberRow(S.weightLabel, unitLabel(unit), value, v => { value = v; });
  const sh = pageSheet(h("form", { class: "stack fd-form", onsubmit: e => {
    e.preventDefault();
    const kg = bodyweightToKg(value, unit), [min, max] = bodyweightLimits(unit);
    if (kg === null) { haptic("error"); toast(t("progress.bwInvalidToast", { min, max, u: unitLabel(unit) })); field.input.focus(); return; }
    logBodyweight(kg);
    weights = state.bodyweightLog;
    haptic("success");
    toast(t("progress.bwSavedToast", { w: fmtWeight(kg) }));
    sh.close();
  } }, group(field.el), h("button", { class: "btn primary", type: "submit" }, S.save)), { title: S.weightToday, onClose: render });
  field.input.focus({ preventScroll: true });
}

/* ---------- Запуск ---------- */
function showMessage(text, label, onclick) {
  clear(view).append(h("div", { class: "pg-empty" }, h("p", {}, text), h("button", { class: "btn primary", type: "button", onclick }, label)));
}

/** logBodyweight переписывает журнал веса и настройки целиком: разрешаем его, только когда оба документа известны. */
function readBody(docs, fromCache) {
  const body = docs.find(d => d.id === "bodyweight"), settings = docs.find(d => d.id === "settings");
  weights = Object.values(body?.items || {}).filter(w => w?.weight > 0).sort((a, b) => a.t - b.t);
  bodyKnown ||= !fromCache || !!(body && settings);
}

function watchDiary(jobsReady) {
  const who = owner;
  let drawn = "", pruned = false;
  diaryOff = watchCollection("meta", (docs, fromCache) => {
    meals = docs.map(readMeal).filter(Boolean);
    const saved = docs.find(d => d.id === GOALS_ID);
    goals = readGoals(saved);
    watchDays = readDays(docs.find(d => d.id === DAYS_ID));
    readBody(docs, fromCache);
    loaded = true;
    synced ||= !fromCache || !!saved;
    if (!fromCache && !pruned) {
      pruned = true;
      jobsReady.then(() => prunePhotos(owner, new Set([...meals, ...pendingJobs()].map(m => m.id)))).catch(() => {});
    }
    const data = JSON.stringify([meals, goals, weights, watchDays]);
    if (data !== drawn) { drawn = data; render(); }
  }, err => {
    console.error("food diary:", err);
    if (!loaded && shown) showMessage(S.loadError, S.reload, () => location.reload());
  });
  // Без сети и без сохранённой копии ответа не будет: показываем пустой день, записи уйдут из очереди позже.
  setTimeout(() => { if (owner === who && !loaded) { loaded = true; render(); } }, 2500);
}

let diaryOff = null;

function start(user) {
  const who = owner = user.uid;
  setTimeout(() => { if (owner === who && !access.known && !foodOpen()) { late = true; render(); } }, 10000);
  watchSessions();
  watchDiary(startJobs(owner, { done: storeCounted, change: () => { if (loaded) render(); } }));
}

/** fresh — пришли из приложения, а не вернулись из «Управления»: открываем сегодняшний день. */
export function show(user, { fresh = true } = {}) {
  shown = true;
  buildChrome();
  if (owner !== user.uid) { stop(); start(user); }
  if (fresh) day = null;
  document.title = S.page;
  watchDetails();
  if (!access.server) loadStatus();
  render();
  enter();
}

export function hide() { shown = false; }

/** Выход из аккаунта. */
export function stop() {
  diaryOff?.(); sessionsOff?.();
  diaryOff = sessionsOff = goalSheet = owner = day = null;
  stopJobs();
  thumbs.clear();
  meals = []; weights = []; sessions = []; watchDays = {};
  goals = readGoals();
  loaded = synced = bodyKnown = late = false;
  ringShown = 0;
}

onSettingsChange(() => { render(); resumeJobs(); });
onAccess(() => {
  if (!owner) return;
  paintNews();
  render();
  if (loaded) resumeJobs(); // доступ могли открыть, пока снимок ждал ключа
  enter();
});
document.addEventListener("visibilitychange", () => {
  if (document.hidden || !shown || !loaded) return;
  render();
  if (!access.server) loadStatus();
});
