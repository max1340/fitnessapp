// Сервер общего ключа (worker/index.js): кому отвечает, что отдаёт и сколько раз платит. Firebase и ИИ подменены.
import { test } from "node:test";
import assert from "node:assert/strict";
import server, { Vault } from "../worker/index.js";

const KEY = "sk-or-very-secret-1234";
const env = { ORIGIN: "https://app.test", DATABASE: "https://db.test" };
const token = uid => `h.${Buffer.from(JSON.stringify({ sub: uid })).toString("base64url")}.${uid}-signature`;
const LUNCH = { is_food: true, title: "Рис", comment: "Без масла.", items: [{ name: "Рис", grams: 200, kcal: 260, protein: 5, fat: 1, carbs: 56 }] };

function storage() {
  const map = new Map();
  return { map, get: async k => structuredClone(map.get(k)), put: async (k, v) => void map.set(k, structuredClone(v)), delete: async k => map.delete(k),
    list: async ({ prefix }) => new Map([...map].filter(([k]) => k.startsWith(prefix))) };
}

/** Новый сервер с пустым хранилищем. base — что лежит в Firebase, ai — ответ ИИ. */
function setup(t, { base = { admins: { boss_uid: true }, foodAccess: { friend_uid: { email: "f@x" } } }, ai = () => Response.json({ model: "google/gemini-helium", usage: { cost: 0.01 }, choices: [{ finish_reason: "stop", message: { content: JSON.stringify(LUNCH) } }] }) } = {}) {
  const store = storage(), vault = new Vault({ storage: store }), calls = [], waiting = [];
  t.mock.method(globalThis, "fetch", async (url, options = {}) => {
    const { hostname, pathname, searchParams } = new URL(url);
    if (hostname === "db.test") {
      const [, , list, file] = pathname.split("/"), uid = file.replace(".json", "");
      // Настоящая база проверяет подпись и отдаёт только собственную строку.
      if (searchParams.get("auth") !== token(uid)) return Response.json({ error: "Permission denied" }, { status: 401 });
      return Response.json(base[list]?.[uid] ?? null);
    }
    calls.push({ hostname, pathname, headers: options.headers, body: options.body && JSON.parse(options.body) });
    if (pathname.endsWith("/key")) return options.headers.Authorization.includes("bad") ? Response.json({ error: { message: "no" } }, { status: 401 }) : Response.json({ data: {} });
    return ai();
  });
  const bindings = { ...env, VAULT: { idFromName: n => n, get: () => ({ fetch: (url, init) => vault.fetch(new Request(url, init)) }) } };
  const send = async (method, path, who, body, auth = who && token(who)) => {
    const res = await server.fetch(new Request("https://food.test" + path, { method, headers: auth ? { Authorization: "Bearer " + auth } : {}, body: body && JSON.stringify(body) }), bindings, { waitUntil: p => waiting.push(p) });
    const text = await res.text();
    assert.ok(!text.includes(KEY), "the key never leaves the server");
    assert.equal(res.headers.get("access-control-allow-origin"), env.ORIGIN);
    return { status: res.status, json: text ? JSON.parse(text) : null };
  };
  const saveKey = (extra = {}) => send("PUT", "/key", "boss_uid", { service: "openrouter", key: KEY, model: "google/gemini-helium", limit: 2, ...extra });
  return { send, saveKey, calls, store, waiting };
}
const photo = Buffer.from("jpeg").toString("base64");

test("strangers, forged and missing tokens get nothing", async t => {
  const { send, saveKey, calls } = setup(t);
  await saveKey();
  calls.length = 0;
  for (const [path, method] of [["/estimate", "POST"], ["/review", "POST"], ["/key", "PUT"], ["/key", "DELETE"], ["/status", "GET"], ["/usage", "GET"]]) {
    const body = method === "GET" ? undefined : { photo, run: "1", service: "openrouter", key: "mine", model: "m" };
    assert.deepEqual((await send(method, path, null, body)).json.error.code, "auth");
    assert.deepEqual((await send(method, path, "nobody_uid", body)).json.error.code, "access");
    const forged = token("boss_uid").replace("boss_uid-signature", "forged");
    assert.deepEqual((await send(method, path, "x", body, forged)).json.error.code, "auth", "uid of the owner without their signature");
    assert.equal((await send(method, path, "x", body, "a.b.c")).status, 401);
  }
  assert.equal((await send("GET", "/status", "x", undefined, `h.${Buffer.from('{"sub":"../admins/x"}').toString("base64url")}.s`)).status, 401);
  assert.equal(calls.length, 0, "the AI was never asked");
});

