// Обычные ситуации, на которых приложение раньше ошибалось: фунты, забытая тренировка, удалённые упражнения, планшеты.
import "fake-indexeddb/auto";
import { readFileSync } from "node:fs";
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { JSDOM } from "jsdom";

const { window } = new JSDOM('<div id="app"><div id="view"></div></div><div id="sheets"></div><div id="toast"></div>', { url: "https://test.invalid", pretendToBeVisual: true });
for (const k of ["window","document","location","localStorage","Node","HTMLElement","requestAnimationFrame","AbortController","CustomEvent"])
  globalThis[k] = window[k];
window.matchMedia = () => ({ matches: false, addEventListener() {} });
globalThis.matchMedia = window.matchMedia;
window.scrollTo = () => {};
// Сервер отдаёт то, что лежит в globalThis.server
const mock = readFileSync("tests/firebase.stub.js", "utf8")
  .replace("onValue = () => () => {}", "onValue = (path, cb) => { setTimeout(() => cb({ val: () => globalThis.server?.[path.split('/').pop()] ?? null })); return () => {}; }")
  .replace("signUp = set", "signUp = async (email, password, displayName) => ({ uid: 'tester1', email, displayName }), MIN_PASSWORD_LEN = 8");
registerHooks({ resolve(spec, ctx, next) {
  if ((spec.endsWith("/auth.js") && !ctx.parentURL?.endsWith(".test.mjs")) || spec.startsWith("https://www.gstatic.com/"))
    return { shortCircuit: true, url: "data:text/javascript," + encodeURIComponent(mock) };
  return next(spec, ctx);
}});

const store = await import("../js/store.js");
store.DEFAULT_SETTINGS.lang = "ru";
const metrics = await import("../js/metrics.js");
const i18n = await import("../js/i18n.js");
const { movement } = await import("../js/bodyMap.js");
const { entryCard } = await import("../js/views/entryCard.js");
const { computeSummaryMeta } = await import("../js/views/workout.js");
const authView = await import("../js/views/auth.js");

const MIN = 60000, tick = (ms = 30) => new Promise(r => setTimeout(r, ms));
const $ = s => document.querySelector(s);
const type = (el, value) => { el.value = value; el.dispatchEvent(new window.Event("input", { bubbles: true })); el.dispatchEvent(new window.Event("change", { bubbles: true })); };
const set = (weight, reps, completedAt = 1) => ({ weight, reps, done: true, isWarmup: false, completedAt });
beforeEach(() => { localStorage.clear(); writes.length = 0; globalThis.server = {}; i18n.setLang("ru"); });

/* ---------- Забытая тренировка ---------- */
test("a forgotten workout lasts until its last set, not until the button is pressed", () => {
  const start = Date.UTC(2026, 5, 1, 18);
  const session = { startedAt: start, pausedTotalMs: 5 * MIN, entries: [{ sets: [set(50, 8, start + 10 * MIN), set(50, 8, start + 45 * MIN)] }] };
  assert.deepEqual(metrics.finishInfo(session, start + 20 * 60 * MIN), { forgotten: true, finishedAt: start + 45 * MIN, durationMin: 40 });
  assert.deepEqual(metrics.finishInfo(session, start + 50 * MIN), { forgotten: false, finishedAt: start + 50 * MIN, durationMin: 45 });
});

test("a pause long after the last set does not add its hours either", () => {
  const start = Date.UTC(2026, 5, 1, 18);
  const session = { startedAt: start, pausedAt: start + 5 * MIN, pausedTotalMs: 0, entries: [{ sets: [set(50, 8, start + 4 * MIN)] }] };
  assert.equal(metrics.finishInfo(session, start + 20 * 60 * MIN).durationMin, 5, "paused in time: the clock has stopped by itself");
  const empty = { startedAt: start, entries: [{ sets: [{ done: false }] }] };
  assert.equal(metrics.finishInfo(empty, start + 90 * MIN).durationMin, 90, "no sets, nothing to count back to");
});

