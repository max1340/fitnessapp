// Подсказка цели: сколько калорий человек тратит. Без DOM и сети.
// Сначала примерно, по росту, возрасту, весу, обычному дню и тренировкам; потом на самом деле, по записям: если вес стоит,
// съеденное равно расходу, если меняется, разница видна по килограммам.
import { NUTRIENTS, addDays, totals } from "./food.js";
import { averageDays, watchOf } from "./watchData.js";

const DAY = 864e5, KCAL_IN_KG = 7700;
const WINDOW = 35; // смотрим не дальше пяти недель: расход со временем меняется
const GAP = 4; // столько дней без записей — и всё, что раньше, уже не в счёт
const MIN_SPAN = 13, MIN_DAYS = 10; // две недели между взвешиваниями, десять дней с едой
const NOISE = 0.5; // кг: на столько вес гуляет изо дня в день из-за воды
const MAX_ERROR = 250; // ккал: точнее по домашним весам за эти сроки не выйдет, а с большей ошибкой подсказка вредна
const LOWEST = 1200; // ниже этого цель не предлагаем
/** Во сколько раз расход за обычный день без тренировок больше, чем в покое. */
const DAYS = { sit: 1.3, walk: 1.5, work: 1.75 };
export const DAY_IDS = Object.keys(DAYS);
const MIDDLE = 1.45; // человек ещё не сказал, как проходит его день: среднее вместе с тренировками
const LEAST = 1.1, MOST = 2.4; // меньше и больше не бывает даже у лежачих и у спортсменов
const TRAINING = 4; // ккал на кг веса за час силовой, сверх обычных дел
const USUAL = 45, LONGEST = 180; // мин: длительность неизвестна или тренировку забыли закончить
const WATCH_DAYS = 5; // столько полных дней с часов нужно, чтобы взять их среднее: будни и выходные разные
const STILL = 0.05; // кг в неделю: меньше — вес держится

/** Доля веса тела в неделю. */
const AIMS = { lose: -0.005, keep: 0, gain: 0.0025 };
export const AIM_IDS = Object.keys(AIMS);
export const SEXES = ["m", "f"];

const round50 = n => Math.round(n / 50) * 50;
const dayOf = t => new Date(t).setHours(0, 0, 0, 0);

/** Цель из базы в проверенном виде. aim — выбранная подсказка, пусто — калории вписаны руками; born — год рождения;
    day — обычный день; factor — во сколько раз расход больше, чем в покое, по сверке с ИИ (0 — не сверяли). */
export function readGoals(doc) {
  const born = Number(doc?.born), height = Number(doc?.height);
  return { ...Object.fromEntries(NUTRIENTS.map(k => [k, Number(doc?.[k]) || 0])), aim: AIM_IDS.includes(doc?.aim) ? doc.aim : "", at: Number(doc?.at) || 0,
    sex: SEXES.includes(doc?.sex) ? doc.sex : "", height: isHeight(height) ? height : 0, born: isAdult(born) ? born : 0,
    day: DAY_IDS.includes(doc?.day) ? doc.day : "", factor: doc?.factor >= LEAST && doc.factor <= MOST ? Number(doc.factor) : 0 };
}

export const ageOf = (born, now = Date.now()) => (born ? new Date(now).getFullYear() - born : 0);
export const isHeight = cm => cm >= 120 && cm <= 230;
export const isAdult = (born, now) => ageOf(born, now) >= 18 && ageOf(born, now) <= 100; // формула только для взрослых
/** Вес уже ниже нормы (индекс массы тела меньше 18,5): худеть не предлагаем. */
export const isLight = (height, kg) => isHeight(height) && kg > 0 && kg / (height / 100) ** 2 < 18.5;

/**
 * Сколько ккал в день уходит на тренировки в среднем за четыре недели. Начал недавно — делим на прошедшие дни, но не меньше чем
 * на две недели. Измерили часы — берём их число, остальное считаем по времени и весу. → { kcal, watch }: watch — часы что-то измерили.
 */
export function trainingUse(sessions, kg, now) {
  const done = sessions.filter(s => s?.status === "done" && s.startedAt <= now);
  const first = done.reduce((t, s) => Math.min(t, s.startedAt), now), days = Math.min(28, Math.max(14, (now - first) / DAY));
  const recent = done.filter(s => s.startedAt > now - days * DAY - 1);
  const byTime = ({ durationMin: m }) => kg * TRAINING * (m > 0 && m <= LONGEST ? Number(m) : USUAL) / 60;
  return { kcal: recent.reduce((sum, s) => sum + (watchOf(s).kcal || byTime(s)), 0) / days, watch: recent.some(s => watchOf(s).kcal) };
}