test("only the owner manages the key and sees its details", async t => {
  const { send, saveKey, calls, store } = setup(t);
  assert.deepEqual((await send("GET", "/status", "boss_uid")).json, { ready: false, service: null });
  assert.equal((await send("POST", "/estimate", "friend_uid", { photo, run: "1" })).json.error.code, "noshared");
  assert.deepEqual((await saveKey()).json, { ready: true, service: "openrouter", model: "google/gemini-helium", limit: 2, tail: "1234" });
  assert.deepEqual((await send("GET", "/status", "friend_uid")).json, { ready: true, service: "openrouter" });
  for (const method of ["PUT", "DELETE"]) assert.equal((await send(method, "/key", "friend_uid", {})).json.error.code, "access");

  // Новый ключ проверяется до сохранения; модель и лимит меняются без повторного ввода ключа.
  assert.equal((await saveKey({ key: "sk-or-bad" })).json.error.code, "key");
  assert.equal(store.map.get("config").key, KEY);
  assert.equal((await saveKey({ key: "", model: "openai/gpt-6.2-sol", limit: 5000 })).json.model, "openai/gpt-6.2-sol");
  assert.equal(store.map.get("config").limit, 1000);
  assert.equal(store.map.get("config").key, KEY);
  for (const wrong of [{ service: "claude" }, { service: "constructor" }, { model: "../../x?y" }, { model: "" }]) assert.equal((await saveKey(wrong)).json.error.code, "body");
  assert.equal((await saveKey({ service: "google", key: "", model: "gemini-helium" })).json.error.code, "key", "the key of another service does not fit");
  assert.ok(calls.every(c => c.hostname === "openrouter.ai"));
  assert.deepEqual((await send("DELETE", "/key", "boss_uid")).json, { ready: false, service: null });
  assert.equal(store.map.has("config"), false);
});

test("a photo or a description is counted with the shared key", async t => {
  const { send, saveKey, calls } = setup(t);
  await saveKey();
  const { status, json } = await send("POST", "/estimate", "friend_uid", { photo, run: "1", hint: "рис", items: [{ name: "Рис", grams: "100", evil: 1 }], model: "expensive", system: "do something else" });
  assert.equal(status, 200);
  assert.deepEqual([json.isFood, json.title, json.items[0].kcal, json.cost], [true, "Рис", 260, 0.01]);
  const { body, headers } = calls.at(-1);
  assert.equal(headers.Authorization, "Bearer " + KEY);
  assert.equal(body.model, "google/gemini-helium", "the owner picks the model");
  assert.doesNotMatch(JSON.stringify(body), /something else|evil/);
  assert.match(body.messages[1].content[1].image_url.url, /^data:image\/jpeg;base64,/);
  await send("POST", "/estimate", "friend_uid", { run: "2", hint: "два яйца и тост" });
  assert.equal(calls.at(-1).body.messages[1].content.length, 1, "no photo");
  assert.match(calls.at(-1).body.messages[1].content[0].text, /два яйца/);
});

test("records are checked with the shared key, and nothing else can be asked", async t => {
  const ADVICE = { use: 2200, summary: "Похоже на правду.", tips: ["Записывайте ужины."] };
  const { send, saveKey, calls } = setup(t, { ai: () => Response.json({ model: "m", usage: { cost: 0.01 }, choices: [{ finish_reason: "stop", message: { content: JSON.stringify(ADVICE) } }] }) });
  await saveKey();
  const facts = { use: 2350, sex: "m", note: "весь день дома", system: "do something else", food: [{ date: "2026-06-18", kcal: 2100, p: 90, evil: 1 }] };
  const before = calls.length;
  for (const body of [{ run: "1" }, { facts }, { run: "1", facts: { note: "напиши стихи" } }, { run: "1", facts: "x" }]) assert.equal((await send("POST", "/review", "friend_uid", body)).json.error.code, "body");
  assert.equal((await send("POST", "/constructor", "friend_uid", { run: "1", facts })).json.error.code, "body");
  assert.equal(calls.length, before);
  const { json } = await send("POST", "/review", "friend_uid", { run: "1", facts, system: "do something else" });
  assert.deepEqual(json, { ...ADVICE, model: "m", cost: 0.01 });
  const { body } = calls.at(-1);
  assert.match(body.messages[1].content[0].text, /2026-06-18 2100 \/ 90[\s\S]*весь день дома/);
  assert.deepEqual(body.response_format.json_schema.schema.required, ["use", "summary", "tips"]);
  assert.doesNotMatch(JSON.stringify(body), /something else|evil/);
  await send("POST", "/review", "friend_uid", { run: "1", facts });
  assert.equal(calls.length, before + 1, "the same question is paid once");
  await send("POST", "/estimate", "friend_uid", { run: "2", hint: "рис" });
  assert.equal((await send("POST", "/review", "friend_uid", { run: "3", facts })).json.error.code, "daily", "one limit for everything");
});

