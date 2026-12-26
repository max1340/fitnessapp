// Статистика для «Управления»: тренировки человека и расходы на общий ключ. Чистые функции, без DOM и базы.
import { isCounted, sessionStats, usableDuration } from "./metrics.js";
import { addDays, weekStart } from "./food.js";
import { localizeSession } from "./i18n.js";

const WEEKS = 8;
const LIVE = 4 * 36e5; // тренировка, начатая раньше, скорее забыта, чем идёт

const list = map => Object.values(map || {}).filter(x => x && typeof x === "object"); // RTDB отдаёт списки то массивом, то объектом
const isDone = s => s.status === "done" && Number.isFinite(s.startedAt);

/** Ответ базы → законченные тренировки, новые впереди. */
export const readWorkouts = map => list(map).filter(isDone)
  .map(s => localizeSession({ ...s, entries: list(s.entries).map(e => ({ ...e, sets: list(e.sets) })) }))
  .sort((a, b) => b.startedAt - a.startedAt);

/** Для строки в списке людей: тренируется ли человек сейчас и когда закончил последнюю тренировку (null — ни одной). */
export function lastWorkout(map, now) {
  const all = list(map);
  return { live: all.some(s => s.status === "active" && now - s.startedAt < LIVE), t: all.filter(isDone).reduce((t, s) => Math.max(t, s.startedAt), 0) || null };
}

/** month, minutes и volume — за последние 30 дней; weeks — восемь недель с понедельника, последняя текущая. */
export function workoutStats(workouts, now) {
  const from = addDays(now, -30), recent = workouts.filter(s => s.startedAt > from);
  const times = recent.map(usableDuration).filter(Boolean);
  const weeks = Array.from({ length: WEEKS }, (_, i) => {
    const t = addDays(weekStart(now), 7 * (i - WEEKS + 1)), end = addDays(t, 7);
    return { t, count: workouts.filter(s => s.startedAt >= t && s.startedAt < end).length };
  });
  return {
    total: workouts.length, last: workouts[0]?.startedAt ?? null, month: recent.length, weeks,
    minutes: times.length ? Math.round(times.reduce((a, b) => a + b, 0) / times.length) : null,
    volume: recent.reduce((sum, s) => sum + sessionStats(s).volume, 0)
  };
}

/** Рабочие подходы упражнения, подряд идущие с одним весом вместе: [{ weight, reps: [8, 8, 7] }]. */
export function setGroups(entry) {
  const groups = [];
  for (const { weight, reps } of entry.sets.filter(isCounted)) {
    if (groups.at(-1)?.weight === (weight || 0)) groups.at(-1).reps.push(reps);
    else groups.push({ weight: weight || 0, reps: [reps] });
  }
  return groups;
}

/** Расходы по дням с сервера → по месяцам, новые впереди, и всего. */
export function spending(days) {
  const months = new Map(), total = { count: 0, cost: 0 };
  for (const [date, { count, cost }] of Object.entries(days || {}).sort().reverse()) {
    const key = date.slice(0, 7), month = months.get(key) || { month: key, count: 0, cost: 0 };
    for (const sum of [month, total]) { sum.count += count; sum.cost += cost; }
    months.set(key, month);
  }
  return { ...total, months: [...months.values()] };
}

/** Сервер считает дни по UTC, поэтому и текущий месяц такой же. */
export const thisMonth = now => new Date(now).toISOString().slice(0, 7);
export const spentIn = (days, month) => spending(days).months.find(m => m.month === month)?.cost || 0;
/** С какого дня сервер ведёт учёт: первый день с расчётом у кого угодно. */
export const countedSince = people => Object.values(people || {}).flatMap(days => Object.keys(days)).sort()[0] || null;
