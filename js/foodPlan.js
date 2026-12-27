// Подсказка цели: сколько калорий человек тратит на самом деле, по его весу и записям еды. Без DOM и сети.
// Если вес стоит, съеденное равно расходу; если меняется, разница видна по килограммам.
import { addDays, totals } from "./food.js";

const DAY = 864e5, KCAL_IN_KG = 7700;
const WINDOW = 35; // смотрим не дальше пяти недель: расход со временем меняется
const GAP = 4; // столько дней без записей — и всё, что раньше, уже не в счёт
const MIN_SPAN = 13, MIN_DAYS = 10; // две недели между взвешиваниями, десять дней с едой
const NOISE = 0.5; // кг: на столько вес гуляет изо дня в день из-за воды
const MAX_ERROR = 250; // ккал: точнее по домашним весам за эти сроки не выйдет, а с большей ошибкой подсказка вредна
const LOWEST = 1200; // ниже этого цель не предлагаем

/** Доля веса тела в неделю. */
const AIMS = { lose: -0.005, keep: 0, gain: 0.0025 };
export const AIM_IDS = Object.keys(AIMS);

const round50 = n => Math.round(n / 50) * 50;
const dayOf = t => new Date(t).setHours(0, 0, 0, 0);

/** Съеденное по дням до сегодняшнего, без пропусков длиннее GAP: [[день, ккал]], старые впереди. */
function foodDays(meals, today) {
  const from = addDays(today, -WINDOW), sums = new Map();
  for (const m of meals) {
    if (m.t < from || m.t >= today) continue;
    const day = dayOf(m.t), { kcal } = totals(m.items);
    if (kcal) sums.set(day, (sums.get(day) || 0) + kcal);
  }
  const days = [...sums].sort((a, b) => a[0] - b[0]);
  let first = days.length - 1;
  while (first > 0 && days[first][0] - days[first - 1][0] < (GAP + 1.5) * DAY) first--;
  return days.slice(Math.max(0, first));
}

/** Прямая через взвешивания: наклон в кг за день, его погрешность и вес на конец. */
function trend(log) {
  const n = log.length, x = log.map(w => (w.t - log[0].t) / DAY), y = log.map(w => w.weight);
  const mean = list => list.reduce((a, b) => a + b, 0) / n, mx = mean(x), my = mean(y);
  const spread = x.reduce((sum, v) => sum + (v - mx) ** 2, 0);
  const slope = x.reduce((sum, v, i) => sum + (v - mx) * (y[i] - my), 0) / spread;
  const off = x.reduce((sum, v, i) => sum + (y[i] - my - slope * (v - mx)) ** 2, 0);
  return { slope, error: Math.max(NOISE, Math.sqrt(off / (n - 2))) / Math.sqrt(spread), kg: my + slope * (x[n - 1] - mx) };
}

/**
 * → { use, kg }: расход в день и нынешний вес. Записей мало — { need: "weight" | "time" }: чаще взвешиваться или просто подождать.
 * weights: [{ t, weight }] в кг. Дни, где записано меньше половины обычного, считаем недописанными.
 */
export function energyUse({ meals, weights }, now) {
  const days = foodDays(meals, dayOf(now));
  if (!days.length) return { need: "weight" };
  const start = days[0][0], end = Math.min(now, addDays(days.at(-1)[0], 2));
  const log = weights.filter(w => w?.weight > 0 && w.t >= start && w.t <= end).sort((a, b) => a.t - b.t);
  const middle = days.map(d => d[1]).sort((a, b) => a - b)[days.length >> 1], full = days.filter(d => d[1] >= middle / 2);
  const later = { need: log.length < 2 * Math.ceil((end - start) / DAY / 7) ? "weight" : "time" };
  if (full.length < MIN_DAYS || log.length < 4 || log.at(-1).t - log[0].t < MIN_SPAN * DAY - DAY / 2) return later;
  const { slope, error, kg } = trend(log);
  if (error * KCAL_IN_KG > MAX_ERROR) return later;
  const use = full.reduce((sum, d) => sum + d[1], 0) / full.length - slope * KCAL_IN_KG;
  if (use < LOWEST || use < kg * 18 || use > kg * 60) return later; // так не бывает: опечатка в весе или записана не вся еда
  return { use: round50(use), kg };
}

/** Калории для цели: похудеть на 0,5% веса в неделю, набрать 0,25%. Не дальше 20% и 15% от расхода. */
export function aimKcal({ use, kg }, aim) {
  const kcal = use + kg * AIMS[aim] * KCAL_IN_KG / 7;
  return round50(Math.min(use * 1.15, Math.max(kcal, use * 0.8, LOWEST)));
}

/** Сколько кг в неделю даст такая цель; null — слишком быстро, такое не обещаем. */
export function weeklyChange({ use, kg }, kcal) {
  const change = (kcal - use) * 7 / KCAL_IN_KG;
  return kcal >= LOWEST && Math.abs(change) <= kg * 0.01 ? change : null;
}

/** Что предложить тому, у кого цель уже есть: "first" — сверить её с записями, "update" — прежняя подсказка устарела. seen — когда её открывали. */
export function planNews(plan, goals, seen, now) {
  if (!plan.use || !goals.kcal) return null;
  if (!goals.aim) return seen ? null : "first";
  return Math.abs(aimKcal(plan, goals.aim) - goals.kcal) >= 100 && now - Math.max(goals.at || 0, seen || 0) > 14 * DAY ? "update" : null;
}
