// Страница «Еда» без браузера: расчёты, разбор ответа ИИ, цена, переводы.
import { test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";

const { window } = new JSDOM("", { url: "https://test.invalid" });
for (const k of ["window", "document", "localStorage"]) globalThis[k] = window[k];
const { cleanItem, isEmptyItem, scaleItem, portionOf, totals, readMeal, addDays, mealsOfDay, isSameDay, frequentMeals, weekStart, weekStats } = await import("../js/food.js");
const { SERVICES, findService, serviceOfKey } = await import("../js/foodAi.js");
const { readAnswer } = await import("../js/foodEstimate.js");
const { claudeText, claudeCost } = await import("../js/foodClaude.js");
const { statusError, openrouterText, googleText, googleCost, usableModels } = await import("../js/foodRest.js");
const { foodStrings } = await import("../js/foodStrings.js");
const { setLang } = await import("../js/i18n.js");

test("weight scales calories and macros from the last known values", () => {
  const rice = cleanItem({ name: " Рис ", grams: 200, kcal: 260, p: 5.4, f: 0.6, c: 56 });
  assert.deepEqual(scaleItem(rice, 300), { name: "Рис", grams: 300, kcal: 390, p: 8.1, f: 0.9, c: 84 });
  // Набор «1», «15», «150» не накапливает ошибку: каждый раз считаем от исходных значений.
  assert.equal(scaleItem(rice, 1).kcal, 1);
  assert.equal(scaleItem(rice, 150).kcal, 195);
  assert.equal(scaleItem(rice, 0).kcal, 260, "an erased weight keeps the numbers");
  assert.equal(scaleItem(cleanItem({ kcal: 100 }), 50).kcal, 100, "unknown weight cannot be a base");
});

test("bad numbers never reach the diary", () => {
  assert.deepEqual(cleanItem({ name: null, grams: -5, kcal: "abc", p: Infinity, f: NaN }), { name: "", grams: 0, kcal: 0, p: 0, f: 0, c: 0 });
  assert.ok(isEmptyItem(cleanItem(undefined)));
  assert.equal(cleanItem({ kcal: 1e9 }).kcal, 20000);
  assert.deepEqual(totals([{ kcal: 100.4, p: 0.1 }, { kcal: 50.4, p: 0.2 }, null]), { kcal: 151, p: 0.3, f: 0, c: 0 });
});

test("diary reads only its own documents and survives what the database does to arrays", () => {
  assert.equal(readMeal({ id: "settings", t: 1 }), null);
  assert.equal(readMeal({ id: "food-1" }), null);
  assert.equal(readMeal(null), null);
  const meal = readMeal({ id: "food-1", t: 5, items: { 0: { name: "Суп", kcal: 90 }, 2: { name: "Хлеб", kcal: 70 } } });
  assert.deepEqual(meal.items.map(i => i.name), ["Суп", "Хлеб"]);
  assert.equal(meal.aiKcal, null);
  assert.deepEqual(readMeal({ id: "food-2", t: 5 }).items, []);
});

test("days are calendar days", () => {
  const evening = new Date(2026, 2, 28, 23, 50).getTime();
  assert.ok(isSameDay(addDays(evening, 1), new Date(2026, 2, 29, 1)));
  const meals = [{ t: evening }, { t: evening + 20 * 60000 }, { t: evening - 3600000 }];
  assert.deepEqual(mealsOfDay(meals, evening).map(m => m.t), [evening - 3600000, evening]);
});

const code = read => { try { read(); } catch (e) { return e.code; } };

test("a portion scales everything, even without a weight", () => {
  assert.deepEqual(portionOf({ name: "Суп", grams: 0, kcal: 151, p: 7.5, f: 3, c: 10 }, 1.5), { name: "Суп", grams: 0, kcal: 227, p: 11.3, f: 4.5, c: 15 });
});

const dish = (t, title, kcal = 100, p = 10) => ({ id: "food-" + t + title, t, title, items: [cleanItem({ name: "x", kcal, p })] });

test("frequent dishes: the latest entry of each, most frequent first", () => {
  const now = new Date(2026, 5, 20, 12).getTime(), ago = n => addDays(now, -n);
  const meals = [dish(ago(1), "Суп"), dish(ago(9), "Каша", 200), dish(ago(2), "каша ", 300), dish(ago(70), "Торт"), dish(ago(71), "Торт"), dish(ago(3), ""), dish(ago(3), "Вода", 0)];
  assert.deepEqual(frequentMeals(meals, now).map(m => [m.title, m.items[0].kcal]), [["каша ", 300], ["Суп", 100]]);
  assert.equal(frequentMeals(meals, now, 1).length, 1);
});

test("week summary: Monday to Sunday, averages without today and empty days", () => {
  const now = new Date(2026, 2, 26, 15).getTime(); // четверг; в эту неделю в Европе переводят часы
  const start = weekStart(now), on = (i, hour) => new Date(2026, 2, 23 + i, hour).getTime();
  assert.equal(start, new Date(2026, 2, 23).getTime());
  assert.equal(weekStart(on(6, 23)), start, "Sunday evening is still this week");
  const meals = [dish(on(0, 8), "a", 1000, 50), dish(on(0, 20), "b", 800, 40), dish(on(2, 9), "c", 2200, 110), dish(on(3, 9), "today", 300, 5), dish(on(-1, 9), "before", 9000)];
  const weights = [{ t: on(-9, 8), weight: 82 }, { t: on(2, 8), weight: 80.5 }, { t: on(1, 8), weight: 81 }, { t: on(8, 8), weight: 70 }];
  const sessions = [{ status: "done", startedAt: on(1, 18), durationMin: 61.6 }, { status: "done", startedAt: on(6, 23) }, { status: "active", startedAt: on(3, 9) }, { status: "done", startedAt: on(7, 0) }];
  const week = weekStats({ meals, weights, sessions }, start, now);
  assert.deepEqual(week.days.map(d => d.kcal), [1800, 0, 2200, 300, 0, 0, 0]);
  assert.deepEqual([week.kcal, week.p, week.full, week.workouts, week.minutes], [2000, 100, 2, 2, 62]);
  assert.deepEqual(week.weight, { kg: 80.5, change: -1.5 });
  const next = weekStats({ meals: [], weights: [weights[1]], sessions: [] }, addDays(start, 7), now);
  assert.deepEqual([next.kcal, next.p, next.weight, next.workouts], [null, null, null, 0]);
  assert.equal(weekStats({ meals: [], weights: [weights[1]] }, start, now).weight.change, null, "one weigh-in is not a change");
});

test("AI answer becomes diary items", () => {
  const lunch = JSON.stringify({ is_food: true, title: "Обед", comment: "Масло на глаз", items: [
    { name: "Гречка", grams: 180.4, kcal: 198, protein: 7.2, fat: 2.1, carbs: 38 }, { name: "", grams: 0, kcal: 0, protein: 0, fat: 0, carbs: 0 }] });
  const expected = { isFood: true, title: "Обед", comment: "Масло на глаз", items: [{ name: "Гречка", grams: 180, kcal: 198, p: 7.2, f: 2.1, c: 38 }] };
  assert.deepEqual(readAnswer(lunch), expected);
  assert.deepEqual(readAnswer("```json\n" + lunch + "\n```"), expected, "some models wrap the answer");
  assert.equal(readAnswer('{"is_food":false,"title":"","items":[],"comment":""}').isFood, false);
  assert.equal(readAnswer('{"is_food":true,"items":[]}').isFood, false, "nothing to log");
  assert.equal(readAnswer('{"is_food":true,"items":"рис"}').isFood, false);
  for (const broken of ["", "{", "Это рис", "[]"]) assert.equal(code(() => readAnswer(broken)), "answer", broken);
});

test("each service: text, refusal and a cut off answer are told apart", () => {
  const cases = [
    [claudeText, (stop, text) => ({ stop_reason: stop, content: [{ type: "thinking", thinking: "" }, { type: "text", text }] }), "end_turn", ["refusal"], ["max_tokens", "schema_enforcement_failed"]],
    [openrouterText, (stop, content) => ({ choices: [{ finish_reason: stop, message: { content } }] }), "stop", ["content_filter"], ["length", "error"]],
    [googleText, (stop, text) => ({ candidates: [{ finishReason: stop, content: { parts: [{ thought: true, text: "мысли" }, { text }] } }] }), "STOP", ["SAFETY", "PROHIBITED_CONTENT"], ["MAX_TOKENS", "OTHER"]]
  ];
  for (const [read, make, done, refused, cut] of cases) {
    assert.equal(read(make(done, "{}")), "{}");
    for (const stop of refused) assert.equal(code(() => read(make(stop, ""))), "refusal", stop);
    for (const stop of cut) assert.equal(code(() => read(make(stop, "{}"))), "answer", stop);
    assert.equal(code(() => read(make(done, ""))), "answer", read.name + " empty");
  }
  assert.equal(code(() => openrouterText({ choices: [{ finish_reason: "stop", message: { refusal: "no", content: null } }] })), "refusal");
  assert.equal(code(() => openrouterText({})), "answer");
  assert.equal(code(() => googleText({ promptFeedback: { blockReason: "SAFETY" } })), "refusal");
  assert.equal(code(() => googleText({})), "answer");
});

test("server errors get the right explanation", () => {
  const of = (status, error) => statusError(status, error).code;
  assert.equal(of(400, { message: "API key not valid.", details: [{ reason: "API_KEY_INVALID" }] }), "key", "Google answers 400 to a wrong key");
  assert.deepEqual([401, 402, 403, 404, 408, 429, 500, 502, 504, 400, 0].map(s => of(s, { message: "x" })),
    ["key", "credit", "denied", "model", "timeout", "limit", "busy", "busy", "timeout", "request", "request"]);
  assert.equal(of(403, { message: "Key limit exceeded (total limit)" }), "credit");
  assert.equal(statusError(400, { message: "User location is not supported" }).detail, "User location is not supported");
  assert.equal(statusError(500, undefined).detail, "");
});

test("cost is shown only when it is known", () => {
  const [opus] = findService("claude").models, [gemini] = findService("google").models;
  const usage = { input_tokens: 2500, output_tokens: 1000 };
  assert.equal(claudeCost({ model: opus.id, usage }, opus), 0.03);
  assert.equal(claudeCost({ model: "claude-opus-4-8", usage }, opus), null, "answered by the fallback model");
  assert.equal(googleCost({ promptTokenCount: 2000, candidatesTokenCount: 400, thoughtsTokenCount: 400 }, gemini), 0.009, "thinking is paid as output");
  assert.equal(googleCost(undefined, gemini), null);
  assert.equal(googleCost({}, undefined), null);
});

test("the service is recognised by its key", () => {
  assert.deepEqual(["sk-or-v1-1", "AIzaSy1", "AQ.1", "sk-ant-1", "sk-1", ""].map(k => serviceOfKey(k)?.id), ["openrouter", "google", "google", "claude", undefined, undefined]);
  assert.equal(findService(null).id, "openrouter");
  assert.equal(findService("gone").id, "openrouter");
});

test("only OpenRouter models that can do the job are offered", () => {
  const model = (id, change = {}) => ({ id, name: id.toUpperCase(), pricing: { prompt: "0.0000015", completion: "0.0000075" }, architecture: { input_modalities: ["text", "image"], output_modalities: ["text"] },
    supported_parameters: ["structured_outputs", "response_format", "max_tokens"], ...change });
  const list = usableModels([model("b"), model("a"), model("a:free"), model("a:batch"), model("blind", { architecture: { input_modalities: ["text"], output_modalities: ["text"] } }),
    model("painter", { architecture: { input_modalities: ["image"], output_modalities: ["image", "text"] } }), model("loose", { supported_parameters: ["max_tokens"] }),
    model("router", { pricing: { prompt: "-1", completion: "-1" } }), { id: "bare" }]);
  assert.deepEqual(list.map(m => m.id), ["a", "a:free", "b"]);
  assert.deepEqual(list[0].price.map(p => Number(p.toFixed(2))), [1.5, 7.5]);
});

test("Russian and English texts have the same keys", () => {
  const shape = v => (v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map(k => [k, shape(v[k])])) : typeof v);
  setLang("ru");
  const ru = foodStrings();
  setLang("en");
  const en = foodStrings();
  assert.notEqual(ru, en);
  assert.deepEqual(shape(ru), shape(en));
  for (const texts of [ru.keyHelp, ru.photoPrivacy]) assert.deepEqual(Object.keys(texts).sort(), SERVICES.map(s => s.id).sort());
});
