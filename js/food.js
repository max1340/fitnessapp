// Расчёты страницы «Еда» без DOM и сети.
// Приём пищи — документ meta/food-<id>: правила базы разрешают любые документы в meta, а основное
// приложение незнакомые документы там не читает.
import { watchTotals } from "./watchData.js";

export const FOOD_PREFIX = "food-";
export const GOALS_ID = "foodGoals";
export const NUTRIENTS = ["kcal", "p", "f", "c"];

/** Ошибка ИИ: code — ключ текста в foodStrings().errors или "aborted", detail — пояснение сервера, если оно есть. */
export class FoodAiError extends Error {
  constructor(code, detail = "") { super(detail || code); this.code = code; this.detail = detail; }
}

const MAX = 20000; // граммы и калории одного продукта: больше — точно опечатка
const amount = v => { const n = Number(v); return Number.isFinite(n) && n > 0 ? Math.min(n, MAX) : 0; };
const round1 = n => Math.round(n * 10) / 10;

/** Приводит продукт (из ИИ, базы или полей ввода) к одному виду. */
export function cleanItem(raw) {
  return {
    name: String(raw?.name ?? "").trim().slice(0, 80),
    grams: Math.round(amount(raw?.grams)),
    kcal: Math.round(amount(raw?.kcal)),
    p: round1(amount(raw?.p)), f: round1(amount(raw?.f)), c: round1(amount(raw?.c))
  };
}

export const isEmptyItem = it => !it.name && !it.grams && NUTRIENTS.every(k => !it[k]);

/** Калории и БЖУ при новом весе. base — последние значения, введённые не через вес. */
export function scaleItem(base, grams) {
  if (!(base.grams > 0) || !(grams > 0)) return { ...base, grams };
  const k = grams / base.grams;
  return { ...base, grams, kcal: Math.round(base.kcal * k), p: round1(base.p * k), f: round1(base.f * k), c: round1(base.c * k) };
}

/** Порция блюда: вес и калории умножаются вместе. */
export const portionOf = (it, k) => cleanItem({ name: it.name, grams: it.grams * k, ...Object.fromEntries(NUTRIENTS.map(n => [n, it[n] * k])) });

export function totals(items) {
  const sum = { kcal: 0, p: 0, f: 0, c: 0 };
  for (const it of items) for (const k of NUTRIENTS) sum[k] += amount(it?.[k]);
  return { kcal: Math.round(sum.kcal), p: round1(sum.p), f: round1(sum.f), c: round1(sum.c) };
}

/** Документ базы → приём пищи. RTDB превращает массивы в объекты и выбрасывает пустые значения. */
export function readMeal(doc) {
  if (typeof doc?.id !== "string" || !doc.id.startsWith(FOOD_PREFIX) || !Number.isFinite(doc.t)) return null;
  return {
    id: doc.id, t: doc.t,
    title: String(doc.title || ""), comment: String(doc.comment || ""),
    model: String(doc.model || ""), aiKcal: Number.isFinite(doc.aiKcal) ? doc.aiKcal : null,
    items: Object.values(doc.items || {}).map(cleanItem)
  };
}

/** Ответ ИИ бывает негодным, но деньги за него уже взяли: цена уходит вместе с ошибкой. */
export function paid(cost, read) {
  try { return read(); } catch (e) { e.cost = cost; throw e; }
}

export const isSameDay = (a, b) => new Date(a).toDateString() === new Date(b).toDateString();

/** Соседний день. Через setDate, чтобы перевод часов не сдвигал дату. */
export function addDays(ts, n) {
  const d = new Date(ts);
  d.setDate(d.getDate() + n);
  return d.getTime();
}

export const mealsOfDay = (meals, day) => meals.filter(m => isSameDay(m.t, day)).sort((a, b) => a.t - b.t);

/** Что едят чаще всего за последние два месяца: последняя запись каждого блюда, частые впереди. */
export function frequentMeals(meals, now, limit = 6) {
  const groups = new Map();
  for (const meal of meals) {
    const key = meal.title.trim().toLowerCase();
    if (!key || meal.t < addDays(now, -60) || !totals(meal.items).kcal) continue;
    const group = groups.get(key) || { count: 0, meal };
    group.count++;
    if (meal.t > group.meal.t) group.meal = meal;
    groups.set(key, group);
  }
  return [...groups.values()].sort((a, b) => b.count - a.count || b.meal.t - a.meal.t).slice(0, limit).map(g => g.meal);
}

/** Полночь понедельника той недели, в которую попадает ts. */
export function weekStart(ts) {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return addDays(d.getTime(), -((d.getDay() + 6) % 7));
}

/**
 * Неделя с понедельника start. Средние — по прошедшим дням с записями: неполный сегодняшний день занизил бы их.
 * weights: [{ t, weight }] в кг; изменение веса — к последнему взвешиванию до этой недели (или к первому в ней).
 */
export function weekStats({ meals, weights = [], sessions = [] }, start, now) {
  const end = addDays(start, 7), inside = t => t >= start && t < end;
  const days = Array.from({ length: 7 }, (_, i) => {
    const t = addDays(start, i), list = mealsOfDay(meals, t);
    return { t, count: list.length, ...totals(list.flatMap(m => m.items)) };
  });
  const full = days.filter(d => d.count && !isSameDay(d.t, now));
  const mean = key => (full.length ? Math.round(full.reduce((sum, d) => sum + d[key], 0) / full.length) : null);
  const log = weights.filter(w => w?.weight > 0 && w.t < end).sort((a, b) => a.t - b.t), recent = log.filter(w => inside(w.t));
  const last = recent.at(-1), first = log.filter(w => w.t < start).at(-1) || recent[0];
  const workouts = sessions.filter(s => s?.status === "done" && inside(s.startedAt));
  return {
    days, full: full.length, kcal: mean("kcal"), p: mean("p"),
    weight: last ? { kg: last.weight, change: first !== last ? last.weight - first.weight : null } : null,
    workouts: workouts.length, burned: watchTotals(workouts).kcal, minutes: Math.round(workouts.reduce((sum, s) => sum + (Number(s.durationMin) || 0), 0))
  };
}
