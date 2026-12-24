// Расчёты «Итогов года»: только записанные тренировки, без встроенного каталога.
import { test } from "node:test";
import assert from "node:assert/strict";
import { computeRecap, availableRecapYears, recapSeason, comparisonFor, pickTitle } from "../js/recap.js";
import { setLang } from "../js/i18n.js";

setLang("ru"); // иначе язык берётся из системы, и на английской машине группы мышц переводятся

const at = (y, m, d, h = 19) => new Date(y, m - 1, d, h, 0).getTime();
const set = (weight, reps, extra = {}) => ({ weight, reps, done: true, isWarmup: false, ...extra });
const entry = (exerciseId, exerciseName, sets, extra = {}) => ({ exerciseId, exerciseName, unit: "kg", isBodyweight: false, sets, ...extra });
let n = 0;
const session = (startedAt, entries, extra = {}) => ({ id: "s" + n++, status: "done", startedAt, durationMin: 60, bodyweightKg: 80, entries, ...extra });
const state = (sessions, extra = {}) => ({ sessions, exercises: [], bodyweightLog: [], ...extra });
const simple = (when, name = "Моё упражнение", id = "c1", w = 50) => session(when, [entry(id, name, [set(w, 10)])]);

test("пустой год и меньше трёх тренировок — итогов нет", () => {
  assert.equal(computeRecap(state([]), 2026), null);
  const two = [simple(at(2026, 1, 5)), simple(at(2026, 1, 7))];
  const uncounted = session(at(2026, 1, 9), [entry("c1", "x", [set(50, 10, { done: false }), set(20, 10, { isWarmup: true })])]);
  const active = session(at(2026, 1, 10), [entry("c1", "x", [set(50, 10)])], { status: "active" });
  assert.equal(computeRecap(state([...two, uncounted, active]), 2026), null);
  assert.deepEqual(availableRecapYears(state([...two, uncounted])), []);
});

test("доступные годы: по убыванию, с тремя засчитанными тренировками", () => {
  const s = [1, 2, 3].flatMap(d => [simple(at(2024, 3, d)), simple(at(2026, 3, d))]).concat(simple(at(2025, 1, 1)));
  assert.deepEqual(availableRecapYears(state(s)), [2026, 2024]);
});

test("только свои упражнения: склейка по id и по имени без учёта регистра, имя — последнее", () => {
  const s = [
    simple(at(2026, 1, 5), "Жим дяди Васи", "old"),
    simple(at(2026, 2, 5), "  жим ДЯДИ васи ", "new"),
    simple(at(2026, 3, 5), "Жим Василия", "new"),
    simple(at(2026, 4, 5), "Другое движение", "z")
  ];
  const r = computeRecap(state(s), 2026); // библиотека пуста: все упражнения «удалены»
  assert.equal(r.total, 4);
  assert.equal(r.main.name, "Жим Василия");
  assert.equal(r.main.count, 3);
  assert.equal(r.muscles, null);
  assert.equal(r.months[0], 1);
});

test("главное упражнение: ничья решается подходами, при одиночных тренировках экран пропускается", () => {
  const s = [1, 2, 3].map(d => session(at(2026, 1, d), [entry("a", "A", [set(10, 5)]), entry("b", "B", [set(10, 5), set(10, 5)])]));
  assert.equal(computeRecap(state(s), 2026).main.name, "B");
  const once = ["a", "b", "c"].map((id, i) => simple(at(2026, 1, 1 + i), id, id));
  assert.equal(computeRecap(state(once), 2026).main, null);
});

test("тоннаж: lb переводятся, свой вес добавляется (из тренировки или из журнала веса)", () => {
  const s = [
    session(at(2026, 1, 5), [entry("a", "A", [set(100, 10)], { unit: "lb" })]),
    session(at(2026, 1, 6), [entry("p", "P", [set(10, 10)], { isBodyweight: true })]),
    session(at(2026, 1, 7), [entry("p", "P", [set(0, 10)], { isBodyweight: true })], { bodyweightKg: null })
  ];
  const r = computeRecap(state(s, { bodyweightLog: [{ t: at(2026, 1, 1), weight: 70 }] }), 2026);
  assert.ok(Math.abs(r.tonnage.kg - (453.59237 + 900 + 700)) < 0.01);
});

test("тоннаж без весов — экран пропускается", () => {
  const s = [1, 2, 3].map(d => simple(at(2026, 1, d), "Планка", "pl", 0));
  const r = computeRecap(state(s), 2026);
  assert.equal(r.tonnage, null);
  assert.equal(r.growth, null);
  assert.equal(r.record, null);
});

test("забытые 10-часовые тренировки не входят во время", () => {
  const s = [simple(at(2026, 1, 1)), simple(at(2026, 1, 2)), { ...simple(at(2026, 1, 3)), durationMin: 600 }];
  const r = computeRecap(state(s), 2026);
  assert.deepEqual(r.time, { totalMin: 120, avgMin: 60, sessions: 2 });
  assert.equal(computeRecap(state(s.map(x => ({ ...x, durationMin: 600 }))), 2026).time, null);
});

test("рост силы: нужно 4 тренировки за 6 недель, одна странная запись не выигрывает", () => {
  const steady = [50, 55, 60, 65, 70, 75].map((w, i) => simple(at(2026, 1 + i, 3), "Присед", "sq", w));
  const fluke = [20, 20, 20, 200].map((w, i) => simple(at(2026, 1 + i, 10), "Выброс", "od", w));
  const short = [10, 90, 95, 100].map((w, i) => simple(at(2026, 2, 1 + i), "Неделя", "wk", w));
  const g = computeRecap(state([...steady, ...fluke, ...short]), 2026).growth;
  assert.equal(g.name, "Присед");
  assert.equal(g.points.length, 6);
  assert.ok(g.toKg > g.fromKg);
});

