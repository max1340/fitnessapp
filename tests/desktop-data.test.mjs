// Desktop fixes: boots the real js/desktopApp.js in jsdom and feeds it "server" snapshots.
import "fake-indexeddb/auto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { JSDOM } from "jsdom";

const body = readFileSync("desktop.html", "utf8").match(/<body[^>]*>([\s\S]*)<\/body>/)[1].replace(/<script[\s\S]*?<\/script>/g, "");
const { window } = new JSDOM(body, { url: "https://test.invalid/desktop.html", pretendToBeVisual: true });
for (const k of ["window","document","location","history","localStorage","Node","HTMLElement","Event","MouseEvent","requestAnimationFrame","AbortController","CustomEvent"])
  globalThis[k] = window[k];
window.matchMedia = () => ({ matches: false, addEventListener() {} });
globalThis.matchMedia = window.matchMedia;
window.confirm = () => true;
window.HTMLElement.prototype.scrollIntoView = () => {};
localStorage.setItem("fitness:device:prefs", JSON.stringify({ lang: "ru", theme: "light" }));

const downloads = [];
const blobs = new Map();
URL.createObjectURL = blob => { const u = "blob:" + (blobs.size + 1); blobs.set(u, blob); return u; };
URL.revokeObjectURL = () => {};
window.HTMLAnchorElement.prototype.click = function () { downloads.push({ name: this.download, blob: blobs.get(this.href) }); };

const stub = readFileSync("tests/firebase.stub.js", "utf8").replace("onValue = () => () => {}",
  "onValue = (path,cb) => { (globalThis.feeds ||= {})[path.split('/').pop()] = cb; return () => {}; }") +
  "export const waitForInitialAuth = async () => ({uid:'tester1',displayName:'Test',email:'test@example.org'}), onAuthChange = () => () => {};";
registerHooks({ resolve(spec, ctx, next) {
  if (spec.endsWith("/auth.js") || spec.startsWith("https://www.gstatic.com/"))
    return { shortCircuit: true, url: "data:text/javascript," + encodeURIComponent(stub) };
  return next(spec, ctx);
} });

const tick = (ms = 0) => new Promise(r => setTimeout(r, ms));
async function until(condition, label = "") {
  for (let i = 0; i < 200 && !condition(); i++) await tick(5);
  assert.ok(condition(), label);
}

const DAY = 86400000;
const EXERCISES = {
  bench: { id: "bench", name: "Жим штанги", muscleGroup: "Грудь", unit: "kg" },
  row: { id: "row", name: "Тяга штанги", muscleGroup: "Спина", unit: "kg" },
  ohp: { id: "ohp", name: "Жим сидя", muscleGroup: "Дельты", unit: "kg" },
  side: { id: "side", name: "Махи", muscleGroup: "Средняя дельта", unit: "kg" },
  rear: { id: "rear", name: "Обратная бабочка", muscleGroup: "Задняя дельта", unit: "kg" },
  tril: { id: "tril", name: "Из-за головы", muscleGroup: "Трицепс (Long)", unit: "kg" },
  trilat: { id: "trilat", name: "Канат", muscleGroup: "Трицепс (Lateral)", unit: "kg" },
  neck: { id: "neck", name: "Шейный мост", muscleGroup: "Шея", unit: "kg" },
  pull: { id: "pull", name: "Подтягивания", muscleGroup: "Спина", unit: "kg", isBodyweight: true }
};
const item = (exerciseId, sets = 3) => ({ exerciseId, sets, targetReps: "8-10", restSec: 90, note: "" });
const program = (items, name = "Верх") => ({ id: "p1", name, archived: false, items });
function session(id, startedAt, weight = 50, extra = {}) {
  return { id, programId: "p1", programName: "Сохранённое имя", status: "done", startedAt,
    finishedAt: startedAt + 3600000, durationMin: 60,
    entries: [{ exerciseId: "bench", exerciseName: "Жим штанги", unit: "kg", sets: [{ done: true, reps: 5, weight }] }], ...extra };
}

const server = {
  exercises: structuredClone(EXERCISES),
  programs: { p1: program([item("bench"), item("row")]) },
  sessions: { s1: session("s1", Date.now() - DAY) },
  meta: { settings: { id: "settings", lang: "ru", theme: "light" } }
};
const feed = (name, value) => {
  if (value !== undefined) server[name] = value;
  globalThis.feeds[name]({ val: () => structuredClone(server[name]) });
};

