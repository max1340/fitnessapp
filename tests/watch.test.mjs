// Калории и пульс с часов: что из записей Health Connect относится к тренировке и как это попадает в историю.
import "fake-indexeddb/auto";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, test } from "node:test";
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
const watchData = await import("../js/watchData.js"), { watchTotals } = watchData;
const { computeRecap } = await import("../js/recap.js");

const MIN = 60000, DAY = 1440 * MIN, ZEPP = "com.huami.watch.hmwatchmanager", PHONE = "phone", PATH = "fitnessApp/users/tester1/sessions/";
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

let reads, give, allowed, asked, dayReads, giveDay;
function app(answers = true) {
  reads = []; asked = 0; allowed = true; give = full; dayReads = []; giveDay = () => ({});
  window.FitnessHealth = {
    available: () => true, granted: () => allowed,
    ask: () => { asked++; allowed = answers; setTimeout(() => window.dispatchEvent(new CustomEvent("fitness-health", { detail: { granted: answers } }))); },
    read: (id, from, to) => {
      if (new Date(from).setHours(0, 0, 0, 0) === from) { // целый день, а не тренировка
        dayReads.push(watchData.dayKey(from));
        setTimeout(() => window.dispatchEvent(new CustomEvent("fitness-health", { detail: { id, ok: true, ...giveDay(from, to) } })));
        return;
      }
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

/** Ждёт, пока закончится чтение дней: оно идёт в фоне после тренировок. */
async function idle() { for (let n = -1; n !== reads.length + dayReads.length;) { n = reads.length + dayReads.length; await tick(60); } }
afterEach(idle);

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
  await idle();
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
  await idle();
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

/* ---------- Целый день ---------- */
const HOUR = 60 * MIN, midnight = ago => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - ago); return d.getTime(); };
const win = { from: new Date(2026, 5, 1).getTime(), to: new Date(2026, 5, 2).getTime() };
const row = (hour, len, kcal, app = ZEPP) => ({ app, from: win.from + hour * HOUR, to: win.from + (hour + len) * HOUR, kcal });
const worn = (hours, app = ZEPP) => ({ app, points: Array.from({ length: hours }, (_, i) => [win.from + (23 - i) * HOUR + MIN, 70]).flat() });

test("a day: minute, hourly and daily records give the same movement, whatever the app writes", () => {
  const minutes = Array.from({ length: 600 }, (_, i) => row(8 + i / 60, 1 / 60, 1));
  const hours = Array.from({ length: 10 }, (_, i) => row(8 + i, 1, 60));
  for (const active of [minutes, hours, [row(0, 24, 600)], [...minutes, row(0, 24, 600)], [...minutes, ...hours, row(0, 24, 600)]])
    assert.equal(watch.measureDay({ active, heart: [worn(20)] }, win).a, 600);
  const withWorkout = { sessions: [row(18, 1, 0)], active: [...hours.slice(0, 9), row(18, 1, 400), row(0, 24, 1100)], heart: [worn(20)] };
  assert.equal(watch.measureDay(withWorkout, win).a, 1100, "the daily record already holds the workout");
  assert.deepEqual(watch.measureDay({ total: [row(0, 24, 2400)], heart: [worn(18)] }, win), { t: 2400, m: 1440, h: 18 });
});

test("a day: Zepp writes pieces of movement without rest as total calories", () => {
  // Записи настоящего дня: Zepp показал тренировку 393 ккал, а один отрезок в 46 минут — 19 ккал, втрое меньше покоя.
  const at = text => { const [h, m] = text.split(":").map(Number); return win.from + h * HOUR + m * MIN; };
  const piece = ([from, to, kcal]) => ({ app: ZEPP, from: at(from), to: at(to), kcal });
  const total = [["17:19", "18:05", 19], ["17:10", "17:18", 27], ["16:45", "16:51", 20], ["16:38", "16:44", 7], ["16:29", "16:37", 26], ["16:02", "16:24", 34],
    ["15:53", "15:57", 11], ["15:34", "15:44", 13], ["15:29", "15:33", 13], ["14:47", "15:28", 53], ["11:07", "11:15", 27], ["10:26", "10:35", 6], ["10:20", "10:25", 18],
    ["09:08", "10:15", 393], ["09:00", "09:05", 7], ["08:55", "08:59", 16], ["08:06", "08:12", 6], ["07:59", "08:09", 7]].map(piece);
  const active = [piece(["09:08", "10:15", 393])], sessions = [piece(["09:08", "10:15", 0])];
  const day = watch.measureDay({ sessions, active, total, heart: [worn(20)] }, win);
  assert.deepEqual([day.a, day.t, day.h], [703, undefined, 20]);
  assert.deepEqual(watchData.dayUse(day, 1714), { use: 2686, move: 703 });
  assert.equal(watch.measureDay({ total: [piece(["12:00", "12:20", 60])], heart: [worn(20)] }, win).a, 60, "a lazy day counts too");
  // Тренировка, которую отрезки покрывают не целиком, дописывается из активных калорий и не складывается дважды.
  assert.equal(watch.measureDay({ active, total: [piece(["09:08", "09:18", 60]), piece(["12:00", "12:20", 60])], heart: [worn(20)] }, win).a, 453);
});

test("a day: workouts alone, another app or nothing are not a whole day", () => {
  assert.equal(watch.measureDay({ sessions: [row(18, 1, 0)], active: [row(18, 1, 400)], heart: [worn(20)] }, win), null);
  assert.equal(watch.measureDay({ active: Array.from({ length: 10 }, (_, i) => row(8 + i, 1, 60, PHONE)), heart: [worn(20)] }, win), null);
  for (const empty of [null, {}, { heart: [{}], active: null }]) assert.equal(watch.measureDay(empty, win), null);
});

test("a day: use is rest, movement and digestion; a 'total' below rest is movement", () => {
  const use = (day, rest = 1700) => watchData.dayUse(day, rest);
  assert.deepEqual(use({ a: 600 }), { use: 2556, move: 600 });
  assert.deepEqual(use({ t: 2300, m: 1440 }), { use: 2556, move: 600 });
  assert.deepEqual(use({ t: 600, m: 1440 }), { use: 2556, move: 600 });
  assert.deepEqual([use({ a: 600 }, 0), use({ t: 2300, m: 1440 }, 0)], [{ use: 0, move: 600 }, { use: 0, move: 0 }]);
});

test("days are saved, recent ones are read again, old ones once; the average skips today and days without the watch", async () => {
  setSessions();
  remote.set("fitnessApp/users/tester1/meta/watchDays", null);
  const pulse = (from, hours) => [{ app: ZEPP, points: Array.from({ length: hours }, (_, i) => [from + i * HOUR + MIN, 70]).flat() }];
  let kcal = 500;
  giveDay = (from, to) => from === midnight(4) ? { active: [{ app: ZEPP, from, to, kcal: 90 }], heart: pulse(from, 3) } : from >= midnight(10) ? { active: [{ app: ZEPP, from, to, kcal }], heart: pulse(from, 20) } : {};
  await watch.turnWatchOn();
  const days = () => remote.get("fitnessApp/users/tester1/meta/watchDays")?.days;
  await until(days);
  await idle();
  const yesterday = watchData.dayKey(midnight(1));
  assert.deepEqual(days()[yesterday], { a: 500, m: 1440, h: 20 });
  assert.ok(dayReads.length >= 28);
  store.state.food = [{ id: "foodGoals", sex: "m", height: 178, born: new Date().getFullYear() - 28 }];
  store.state.bodyweightLog = [{ t: Date.now(), weight: 73 }];
  assert.deepEqual(watch.spentPerDay(0), { count: 9, use: 2453, move: 500 }); // (1707,5 + 500) / 0,9
  assert.equal(watch.spentPerDay(midnight(3)).count, 3);

  dayReads = []; kcal = 700;
  await watch.syncWatch({ now: true });
  assert.ok(dayReads.length <= 4 && dayReads.includes(yesterday), dayReads.join());
  assert.equal(days()[yesterday].a, 700);
  assert.equal(days()[watchData.dayKey(midnight(8))].a, 500);
  const count = writes.length;
  await watch.syncWatch({ now: true });
  assert.equal(writes.length, count, "the same days are not written again");

  // v98 посчитала дни Zepp неверно: её список прочитанных дней не действует, всё читается заново.
  const key = Object.keys(localStorage).find(k => /watch$/.test(k) && localStorage.getItem(k).includes("readDays"));
  const { readDays, ...was } = JSON.parse(localStorage.getItem(key));
  localStorage.setItem(key, JSON.stringify({ ...was, days: readDays }));
  dayReads = [];
  await watch.syncWatch({ now: true });
  assert.ok(dayReads.length >= 28, dayReads.length + " days");
  store.state.food = []; store.state.bodyweightLog = [];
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
