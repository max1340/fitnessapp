// «Итоги года»: чистые расчёты по записанным тренировкам, без DOM и без встроенного каталога упражнений.
import { isCounted, entryVolume, entryE1rm, personalRecords, usableDuration, byStart, toKg } from "./metrics.js";
import { tMuscle } from "./i18n.js";
import { watchTotals } from "./watchData.js";

export const MIN_WORKOUTS = 3;
const GROWTH_MIN_POINTS = 4, GROWTH_MIN_DAYS = 42, GROWTH_MIN_KG = 1;
const DAY = 864e5;
const NO_GROUP = new Set(["", "другое", "other", "без группы", "uncategorized"]);

const norm = name => String(name || "").trim().toLowerCase();
const counted = entry => (entry.sets || []).filter(isCounted);
const isWorkout = s => s?.status === "done" && (s.entries || []).some(e => counted(e).length);

function workoutsByYear(state) {
  const years = new Map();
  for (const s of state.sessions || []) {
    if (!isWorkout(s)) continue;
    const y = new Date(s.startedAt).getFullYear();
    if (!years.has(y)) years.set(y, []);
    years.get(y).push(s);
  }
  return years;
}

export const workoutCount = (state, year) => workoutsByYear(state).get(year)?.length || 0;

export function availableRecapYears(state) {
  return [...workoutsByYear(state)].filter(([, list]) => list.length >= MIN_WORKOUTS).map(([y]) => y).sort((a, b) => b - a);
}

/** Год, для которого на главной показывается карточка: с 15 декабря по 31 января. */
export function recapSeason(now = new Date()) {
  if (now.getMonth() === 11 && now.getDate() >= 15) return now.getFullYear();
  return now.getMonth() === 0 ? now.getFullYear() - 1 : null;
}

/** Эталоны веса, кг: средние значения для взрослого животного / пустой машины. */
const REFERENCES = [
  ["cat", 4.5], ["panda", 100], ["cow", 600], ["car", 1500], ["elephant", 6000],
  ["bus", 12000], ["truck", 40000], ["whale", 130000]
];

/** Самый крупный эталон, которого набирается хотя бы пара; иначе — один самый мелкий. */
export function comparisonFor(kg) {
  const pick = [...REFERENCES].reverse().find(([, w]) => kg / w >= 1.8) || REFERENCES.find(([, w]) => kg >= w);
  return pick ? { id: pick[0], count: Math.round(kg / pick[1]) } : null;
}

export function pickTitle(f) {
  if (f.streak >= 12) return { id: "iron", value: f.streak };
  if (f.records >= 25) return { id: "records", value: f.records };
  if (f.tonnageKg >= 300000) return { id: "heavy", value: Math.round(f.tonnageKg / 1000) };
  if (f.nightShare >= 0.4) return { id: "night", value: Math.round(f.nightShare * 100) };
  if (f.morningShare >= 0.5) return { id: "early", value: Math.round(f.morningShare * 100) };
  return { id: "default", value: f.workouts };
}

/** Номер недели (с понедельника) по локальной календарной дате; переход на летнее время не мешает. */
const weekIndex = ts => {
  const d = new Date(ts);
  return Math.floor((Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - Date.UTC(1970, 0, 5)) / (7 * DAY));
};

/** Одно упражнение = общий id или совпадающее имя (пользователи пересоздают упражнения). */
function exerciseIndex(sessions) {
  const parent = new Map();
  const find = k => {
    if (!parent.has(k)) parent.set(k, k);
    while (parent.get(k) !== k) { parent.set(k, parent.get(parent.get(k))); k = parent.get(k); }
    return k;
  };
  const keys = e => [e.exerciseId ? "i:" + e.exerciseId : null, norm(e.exerciseName) ? "n:" + norm(e.exerciseName) : null].filter(Boolean);
  for (const s of sessions) for (const e of s.entries || []) {
    const [a, b] = keys(e);
    if (a) find(a);
    if (b) parent.set(find(a), find(b));
  }
  return e => find(keys(e)[0] || "?");
}

