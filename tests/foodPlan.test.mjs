// Подсказка цели: проверяем на придуманном человеке, у которого расход известен заранее.
import { test } from "node:test";
import assert from "node:assert/strict";
import { addDays } from "../js/food.js";
import { dayKey } from "../js/watchData.js";
import { aimKcal, aimOf, energyUse, isLight, factorOf, planNews, readGoals, roughUse, trainingUse, weeklyChange } from "../js/foodPlan.js";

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

test("no advice from the entries until there is enough to go on", () => {
  const all = person();
  assert.deepEqual(energyUse({ meals: [], weights: all.weights }, now), {});
  assert.deepEqual(energyUse({ meals: all.meals, weights: [] }, now), {});
  assert.deepEqual(energyUse(person({ days: 20, every: 7 }), now), {}, "once a week is not enough so soon");
  assert.deepEqual(energyUse(person({ days: 9 }), now), {});
  assert.deepEqual(energyUse(person({ days: 13, every: 3 }), now), {}, "too short to tell water from fat");
  assert.deepEqual(energyUse({ meals: all.meals.filter(m => m.t > day(10)), weights: all.weights }, now), {});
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

test("a rough use from height, age and weight, for adults only", () => {
  const he = { sex: "m", height: 178, born: 1998 }, she = { sex: "f", height: 165, born: 1991 }; // в 2026 году 28 и 35 лет
  assert.deepEqual(roughUse(he, 73, now), { use: 2500, kg: 73, rest: 1707.5, training: 0, watch: false, rough: "middle" }); // (730 + 1112,5 − 140 + 5) × 1,45 = 2475
  assert.deepEqual(roughUse(she, 60, now), { use: 1900, kg: 60, rest: 1295.25, training: 0, watch: false, rough: "middle" }); // (600 + 1031,25 − 175 − 161) × 1,45 = 1878
  assert.equal(aimKcal(roughUse(he, 73, now), "lose"), 2100);
  assert.equal(roughUse({ sex: "f", height: 140, born: 1936 }, 38, now).use, 1200, "never below 1200");
  for (const [body, kg] of [[{}, 73], [{ ...he, sex: "" }, 73], [{ ...he, height: 17 }, 73], [{ ...he, born: 0 }, 73], [{ ...he, born: 2010 }, 73], [he, 0]])
    assert.deepEqual(roughUse(body, kg, now), {}, JSON.stringify([body, kg]));
  assert.deepEqual([isLight(178, 58), isLight(178, 59), isLight(0, 40)], [true, false, false]);
});

test("the rough use follows the usual day and the logged workouts", () => {
  const he = { sex: "m", height: 178, born: 1998 }, use = (extra, minutes) => { const { use, training, rough } = roughUse({ ...he, ...extra }, 73, now, { kcal: 73 * 4 * minutes / 60, watch: false }); return [use, training, rough]; };
  assert.deepEqual(use({ day: "sit" }, 0), [2200, 0, "day"]); // весь день на диване: 1707,5 × 1,3 = 2220
  assert.deepEqual(use({ day: "sit" }, 180 / 7), [2350, 130, "day"], "three hours of training a week");
  assert.deepEqual(use({ day: "walk" }, 0), [2550, 0, "day"]);
  assert.deepEqual(use({ day: "work" }, 0), [3000, 0, "day"]);
  assert.deepEqual(use({}, 60), [2500, 0, "middle"], "the average already includes workouts");
  assert.deepEqual(use({ day: "sit", factor: 1.4 }, 60), [2400, 0, "ai"], "so does the estimate of the AI");
  assert.deepEqual(use({ day: "work" }, 1000), [4100, 4870, "day"], "never more than people can use");
  const rest = { rest: 1707.5 };
  assert.deepEqual([2400, 1500, 9000, 0].map(kcal => factorOf(kcal, rest)), [1.406, 0, 0, 0]);
  assert.equal(factorOf(2400, {}), 0);
});

test("training time is averaged over four weeks", () => {
  const done = (ago, durationMin) => ({ status: "done", startedAt: day(ago) + 18 * 36e5, durationMin }), near1 = (list, expected) => near(trainingUse(list, 15, now).kcal, expected, 0.05); // при 15 кг минута стоит 1 ккал
  assert.deepEqual(trainingUse([], 15, now), { kcal: 0, watch: false });
  near1([done(40, 60), done(27, 60), done(20, 80), done(13, 70), done(2, 70)], 10); // 280 мин за 28 дней, старая не в счёт
  near1([done(3, 70), done(1, 70)], 10); // начал три дня назад: делим хотя бы на две недели
  near1([done(100, 60)], 0);
  near1([done(50, 60), done(5, null), done(4, 900), done(3, 0)], 45 * 3 / 28); // длительность неизвестна или забыли закончить
  near1([done(50, 60), { ...done(5, 60), status: "active" }, null], 0);
});

test("the watch replaces the estimate of a workout, and the goal follows it", () => {
  const done = (ago, kcal) => ({ status: "done", startedAt: day(ago) + 18 * 36e5, durationMin: 60, ...(kcal ? { watch: { kcal } } : {}) });
  const he = { sex: "m", height: 178, born: 1998, day: "sit" }, list = kcal => [27, 24, 20, 17, 13, 10, 6, 3, 40].map(ago => done(ago, kcal)); // последняя старая: делим на все 28 дней
  const guess = trainingUse(list(0), 80, now), measured = trainingUse(list(560), 80, now);
  near(guess.kcal, 8 * 320 / 28, 3);
  near(measured.kcal, 8 * 560 / 28, 5);
  assert.deepEqual([guess.watch, measured.watch], [false, true]);
  near(trainingUse([...list(0).slice(1), done(27, 560)], 80, now).kcal, (7 * 320 + 560) / 28, 3, "the others are still estimated");
  const before = roughUse(he, 80, now, guess), after = roughUse(he, 80, now, measured);
  assert.deepEqual([before.watch, after.watch, after.use - before.use], [false, true, 50]); // 70 ккал в день, с округлением до 50
  assert.ok(aimKcal(after, "keep") > aimKcal(before, "keep"));
  assert.equal(roughUse({ ...he, factor: 1.4 }, 80, now, measured).watch, false, "the AI figure already includes workouts");
});

test("whole days from the watch replace the usual day and the AI figure", () => {
  const he = { sex: "m", height: 178, born: 1998, day: "sit", factor: 1.4 }, rest = 1707.5;
  const days = (n, a, h = 20) => Object.fromEntries(range(n, 1).map(ago => [dayKey(day(ago)), { a, m: 1440, h }]));
  const use = list => { const { use, rough, worn, watch } = roughUse(he, 73, now, undefined, list); return [use, rough, worn, watch]; };
  assert.deepEqual(use(days(7, 700)), [2700, "watch", 7, true]); // (1707,5 + 700) / 0,9 = 2675
  assert.equal(use(days(4, 700))[1], "ai", "too few days");
  assert.equal(use(days(20, 700, 6))[1], "ai", "the watch was mostly off");
  assert.equal(use({ ...days(4, 700), [dayKey(now)]: { a: 90, m: 900, h: 15 } })[1], "ai", "today is not over");
  assert.equal(use(days(7, 9000))[0], Math.round(rest * 2.4 / 50) * 50, "never more than people can use");
  assert.equal(use(days(7, 1))[0], 1900, "a day in bed");
  const plan = roughUse(he, 73, now, undefined, days(7, 700)), goals = { kcal: 1800, aim: "lose", at: now - 864e5 };
  assert.equal(planNews(plan, goals, 0, now), "update", "the first result of the watch is offered at once");
  assert.equal(planNews(plan, goals, now - 864e5, now), null);
});

test("the direction is read from the calories, and a saved goal is checked", () => {
  const plan = { use: 2600, kg: 80 };
  assert.deepEqual([2150, 2560, 2600, 2700, 0].map(kcal => aimOf(plan, kcal)), ["lose", "keep", "keep", "gain", ""]);
  assert.equal(aimOf({}, 2000), "");
  const empty = { kcal: 0, p: 0, f: 0, c: 0, aim: "", at: 0, sex: "", height: 0, born: 0, day: "", factor: 0 };
  assert.deepEqual(readGoals(), empty);
  assert.deepEqual(readGoals({ id: "foodGoals", kcal: "2000", aim: "fly", sex: "x", height: 17, born: 5, at: null, day: "constructor", factor: 9 }), { ...empty, kcal: 2000 });
  const full = { kcal: 2100, p: 120, f: 0, c: 0, aim: "lose", at: 5, sex: "m", height: 178, born: 1998, day: "walk", factor: 1.52 };
  assert.deepEqual(readGoals({ id: "foodGoals", ...full }), full);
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
  assert.equal(planNews({}, {}, 0, now), null);
  assert.equal(planNews(plan, {}, 0, now), null, "without a goal its own button says it");
  assert.equal(planNews(plan, { kcal: 2000 }, 0, now), "first", "a goal typed by hand");
  assert.equal(planNews(plan, { kcal: 2000 }, now - 1, now), null, "already seen");
  assert.equal(planNews(plan, goals, 0, now), null, "still right");
  assert.equal(planNews({ use: 2450, kg: 77 }, goals, 0, now), "update");
  assert.equal(planNews({ use: 2450, kg: 77 }, { ...goals, at: addDays(now, -5) }, 0, now), null, "too soon");
  assert.equal(planNews({ use: 2450, kg: 77 }, goals, addDays(now, -2), now), null, "seen two days ago");
});
