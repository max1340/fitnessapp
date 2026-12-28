// Чем считать: общим ключом через сервер или своим ключом, который лежит на этом устройстве.
import { getSpaceUser, lsGetUser, lsSetUser } from "./db.js";
import { FoodAiError } from "./food.js";
import { findService, estimateMeal, reviewRecords } from "./foodAi.js";
import { accessSettled, askServer, foodOpen, sharedReady } from "./foodServer.js";

// Ключ и модель запоминаются отдельно для каждого сервиса.
const get = slot => lsGetUser(getSpaceUser(), "food:" + slot);
const put = (slot, value) => lsSetUser(getSpaceUser(), "food:" + slot, value);

export const ownService = () => findService(get("service"));
export const ownKey = (service = ownService()) => get("key:" + service.id) || "";
export const ownModel = (service = ownService()) => get("model:" + service.id) || service.models[0].id;
export const removeOwnKey = service => put("key:" + service.id, "");
export const useShared = () => put("source", "");

/** false — память устройства заполнена или закрыта, ключ не сохранился. */
export function saveOwn(service, key, modelId) {
  if (key) {
    put("key:" + service.id, key);
    if (ownKey(service) !== key) return false;
  }
  put("model:" + service.id, modelId);
  put("service", service.id);
  put("source", "own");
  return true;
}

/** Общий ключ стоит по умолчанию у всех, кому он открыт; свой используется, если его выбрали в настройках. */
export const usesShared = () => sharedReady() && !(get("source") === "own" && ownKey());
export const canCount = () => foodOpen() && (usesShared() || !!ownKey());

/** shared() спрашивает сервер, own(ключ) — сам сервис ИИ. */
async function withKey(shared, own) {
  await accessSettled();
  if (!canCount()) throw new FoodAiError("nokey");
  if (usesShared()) return shared();
  const service = ownService();
  return own({ serviceId: service.id, key: ownKey(service), modelId: ownModel(service) });
}

/** run — номер вопроса: повтор с тем же номером сервер второй раз не оплачивает. */
export const calculate = ({ run, base64, hint, items, lang, signal }) => withKey(
  () => askServer("/estimate", { run, photo: base64, hint, items, lang }, signal),
  key => estimateMeal({ ...key, base64, hint, items, lang, signal }));

/** Сверка записей с ИИ, facts — из foodReview.js. */
export const checkRecords = ({ run, facts, lang }) => withKey(() => askServer("/review", { run, facts, lang }), key => reviewRecords({ ...key, facts, lang }));
