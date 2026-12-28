// Сервисы ИИ, к которым страница обращается со своим ключом пользователя прямо из браузера.
// Общий ключ сюда не попадает: с ним работает сервер (foodServer.js, worker/index.js).
import { openrouter, google } from "./foodRest.js";
import { claude } from "./foodClaude.js";
import { assertKey, estimate } from "./foodEstimate.js";
import { review } from "./foodReview.js";

/**
 * Сервис: { id, name, keysPage, sample, keyPattern, models: [{ id, name, price }], loadModels?, check(key, modelId), ask(…) }.
 * price — $ за миллион токенов [запрос, ответ]. Первая модель стоит по умолчанию.
 */
export const SERVICES = [openrouter, google, claude];
export const findService = id => SERVICES.find(s => s.id === id) || SERVICES[0];
/** Сервис по виду ключа; undefined, если ключ незнакомый. */
export const serviceOfKey = key => SERVICES.find(s => s.keyPattern.test(key));

/** Бесплатный запрос: проверяет ключ, не тратя денег. */
export async function checkKey(serviceId, key, modelId) {
  assertKey(key);
  await findService(serviceId).check(key, modelId);
}

export const estimateMeal = ({ serviceId, ...request }) => estimate(findService(serviceId), request);
export const reviewRecords = ({ serviceId, ...request }) => review(findService(serviceId), request);
