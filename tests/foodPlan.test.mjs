// Подсказка цели: проверяем на придуманном человеке, у которого расход известен заранее.
import { test } from "node:test";
import assert from "node:assert/strict";
import { addDays } from "../js/food.js";
import { aimKcal, energyUse, planNews, weeklyChange } from "../js/foodPlan.js";

const now = new Date(2026, 3, 20, 15).getTime(); // в этот отрезок попадает перевод часов
const day = ago => addDays(new Date(2026, 3, 20, 0).getTime(), -ago);
const meal = (ago, kcal, hour = 13) => ({ t: day(ago) + hour * 36e5, items: [{ kcal }] });
const range = (from, to) => Array.from({ length: from - to + 1 }, (_, i) => from - i); // дни назад, старые впереди
const WAVE = [0.3, -0.4, 0.1, 0.5, -0.2, -0.5, 0.2]; // вода: вес гуляет изо дня в день

/** Человек тратит use, ест eat; взвешивается утром каждые every дней. */
function person({ days = 28, use = 2600, eat = 2200, kg = 80, every = 1 } = {}) {
  const list = range(days, 1);
  return { meals: list.flatMap(ago => [meal(ago, eat * 0.4 + (ago % 3 - 1) * 90, 9), meal(ago, eat * 0.6, 19)]),
    weights: range(days, 0).filter(ago => (days - ago) % every === 0).map(ago => ({ t: day(ago) + 8 * 36e5, weight: kg + (eat - use) / 7700 * (days - ago) + WAVE[ago % 7] })) };
}
const near = (value, expected, by, note) => assert.ok(Math.abs(value - expected) <= by, `${note || ""} ${value} is not within ${by} of ${expected}`);

test("real use is found while losing, holding and gaining", () => {
  for (const eat of [2100, 2600, 2900]) near(energyUse(person({ eat }), now).use, 2600, 100, "eats " + eat);
  near(energyUse(person({ use: 1800, eat: 1500, kg: 58 }), now).use, 1800, 100, "a small person");
  near(energyUse(person({ days: 22, every: 3 }), now).use, 2600, 250, "a weigh-in every three days");
  near(energyUse(person({ days: 16 }), now).use, 2600, 250, "two weeks of daily weigh-ins");
  near(energyUse(person(), now).kg, 80 - 400 / 7700 * 28, 0.3, "current weight");
});

test("no advice until there is enough to go on, and the missing part is named", () => {
  const all = person();
  assert.deepEqual(energyUse({ meals: [], weights: all.weights }, now), { need: "weight" });
  assert.deepEqual(energyUse({ meals: all.meals, weights: [] }, now), { need: "weight" });
  assert.deepEqual(energyUse(person({ days: 20, every: 7 }), now), { need: "weight" }, "once a week is not enough so soon");
  assert.deepEqual(energyUse(person({ days: 9 }), now), { need: "time" });
  assert.deepEqual(energyUse(person({ days: 13, every: 3 }), now), { need: "time" }, "too short to tell water from fat");
  assert.deepEqual(energyUse({ meals: all.meals.filter(m => m.t > day(10)), weights: all.weights }, now), { need: "time" });
});

test("half-written days, today and old entries do not spoil the result", () => {
  const all = person(), clean = energyUse(all, now).use;
  const half = all.meals.filter(m => ![day(5), day(12), day(20)].some(d => m.t > d && m.t < d + 864e5));
  half.push(meal(5, 300), meal(12, 250), meal(0, 400));
  near(energyUse({ meals: half, weights: all.weights }, now).use, clean, 60);
  // Месяц назад ел вдвое больше, потом неделю ничего не записывал: те дни уже не в счёт.
  const recent = person({ days: 21 });
  const old = range(34, 29).map(ago => meal(ago, 5000));
  assert.deepEqual(energyUse({ meals: [...old, ...recent.meals], weights: recent.weights }, now), energyUse(recent, now));
});

test("a mistyped weight gives no advice instead of a wrong one", () => {
  const all = person();
  all.weights.at(-1).weight = 50;
  assert.equal(energyUse(all, now).use, undefined);
  assert.equal(energyUse(person({ use: 900, eat: 700, kg: 80 }), now).use, undefined, "most of the food is not logged");
});

test("goals stay moderate", () => {
  const plan = { use: 2600, kg: 80 };
  assert.deepEqual(["lose", "keep", "gain"].map(aim => aimKcal(plan, aim)), [2150, 2600, 2800]);
  assert.equal(aimKcal({ use: 2000, kg: 120 }, "lose"), 1600, "never below 80% of the use");
  assert.equal(aimKcal({ use: 1300, kg: 60 }, "lose"), 1200, "never below 1200");
  near(weeklyChange(plan, 2150), -0.41, 0.01);
  assert.equal(weeklyChange(plan, 2600), 0);
  assert.equal(weeklyChange(plan, 1300), null, "too fast to promise");
  assert.equal(weeklyChange(plan, 1000), null);
  assert.equal(weeklyChange(plan, 0), null, "no goal yet");
});

test("the day screen offers a goal once and later only when it is out of date", () => {
  const plan = { use: 2600, kg: 80 }, goals = { kcal: 2150, aim: "lose", at: addDays(now, -20) };
  assert.equal(planNews({ need: "time" }, {}, 0, now), null);
  assert.equal(planNews(plan, {}, 0, now), null, "without a goal its own button says it");
  assert.equal(planNews(plan, { kcal: 2000 }, 0, now), "first", "a goal typed by hand");
  assert.equal(planNews(plan, { kcal: 2000 }, now - 1, now), null, "already seen");
  assert.equal(planNews(plan, goals, 0, now), null, "still right");
  assert.equal(planNews({ use: 2450, kg: 77 }, goals, 0, now), "update");
  assert.equal(planNews({ use: 2450, kg: 77 }, { ...goals, at: addDays(now, -5) }, 0, now), null, "too soon");
  assert.equal(planNews({ use: 2450, kg: 77 }, goals, addDays(now, -2), now), null, "seen two days ago");
});
