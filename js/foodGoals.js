// Лист «Цель»: похудеть, держать вес или набрать — и сколько для этого калорий в день.
import { h, clear, haptic } from "./ui.js";
import { userUnit, unitLabel, fmtWeight } from "./store.js";
import { bodyweightToKg } from "./metrics.js";
import { NUTRIENTS } from "./food.js";
import { group, numberRow, pageSheet } from "./foodList.js";
import { AIM_IDS, DAY_IDS, SEXES, ageOf, aimKcal, aimOf, isAdult, isHeight, isLight, weeklyChange } from "./foodPlan.js";
import { foodStrings } from "./foodStrings.js";

/**
 * planOf(цель, вес) → расход: по записям, а пока их мало — примерный (rough). kg — последний вес, 0 — не записан.
 * fresh — открыли, чтобы уточнить прежнюю цель: сразу показываем новое число.
 * advise(цель, вес, apply) — сверка с ИИ; null — нечем. save(цель, вес): вес — если его вписали здесь.
 * → { refresh() }: догрузились тренировки, расход мог измениться.
 */
export function openGoalSheet({ goals, planOf, kg, fresh, advise, save, onClose }) {
  const S = foodStrings(), unit = userUnit(), next = { ...goals };
  let typedKg = 0, counted = fresh; // counted — на экране наше число, а не сохранённое раньше
  const plan = () => planOf(next, kg || typedKg);
  const start = plan(), known = start.use && !start.rough;

  const pressed = (buttons, id) => { for (const btn of buttons) btn.setAttribute("aria-pressed", String(btn.dataset.id === id)); };
  const choice = (ids, names, onPick) => ids.map(id => h("button", { type: "button", dataset: { id }, onclick: () => { haptic("light"); onPick(id); } }, names[id]));
  const aims = choice(AIM_IDS, S.aims, id => { next.aim = id; count(); });
  const sexes = choice(SEXES, S.sexes, id => { next.sex = id; changed(); });
  const days = choice(DAY_IDS, S.days, id => { next.day = id; next.factor = 0; changed(); }); // сказал сам — оценка ИИ больше не нужна

  const number = key => v => { next[key] = Math.round(v); };
  const kcal = numberRow(S.calories, S.kcal, goals.kcal, v => { next.kcal = Math.round(v); next.aim = ""; paint(); });
  const height = numberRow(S.height, S.cm, goals.height, v => { next.height = Math.round(v); changed(); });
  const age = numberRow(S.age, S.years(ageOf(goals.born)), ageOf(goals.born), v => {
    next.born = v ? new Date().getFullYear() - Math.round(v) : 0;
    age.el.lastChild.textContent = S.years(Math.round(v));
    changed();
  });
  const weight = kg ? null : numberRow(S.weightLabel, unitLabel(unit), 0, v => { typedKg = bodyweightToKg(v, unit) || 0; changed(); });

  const result = h("div", { class: "fd-plan", "aria-live": "polite" });
  const adviseBtn = advise && h("button", { class: "btn small fd-advise", type: "button", onclick: () => advise(next, kg || typedKg, factor => {
    next.aim ||= aimOf(plan(), next.kcal);
    next.factor = factor;
    changed();
  }) }, S.adviceGoal);
  const about = known ? null : h("details", { class: "fd-more", open: !start.use || start.rough === "middle" }, h("summary", {}, S.aboutTitle),
    // Часы сами видят, как проходит день: спрашивать незачем.
    group([start.rough === "watch" ? null : h("div", { class: "fd-row fd-day" },h("span", { class: "grow" }, h("span", {}, S.day), h("small", {}, S.dayHint)), h("div", { class: "fd-seg", role: "group", "aria-label": S.day }, days)),
      h("div", { class: "fd-row" }, h("span", { class: "grow" }, S.sex), h("div", { class: "fd-seg", role: "group", "aria-label": S.sex }, sexes)),
      height.el, age.el, weight?.el]));

  /** Калории по выбранной цели. Пока считать не из чего или цель вредна, числа нет. */
  function count() {
    const p = plan();
    counted = true;
    next.kcal = p.use && !(next.aim === "lose" && isLight(next.height, p.kg)) ? aimKcal(p, next.aim) : 0;
    kcal.set(next.kcal);
    paint();
  }
  /** Рост, возраст, пол или вес: число, вписанное руками, остаётся как есть. */
  function changed() { if (next.aim) count(); else paint(); }

  /** Чего не хватает, чтобы показать число. */
  function missing() {
    const years = ageOf(next.born);
    if (!next.aim) return S.goalStart;
    if (plan().use) return S.goalLight;
    return years >= 10 && years < 18 ? S.goalMinor : S.goalAsk;
  }

  /** Прогноз идёт за числом, даже если его вписали руками. */
  function paint() {
    const p = plan(), change = weeklyChange(p, next.kcal);
    pressed(aims, next.aim || aimOf(p, next.kcal));
    pressed(sexes, next.sex);
    pressed(days, next.day);
    if (adviseBtn) adviseBtn.hidden = !p.use;
    result.classList.remove("fd-error");
    clear(result).append(...(next.kcal ? [h("strong", {}, String(next.kcal)), h("span", {}, S.kcalPerDay)] : [h("p", {}, missing())]),
      ...(next.kcal && change !== null ? [h("p", {}, S.forecast[aimOf(p, next.kcal)](fmtWeight(Math.abs(change))))] : []),
      ...(p.use ? [h("p", { class: "fd-note" }, p.rough ? S.planRough[p.rough](p.use, p.training, p.watch, p.worn) : S.planUse(p.use))] : []));
  }

  const sh = pageSheet(h("form", { class: "stack fd-form", onsubmit: e => {
    e.preventDefault();
    if (!next.kcal && (next.aim || !NUTRIENTS.some(k => next[k] || goals[k]))) {
      haptic("error");
      result.classList.add("fd-error"); // чего не хватает, там уже написано
      if (about) about.open = true;
      if (next.aim) [[height, isHeight(next.height)], [age, isAdult(next.born)], [weight, kg || typedKg]].find(([field, ok]) => field && !ok)?.[0].input.focus();
      return;
    }
    save({ ...next, at: Date.now() }, typedKg);
    haptic("success");
    sh.close();
  } },
    h("div", { class: "fd-seg fd-aims", role: "group", "aria-label": S.goalTitle }, aims), result, adviseBtn, about,
    h("details", { class: "fd-more" }, h("summary", {}, S.manualLong),
      group([kcal, numberRow(S.protein, S.g, goals.p, number("p")), numberRow(S.fat, S.g, goals.f, number("f")), numberRow(S.carbs, S.g, goals.c, number("c"))].map(f => f.el))),
    h("button", { class: "btn primary", type: "submit" }, S.save)), { title: S.goalTitle, onClose });
  const refresh = () => { if (counted) changed(); else paint(); };
  refresh();
  return { refresh };
}
