// Калории и пульс с часов: что из записей Health Connect относится к тренировке и как это попадает в историю.
import "fake-indexeddb/auto";
import { readFileSync } from "node:fs";
import { beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { JSDOM } from "jsdom";

const { window } = new JSDOM('<div id="app"><div id="view"></div></div><div id="sheets"></div><div id="toast"></div>', { url: "https://test.invalid", pretendToBeVisual: true });
for (const k of ["window","document","location","localStorage","Node","HTMLElement","requestAnimationFrame","AbortController","CustomEvent"])
  globalThis[k] = window[k];
window.matchMedia = () => ({ matches: false, addEventListener() {} });
globalThis.matchMedia = window.matchMedia;
window.scrollTo = () => {};
const mock = readFileSync("tests/firebase.stub.js", "utf8");
registerHooks({ resolve(spec, ctx, next) {
  if (spec.endsWith("/auth.js") || spec.startsWith("https://www.gstatic.com/"))
    return { shortCircuit: true, url: "data:text/javascript," + encodeURIComponent(mock) };
  return next(spec, ctx);
}});
const store = await import("../js/store.js");
store.DEFAULT_SETTINGS.lang = "ru";
const watch = await import("../js/watch.js");
const history = await import("../js/views/history.js");
const { openSettings } = await import("../js/views/settings.js");
const { showSummary } = await import("../js/views/workout.js");
const progress = await import("../js/views/progress.js");
const { watchTotals } = await import("../js/watchData.js");
const { computeRecap } = await import("../js/recap.js");

const MIN = 60000, DAY = 1440 * MIN, ZEPP = "zepp", PHONE = "phone", PATH = "fitnessApp/users/tester1/sessions/";
const tick = (ms = 10) => new Promise(r => setTimeout(r, ms));
const until = async fits => { for (let i = 0; i < 100 && !fits(); i++) await tick(); assert.ok(fits()); };
const workout = (id, ago, extra = {}) => {
  const startedAt = Date.now() - ago;
  return { id, status: "done", programName: "День 1", startedAt, finishedAt: startedAt + 60 * MIN, durationMin: 60,
    entries: [{ exerciseId: "mine", exerciseName: "Жим", unit: "kg", sets: [{ weight: 50, reps: 8, done: true, isWarmup: false }] }], ...extra };
};
/** Запись через from минут после начала тренировки, длиной len минут. */
const rec = (s, from, len, kcal = 0, app = ZEPP) => ({ app, from: s.startedAt + from * MIN, to: s.startedAt + (from + len) * MIN, kcal });
const heart = (s, pairs, app = ZEPP) => ({ app, points: pairs.flatMap(([min, bpm]) => [s.startedAt + min * MIN, bpm]) });
const full = s => ({ sessions: [rec(s, -5, 70)], total: [rec(s, -5, 70, 412.4)], active: [], heart: [heart(s, [[-3, 60], [10, 100], [30, 120], [50, 141]])] });

let reads, give, allowed, asked;
function app(answers = true) {
  reads = []; asked = 0; allowed = true; give = full;
  window.FitnessHealth = {
    available: () => true, granted: () => allowed,
    ask: () => { asked++; allowed = answers; setTimeout(() => window.dispatchEvent(new CustomEvent("fitness-health", { detail: { granted: answers } }))); },
    read: (id, from, to) => {
      const s = store.state.sessions.find(x => x.startedAt > from && x.startedAt < to);
      reads.push(s.id);
      setTimeout(() => window.dispatchEvent(new CustomEvent("fitness-health", { detail: { id, ok: true, ...give(s) } })));
    }
  };
}
function setSessions(...list) {
  store.state.sessions = list;
  globalThis.remote = new Map(list.map(s => [PATH + s.id, structuredClone(s)]));
}
const saved = id => remote.get(PATH + id).watch;

beforeEach(() => {
  localStorage.clear();
  document.getElementById("sheets").innerHTML = document.getElementById("toast").textContent = "";
  store.activateUserSession({ uid: "tester1", email: "a@test.invalid", displayName: "Т" });
  app();
});

test("the record of the workout gives calories, the pulse is taken within the workout", () => {
  const s = workout("a", DAY);
  assert.deepEqual(watch.measure(full(s), s), { kcal: 412, hr: 120, max: 141 });
});

test("minute records are added up, and the record of the whole workout is not counted on top", () => {
  const s = workout("a", DAY), minutes = Array.from({ length: 80 }, (_, i) => rec(s, i - 10, 1, 5));
  assert.deepEqual(watch.measure({ active: minutes }, s), { kcal: 300 });
  assert.deepEqual(watch.measure({ sessions: [rec(s, 0, 60)], active: [...minutes, rec(s, 0, 60, 350)] }, s), { kcal: 350 });
});

test("a longer record gives its share, a record of the whole day gives nothing", () => {
  const s = workout("a", DAY);
  assert.deepEqual(watch.measure({ active: [rec(s, -60, 180, 600)] }, s), { kcal: 200 });
  assert.equal(watch.measure({ total: [rec(s, -600, 1440, 2400)] }, s), null);
});

test("records of another app are not mixed in", () => {
  const s = workout("a", DAY), data = full(s);
  data.active = [rec(s, 0, 60, 90, PHONE)];
  data.heart.push(heart(s, [[1, 200], [2, 200], [3, 200], [4, 200], [5, 200]], PHONE));
  assert.deepEqual(watch.measure(data, s), { kcal: 412, hr: 120, max: 141 });
});

test("a workout of another time, two beats or an empty answer are not data", () => {
  const s = workout("a", DAY);
  assert.equal(watch.measure({ sessions: [rec(s, 90, 30)], total: [rec(s, 90, 30, 300)], heart: [heart(s, [[1, 90], [2, 95]])] }, s), null);
  for (const empty of [null, {}, { heart: [{}], active: null }]) assert.equal(watch.measure(empty, s), null);
});

test("nothing is read until the person turns it on", async () => {
  setSessions(workout("a", DAY));
  await watch.syncWatch({ now: true });
  assert.deepEqual(reads, []);
  assert.equal(await watch.turnWatchOn(), true);
  await until(() => saved("a"));
  assert.deepEqual(saved("a"), { kcal: 412, hr: 120, max: 141 });
  assert.equal(store.getSession("a").watch.kcal, 412);
  watch.turnWatchOff();
  await watch.syncWatch({ now: true });
  assert.deepEqual(reads, ["a"]);
});

test("data that comes in parts is completed, old workouts are asked about once", async () => {
  setSessions(workout("new", DAY), workout("old", 10 * DAY), workout("ancient", 40 * DAY), { ...workout("live", MIN), status: "active", finishedAt: null });
  give = s => s.id === "old" ? {} : { heart: full(s).heart };
  await watch.turnWatchOn();
  await until(() => reads.length === 2 && saved("new"));
  assert.deepEqual(saved("new"), { hr: 120, max: 141 });
  await tick(30);
  give = s => ({ total: full(s).total, sessions: full(s).sessions });
  await watch.syncWatch({ now: true });
  assert.deepEqual(saved("new"), { hr: 120, max: 141, kcal: 412 });
  assert.deepEqual(reads, ["new", "old", "new"]);
  const count = writes.length;
  await watch.syncWatch({ now: true });
  assert.equal(writes.length, count, "the same data is not written again");
});

test("a workout changed on another device is not overwritten", async () => {
  setSessions(workout("a", DAY));
  remote.get(PATH + "a").programName = "Другое имя";
  await watch.turnWatchOn();
  await until(() => reads.length === 1);
  await tick(30);
  assert.equal(saved("a"), undefined);
  assert.equal(remote.get(PATH + "a").programName, "Другое имя");
});

test("the switch appears only in the new app and goes back after a refusal", async () => {
  const find = () => [...document.querySelectorAll(".stg-row")].find(r => r.textContent.includes("Данные с часов"));
  delete window.FitnessHealth;
  openSettings();
  assert.equal(find(), undefined);
  document.getElementById("sheets").innerHTML = "";
  app(false);
  allowed = false;
  openSettings();
  const input = find().querySelector("input");
  assert.equal(input.checked, false);
  input.checked = true;
  input.dispatchEvent(new window.Event("change"));
  await until(() => document.getElementById("toast").textContent.includes("Нет доступа"));
  assert.equal(asked, 1);
  assert.equal(find().querySelector("input").checked, false);
});

test("totals: only what the watch measured is averaged", () => {
  const list = [{ watch: { kcal: 400, hr: 120 } }, { watch: { kcal: 301 } }, { watch: { hr: 131 } }, {}, { watch: { kcal: "x" } }];
  assert.deepEqual(watchTotals(list), { kcal: 701, count: 2, mean: 351, hr: 126 });
  assert.deepEqual(watchTotals([]), { kcal: 0, count: 0, mean: 0, hr: 0 });
});

test("progress shows calories and pulse of the period, and no empty section without them", () => {
  const root = document.getElementById("view"), card = () => root.querySelector(".prog-watch");
  root.textContent = "";
  setSessions(workout("a", DAY, { watch: { kcal: 412, hr: 120, max: 141 } }), workout("b", 3 * DAY, { watch: { kcal: 388, hr: 130 } }), workout("c", 5 * DAY), workout("old", 60 * DAY, { watch: { kcal: 900 } }));
  const screen = progress.mount(root);
  assert.equal(card().querySelector("strong").textContent, "800ккал");
  assert.deepEqual([...card().querySelectorAll(".pg-figure small")].map(x => x.textContent), ["в среднем 400 за тренировку · средний пульс 125", "данные часов есть у 2 из 3 тренировок"]);
  assert.ok(card().querySelector(".chart svg"));
  setSessions(workout("c", 5 * DAY));
  screen.update();
  assert.equal(card(), null);
});

test("the export and the year recap carry the watch data", () => {
  const year = new Date().getFullYear(), at = (id, day, watch) => ({ ...workout(id, 0), startedAt: new Date(year, 0, day, 18).getTime(), ...(watch && { watch }) });
  setSessions(at("a", 2, { kcal: 412, hr: 120, max: 141 }), at("b", 3, { kcal: 388 }), at("c", 4, { kcal: 400 }), at("d", 5));
  const rows = store.exportCsv().split("\r\n").map(r => r.split(";"));
  assert.ok(rows.every(r => r.length === rows[0].length));
  assert.deepEqual(rows.slice(1).map(r => r.slice(-3)), [["", "", ""], ["400", "", ""], ["388", "", ""], ["412", "120", "141"]]);
  assert.deepEqual(computeRecap(store.state, year).calories, { kcal: 1200, mean: 400, sessions: 3 });
  setSessions(at("a", 2, { kcal: 412 }), at("b", 3), at("c", 4));
  assert.equal(computeRecap(store.state, year).calories, null, "one measured workout is not a year");
});

test("calories and pulse are shown in the summary and history, and dropped when the time is corrected", async () => {
  const s = workout("a", DAY, { watch: { kcal: 412, hr: 120, max: 141 } });
  setSessions(s, workout("b", 2 * DAY));
  const figures = () => [...document.querySelectorAll("#sheets > :last-child .watch-figures strong")].map(x => x.textContent);
  showSummary(s);
  assert.deepEqual(figures(), ["412", "120", "141"]);
  showSummary(store.getSession("b"));
  assert.deepEqual(figures(), []);

  const root = document.getElementById("view");
  const screen = history.mount(root);
  const rows = [...root.querySelectorAll(".hist-open")];
  assert.match(rows[0].textContent, /412 ккал/);
  assert.doesNotMatch(rows[1].textContent, /ккал/);
  document.getElementById("sheets").innerHTML = "";
  rows[0].click();
  const save = () => document.querySelector("#sheets .pg-foot .btn.primary").click();
  save();
  await until(() => document.getElementById("toast").textContent);
  assert.equal(saved("a").kcal, 412, "saving without changes keeps the data");

  document.getElementById("sheets").innerHTML = document.getElementById("toast").textContent = "";
  screen.update();
  root.querySelector(".hist-open").click();
  const minutes = document.querySelector("#sheets .pg-input-row input[inputmode=numeric]");
  minutes.value = "45";
  minutes.dispatchEvent(new window.Event("input"));
  save();
  await until(() => document.getElementById("toast").textContent);
  assert.equal(saved("a"), undefined);
  screen.destroy();
});