// The app's live-strip interval must not keep the test process alive.
const realInterval = globalThis.setInterval;
globalThis.setInterval = (...args) => realInterval(...args).unref();
await import("../js/desktopApp.js");
const store = await import("../js/store.js");
await until(() => globalThis.feeds?.meta && globalThis.feeds?.sessions, "subscribed");
for (const name of ["exercises", "programs", "sessions", "meta"]) feed(name);
await until(() => document.querySelector("#v-programs"), "first render");

const $ = sel => document.querySelector(sel);
const $$ = sel => [...document.querySelectorAll(sel)];
const sheets = () => $$("#sheets > .sheet-wrap:not(.closing)");
const closeSheets = async () => { document.getElementById("sheets").replaceChildren(); await tick(); };
async function nav(id) {
  location.hash = "#/" + id;
  await until(() => $("#v-" + id), "route " + id);
}
const click = el => { assert.ok(el, "element to click"); el.click(); };
const byText = (sel, text) => $$(sel).find(el => el.textContent.includes(text));
const type = (el, value) => { el.value = value; el.dispatchEvent(new window.Event("input", { bubbles: true })); };
const exRows = () => $$("#v-programs .exRow");
const banner = () => $(".staleBar");
async function resetProgram(items = [item("bench"), item("row")], name = "Верх") {
  await nav("settings");
  feed("programs", { p1: program(items, name) });
  await nav("programs");
}

/* ---------- 1. server data arriving later is drawn ---------- */
test("history redraws when data arrives, keeping selection and scroll", async () => {
  await nav("history");
  assert.equal($$(".hRow").length, 1);
  const view = $("#desktop-view-container");
  view.scrollTop = 40;
  click($(".hRow"));
  feed("sessions", { s1: server.sessions.s1, s2: session("s2", Date.now() - 1000, 60) });
  await until(() => $$(".hRow").length === 2, "new workout drawn");
  assert.equal(view.scrollTop, 40);
  assert.ok($$(".hRow")[1].classList.contains("sel"), "selection kept");
});

test("no redraw when nothing relevant changed", async () => {
  await nav("history");
  const node = $("#v-history");
  feed("sessions");
  feed("meta");
  feed("sessions", { ...server.sessions, live: session("live", Date.now(), 10, { status: "active" }) });
  await tick(10);
  assert.equal($("#v-history"), node);
  feed("sessions", { s1: server.sessions.s1, s2: server.sessions.s2 });
});

test("exercise search text and focus survive new data", async () => {
  await nav("exercises");
  const search = $(".searchIn");
  search.focus();
  type(search, "Жим ");
  feed("exercises", { ...server.exercises, fresh: { id: "fresh", name: "Жим новый", muscleGroup: "Грудь", unit: "kg" } });
  await until(() => byText("#v-exercises .pCard", "Жим новый"), "new exercise listed");
  assert.equal($(".searchIn"), search);
  assert.equal(search.value, "Жим ");
  assert.equal(document.activeElement, search);
  type(search, "");
});

test("half-typed body weight and an open drawer survive new data", async () => {
  await nav("settings");
  const input = $("#sec-body input");
  input.focus();
  type(input, "81.");
  input.value = "81";
  click($("#rail-sync"));
  assert.equal(sheets().length, 1);
  feed("meta", { settings: { id: "settings", lang: "ru", theme: "light", restSec: 120 } });
  await until(() => $("#sec-workout .stepD b").textContent === "2:00", "rest redrawn");
  assert.equal($("#sec-body input").value, "81");
  assert.equal(document.activeElement, $("#sec-body input"));
  assert.equal(sheets().length, 1);
  await closeSheets();
});

/* ---------- 2. stale editors never overwrite newer data ---------- */
test("untouched program editor takes the newer version, keeping expanded rows", async () => {
  await resetProgram();
  click($("#v-programs .exHead"));
  feed("programs", { p1: program([item("bench"), item("row"), item("ohp"), item("side")]) });
  await until(() => exRows().length === 4, "4 exercises");
  assert.ok(exRows()[0].classList.contains("open"));
  assert.equal(banner(), null);
  click($(".edFoot .btnP"));
  assert.equal(store.getProgram("p1").items.length, 4);
});

