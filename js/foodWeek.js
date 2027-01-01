// Итоги недели: калории по дням рядом с целью, средние, вес и тренировки.
import { h, clear, iconBtn, fmtNum } from "./ui.js";
import { watchCollection } from "./db.js";
import { fmtWeight } from "./store.js";
import { getLang } from "./i18n.js";
import { addDays, isSameDay, weekStart, weekStats } from "./food.js";
import { pageSheet } from "./foodList.js";
import { foodStrings } from "./foodStrings.js";

const PLOT = 132; // высота столбцов, px

/** data() → { meals, weights, goals, spentOn }; spentOn(t) — расход того дня по часам, 0 — неизвестен; openDay(t) показывает день на главном экране; advise — разбор с ИИ, null — нечем. */
export function openWeek(data, openDay, advise) {
  const S = foodStrings(), lang = getLang();
  let start = weekStart(Date.now()), sessions = [];
  const box = h("div", { class: "stack" });
  const date = (t, options) => new Date(t).toLocaleDateString(lang, options);

  function chart(days, goal) {
    const top = Math.max(goal || 0, ...days.map(d => d.kcal), 1) * 1.05;
    return h("div", { class: "fd-week-chart" },
      goal ? h("div", { class: "fd-week-goal", style: `bottom:${Math.round(goal / top * PLOT) + 22}px`, "aria-hidden": "true" }) : null,
      days.map(d => h("button", { class: "fd-week-day" + (isSameDay(d.t, Date.now()) ? " today" : ""), type: "button", disabled: d.t > Date.now(),
        "aria-label": `${date(d.t, { weekday: "long", day: "numeric", month: "long" })}: ${d.count ? `${d.kcal} ${S.kcal}` : S.noRecords}`,
        onclick: () => { sh.close(); openDay(d.t); } },
        h("span", { class: "fd-week-value" }, d.count ? String(d.kcal) : ""),
        h("span", { class: "fd-week-bar", style: `height:${d.count ? Math.max(3, Math.round(d.kcal / top * PLOT)) : 0}px` }),
        h("small", {}, date(d.t, { weekday: "short" })))));
  }

  const fact = (label, value, note) => h("div", { class: "fd-fact" }, h("small", {}, label), h("strong", {}, value), note ? h("small", {}, note) : null);

  function paint() {
    const { meals, weights, goals, spentOn } = data(), week = weekStats({ meals, weights, sessions }, start, Date.now());
    const next = iconBtn("chevronRight", S.nextWeek, () => { start = addDays(start, 7); paint(); });
    next.disabled = isSameDay(start, weekStart(Date.now()));
    const { weight } = week, change = weight?.change ?? null;
    const spent = week.days.map(d => spentOn(d.t)).filter(Boolean);
    clear(box).append(
      h("div", { class: "fd-days" }, iconBtn("chevronLeft", S.prevWeek, () => { start = addDays(start, -7); paint(); }),
        h("h2", { "aria-live": "polite" }, `${date(start, { day: "numeric", month: "short" })} – ${date(addDays(start, 6), { day: "numeric", month: "short" })}`), next),
      h("section", { class: "pg-card" }, h("div", { class: "panel-head" }, h("h3", {}, S.weekKcal),
        goals.kcal ? h("small", { class: "fd-goal-key" }, S.goalLine(goals.kcal)) : null), chart(week.days, goals.kcal)),
      h("section", { class: "pg-card fd-facts" },
        fact(S.meanKcal, week.kcal === null ? "–" : `${week.kcal} ${S.kcal}`, goals.kcal ? S.goalNote(`${goals.kcal} ${S.kcal}`) : ""),
        ...(spent.length ? [fact(S.meanSpent, `${Math.round(spent.reduce((a, b) => a + b, 0) / spent.length / 10) * 10} ${S.kcal}`, S.spentDays(spent.length))] : []),
        fact(S.meanProtein, week.p === null ? "–" : `${week.p} ${S.g}`, goals.p ? S.goalNote(`${fmtNum(goals.p)} ${S.g}`) : ""),
        fact(S.weightLabel, weight ? fmtWeight(weight.kg) : "–",
          change === null ? "" : Math.abs(change) < 0.05 ? S.weightSame : S.weightChange(`${change > 0 ? "+" : "−"}${fmtWeight(Math.abs(change))}`)),
        fact(S.workouts, String(week.workouts), [week.minutes ? S.minutes(week.minutes) : "", week.burned ? S.burnedWeek(week.burned) : ""].filter(Boolean).join(", "))),
      h("p", { class: "fd-note" }, S.weekNote),
      ...(advise ? [h("button", { class: "btn", type: "button", onclick: advise }, S.adviceWeek)] : []));
  }

  const off = watchCollection("sessions", docs => { sessions = docs; if (box.isConnected) paint(); }, e => console.warn("food week:", e));
  const sh = pageSheet(box, { title: S.weekTitle, full: true, onClose: off });
  paint();
}
