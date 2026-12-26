// Статистика «Управления» (js/adminStats.js): тренировки человека и расходы на общий ключ.
import { test } from "node:test";
import assert from "node:assert/strict";
import { countedSince, lastWorkout, readWorkouts, setGroups, spending, spentIn, thisMonth, workoutStats } from "../js/adminStats.js";

const now = new Date(2026, 11, 26, 15).getTime(), at = (month, day, hour = 12) => new Date(2026, month - 1, day, hour).getTime(); // суббота
const set = (weight, reps, extra) => ({ weight, reps, done: true, isWarmup: false, ...extra });
const session = (id, startedAt, extra) => ({ id, status: "done", startedAt, durationMin: 60, entries: [{ exerciseId: "x", exerciseName: "Жим", unit: "kg", sets: [set(50, 10)] }], ...extra });

test("workouts are read from whatever shape the database returns", () => {
  assert.deepEqual([readWorkouts(null), readWorkouts({ a: null, b: "x", c: { status: "done" } })], [[], []]);
  const list = readWorkouts({ old: session("old", at(1, 5)), open: session("open", at(12, 26), { status: "active" }),
    fresh: session("fresh", at(12, 25), { entries: { 0: { exerciseId: "x", exerciseName: "Жим", unit: "kg", sets: { 1: set(50, 10) } }, 2: { exerciseId: "y", exerciseName: "Тяга", unit: "kg" } } }) });
  assert.deepEqual(list.map(s => s.id), ["fresh", "old"], "finished only, newest first");
  assert.deepEqual(list[0].entries.map(e => e.sets.length), [1, 0]);
});

test("numbers cover 30 days, the chart covers eight weeks from Monday", () => {
  const dates = [at(12, 25), at(12, 21, 0), at(12, 20, 23), at(12, 1), at(11, 26, 10), at(11, 2), at(11, 1, 23), at(3, 1)];
  const stats = workoutStats(readWorkouts(Object.fromEntries(dates.map((t, i) => ["s" + i, session("s" + i, t, { durationMin: [60, 90, null, 999, 5, 5, 5, 5][i] })]))), now);
  assert.deepEqual([stats.total, stats.month, stats.last], [8, 4, at(12, 25)]);
  assert.equal(stats.minutes, 75, "unknown and forgotten workouts do not count towards the length");
  assert.equal(stats.volume, 2000);
  assert.deepEqual(stats.weeks.map(w => w.count), [1, 0, 0, 1, 1, 0, 1, 2]);
  assert.equal(new Date(stats.weeks[0].t).getDay(), 1);
  assert.deepEqual(workoutStats([], now), { total: 0, last: null, month: 0, minutes: null, volume: 0, weeks: stats.weeks.map(w => ({ ...w, count: 0 })) });
});

test("the latest workout, and one that is going on now", () => {
  assert.deepEqual(lastWorkout(null, now), { live: false, t: null });
  const done = session("a", at(12, 20)), active = t => ({ id: "b", status: "active", startedAt: t });
  assert.deepEqual(lastWorkout({ a: done, b: active(now - 36e5) }, now), { live: true, t: at(12, 20) });
  assert.deepEqual(lastWorkout({ a: done, b: active(now - 24 * 36e5) }, now), { live: false, t: at(12, 20) }, "a forgotten workout is not going on");
});

test("sets with the same weight go together", () => {
  assert.deepEqual(setGroups({ sets: [set(20, 15, { isWarmup: true }), set(60, 8), set(60, 7), set(70, 5), set(60, 9), set(60, 5, { done: false })] }),
    [{ weight: 60, reps: [8, 7] }, { weight: 70, reps: [5] }, { weight: 60, reps: [9] }]);
  assert.deepEqual(setGroups({ sets: [set(null, 10), set(0, 8)] }), [{ weight: 0, reps: [10, 8] }]);
});

test("spending is grouped by month", () => {
  const days = { "2026-12-01": { count: 2, cost: 0.25 }, "2025-12-31": { count: 1, cost: 1 }, "2026-12-26": { count: 3, cost: 0.5 } };
  assert.deepEqual(spending(days), { count: 6, cost: 1.75, months: [{ month: "2026-12", count: 5, cost: 0.75 }, { month: "2025-12", count: 1, cost: 1 }] });
  assert.deepEqual(spending(undefined), { count: 0, cost: 0, months: [] });
  assert.deepEqual([spentIn(days, "2026-12"), spentIn(days, "2026-11"), spentIn(undefined, "2026-12")], [0.75, 0, 0]);
  assert.deepEqual([countedSince({ a: days, b: { "2026-01-01": {} } }), countedSince({}), countedSince(null)], ["2025-12-31", null, null]);
  assert.equal(thisMonth(Date.UTC(2026, 11, 31, 23)), "2026-12");
});