test("edited program editor warns, blocks Save and can load the new version", async () => {
  await resetProgram();
  click($("#v-programs .exHead"));
  const note = $("#v-programs .noteIn");
  note.focus();
  type(note, "пауза");
  feed("programs", { p1: program([item("bench"), item("row"), item("ohp"), item("side")]) });
  await until(banner, "conflict shown");
  assert.equal(exRows().length, 2);
  assert.equal($("#v-programs .noteIn").value, "пауза");
  click($(".edFoot .btnP"));
  assert.equal(store.getProgram("p1").items.length, 4, "newer data not overwritten");
  click(banner().querySelector('[data-act="load"]'));
  assert.equal(exRows().length, 4);
  assert.equal(banner(), null);
});

test("edited program editor can keep its own version on request", async () => {
  await resetProgram();
  click($("#v-programs .exHead"));
  type($("#v-programs .noteIn"), "моё");
  feed("programs", { p1: program([item("bench"), item("row"), item("ohp")]) });
  await until(banner, "conflict shown");
  click(banner().querySelector('[data-act="keep"]'));
  assert.equal(banner(), null);
  click($(".edFoot .btnP"));
  assert.equal(store.getProgram("p1").items.length, 2);
  assert.equal(store.getProgram("p1").items[0].note, "моё");
  assert.equal(banner(), null, "own save is not a conflict");
});

test("Save checks for a newer version even without a redraw", async () => {
  await resetProgram();
  click($("#v-programs .exHead"));
  type($("#v-programs .noteIn"), "x");
  store.state.programs = [program([item("bench"), item("row"), item("ohp")])];
  click($(".edFoot .btnP"));
  assert.equal(store.getProgram("p1").items.length, 3);
  assert.ok(banner());
});

test("program deleted elsewhere", async () => {
  await resetProgram();
  feed("programs", { p2: { ...program([item("bench")], "Другая"), id: "p2" } });
  await until(() => $("#v-programs .edHead h2").textContent === "Другая", "switched to remaining");
  await nav("settings");
  feed("programs", { p1: program([item("bench")]) });
  await nav("programs");
  click(byText(".pCard", "Верх"));
  click($("#v-programs .exHead"));
  type($("#v-programs .noteIn"), "несохранённое");
  feed("programs", {});
  await until(banner, "deletion shown");
  click($(".edFoot .btnP"));
  assert.equal(store.getProgram("p1"), undefined, "not silently recreated");
  click(banner().querySelector('[data-act="keep"]'));
  click($(".edFoot .btnP"));
  assert.equal(store.getProgram("p1").items[0].note, "несохранённое");
});

test("add to program uses the latest program", async () => {
  await resetProgram();
  await nav("exercises");
  click(byText("#v-exercises .btnP", "Добавить в программу"));
  feed("programs", { p1: program([item("bench"), item("row"), item("ohp")]) });
  click(byText("#sheets .btn.block", "Верх"));
  assert.equal(store.getProgram("p1").items.length, 4);
  await closeSheets();
});

async function openWorkoutDrawer() {
  await nav("settings");
  feed("sessions", { s1: session("s1", Date.now() - DAY) });
  await nav("history");
  click($('#v-history button[title="Редактировать тренировку"]'));
  return sheets().at(-1);
}

test("untouched workout drawer follows the newer version", async () => {
  const drawer = await openWorkoutDrawer();
  feed("sessions", { s1: session("s1", server.sessions.s1.startedAt, 50, { note: "с телефона", durationMin: 45 }) });
  await until(() => drawer.querySelector("textarea").value === "с телефона", "refreshed");
  assert.equal(drawer.querySelector('input[type="number"]').value, "45");
  assert.equal(drawer.querySelector(".staleBar"), null);
  await closeSheets();
});

