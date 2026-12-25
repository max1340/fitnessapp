// Claude API через официальный SDK (vendor/anthropic.js).
import { FoodAiError } from "./food.js";

/** fallback — умеет ли API сам передать отказ другой модели. */
const MODELS = [
  { id: "claude-opus-5-6", name: "Opus 5.6", price: [4, 20], fallback: true },
  { id: "claude-sonnet-5-6", name: "Sonnet 5.6", price: [2, 10], fallback: true },
  { id: "claude-haiku-5-5", name: "Haiku 5.5", price: [0.1, 0.5], fallback: false }
];

let sdkPromise, failures = 0;
const loadSdk = () => sdkPromise ??= import("../vendor/anthropic.js" + (failures ? "?retry=" + failures : "")).catch(() => {
  sdkPromise = null; // сеть пропала: повторяем по новому адресу, прежний браузер мог запомнить как сбойный
  failures++;
  throw new FoodAiError("network");
});

async function connect(key) {
  const sdk = await loadSdk();
  return { sdk, client: new sdk.Anthropic({ apiKey: key, dangerouslyAllowBrowser: true, timeout: 90000, maxRetries: 1 }) };
}

function toFoodError(err, { Anthropic }) {
  const detail = String(err?.error?.error?.message || "");
  const code =
    err instanceof Anthropic.APIUserAbortError ? "aborted" :
    err instanceof Anthropic.APIConnectionTimeoutError ? "timeout" :
    err instanceof Anthropic.APIConnectionError ? "network" :
    err instanceof Anthropic.AuthenticationError ? "key" :
    err instanceof Anthropic.PermissionDeniedError ? "denied" :
    err instanceof Anthropic.NotFoundError ? "model" :
    err instanceof Anthropic.RateLimitError ? "limit" :
    err instanceof Anthropic.GatewayTimeoutError ? "timeout" :
    err instanceof Anthropic.InternalServerError || err instanceof Anthropic.OverloadedError ? "busy" : "request";
  return new FoodAiError(code, ["denied", "limit", "request"].includes(code) ? detail || String(err?.message || "") : "");
}

/** Стоимость ответа в долларах; null, если ответила не та модель, цену которой мы знаем. */
export function claudeCost(message, model) {
  if (!String(message.model || "").startsWith(model.id) || !message.usage) return null;
  return (message.usage.input_tokens * model.price[0] + message.usage.output_tokens * model.price[1]) / 1e6;
}

export function claudeText(message) {
  if (message.stop_reason === "refusal") throw new FoodAiError("refusal");
  const text = message.content.filter(b => b.type === "text").pop()?.text;
  if (message.stop_reason !== "end_turn" || !text) throw new FoodAiError("answer"); // обрыв или ответ не по схеме
  return text;
}

export const claude = {
  id: "claude", name: "Claude", keysPage: "https://platform.claude.com/keys/api-keys", sample: "sk-ant-…", keyPattern: /^sk-ant-/,
  models: MODELS,

  async check(key) {
    const { sdk, client } = await connect(key);
    try { await new sdk.Models(client).list({ limit: 1 }); }
    catch (err) { throw toFoodError(err, sdk); }
  },

  async ask({ key, modelId, system, text, base64, schema, signal }) {
    const model = MODELS.find(m => m.id === modelId) || MODELS[0];
    const { sdk, client } = await connect(key);
    let message;
    try {
      message = await new sdk.Messages(client).create({
        model: model.id,
        max_tokens: 16000,
        system,
        output_config: { effort: "medium", ...(schema && { format: { type: "json_schema", schema } }) },
        messages: [{ role: "user", content: [
          ...(base64 ? [{ type: "image", source: { type: "base64", media_type: "image/jpeg", data: base64 } }] : []),
          { type: "text", text }
        ] }],
        ...(model.fallback ? { fallbacks: "default", betas: ["server-side-fallback-2026-07-01"] } : {})
      }, { signal });
    } catch (err) { throw toFoodError(err, sdk); }
    return { text: claudeText(message), model: message.model || model.id, cost: claudeCost(message, model) };
  }
};