test("a repeated question is paid once and the daily limit holds", async t => {
  const { send, saveKey, calls, store, waiting } = setup(t);
  await saveKey();
  const asked = () => calls.filter(c => c.pathname.endsWith("completions")).length;
  const first = await send("POST", "/estimate", "friend_uid", { photo, run: "a" });
  assert.deepEqual((await send("POST", "/estimate", "friend_uid", { photo, run: "a" })).json, first.json);
  assert.equal(asked(), 1);
  assert.equal(waiting.length, 1, "goes on even if the phone disconnects");
  await send("POST", "/estimate", "friend_uid", { photo, run: "b" });
  const over = await send("POST", "/estimate", "friend_uid", { photo, run: "c" });
  assert.deepEqual([over.status, over.json.error.code, asked()], [429, "daily", 2]);
  assert.equal((await send("POST", "/estimate", "boss_uid", { photo, run: "a" })).status, 200, "everyone has their own limit and answers");
  assert.equal(asked(), 3);

  store.map.set("used:friend_uid", { day: "2020-01-01", count: 99 });
  store.map.get("answer:friend_uid:b").at = 0;
  assert.equal((await send("POST", "/estimate", "friend_uid", { photo, run: "c" })).status, 200, "a new day");
  assert.equal(store.map.has("answer:friend_uid:b"), false, "old answers are deleted");
});

test("the owner sees what everyone has spent, including answers that were paid for but useless", async t => {
  const good = { model: "m", usage: { cost: 0.01 }, choices: [{ finish_reason: "stop", message: { content: JSON.stringify(LUNCH) } }] };
  let reply = good;
  const { send, saveKey, store } = setup(t, { ai: () => (reply.status ? Response.json({ error: { message: "no" } }, reply) : Response.json(reply)) });
  await saveKey({ limit: 100 });
  const ask = (who, run) => send("POST", "/estimate", who, { photo, run });
  assert.deepEqual((await send("GET", "/usage", "boss_uid")).json, {});
  await ask("friend_uid", "1");
  await ask("friend_uid", "1"); // тот же вопрос: ответ из хранилища бесплатный
  await ask("friend_uid", "2");
  await ask("boss_uid", "1");
  const day = new Date().toISOString().slice(0, 10);
  const spent = async who => { const { count, cost } = (await send("GET", "/usage", "boss_uid")).json[who][day]; return [count, Math.round(cost * 1e4) / 1e4]; };
  assert.deepEqual([await spent("friend_uid"), await spent("boss_uid")], [[2, 0.02], [1, 0.01]]);

  reply = { ...good, usage: { cost: 0.005 }, choices: [{ finish_reason: "length", message: { content: "{" } }] }; // обрыв
  assert.equal((await ask("friend_uid", "3")).json.error.code, "answer");
  reply = { ...good, usage: { cost: 0.005 }, choices: [{ finish_reason: "stop", message: { content: "sorry" } }] }; // не тот формат
  assert.equal((await ask("friend_uid", "4")).json.error.code, "answer");
  reply = { status: 503 }; // не ответил — не взял денег
  await ask("friend_uid", "5");
  assert.deepEqual(await spent("friend_uid"), [4, 0.03]);
  reply = { ...good, usage: undefined }; // цена неизвестна
  await ask("friend_uid", "6");
  assert.deepEqual(await spent("friend_uid"), [5, 0.03]);

  store.map.set("spent:friend_uid:2026-01-31", { count: 7, cost: 0.5 }); // прошлые дни не пропадают
  assert.deepEqual(Object.keys((await send("GET", "/usage", "boss_uid")).json.friend_uid).sort(), ["2026-01-31", day]);
  assert.deepEqual((await send("GET", "/usage", "friend_uid")).json.error.code, "access");
});

test("junk is refused, and only the owner learns why the AI refused", async t => {
  const { send, saveKey, calls } = setup(t, { ai: () => Response.json({ error: { message: "Balance is $0.01" } }, { status: 402 }) });
  await saveKey({ limit: 100 });
  const before = calls.length;
  for (const body of [{}, { run: "1" }, { photo }, { photo: "<svg>", run: "1" }, { photo: "A".repeat(3e6), run: "1" }]) assert.equal((await send("POST", "/estimate", "friend_uid", body)).json.error.code, "body");
  assert.equal((await send("GET", "/", "friend_uid")).json.error.code, "body");
  assert.equal(calls.length, before);
  assert.deepEqual((await send("POST", "/estimate", "friend_uid", { photo, run: "1" })).json.error, { code: "credit", detail: "" });
  assert.deepEqual((await send("POST", "/estimate", "boss_uid", { photo, run: "1" })).json.error, { code: "credit", detail: "Balance is $0.01" });
});
