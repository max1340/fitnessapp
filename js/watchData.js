// Данные часов, сохранённые в тренировке (watch: { kcal, hr, max }) и по дням (документ meta/watchDays). Без DOM и сети:
// этим пользуется и сервер «Еды». Откуда они берутся — js/watch.js.

/** Данные часов у тренировки, пригодные для показа: чего нет, то 0. */
export function watchOf(session) {
  const value = k => (Number(session?.watch?.[k]) > 0 ? Math.round(Number(session.watch[k])) : 0);
  return { kcal: value("kcal"), hr: value("hr"), max: value("max") };
}

/* ---------- Расход за целый день ---------- */
export const DAYS_ID = "watchDays";
const WORN = 12;      // столько часов дня часы должны быть надеты, иначе день неполный и в среднее не идёт
const DIGEST = 0.1;   // десятая часть расхода уходит на усвоение еды: часы её не видят

/** «2027-01-01» по местному времени: ключ дня в документе. */
export function dayKey(t) {
  const d = new Date(t), pad = n => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * Документ базы → { день: { a | t, m, h } }. a — ккал сверх покоя (движение и тренировки), t — ккал вместе с покоем;
 * часы дают что-то одно. m — сколько минут покрывает t, h — сколько часов часы были надеты.
 */
export function readDays(doc) {
  const days = {};
  for (const [key, raw] of Object.entries(Object(doc?.days))) {
    if (!/^\d{4}-\d\d-\d\d$/.test(key)) continue;
    const day = Object.fromEntries(["a", "t", "m", "h"].filter(k => Number(raw?.[k]) > 0).map(k => [k, Math.round(Number(raw[k]))]));
    if (day.a || day.t) days[key] = day;
  }
  return days;
}

/** Сколько потрачено за день. rest — расход в покое за сутки, 0 — неизвестен. → { use, move }: весь расход и движение в нём; 0 — не посчитать. */
export function dayUse(day, rest) {
  let move = day.a || 0;
  if (!move && rest) {
    const still = rest * (day.m || 1440) / 1440;
    move = day.t < still * 0.9 ? day.t : Math.max(0, day.t - still); // меньше покоя «весь расход» не бывает: значит, это одно движение
  }
  return { use: rest ? Math.round((rest + move) / (1 - DIGEST)) : 0, move: Math.round(move) };
}

/** День закончился, и часы были на руке. */
export const isWhole = (key, day, now) => key < dayKey(now) && day.h >= WORN;

/** Среднее по полным дням начиная с from. */
export function averageDays(days, rest, now, from) {
  const list = Object.entries(days).filter(([key, day]) => key >= dayKey(from) && isWhole(key, day, now)).map(([, day]) => dayUse(day, rest));
  const mean = key => (list.length ? Math.round(list.reduce((sum, d) => sum + d[key], 0) / list.length) : 0);
  return { count: list.length, use: mean("use"), move: mean("move") };
}

/* ---------- Тренировки ---------- */
/** Итог по тренировкам: сколько сожжено, у скольких из них есть калории, сколько в среднем за одну и средний пульс. */
export function watchTotals(sessions) {
  const data = sessions.map(watchOf), burned = data.filter(d => d.kcal), pulse = data.filter(d => d.hr);
  const sum = (list, key) => list.reduce((total, d) => total + d[key], 0);
  const kcal = sum(burned, "kcal");
  return { kcal, count: burned.length, mean: burned.length ? Math.round(kcal / burned.length) : 0,
    hr: pulse.length ? Math.round(sum(pulse, "hr") / pulse.length) : 0 };
}
