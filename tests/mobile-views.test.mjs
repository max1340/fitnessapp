import "fake-indexeddb/auto";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { JSDOM } from "jsdom";

const { window } = new JSDOM('<div id="view"></div><div id="sheets"></div><div id="toast"></div>', { url: "https://test.invalid", pretendToBeVisual: true });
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

const i18n = await import("../js/i18n.js");
const store = await import("../js/store.js");
const db = await import("../js/db.js");
const programs = await import("../js/views/programs.js");
const history = await import("../js/views/history.js");
db.setSpaceUser("tester1");
i18n.setLang("ru");
store.state.user = { uid: "tester1" };

const $ = (s, root = document) => root.querySelector(s);
const $$ = (s, root = document) => [...root.querySelectorAll(s)];
function fire(el, type, value) {
  if (value !== undefined) el.value = value;
  el.dispatchEvent(new window.Event(type, { bubbles: true }));
}
const byText = (sel, text) => $$(sel).find(el => el.textContent.trim() === text);

test("every literal t() key exists in Russian and English", () => {
  const files = readdirSync("js", { recursive: true }).filter(f => f.endsWith(".js"));
  const missing = new Set();
  for (const f of files) {
    for (const m of readFileSync("js/" + f, "utf8").matchAll(/\bt\(\s*(["'`])([\w.-]+)\1/g)) {
      const key = m[2];
      if (key.endsWith(".")) continue; // префикс (bodyMap.zone.), а не ключ
      for (const lang of ["ru", "en"]) if (!i18n.hasTranslation(key, lang)) missing.add(`${lang}:${key}`);
    }
  }
  assert.deepEqual([...missing], []);
});

/* ---------- Редактор программы ---------- */
const ex = (id, name, muscleGroup = "Грудь") => ({ id, name, muscleGroup, unit: "kg", defaultSets: 3, defaultRestSec: 120 });
function openEditor(items) {
  document.getElementById("sheets").textContent = "";
  store.state.exercises = [ex("a", "Жим"), ex("b", "Тяга", "Спина"), ex("c", "Присед", "Ноги")];
  const program = { id: "p1", name: "Тест", archived: false, items };
  store.state.programs = [program];
  programs.openProgramEditor(program);
  return program;
}
const item = (exerciseId, targetReps, sets = 4) => ({ exerciseId, sets, targetReps, restSec: 120, note: "" });
const summaries = () => $$(".builder-ex-summary").map(e => e.textContent);
const cards = () => $$(".builder-ex-item");
const preset = (card, label) => $$(".builder-reps-chip", card).find(b => b.textContent === label);
const repsInputs = card => $$(".builder-reps-input", card);
const save = () => $(".builder-btn-save").click();
const saved = () => store.state.programs.find(p => p.id === "p1").items.map(i => i.targetReps);
const isDirty = () => !!$(".builder-status-dot.dirty");

test("program editor shows the target in the collapsed row and keeps existing values on save", () => {
  openEditor([item("a", "8-10"), item("b", "6-10", 3), item("c", "")]);
  assert.deepEqual(summaries(), ["4 × 8-10", "3 × 6-10", "4 × 8-10"]);
  const [first, second] = cards();
  assert.equal(preset(first, "8-10").getAttribute("aria-pressed"), "true");
  assert.deepEqual($$(".builder-reps-chip.active", second).map(b => b.textContent), [i18n.t("builder.repsOwn")]);
  assert.deepEqual(repsInputs(second).map(i => i.value), ["6", "10"]);
  assert.equal(isDirty(), false);
  save();
  assert.deepEqual(saved(), ["8-10", "6-10", ""]);
});

test("preset and custom target reps mark the program dirty and are saved", () => {
  openEditor([item("a", "8-10"), item("b", "10-12")]);
  preset(cards()[0], "8-10").click();
  assert.equal(isDirty(), false, "tapping the current value changes nothing");
  preset(cards()[0], "3-5").click();
  assert.equal(isDirty(), true);
  assert.equal(summaries()[0], "4 × 3-5");
  const [from, to] = repsInputs(cards()[1]);
  fire(from, "input", "12");
  fire(to, "input", "7");
  fire(to, "change");
  assert.deepEqual([from.value, to.value], ["7", "12"], "reversed bounds are swapped");
  assert.equal(summaries()[1], "4 × 7-12");
  fire(to, "input", "");
  assert.equal(summaries()[1], "4 × 7");
  fire(to, "input", "9");
  save();
  assert.deepEqual(saved(), ["3-5", "7-9"]);
});

test("closing after a target change asks about unsaved changes", async () => {
  openEditor([item("a", "8-10")]);
  preset(cards()[0], "15-20").click();
  $(".page-sheet .sheet-head .btn.icon:last-child").click();
  await new Promise(r => setTimeout(r, 0));
  assert.equal($$(".sheet-wrap:not(.closing)").length, 2);
  byText("button", i18n.t("builder.unsavedDiscard")).click();
});

test("duplicate and undo after delete keep the target, also after reordering", () => {
  openEditor([item("a", "6-10"), item("b", "15-20")]);
  byText(".builder-ex-item:first-child button", i18n.t("builder.copy")).click();
  assert.deepEqual(summaries(), ["4 × 6-10", "4 × 6-10", "4 × 15-20"]);
  byText(".builder-ex-item:last-child button", i18n.t("builder.removeEx")).click();
  assert.equal(summaries().length, 2);
  const undo = $("#toast .toast-btn");
  assert.equal(undo.textContent, "Отменить");
  undo.click();
  save();
  assert.deepEqual(saved(), ["6-10", "6-10", "15-20"]);
});

test("a new exercise gets the default target from either add button", () => {
  openEditor([]);
  byText("button", i18n.t("builder.emptyAdd")).click();
  const row = $$(".sheet-wrap:not(.closing) button").find(b => b.textContent.includes("Жим"));
  row.click();
  assert.equal(summaries()[0], "3 × 8-10");
});

/* ---------- История ---------- */
const at = (y, m, d) => new Date(y, m - 1, d, 18, 0).getTime();
let seq = 0;
function session(ts, programName, names, extra = {}) {
  return {
    id: "s" + seq++, status: "done", programId: programName, programName, startedAt: ts, durationMin: 60,
    entries: names.map(n => ({ exerciseId: n, exerciseName: n, unit: "kg", sets: [{ weight: 50, reps: 8, done: true }] })),
    ...extra
  };
}
function mountHistory(sessions, uid = "u" + seq) {
  const view = document.getElementById("view");
  view.textContent = "";
  document.getElementById("sheets").textContent = "";
  store.state.user = { uid };
  store.state.exercises = [];
  store.state.programs = [];
  store.state.sessions = sessions;
  return { view, api: history.mount(view) };
}
const listRows = () => $$("#view .hist-list .hist-row");
const dayRows = () => $$("#view .hist-day .hist-row");
const rows = () => [...dayRows(), ...listRows()];
const dayName = () => $("#view .hist-day-title")?.textContent;
const calDay = key => $(`#view .cal-day[data-day="${key}"]`);
const calTitle = () => $("#view .cal-head h3").textContent;
const heads = () => $$("#view .hist-month").map(e => e.textContent);
const search = q => fire($("#view .hist-search"), "input", q);
const select = (cls, value) => fire($("#view " + cls), "change", value);
const sample = () => [
  session(at(2026, 12, 20), "Push", ["Жим лёжа"]),
  session(at(2026, 12, 3), "Pull", ["Тяга"]),
  session(at(2026, 3, 10), "Push", ["Жим лёжа"]),
  session(at(2025, 12, 5), "Ноги", ["Присед"])
];

test("month headings keep years apart and count workouts", () => {
  mountHistory(sample());
  assert.match(dayName(), /^20 декабря/, "the last workout is open under the calendar");
  assert.deepEqual(heads(), ["Раньше1 тренировка", "Март 20261 тренировка", "Декабрь 20251 тренировка"]);
  assert.equal(rows().length, 4);
  select(".hist-period", "y:2026");
  assert.deepEqual(heads(), ["Декабрь 20262 тренировки", "Март 20261 тренировка"], "a search lists every match by month");
});

test("search covers program and exercise names, ignores case and ё", () => {
  const sessions = sample();
  sessions.push(session(at(2025, 1, 1), "Свободная тренировка", ["my-ex"]));
  const { api } = mountHistory(sessions);
  store.state.exercises = [ex("my-ex", "Мой Тренажёр Ёлка")];
  api.update();
  for (const [q, n] of [["ЖИМ ЛЕЖА", 2], ["лёжа", 2], ["pull", 1], ["тренажер елка", 1], ["ноги", 1], ["  ", 5]]) {
    search(q);
    assert.equal(rows().length, n, q);
  }
});

test("program and period filters combine; the empty state resets them", () => {
  mountHistory(sample());
  select(".hist-program", "Push");
  assert.equal(rows().length, 2);
  select(".hist-period", "m:2026-12");
  assert.equal(rows().length, 1);
  select(".hist-period", "y:2025");
  assert.equal(rows().length, 0);
  assert.ok($("#view .hist-empty").textContent.includes(i18n.t("history.noMatches")));
  search("жим");
  $("#view .hist-empty button").click();
  assert.equal(rows().length, 4);
  assert.deepEqual(["search", "program", "period"].map(c => $("#view .hist-" + c).value), ["", "", ""]);
});

test("long histories render in portions; state survives sync and remount", () => {
  const many = Array.from({ length: 300 }, (_, i) => session(at(2026, 12, 20) - i * 864e5, i % 2 ? "Push" : "Pull", ["Жим"]));
  const { view, api } = mountHistory(many, "portions");
  assert.deepEqual([dayRows().length, listRows().length], [1, 30]);
  $("#view .hist-more").click();
  assert.equal(listRows().length, 60);
  const input = $("#view .hist-search");
  input.focus();
  api.update();
  assert.equal(listRows().length, 60);
  assert.equal($("#view .hist-search"), input, "sync must not replace the search field");
  assert.equal(document.activeElement, input);
  search("pull");
  select(".hist-program", "Pull");
  assert.equal(rows().length, 30);
  view.textContent = "";
  history.mount(view);
  assert.equal($("#view .hist-search").value, "pull");
  assert.equal($("#view .hist-program").value, "Pull");
  store.state.user = { uid: "someone-else" };
  view.textContent = "";
  history.mount(view);
  assert.equal($("#view .hist-search").value, "");
});

test("the month calendar fades non-matching days and keeps the tapped day across sync", () => {
  const { api } = mountHistory([...sample(), session(at(2026, 12, 3), "Ноги", ["Присед"])]);
  assert.equal(calTitle(), "Декабрь 2026");
  assert.equal($$("#view .cal-day.has").length, 2);
  assert.equal($$("#view .cal-day.off").length, 0);
  search("жим");
  assert.deepEqual($$("#view .cal-day.off").map(e => e.dataset.day), ["2026-12-03"]);
  assert.equal(dayRows().length, 0, "while searching, only the matches are listed");
  calDay("2026-12-03").click();
  assert.equal(dayRows().length, 2, "tapping a day still lists all its workouts");
  api.update();
  assert.equal(dayRows().length, 2);
  assert.ok(calDay("2026-12-03").classList.contains("sel"));
  search("");
  assert.match(dayName(), /^20 декабря/, "clearing the search opens the last workout again");
});

test("the calendar pages through months and lists what came before the tapped day", () => {
  mountHistory(sample());
  const prev = () => $("#view .cal-prev");
  while (!prev().disabled) prev().click();
  assert.equal(calTitle(), "Декабрь 2025", "back to the first workout and no further");
  assert.match(dayName(), /^20 декабря/, "paging alone does not change the selected day");
  $("#view .cal-next").click();
  assert.equal(calTitle(), "Январь 2026");
  calDay("2026-01-15").click();
  assert.match(dayName(), /^15 января/);
  assert.equal($("#view .hist-day .pg-empty").textContent, i18n.t("history.noneThatDay"));
  assert.deepEqual(heads(), ["Декабрь 20251 тренировка"]);
});

test("the history editor shows live totals and saves the edited duration", () => {
  mountHistory(sample());
  $("#view .hist-open").click();
  const totals = () => $$("#sheets .pg-tri strong").map(e => e.textContent);
  assert.deepEqual(totals(), ["60", "1", "400"]);
  fire($('#sheets input[inputmode="numeric"]'), "input", "45");
  assert.equal(totals()[0], "45");
  $("#sheets .done-btn").click();
  assert.deepEqual(totals(), ["45", "0", "0"], "unmarked sets leave the totals");
});