/** Вес тела для тренировки: записанный в ней, иначе последний из журнала на эту дату. */
function bodyweightFor(session, log) {
  if (session.bodyweightKg > 0) return session.bodyweightKg;
  let best = null;
  for (const x of log) if (x.t <= session.startedAt + DAY && x.weight > 0) best = x.weight;
  return best || 0;
}

const median = values => {
  const v = [...values].sort((a, b) => a - b), m = v.length >> 1;
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
};

export function computeRecap(state, year) {
  const all = (state.sessions || []).filter(isWorkout).sort(byStart);
  const sessions = all.filter(s => new Date(s.startedAt).getFullYear() === year);
  if (sessions.length < MIN_WORKOUTS) return null;

  const log = [...(state.bodyweightLog || [])].sort((a, b) => a.t - b.t);
  const keyOf = exerciseIndex(all);
  const exercises = new Map(); // ключ -> всё о упражнении за год
  const best = new Map();      // ключ -> лучший расчётный максимум за всё время
  const months = Array(12).fill(0), weekdays = Array(7).fill(0), hours = Array(24).fill(0);
  const heat = Array.from({ length: 7 }, () => [0, 0, 0, 0]);
  const weekSet = new Set();
  let volume = 0, totalMin = 0, timed = 0, records = 0;

  for (const s of all) {
    const date = new Date(s.startedAt), y = date.getFullYear();
    if (y > year) break;
    const inYear = y === year;
    const bw = bodyweightFor(s, log);
    const withBw = { ...s, bodyweightKg: bw };

    // Лучший максимум упражнения в этой тренировке (одно упражнение может встретиться дважды).
    const peaks = new Map();
    for (const e of s.entries || []) {
      const rec = personalRecords([{ ...withBw, entries: [e] }]).get(e.exerciseId);
      const key = keyOf(e);
      if (rec?.e1rmKg != null && rec.e1rmKg > (peaks.get(key) ?? 0)) peaks.set(key, rec.e1rmKg);
    }
    for (const [key, v] of peaks) {
      const prev = best.get(key);
      if (inYear && prev != null && v > prev + 0.01) records++;
      if (prev == null || v > prev) best.set(key, v);
    }
    if (!inYear) continue;

    months[date.getMonth()]++;
    const weekday = (date.getDay() + 6) % 7, hour = date.getHours();
    weekdays[weekday]++; hours[hour]++;
    heat[weekday][hour >= 5 && hour < 11 ? 0 : hour >= 11 && hour < 17 ? 1 : hour >= 17 && hour < 23 ? 2 : 3]++;
    weekSet.add(weekIndex(s.startedAt));
    const dur = usableDuration(s);
    if (dur) { totalMin += dur; timed++; }

    const seen = new Set();
    for (const e of s.entries || []) {
      const work = counted(e);
      if (!work.length) continue;
      const key = keyOf(e);
      let x = exercises.get(key);
      if (!x) exercises.set(key, x = { key, ids: new Set(), count: 0, sets: 0, points: new Map(), record: null, anyBodyweight: false });
      x.name = String(e.exerciseName || "").trim();
      x.unit = e.unit; x.last = s.startedAt; x.sets += work.length;
      x.ids.delete(e.exerciseId); x.ids.add(e.exerciseId); // последний id — в конце
      if (!seen.has(key)) { x.count++; seen.add(key); }
      volume += entryVolume(e, bw);
      const e1 = entryE1rm(e, bw);
      // Свой вес неизвестен — точка несопоставима с остальными.
      if (e1 !== null && !(e.isBodyweight && !bw)) {
        const p = x.points.get(s.id);
        if (!p || e1 > p.kg) x.points.set(s.id, { t: s.startedAt, kg: e1 });
      }
      for (const set of work) {
        const added = toKg(Number(set.weight) || 0, e.unit);
        if (added > 0 && (!x.record || added > x.record.weightKg || (added === x.record.weightKg && set.reps > x.record.reps)))
          x.record = { weightKg: added, reps: set.reps, unit: e.unit, t: s.startedAt };
      }
    }
  }

  const list = [...exercises.values()];
  const top = [...list].sort((a, b) => b.count - a.count || b.sets - a.sets || b.last - a.last || a.name.localeCompare(b.name))[0];
  const main = top && top.count >= 2 ? { name: top.name, count: top.count, total: sessions.length } : null;

  let growth = null;
  for (const x of list) {
    const points = [...x.points.values()].sort((a, b) => a.t - b.t);
    if (points.length < GROWTH_MIN_POINTS || points.at(-1).t - points[0].t < GROWTH_MIN_DAYS * DAY) continue;
    // Медианы трёх первых и трёх последних: одна странная запись не решает.
    const from = median(points.slice(0, 3).map(p => p.kg)), to = median(points.slice(-3).map(p => p.kg));
    const gain = to - from;
    if (gain >= GROWTH_MIN_KG && (!growth || gain > growth.toKg - growth.fromKg))
      growth = { name: x.name, unit: x.unit, fromKg: from, toKg: to, points };
  }

  const record = growth ? null : list.filter(x => x.record)
    .map(x => ({ name: x.name, ...x.record }))
    .sort((a, b) => b.weightKg - a.weightKg || b.reps - a.reps || a.t - b.t)[0] || null;

  const burned = watchTotals(sessions);
  const streak = longestStreak(weekSet, year);
  const maxIndex = arr => arr.indexOf(Math.max(...arr));
  const clock = { weekday: maxIndex(weekdays), hour: maxIndex(hours), heat };
  const share = test => hours.reduce((n, c, h) => n + (test(h) ? c : 0), 0) / sessions.length;

  return {
    year,
    total: sessions.length,
    months,
    bestMonth: months.lastIndexOf(Math.max(...months)),
    time: timed ? { totalMin, avgMin: Math.round(totalMin / timed), sessions: timed } : null,
    tonnage: volume > 0 ? { kg: volume, comparison: comparisonFor(volume) } : null,
    calories: burned.count >= MIN_WORKOUTS ? { kcal: burned.kcal, mean: burned.mean, sessions: burned.count } : null,
    main, growth, record,
    muscles: muscleStats(list, state.exercises || []),
    clock,
    streak: streak.length >= 2 ? streak : null,
    records,
    title: pickTitle({
      streak: streak.length, records, tonnageKg: volume, workouts: sessions.length,
      nightShare: share(h => h >= 21 || h < 5), morningShare: share(h => h >= 5 && h < 10)
    })
  };
}

