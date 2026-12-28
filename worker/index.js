// Сервер общего ключа ИИ для страницы «Еда» (Cloudflare Workers). Ключ лежит только здесь и никогда не уходит
// в ответах: телефоны присылают фото или записи для сверки, сервер сам обращается к ИИ и возвращает его ответ.
//
// Кто обращается, решает Firebase: сервер читает admins/{uid} и foodAccess/{uid} с токеном самого человека.
// База проверяет подпись токена и отдаёт только собственную строку владельца токена, поэтому чужой uid не подставить.
import { cleanItem, isEmptyItem, FoodAiError } from "../js/food.js";
import { openrouter, google } from "../js/foodRest.js";
import { assertKey, estimate } from "../js/foodEstimate.js";
import { cleanFacts, review } from "../js/foodReview.js";

const SERVICES = { openrouter, google };
const MAX_BODY = 3e6; // фото 1280 px занимает до 0,5 МБ
const DEFAULT_LIMIT = 30;
const STATUS = { auth: 401, access: 403, daily: 429, noshared: 409, body: 400 };

async function identify(request, env) {
  const token = (request.headers.get("Authorization") || "").replace(/^Bearer /, "");
  let uid = "";
  try { uid = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).sub; } catch { /* ниже */ }
  if (typeof uid !== "string" || !/^[A-Za-z0-9_-]{6,128}$/.test(uid)) throw new FoodAiError("auth");
  const read = async list => {
    const res = await fetch(`${env.DATABASE}/fitnessApp/${list}/${uid}.json?auth=${encodeURIComponent(token)}`);
    if (res.status === 401 || res.status === 403) throw new FoodAiError("auth");
    if (!res.ok) throw new FoodAiError("busy");
    return res.json();
  };
  const [admin, access] = await Promise.all([read("admins"), read("foodAccess")]);
  return { uid, admin: admin === true, allowed: admin === true || access !== null };
}

async function readBody(request) {
  if (Number(request.headers.get("Content-Length")) > MAX_BODY) throw new FoodAiError("body");
  const text = await request.text();
  if (text.length > MAX_BODY) throw new FoodAiError("body");
  try { return Object(JSON.parse(text)); } catch { throw new FoodAiError("body"); }
}

/** Владелец сохраняет ключ. Без нового ключа меняются только модель и лимит. */
async function saveKey(body, vault) {
  const saved = await vault({ action: "config" });
  const service = SERVICES[body.service];
  const model = String(body.model || "");
  const key = String(body.key || "").trim() || (saved?.service === body.service ? saved.key : "");
  if (!service || !Object.hasOwn(SERVICES, body.service) || !/^[\w.:/-]{1,200}$/.test(model) || model.includes("..") || key.length > 400) throw new FoodAiError("body");
  if (!key) throw new FoodAiError("key");
  assertKey(key);
  await service.check(key, model);
  const limit = Math.min(1000, Math.max(1, Math.round(Number(body.limit)) || DEFAULT_LIMIT));
  await vault({ action: "save", config: { service: body.service, key, model, limit } });
}

/** Что умеет общий ключ: проверенные данные → вопрос к ИИ или null, если данные не годятся. */
const QUESTIONS = {
  "/estimate"(body) {
    const base64 = String(body.photo || ""), hint = String(body.hint || "").trim().slice(0, 300);
    const items = (Array.isArray(body.items) ? body.items : []).slice(0, 40).map(cleanItem).filter(it => !isEmptyItem(it));
    if ((!base64 && !hint) || !/^[A-Za-z0-9+/]*={0,2}$/.test(base64)) return null;
    return (service, request) => estimate(service, { ...request, base64, hint, items });
  },
  "/review"(body) {
    const facts = cleanFacts(body.facts);
    return facts.use ? (service, request) => review(service, { ...request, facts }) : null;
  }
};

async function askAi(path, body, who, vault, ctx) {
  const config = await vault({ action: "config" });
  if (!config) throw new FoodAiError("noshared");
  const run = String(body.run || "").slice(0, 80), ask = QUESTIONS[path](body);
  if (!run || !ask) throw new FoodAiError("body");

  const started = await vault({ action: "begin", uid: who.uid, run, limit: config.limit });
  if (started.answer) return started.answer; // телефон не дождался ответа и спрашивает снова: второй раз не платим
  if (started.over) throw new FoodAiError("daily");
  const work = ask(SERVICES[config.service], { key: config.key, modelId: config.model, lang: body.lang === "en" ? "en" : "ru" })
    .then(async answer => { await vault({ action: "finish", uid: who.uid, run, answer }); return answer; },
      async e => { if (e.cost) await vault({ action: "spend", uid: who.uid, cost: e.cost }); throw e; });
  ctx.waitUntil(work.catch(() => {})); // человек убрал телефон — расчёт всё равно доводим до конца
  return work;
}

