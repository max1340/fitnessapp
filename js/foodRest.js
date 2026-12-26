// OpenRouter и Google (Gemini API) обычными запросами fetch: SDK для двух адресов не нужен.
import { FoodAiError, paid } from "./food.js";

const TIMEOUT = 90000;
const MAX_TOKENS = 8000; // вместе с рассуждениями; OpenRouter заранее проверяет, хватит ли на это баланса

/** Код ответа сервера → ошибка с понятным текстом. err — объект error из тела ответа. */
export function statusError(status, err) {
  const detail = String(err?.message || "").trim().slice(0, 300);
  const wrongKey = status === 401 || JSON.stringify(err?.details || "").includes("API_KEY_INVALID"); // Google отвечает 400
  const outOfMoney = status === 402 || (status === 403 && /limit exceeded/i.test(detail)); // лимит ключа OpenRouter
  const code = wrongKey ? "key" : outOfMoney ? "credit" :
    { 403: "denied", 404: "model", 408: "timeout", 429: "limit", 504: "timeout" }[status] || (status >= 500 ? "busy" : "request");
  return new FoodAiError(code, code === "key" ? "" : detail);
}

async function call(url, headers, { body, signal } = {}) {
  const ctrl = new AbortController();
  const stop = () => ctrl.abort();
  let late = false;
  const timer = setTimeout(() => { late = true; stop(); }, TIMEOUT);
  if (signal?.aborted) stop();
  signal?.addEventListener("abort", stop);
  try {
    const res = await fetch(url, body
      ? { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify(body), signal: ctrl.signal }
      : { headers, signal: ctrl.signal });
    const json = await res.json().catch(e => { if (ctrl.signal.aborted) throw e; return null; });
    const err = json?.error ?? json?.choices?.[0]?.error; // OpenRouter присылает ошибку и с кодом 200
    if (!res.ok || err) throw statusError(res.ok ? Number(err.code) || 0 : res.status, err);
    if (!json) throw new FoodAiError("answer");
    return json;
  } catch (e) {
    if (e instanceof FoodAiError) throw e;
    throw new FoodAiError(signal?.aborted ? "aborted" : late ? "timeout" : "network");
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", stop);
  }
}

/* ---------- OpenRouter ---------- */
const OPENROUTER = "https://openrouter.ai/api/v1";
const bearer = key => ({ Authorization: "Bearer " + key });