/** Расход в покое за сутки по формуле Миффлина — Сан-Жеора. Чего-то не хватает — 0. */
export function restUse({ sex, height, born }, kg, now) {
  if (!SEXES.includes(sex) || !isHeight(height) || !isAdult(born, now) || !(kg > 0)) return 0;
  return 10 * kg + 6.25 * height - 5 * ageOf(born, now) + (sex === "m" ? 5 : -161);
}

/**
 * Примерный расход, пока записей мало: расход в покое и то, как проходит день. Чего-то не хватает — {}.
 * workouts — итог trainingUse, days — дни с часов (readDays): их среднее точнее и обычного дня, и оценки ИИ.
 * rest — расход в покое, training — сколько из use уходит на тренировки, watch — есть ли в нём данные часов,
 * rough — на чём держится оценка: "watch" | "ai" | "day" | "middle", worn — сколько дней с часов взято.
 */
export function roughUse(person, kg, now, workouts = { kcal: 0, watch: false }, watchDays = {}) {
  const { day, factor } = person, rest = restUse(person, kg, now);
  if (!rest) return {};
  const worn = averageDays(watchDays, rest, now, addDays(now, -28));
  if (worn.count >= WATCH_DAYS)
    return { use: Math.max(LOWEST, round50(Math.min(Math.max(worn.use, rest * LEAST), rest * MOST))), kg, rest, training: 0, watch: true, rough: "watch", worn: worn.count };
  const training = factor || !DAYS[day] ? 0 : workouts.kcal;
  const use = Math.max(LOWEST, round50(Math.min(rest * (factor || DAYS[day] || MIDDLE) + training, rest * MOST)));
  return { use, kg, rest, training: Math.round(training / 10) * 10, watch: training > 0 && workouts.watch, rough: factor ? "ai" : DAYS[day] ? "day" : "middle" };
}

/** Оценка ИИ → factor. Ответ за пределами возможного не берём: 0. */
export function factorOf(use, { rest }) {
  const factor = Math.round(use / rest * 1000) / 1000;
  return factor >= LEAST && factor <= MOST ? factor : 0;
}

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
 * → { use, kg }: расход в день и нынешний вес; записей мало — {}.
 * weights: [{ t, weight }] в кг. Дни, где записано меньше половины обычного, считаем недописанными.
 */
export function energyUse({ meals, weights }, now) {
  const days = foodDays(meals, dayOf(now));
  if (!days.length) return {};
  const start = days[0][0], end = Math.min(now, addDays(days.at(-1)[0], 2));
  const log = weights.filter(w => w?.weight > 0 && w.t >= start && w.t <= end).sort((a, b) => a.t - b.t);
  const middle = days.map(d => d[1]).sort((a, b) => a - b)[days.length >> 1], full = days.filter(d => d[1] >= middle / 2);
  if (full.length < MIN_DAYS || log.length < 4 || log.at(-1).t - log[0].t < MIN_SPAN * DAY - DAY / 2) return {};
  const { slope, error, kg } = trend(log);
  if (error * KCAL_IN_KG > MAX_ERROR) return {};
  const use = full.reduce((sum, d) => sum + d[1], 0) / full.length - slope * KCAL_IN_KG;
  if (use < LOWEST || use < kg * 18 || use > kg * 60) return {}; // так не бывает: опечатка в весе или записана не вся еда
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

/** Куда поведут вес такие калории: "lose" | "keep" | "gain"; "" — неизвестно. */
export function aimOf({ use }, kcal) {
  if (!use || !kcal) return "";
  const change = (kcal - use) * 7 / KCAL_IN_KG;
  return Math.abs(change) < STILL ? "keep" : change < 0 ? "lose" : "gain";
}

/** Что предложить тому, у кого цель уже есть: "first" — сверить её с записями, "update" — прежняя подсказка устарела. seen — когда её открывали.
    Первый расчёт по часам предлагаем сразу, дальше не чаще чем раз в две недели. */
export function planNews(plan, goals, seen, now) {
  if (!plan.use || !goals.kcal) return null;
  if (!goals.aim) return seen ? null : "first";
  const fresh = plan.rough === "watch" && !seen;
  return Math.abs(aimKcal(plan, goals.aim) - goals.kcal) >= 100 && (fresh || now - Math.max(goals.at || 0, seen || 0) > 14 * DAY) ? "update" : null;
}