function longestStreak(weekSet, year) {
  let length = 0, end = 0, run = 0, prev = null;
  for (const w of [...weekSet].sort((a, b) => a - b)) {
    run = prev === w - 1 ? run + 1 : 1;
    prev = w;
    if (run >= length) { length = run; end = w; }
  }
  const first = weekIndex(new Date(year, 0, 1, 12).getTime()), last = weekIndex(new Date(year, 11, 31, 12).getTime());
  const weeks = [];
  for (let w = first; w <= last; w++) weeks.push({ active: weekSet.has(w), inStreak: w > end - length && w <= end });
  return { length, weeks };
}

/** Только текущая группа упражнения из библиотеки: по названию мышцу не угадываем. */
function muscleStats(list, library) {
  const byId = new Map(library.map(x => [x.id, x]));
  const byName = new Map(library.map(x => [norm(x.name), x]));
  const groups = new Map();
  let total = 0, grouped = 0;
  for (const x of list) {
    total += x.sets;
    const current = [...x.ids].reverse().map(id => byId.get(id)).find(Boolean) || byName.get(norm(x.name));
    const raw = String(current?.muscleGroup || "").trim();
    if (NO_GROUP.has(raw.toLowerCase())) continue;
    grouped += x.sets;
    const muscle = tMuscle(raw), key = muscle.toLowerCase();
    let g = groups.get(key);
    if (!g) groups.set(key, g = { muscle, sets: 0, exercises: [] });
    g.sets += x.sets;
    g.exercises.push(x.name);
  }
  if (!grouped || total - grouped > total / 2) return null;
  return { total: grouped, groups: [...groups.values()].sort((a, b) => b.sets - a.sets || a.muscle.localeCompare(b.muscle)) };
}