/** Список OpenRouter → модели, которые видят фото и умеют отвечать строго по схеме. */
export function usableModels(data) {
  return data.filter(m =>
    m.architecture?.input_modalities?.includes("image") && m.architecture.output_modalities?.join() === "text" &&
    ["structured_outputs", "response_format", "max_tokens"].every(p => m.supported_parameters?.includes(p)) &&
    Number(m.pricing?.prompt) >= 0 && !/:(batch|tee)$/.test(m.id))
    .map(m => ({ id: m.id, name: m.name || m.id, price: [m.pricing.prompt * 1e6, m.pricing.completion * 1e6] }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function openrouterText(body) {
  const choice = body.choices?.[0];
  if (choice?.message?.refusal || choice?.finish_reason === "content_filter") throw new FoodAiError("refusal");
  const text = choice?.message?.content;
  if (choice?.finish_reason !== "stop" || typeof text !== "string" || !text) throw new FoodAiError("answer");
  return text;
}

let modelList;

export const openrouter = {
  id: "openrouter", name: "OpenRouter", keysPage: "https://openrouter.ai/settings/keys", sample: "sk-or-…", keyPattern: /^sk-or-/,
  models: [
    { id: "google/gemini-helium", name: "Google: Gemini Helium", price: [1.5, 7.5] },
    { id: "google/gemini-3.5-flash-lite", name: "Google: Gemini 3.5 Flash Lite", price: [0.3, 2.5] },
    { id: "google/gemini-4-carbon", name: "Google: Gemini 4 Carbon", price: [4, 20] },
    { id: "anthropic/claude-sonnet-5.6", name: "Anthropic: Claude Sonnet 5.6", price: [2, 10] },
    { id: "anthropic/claude-opus-5.6", name: "Anthropic: Claude Opus 5.6", price: [4, 20] },
    { id: "openai/gpt-6.2-sol", name: "OpenAI: GPT-6.2 Sol", price: [2, 10] }
  ],

  /** Полный список с ценами на сегодня. Ключ не нужен. */
  loadModels: () => modelList ??= call(OPENROUTER + "/models", {}).then(res => usableModels(res.data || []))
    .catch(e => { modelList = null; throw e; }),

  check: key => call(OPENROUTER + "/key", bearer(key)),

  async ask({ key, modelId, system, text, base64, schema, signal }) {
    const body = await call(OPENROUTER + "/chat/completions", bearer(key), { signal, body: {
      model: modelId,
      max_tokens: MAX_TOKENS,
      messages: [
        { role: "system", content: system },
        { role: "user", content: [{ type: "text", text }, ...(base64 ? [{ type: "image_url", image_url: { url: "data:image/jpeg;base64," + base64 } }] : [])] }
      ],
      ...(schema && {
        response_format: { type: "json_schema", json_schema: { name: "meal", strict: true, schema } },
        provider: { require_parameters: true } // только к поставщикам, которые соблюдают схему
      })
    } });
    const cost = Number.isFinite(body.usage?.cost) ? body.usage.cost : null;
    return { text: paid(cost, () => openrouterText(body)), model: body.model || modelId, cost };
  }
};

/* ---------- Google ---------- */
const GOOGLE = "https://generativelanguage.googleapis.com/v1beta/models/";
const BLOCKED = ["SAFETY", "PROHIBITED_CONTENT", "BLOCKLIST", "SPII", "RECITATION", "IMAGE_SAFETY"];

export function googleText(body) {
  const candidate = body.candidates?.[0];
  if (body.promptFeedback?.blockReason || BLOCKED.includes(candidate?.finishReason)) throw new FoodAiError("refusal");
  const text = (candidate?.content?.parts || []).filter(p => !p.thought).map(p => p.text || "").join("");
  if (candidate?.finishReason !== "STOP" || !text) throw new FoodAiError("answer");
  return text;
}

/** Рассуждения Google считает отдельно, но берёт за них как за ответ. */
export function googleCost(usage, model) {
  if (!usage || !model) return null;
  return ((usage.promptTokenCount || 0) * model.price[0] + ((usage.candidatesTokenCount || 0) + (usage.thoughtsTokenCount || 0)) * model.price[1]) / 1e6;
}

export const google = {
  id: "google", name: "Google", keysPage: "https://aistudio.google.com/apikey", sample: "AIza…", keyPattern: /^(AIza|AQ\.)/,
  models: [
    { id: "gemini-helium", name: "Gemini Helium", price: [1.5, 7.5] },
    { id: "gemini-3.5-flash-lite", name: "Gemini 3.5 Flash Lite", price: [0.3, 2.5] },
    { id: "gemini-4-carbon", name: "Gemini 4 Carbon", price: [4, 20] }
  ],

  check: (key, modelId) => call(GOOGLE + modelId, { "x-goog-api-key": key }),

  async ask({ key, modelId, system, text, base64, schema, signal }) {
    const body = await call(`${GOOGLE}${modelId}:generateContent`, { "x-goog-api-key": key }, { signal, body: {
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: "user", parts: [{ text }, ...(base64 ? [{ inlineData: { mimeType: "image/jpeg", data: base64 } }] : [])] }],
      generationConfig: { maxOutputTokens: MAX_TOKENS, ...(schema && { responseFormat: { text: { mimeType: "APPLICATION_JSON", schema } } }) }
    } });
    const cost = googleCost(body.usageMetadata, this.models.find(m => m.id === modelId));
    return { text: paid(cost, () => googleText(body)), model: body.modelVersion || modelId, cost };
  }
};