/* ---------- Библиотека упражнений ---------- */
const library = n => Object.fromEntries(store.COMMON_LIBRARY_EXERCISES.slice(0, n).map(e => [e.id, e]));
async function login(server) {
  globalThis.server = server;
  store.activateUserSession({ uid: "tester1", email: "a@test.invalid", displayName: "Анна" });
  await store.init();
  await tick();
}

test("deleted library exercises do not come back at the next start", async () => {
  await login({ exercises: library(5), programs: null, sessions: null, meta: { init: { id: "init", catalogVersion: 4, createdAt: 7 } } });
  assert.equal(store.state.exercises.length, 5);
});

test("an older account gets the library once and remembers it", async () => {
  await login({ exercises: library(5), programs: null, sessions: null, meta: { init: { id: "init", catalogVersion: 3, createdAt: 7 } } });
  assert.equal(store.state.exercises.length, store.COMMON_LIBRARY_EXERCISES.length);
  const init = writes.filter(([path]) => String(path).endsWith("meta/init")).at(-1)?.[1];
  assert.deepEqual(init, { id: "init", catalogVersion: 4, createdAt: 7 });
});

/* ---------- Фунты ---------- */
test("registration in pounds stores the body weight in kilograms and the library in pounds", async () => {
  authView.openAuthScreen();
  document.querySelectorAll(".auth-tab")[1].click();
  type($("#reg-name"), "Kate"); type($("#reg-email"), "kate@test.invalid"); type($("#reg-pass"), "password1");
  $(".auth-btn-primary").click();
  document.querySelectorAll(".auth-unit-btn")[1].click();

  type($("#reg-bw"), "9");
  $(".auth-btn-primary").click();
  assert.match($(".auth-err-slot").textContent, /45.*660 lb/, "a typo is reported, not dropped silently");

  type($("#reg-bw"), "180");
  $(".auth-btn-primary").click();
  document.querySelectorAll(".auth-radio-row")[1].click();
  const name = $("#custom-prog-name");
  name.click();
  assert.equal($("#custom-prog-name"), name, "tapping the name field must not rebuild it and close the keyboard");
  $(".auth-check-row").click();
  $(".auth-btn-primary").click();
  await tick();

  assert.equal(store.state.settings.bodyweightKg, 81.65);
  assert.deepEqual([...new Set(store.state.exercises.map(e => e.unit))], ["lb"]);
  assert.equal(store.state.programs[0].items.length, 1);
  assert.equal(store.fmtWeight(store.state.settings.bodyweightKg), "180 lb");
  document.getElementById("auth-screen")?.remove();
});

test("body weight limits follow the unit", () => {
  assert.equal(metrics.bodyweightToKg(180, "lb"), 81.65);
  assert.equal(metrics.bodyweightToKg(82.5, "kg"), 82.5);
  for (const [value, unit] of [[8, "kg"], [825, "kg"], [30, "lb"], [null, "kg"], [NaN, "kg"]]) assert.equal(metrics.bodyweightToKg(value, unit), null);
});

/* ---------- Ввод подходов ---------- */
test("a set accepts neither negative weights nor fractions of a rep", () => {
  store.state.settings = { ...store.DEFAULT_SETTINGS };
  const entry = { exerciseId: "x", exerciseName: "Жим", unit: "kg", sets: [{ weight: 50, reps: 8, done: false }] };
  document.getElementById("view").append(entryCard(entry, { index: 0, count: 1, onChange() {}, rerender() {} }));
  const [weight, reps] = document.querySelectorAll("#view .stepper input");
  for (const [input, typed, key, saved, shown] of [
    [weight, "-5", "weight", 0, "0"], [weight, "61,255", "weight", 61.26, "61,26"], [weight, "80800", "weight", 2000, "2000"],
    [reps, "8,7", "reps", 8, "8"], [reps, "-3", "reps", 0, "0"]
  ]) {
    type(input, typed);
    assert.equal(entry.sets[0][key], saved, typed);
    assert.equal(input.value, shown, typed);
  }
});