test("edited workout drawer asks before overwriting", async () => {
  const drawer = await openWorkoutDrawer();
  globalThis.remote = new Map();
  type(drawer.querySelector("textarea"), "моя заметка");
  feed("sessions", { s1: session("s1", server.sessions.s1.startedAt, 70, { note: "с телефона" }) });
  globalThis.remote.set("fitnessApp/users/tester1/sessions/s1", structuredClone(server.sessions.s1));
  await until(() => drawer.querySelector(".staleBar"), "conflict shown");
  assert.equal(drawer.querySelector("textarea").value, "моя заметка");
  const count = globalThis.writes.length;
  click(drawer.querySelector(".btnP.stretch"));
  await tick(20);
  assert.equal(globalThis.writes.length, count, "no write while unresolved");
  click(drawer.querySelector('[data-act="keep"]'));
  click(drawer.querySelector(".btnP.stretch"));
  await until(() => store.getSession("s1").note === "моя заметка", "saved own note");
  assert.equal(store.getSession("s1").entries[0].sets[0].weight, 70, "sets from the newer version kept");
  await closeSheets();
});

async function openExerciseDrawer() {
  await nav("settings");
  feed("exercises", structuredClone(EXERCISES));
  await nav("exercises");
  click(byText(".gCard", "Грудь"));
  click(byText("#v-exercises .btnGhost", "Редактировать"));
  return sheets().at(-1);
}
const nameInput = drawer => drawer.querySelector("input.ex-form-input");

test("untouched exercise form follows the newer version", async () => {
  await openExerciseDrawer();
  feed("exercises", { ...structuredClone(EXERCISES), bench: { ...EXERCISES.bench, name: "Жим с телефона" } });
  await until(() => sheets().length === 1 && nameInput(sheets()[0]).value === "Жим с телефона", "reopened with new data");
  await closeSheets();
});

test("edited exercise form asks before overwriting", async () => {
  const drawer = await openExerciseDrawer();
  type(nameInput(drawer), "Моё название");
  feed("exercises", { ...structuredClone(EXERCISES), bench: { ...EXERCISES.bench, name: "Жим с телефона" } });
  await until(() => drawer.querySelector(".staleBar"), "conflict shown");
  drawer.querySelector('button[type="submit"]').click();
  assert.equal(store.getExercise("bench").name, "Жим с телефона");
  click(drawer.querySelector('[data-act="load"]'));
  await until(() => sheets().length === 1 && nameInput(sheets()[0]).value === "Жим с телефона", "loaded new");
  type(nameInput(sheets()[0]), "Моё 2");
  feed("exercises", { ...structuredClone(EXERCISES), bench: { ...EXERCISES.bench, name: "Опять другое" } });
  await until(() => sheets()[0].querySelector(".staleBar"), "conflict again");
  click(sheets()[0].querySelector('[data-act="keep"]'));
  sheets()[0].querySelector('button[type="submit"]').click();
  assert.equal(store.getExercise("bench").name, "Моё 2");
  await closeSheets();
});

/* ---------- 3, 4, 8. history ---------- */
test("CSV export uses saved program and exercise names", async () => {
  await nav("settings");
  feed("exercises", structuredClone(EXERCISES));
  feed("sessions", { s1: session("s1", new Date(2025, 11, 10, 12).getTime()), s2: session("s2", new Date(2026, 11, 9, 12).getTime()) });
  await nav("history");
  downloads.length = 0;
  click(byText("#v-history .quiet", "CSV"));
  assert.equal(downloads.length, 1);
  const text = await downloads[0].blob.text();
  assert.match(text, /Сохранённое имя/);
  assert.match(text, /Жим штанги/);
  assert.doesNotMatch(text, /Workout|Exercise/);
  assert.equal(text.trim().split("\r\n").length, 3, "header plus every finished workout");
});

test("month filter separates years and list shows the saved program name", async () => {
  await nav("history");
  const chips = () => $$("#v-history .chip").map(c => c.textContent);
  assert.deepEqual(chips().slice(1), ["дек 2026", "дек 2025"]);
  click(byText("#v-history .chip", "дек 2025"));
  assert.equal($$(".hRow").length, 1);
  assert.match($(".hRow").textContent, /Сохранённое имя/);
  click(byText("#v-history .chip", "Все"));
  feed("sessions", { s1: server.sessions.s1 });
  await until(() => $$(".hRow").length === 1);
  assert.deepEqual(chips().slice(1), ["дек"]);
});