async function answer(request, env, ctx) {
  const vault = async message => (await env.VAULT.get(env.VAULT.idFromName("main")).fetch("https://vault/", { method: "POST", body: JSON.stringify(message) })).json();
  const who = await identify(request, env);
  if (!who.allowed) throw new FoodAiError("access");
  const { pathname } = new URL(request.url), route = `${request.method} ${pathname}`;
  try {
    if (request.method === "POST" && Object.hasOwn(QUESTIONS, pathname)) return await askAi(pathname, await readBody(request), who, vault, ctx);
    if (route === "GET /usage") {
      if (!who.admin) throw new FoodAiError("access");
      return await vault({ action: "usage" });
    }
    if (route === "PUT /key" || route === "DELETE /key") {
      if (!who.admin) throw new FoodAiError("access");
      if (request.method === "PUT") await saveKey(await readBody(request), vault);
      else await vault({ action: "clear" });
    } else if (route !== "GET /status") throw new FoodAiError("body");
  } catch (e) {
    // Пояснение сервиса ИИ может говорить о балансе и настройках ключа: оно только для владельца.
    throw who.admin || !(e instanceof FoodAiError) ? e : new FoodAiError(e.code);
  }
  const config = await vault({ action: "config" });
  return config && who.admin
    ? { ready: true, service: config.service, model: config.model, limit: config.limit, tail: config.key.slice(-4) }
    : { ready: !!config, service: config?.service ?? null };
}

export default {
  async fetch(request, env, ctx) {
    const headers = { "Access-Control-Allow-Origin": env.ORIGIN, Vary: "Origin", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: { ...headers,
      "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE", "Access-Control-Allow-Headers": "Authorization, Content-Type", "Access-Control-Max-Age": "86400" } });
    try {
      return Response.json(await answer(request, env, ctx), { headers });
    } catch (e) {
      const known = e instanceof FoodAiError;
      if (!known) console.error("food server:", e?.message); // без тела запроса и ключа
      return Response.json({ error: { code: known ? e.code : "busy", detail: known ? e.detail : "" } }, { status: (known && STATUS[e.code]) || 502, headers });
    }
  }
};

const DAY = 864e5;
const today = () => new Date().toISOString().slice(0, 10);

/** Хранилище: ключ, число расчётов за день, расходы людей по дням и готовые ответы за последние сутки. Доступно только этому серверу. */
export class Vault {
  constructor(ctx) { this.storage = ctx.storage; }

  async fetch(request) {
    const message = await request.json();
    const actions = {
      config: () => this.storage.get("config"),
      save: () => this.storage.put("config", message.config),
      clear: () => this.storage.delete("config"),
      begin: () => this.begin(message),
      finish: async () => {
        await this.storage.put(`answer:${message.uid}:${message.run}`, { at: Date.now(), answer: message.answer });
        await this.spend({ uid: message.uid, cost: message.answer.cost });
      },
      spend: () => this.spend(message),
      usage: () => this.usage()
    };
    return Response.json((await actions[message.action]()) ?? null);
  }

  async begin({ uid, run, limit }) {
    for (const [key, saved] of await this.storage.list({ prefix: "answer:" })) if (Date.now() - saved.at > DAY) await this.storage.delete(key);
    const done = await this.storage.get(`answer:${uid}:${run}`);
    if (done) return { answer: done.answer };
    const day = today(), used = await this.storage.get("used:" + uid);
    const count = used?.day === day ? used.count : 0;
    if (count >= limit) return { over: true };
    await this.storage.put("used:" + uid, { day, count: count + 1 });
    return {};
  }

  /** cost — доллары или null, если сервис не назвал цену: такой расчёт считается, но в сумму не входит. */
  async spend({ uid, cost }) {
    const key = `spent:${uid}:${today()}`, saved = await this.storage.get(key);
    await this.storage.put(key, { count: (saved?.count || 0) + 1, cost: (saved?.cost || 0) + (Number(cost) || 0) });
  }

  /** { uid: { "2026-12-26": { count, cost } } } — для владельца. */
  async usage() {
    const people = {};
    for (const [key, day] of await this.storage.list({ prefix: "spent:" })) {
      const [, uid, date] = key.split(":");
      (people[uid] ??= {})[date] = day;
    }
    return people;
  }
}
