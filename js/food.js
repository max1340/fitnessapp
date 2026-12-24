// Расчёты страницы «Еда» без DOM и сети.
// Приём пищи — документ meta/food-<id>: правила базы разрешают любые документы в meta, а основное
// приложение незнакомые документы там не читает.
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

export const isSameDay = (a, b) => new Date(a).toDateString() === new Date(b).toDateString();

/** Соседний день. Через setDate, чтобы перевод часов не сдвигал дату. */
export function addDays(ts, n) {
  const d = new Date(ts);
  d.setDate(d.getDate() + n);
  return d.getTime();
}

export const mealsOfDay = (meals, day) => meals.filter(m => isSameDay(m.t, day)).sort((a, b) => a.t - b.t);