/* ---------- Сводка ---------- */
test("a free workout is compared with the last one that had the same exercises", () => {
  store.state.programs = [];
  const at = d => Date.UTC(2026, 4, d);
  const done = (id, day, exerciseId, weight, programId = null) => ({ id, status: "done", programId, startedAt: at(day), finishedAt: at(day) + 60 * MIN, durationMin: 60,
    entries: [{ exerciseId, exerciseName: exerciseId, unit: "kg", sets: [set(weight, 10)] }] });
  const today = done("now", 9, "bench", 110);
  store.state.sessions = [done("a", 1, "bench", 100, "p1"), done("b", 5, "squat", 200, "p2"), today];
  const meta = computeSummaryMeta(today);
  assert.equal(meta.li, null, "there is no program, so there is no base to be 100");
  assert.equal(Math.round(meta.cmp), 10);
  assert.equal(meta.hasPrevious, true);
});

/* ---------- Анализ программы и названия ---------- */
test("muscle groups are sorted into push, pull and legs", () => {
  for (const [kind, groups] of Object.entries({
    push: ["Грудь", "Дельты", "Средняя дельта", "Side Delts", "Трицепс (Lateral)", "Плечи"],
    pull: ["Спина", "Бицепс", "Задняя дельта", "Плечи (Задняя)", "Rear Delts"],
    legs: ["Задняя поверхность бедра", "Бицепс бедра", "Икры", "Quads"]
  })) for (const g of groups) assert.equal(movement(g), kind, g);
  for (const g of ["Предплечья", "Пресс", "", undefined]) assert.equal(movement(g), null, String(g));
});

test("renamed library exercises keep the old name for those who already have it", () => {
  assert.equal(i18n.localizeExerciseName("seed-delts", "Кабель"), "Кабель");
  assert.equal(i18n.localizeExerciseName("seed-delts", ""), "Махи в сторону на блоке");
  assert.equal(i18n.localizeExerciseName("seed-delts", "Моё название"), "Моё название");
  i18n.setLang("en");
  assert.equal(i18n.localizeExerciseName("seed-delts", "Кабель"), "Cable Lateral Raise");
});

test("Russian plurals", () => {
  const form = n => i18n.plural(n, "сет", "сета", "сетов");
  assert.deepEqual([1, 2, 5, 11, 12, 21, 22, 25, 111, 101].map(form), ["сет", "сета", "сетов", "сетов", "сетов", "сет", "сета", "сетов", "сетов", "сет"]);
});

/* ---------- Какую версию открыть ---------- */
const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/17.0 Safari/605.1.15";
const WIN = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/141.0.0.0 Safari/537.36";
const LINUX = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/141.0.0.0 Safari/537.36";
test("tablets open the version that can record a workout", () => {
  const opens = (page, { ua, width = 1366, touch = 0, coarse = false }) => {
    const code = readFileSync(page, "utf8").match(/<script>([\s\S]*?)<\/script>/)[1];
    let target = page;
    const loc = { search: "", hash: "", replace: url => { target = url.startsWith("desktop.html") ? "desktop.html" : "index.html"; } };
    const match = q => ({ matches: coarse && /coarse/.test(q) });
    new Function("navigator", "window", "location", "matchMedia", "localStorage", "document", code)(
      { userAgent: ua, maxTouchPoints: touch }, { innerWidth: width }, loc, match, { getItem: () => null }, { documentElement: { dataset: {} } });
    return target;
  };
  for (const page of ["index.html", "desktop.html"]) {
    assert.equal(opens(page, { ua: MAC, touch: 5, coarse: true }), "index.html", "iPad, " + page);
    assert.equal(opens(page, { ua: LINUX, touch: 10, coarse: true }), "index.html", "Android tablet asking for the desktop site, " + page);
    assert.equal(opens(page, { ua: WIN + " Android", width: 1280, touch: 5 }), "index.html", "Android tablet, " + page);
    assert.equal(opens(page, { ua: MAC }), "desktop.html", "Mac, " + page);
    assert.equal(opens(page, { ua: WIN, touch: 10 }), "desktop.html", "laptop with a touch screen and a mouse, " + page);
  }
});
