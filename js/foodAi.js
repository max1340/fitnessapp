// Оценка калорий по фото. Ключ вводит сам пользователь, запрос уходит прямо из браузера: для теста на
// 2–3 человек этого достаточно. Для публичного запуска ключ нужно убрать на сервер.
import { cleanItem, isEmptyItem, FoodAiError } from "./food.js";
import { openrouter, google } from "./foodRest.js";
import { claude } from "./foodClaude.js";

/**
 * Сервис: { id, name, keysPage, sample, keyPattern, models: [{ id, name, price }], loadModels?, check(key, modelId), ask(…) }.
 * price — $ за миллион токенов [запрос, ответ]. Первая модель стоит по умолчанию.
 */
export const SERVICES = [openrouter, google, claude];
export const findService = id => SERVICES.find(s => s.id === id) || SERVICES[0];
/** Сервис по виду ключа; undefined, если ключ незнакомый. */
export const serviceOfKey = key => SERVICES.find(s => s.keyPattern.test(key));

const number = { type: "number" };
const SCHEMA = {
  type: "object",
  properties: {
    is_food: { type: "boolean" },
    title: { type: "string" },
    items: {
      type: "array",
      items: {
        type: "object",
        properties: { name: { type: "string" }, grams: number, kcal: number, protein: number, fat: number, carbs: number },
        required: ["name", "grams", "kcal", "protein", "fat", "carbs"],
        additionalProperties: false
      }
    },
    comment: { type: "string" }
  },
  required: ["is_food", "title", "items", "comment"],
  additionalProperties: false
};

const systemPrompt = lang => `You estimate the nutrition of a meal from a photo for a personal food diary. The person will check your numbers and correct them.

- List each distinct food and drink on the photo as its own item. Keep a mixed dish (soup, salad, stew) as one item.
- Estimate the weight of each item in grams as served, using plates, cutlery, packaging and hands for scale.
- kcal, protein, fat and carbs are totals for that weight, in kcal and grams, not values per 100 g.
- Count the oil, butter, sauce or sugar that such a dish normally contains, inside the item it belongs to.
- If a nutrition label or a package weight is readable, use its numbers.
- What the person writes about the food is more reliable than the photo.
- title: a short name for the whole meal.
- comment: one short sentence naming the assumption that affects the calories most, so the person knows what to correct.
- If there is no food or drink on the photo, set is_food to false and return no items.

Write title, item names and comment in ${lang === "en" ? "English" : "Russian"}.`;

/** Для моделей, которые не принимают схему: тот же формат словами. */
const FORMAT = `Reply with a single JSON object and nothing else: {"is_food": boolean, "title": string, "items": [{"name": string, "grams": number, "kcal": number, "protein": number, "fat": number, "carbs": number}], "comment": string}`;

/** Пробел или кириллица не пройдут в заголовок запроса, а браузер назовёт это ошибкой сети. */
function assertKey(key) {
  if (!/^[\x21-\x7e]+$/.test(key)) throw new FoodAiError("key");
}

/** Бесплатный запрос: проверяет ключ, не тратя денег. */
export async function checkKey(serviceId, key, modelId) {
  assertKey(key);
  await findService(serviceId).check(key, modelId);
}

/** Текст ответа → данные для дневника. Схему соблюдают не все модели, поэтому проверяем всё сами. */
export function readAnswer(text) {
  let data;
  try { data = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)); } // бывает обёртка ```json
  catch { throw new FoodAiError("answer"); }
  const items = (Array.isArray(data?.items) ? data.items : [])
    .map(it => cleanItem({ ...it, p: it?.protein, f: it?.fat, c: it?.carbs })).filter(it => !isEmptyItem(it));
  return {
    isFood: data?.is_food !== false && items.length > 0,
    title: String(data?.title || "").trim().slice(0, 80),
    comment: String(data?.comment || "").trim().slice(0, 300),
    items
  };
}

/**
 * Оценка по фото. hint — уточнение пользователя, items — текущий список продуктов при пересчёте:
 * так ИИ не затирает то, что человек уже поправил руками. cost — доллары или null, если цена неизвестна.
 */
export async function estimateMeal({ serviceId, key, modelId, base64, hint = "", items = [], lang = "ru", signal }) {
  assertKey(key);
  const text = [
    "Estimate this meal.",
    items.length ? `Current list, possibly corrected by the person: ${JSON.stringify(items.map(it => ({ name: it.name, grams: it.grams, kcal: it.kcal, protein: it.p, fat: it.f, carbs: it.c })))}. Keep these values unless the note below changes them.` : "",
    hint ? `Note from the person: ${hint}` : ""
  ].filter(Boolean).join("\n\n");
  const ask = (system, schema) => findService(serviceId).ask({ key, modelId, system, text, base64, schema, signal });
  const answer = await ask(systemPrompt(lang), SCHEMA).catch(e => {
    if (e.code !== "request") throw e;
    return ask(systemPrompt(lang) + "\n\n" + FORMAT); // отклонённый запрос бесплатный; причина могла быть в схеме
  });
  return { ...readAnswer(answer.text), model: answer.model, cost: answer.cost };
}