/* ---------- 5. balance ---------- */
async function balance(items) {
  await resetProgram(items);
  click($('[data-t="bal"]'));
  const text = $$("#v-programs .find").map(el => [el.classList.contains("warn") ? "warn" : "ok", el.textContent]);
  click($('[data-t="ex"]'));
  return text.filter(([, s]) => /жим|тяг|push|pull|верх/i.test(s));
}

test("balance: 12 pull to 1 push is not balanced", async () => {
  const [[kind, text]] = await balance([item("row", 12), item("bench", 1)]);
  assert.equal(kind, "warn");
  assert.match(text, /тяг/i);
  assert.match(text, /12 : 1/);
});

test("balance: delts, middle delts and triceps variants are pushing, rear delts pulling", async () => {
  const [[kind, text]] = await balance([item("ohp", 4), item("side", 4), item("tril", 4), item("trilat", 4), item("rear", 1)]);
  assert.equal(kind, "warn");
  assert.match(text, /жим/i);
  assert.match(text, /1 : 16/);
});

test("balance: close volumes are balanced", async () => {
  const [[kind, text]] = await balance([item("row", 6), item("trilat", 5)]);
  assert.equal(kind, "ok");
  assert.match(text, /6 : 5/);
});

/* ---------- 6. exercise library groups ---------- */
const groupCards = () => Object.fromEntries($$(".gCard").map(c => [c.querySelector("b").textContent, parseInt(c.querySelector("span").textContent, 10)]));

test("muscle cards count Russian groups and keep custom ones", async () => {
  await nav("settings");
  feed("exercises", structuredClone(EXERCISES));
  await nav("exercises");
  const cards = groupCards();
  assert.equal(cards["Плечи"], 3);
  assert.equal(cards["Трицепс"], 2);
  assert.equal(cards["Спина"], 2);
  assert.equal(cards["Шея"], 1);
  assert.equal(cards["Все"], Object.keys(EXERCISES).length);
});

test("muscle cards count exercises in English", async () => {
  await nav("settings");
  store.updateSettings({ lang: "en" });
  try {
    await nav("exercises");
    const cards = groupCards();
    assert.deepEqual([cards.Chest, cards.Back, cards.Shoulders, cards.Triceps, cards["Шея"]], [1, 2, 3, 2, 1]);
  } finally {
    await nav("settings");
    store.updateSettings({ lang: "ru" });
  }
});

/* ---------- 7, 8. progress ---------- */
test("progress: all-time caption, PR KPI follows the period with a real sparkline", async () => {
  await nav("settings");
  feed("sessions", { old: session("old", Date.now() - 100 * DAY, 100), recent: session("recent", Date.now() - DAY, 50) });
  await nav("progress");
  const kpi = i => $$("#v-progress .kpi")[i];
  click(byText("#v-progress .seg button", "30"));
  assert.equal(kpi(3).querySelector(".val").textContent, "0");
  assert.equal(kpi(3).querySelector("polyline")?.getAttribute("points").split(" ").map(p => p.split(",")[1]).every((y, _, a) => y === a[0]), true,
    "no records in the last six weeks: flat line");
  click(byText("#v-progress .seg button", "время"));
  assert.equal(kpi(3).querySelector(".val").textContent, "1");
  assert.match(kpi(0).querySelector(".foot").textContent, /за всё время: 2/);
  assert.doesNotMatch($("#v-progress").textContent, /all дн/);
});

test("exercise charts include bodyweight for pull-ups", async () => {
  const pullups = { ...session("bw", Date.now() - DAY), bodyweightKg: 80,
    entries: [{ exerciseId: "pull", exerciseName: "Подтягивания", unit: "kg", isBodyweight: true, sets: [{ done: true, reps: 10, weight: 0 }] }] };
  await nav("settings");
  feed("sessions", { bw: pullups });
  await nav("progress");
  assert.match($(".ex-progress-chart-wrap").textContent, /объём: 800 кг/);
  await nav("exercises");
  click(byText(".gCard", "Спина"));
  click(byText("#v-exercises .pCard", "Подтягивания"));
  assert.match($(".ex-detail-chart-wrap").textContent, /e1RM: 106[.,]7/);
  assert.doesNotMatch($("#v-exercises .card").textContent, /0 кг × 0/);
});

// Смена раздела откладывает сверку истории в ui.js: даём ей закончиться, иначе она обратится к закрытому окну.
test.after(async () => { await tick(50); window.close(); });