test("роста нет — вместо него рекорд года", () => {
  const s = [80, 75, 70, 70].map((w, i) => simple(at(2026, 1 + 2 * i, 3), "Тяга", "t", w));
  const r = computeRecap(state(s), 2026);
  assert.equal(r.growth, null);
  assert.equal(r.record.name, "Тяга");
  assert.equal(r.record.weightKg, 80);
  assert.equal(r.record.reps, 10);
});

test("мышцы: группа из библиотеки, своя группа считается, без группы — не учитывается", () => {
  const exercises = [{ id: "a", name: "A", muscleGroup: "Шея сбоку" }, { id: "new", name: "B", muscleGroup: " Спина " }, { id: "c", name: "Трицепс в блоке", muscleGroup: "" }];
  const s = [1, 2, 3].map(d => session(at(2026, 1, d), [
    entry("a", "A", [set(1, 5), set(1, 5)]),
    entry("gone", "b", [set(1, 5)]),
    entry("c", "Трицепс в блоке", [set(1, 5)])
  ]));
  const m = computeRecap(state(s, { exercises }), 2026).muscles;
  assert.deepEqual(m.groups.map(g => [g.muscle, g.sets]), [["Шея сбоку", 6], ["Спина", 3]]);
  assert.equal(m.total, 9);
});

test("мышцы: больше половины подходов без группы — экран пропускается; ничья — по алфавиту", () => {
  const exercises = [{ id: "a", name: "A", muscleGroup: "Ноги" }, { id: "b", name: "B", muscleGroup: "Грудь" }];
  const s = [1, 2, 3].map(d => session(at(2026, 1, d), [entry("a", "A", [set(1, 5)]), entry("x", "X", [set(1, 5), set(1, 5)])]));
  assert.equal(computeRecap(state(s, { exercises }), 2026).muscles, null);
  const tie = [1, 2, 3].map(d => session(at(2026, 1, d), [entry("a", "A", [set(1, 5)]), entry("b", "B", [set(1, 5)])]));
  assert.equal(computeRecap(state(tie, { exercises }), 2026).muscles.groups[0].muscle, "Грудь");
});

test("время тренировок: локальный день, час и четверти суток", () => {
  // 2026-03-06 — пятница
  const s = [at(2026, 3, 6, 19), at(2026, 3, 13, 19), at(2026, 3, 20, 7), at(2026, 3, 22, 2)].map(t => simple(t));
  const c = computeRecap(state(s), 2026).clock;
  assert.equal(c.weekday, 4);
  assert.equal(c.hour, 19);
  assert.deepEqual(c.heat[4], [1, 0, 2, 0]);
  assert.deepEqual(c.heat[6], [0, 0, 0, 1]);
});

test("серия недель переходит через Новый год и считается по понедельникам", () => {
  // Пн 29.12.2025 — неделя, в которой лежит 1 января 2026
  const s = [at(2026, 1, 1), at(2026, 1, 5), at(2026, 1, 18), at(2026, 2, 16)].map(t => simple(t));
  const r = computeRecap(state(s), 2026);
  assert.equal(r.streak.length, 3);
  assert.equal(r.streak.weeks.filter(w => w.inStreak).length, 3);
  // та же неделя, но 29–31 декабря относится к 2025 году
  const turn = [at(2025, 12, 22), at(2025, 12, 29), at(2025, 12, 31)].map(t => simple(t));
  assert.equal(computeRecap(state([...turn, ...s]), 2025).streak.length, 2);
});

test("серия из одной недели не показывается", () => {
  const s = [1, 2, 3].map(m => simple(at(2026, m, 10)));
  assert.equal(computeRecap(state(s), 2026).streak, null);
});

test("сравнение веса: от кота до синего кита", () => {
  assert.equal(comparisonFor(3), null);
  assert.deepEqual(comparisonFor(45), { id: "cat", count: 10 });
  assert.equal(comparisonFor(12000).id, "elephant");
  assert.deepEqual(comparisonFor(500000), { id: "whale", count: 4 });
  assert.deepEqual(comparisonFor(5e6), { id: "whale", count: 38 });
});

test("титулы: правила по порядку и нейтральный по умолчанию", () => {
  const base = { streak: 1, records: 0, tonnageKg: 0, nightShare: 0, morningShare: 0, workouts: 10 };
  assert.equal(pickTitle({ ...base, streak: 12, records: 99 }).id, "iron");
  assert.equal(pickTitle({ ...base, records: 25, tonnageKg: 9e5 }).id, "records");
  assert.equal(pickTitle({ ...base, tonnageKg: 3e5 }).id, "heavy");
  assert.equal(pickTitle({ ...base, nightShare: 0.4 }).id, "night");
  assert.equal(pickTitle({ ...base, morningShare: 0.5 }).id, "early");
  assert.equal(pickTitle(base).id, "default");
});

test("рекорды года считаются относительно прошлой истории", () => {
  const s = [simple(at(2025, 6, 1), "Жим", "j", 40), ...[50, 50, 60].map((w, i) => simple(at(2026, 1, 1 + i), "Жим", "j", w))];
  assert.equal(computeRecap(state(s), 2026).records, 2);
});

test("карточка на главной: с 15 декабря по 31 января", () => {
  assert.equal(recapSeason(new Date(2026, 11, 14)), null);
  assert.equal(recapSeason(new Date(2026, 11, 15)), 2026);
  assert.equal(recapSeason(new Date(2027, 0, 31, 23)), 2026);
  assert.equal(recapSeason(new Date(2027, 1, 1)), null);
});
