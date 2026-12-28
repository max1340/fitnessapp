// Задание для модели и разбор её ответа. Без DOM и списка сервисов: этот же код работает на сервере (worker/index.js).
import { cleanItem, isEmptyItem, paid, FoodAiError } from "./food.js";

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

const systemPrompt = lang => `You estimate the nutrition of a meal from a photo or a description for a personal food diary. The person will check your numbers and correct them.

- List each distinct food and drink as its own item. Keep a mixed dish (soup, salad, stew) as one item.
- Estimate the weight of each item in grams as served, using plates, cutlery, packaging and hands for scale. Without a photo, use a typical portion for every amount the person does not give.
- kcal, protein, fat and carbs are totals for that weight, in kcal and grams, not values per 100 g.
- Count the oil, butter, sauce or sugar that such a dish normally contains, inside the item it belongs to.
- If a nutrition label or a package weight is readable, use its numbers.
- What the person writes about the food is more reliable than the photo.
- title: a short name for the whole meal.
- comment: one short sentence naming the assumption that affects the calories most, so the person knows what to correct.
- If there is no food or drink on the photo or in the description, set is_food to false and return no items.

Write title, item names and comment in ${lang === "en" ? "English" : "Russian"}.`;

/** Для моделей, которые не принимают схему: тот же формат словами. */
const FORMAT = `{"is_food": boolean, "title": string, "items": [{"name": string, "grams": number, "kcal": number, "protein": number, "fat": number, "carbs": number}], "comment": string}`;

/** Пробел или кириллица не пройдут в заголовок запроса, а браузер назовёт это ошибкой сети. */
export function assertKey(key) {
  if (!/^[\x21-\x7e]+$/.test(key)) throw new FoodAiError("key");
}

export function parseAnswer(text) {
  try { return JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)); } // бывает обёртка ```json
  catch { throw new FoodAiError("answer"); }
}

/** Текст ответа → данные для дневника. Схему соблюдают не все модели, поэтому проверяем всё сами. */
export function readAnswer(text) {
  const data = parseAnswer(text);
  const items = (Array.isArray(data?.items) ? data.items : [])
    .map(it => cleanItem({ ...it, p: it?.protein, f: it?.fat, c: it?.carbs })).filter(it => !isEmptyItem(it));
  return {
    isFood: data?.is_food !== false && items.length > 0,
    title: String(data?.title || "").trim().slice(0, 80),
    comment: String(data?.comment || "").trim().slice(0, 300),
    items
  };
}

/** Один вопрос с ответом строго по схеме; модель её не приняла — спрашиваем ещё раз, описав формат словами. */
export async function askJson(service, request, system, schema, format) {
  assertKey(request.key);
  return service.ask({ ...request, system, schema }).catch(e => {
    if (e.code !== "request") throw e;
    return service.ask({ ...request, system: `${system}\n\nReply with a single JSON object and nothing else: ${format}` }); // отклонённый запрос бесплатный; причина могла быть в схеме
  });
}

/**
 * Оценка по фото (base64), по описанию (hint) или по обоим. items — текущий список продуктов при пересчёте:
 * так ИИ не затирает то, что человек уже поправил руками. cost — доллары или null, если цена неизвестна.
 */
export async function estimate(service, { key, modelId, base64 = "", hint = "", items = [], lang = "ru", signal }) {
  const text = [
    "Estimate this meal.",
    items.length ? `Current list, possibly corrected by the person: ${JSON.stringify(items.map(it => ({ name: it.name, grams: it.grams, kcal: it.kcal, protein: it.p, fat: it.f, carbs: it.c })))}. Keep these values unless the note below changes them.` : "",
    hint ? `${base64 ? "Note from" : "Description by"} the person: ${hint}` : ""
  ].filter(Boolean).join("\n\n");
  const answer = await askJson(service, { key, modelId, text, base64, signal }, systemPrompt(lang), SCHEMA, FORMAT);
  return { ...paid(answer.cost, () => readAnswer(answer.text)), model: answer.model, cost: answer.cost };
}
