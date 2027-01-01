// Данные часов, сохранённые в тренировке: watch: { kcal, hr, max }. Без DOM и сети: этим пользуется и сервер «Еды».
// Откуда они берутся — js/watch.js.

/** Данные часов у тренировки, пригодные для показа: чего нет, то 0. */
export function watchOf(session) {
  const value = k => (Number(session?.watch?.[k]) > 0 ? Math.round(Number(session.watch[k])) : 0);
  return { kcal: value("kcal"), hr: value("hr"), max: value("max") };
}

/** Итог по тренировкам: сколько сожжено, у скольких из них есть калории, сколько в среднем за одну и средний пульс. */
export function watchTotals(sessions) {
  const data = sessions.map(watchOf), burned = data.filter(d => d.kcal), pulse = data.filter(d => d.hr);
  const sum = (list, key) => list.reduce((total, d) => total + d[key], 0);
  const kcal = sum(burned, "kcal");
  return { kcal, count: burned.length, mean: burned.length ? Math.round(kcal / burned.length) : 0,
    hr: pulse.length ? Math.round(sum(pulse, "hr") / pulse.length) : 0 };
}
