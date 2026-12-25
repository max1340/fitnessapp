// npm run test:food — страница «Еда» в установленном Chrome. Firebase, OpenRouter, Google и Claude подменены:
// сеть и деньги не тратятся. SDK Claude настоящий (vendor/anthropic.js), подменяется только ответ сервера.
const { chromium } = require("playwright-core");
const { readFileSync } = require("node:fs");
const assert = require("node:assert/strict");
const path = require("node:path");

const KEYS = { openrouter: "sk-or-test-good", google: "AIza-test-good", claude: "sk-ant-test-good" };
const shots = process.env.FOOD_SHOTS;

const LUNCH = { is_food: true, title: "Курица с рисом", comment: "Рис посчитан без масла.", items: [
  { name: "Рис отварной", grams: 200, kcal: 260, protein: 5, fat: 1, carbs: 56 },
  { name: "Куриная грудка", grams: 150, kcal: 248, protein: 46.5, fat: 5.4, carbs: 0 }] };

const orModel = (id, name, prompt, completion, extra = {}) => ({ id, name, pricing: { prompt, completion },
  architecture: { input_modalities: ["text", "image"], output_modalities: ["text"] }, supported_parameters: ["max_tokens", "response_format", "structured_outputs"], ...extra });
const OR_MODELS = [
  orModel("google/gemini-helium", "Google: Gemini Helium", "0.000002", "0.000009"), // цена выросла по сравнению со списком в коде
  orModel("acme/vision:free", "Acme: Vision (free)", "0", "0"),
  orModel("acme/vision:batch", "Acme: Vision (batch)", "0.000001", "0.000001"),
  orModel("acme/blind", "Acme: Blind", "0.000001", "0.000001", { architecture: { input_modalities: ["text"], output_modalities: ["text"] } }),
  orModel("acme/loose", "Acme: Loose", "0.000001", "0.000001", { supported_parameters: ["max_tokens"] })
];

/**
 * Ответы трёх сервисов. ai.reply: объект — ответ ИИ, { status, message } — ошибка, { inside } — ошибка OpenRouter с кодом 200,
 * { stop } — отказ или обрыв, "noSchema" — модель не принимает схему, "drop" — обрыв связи, "hang" — без ответа.
 */
async function answerAi(route, ai) {
  const request = route.request();
  const { hostname, pathname } = new URL(request.url());
  const sent = await request.allHeaders();
  const send = (status, json) => route.fulfill({ status, json,
    headers: { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*", "Access-Control-Expose-Headers": "*", "x-should-retry": "false" } });
  const service = { "openrouter.ai": "openrouter", "generativelanguage.googleapis.com": "google", "api.anthropic.com": "claude" }[hostname];
  if (pathname === "/api/v1/models") return ai.offlineList ? route.abort() : send(200, { data: OR_MODELS });

  const auth = `${sent["x-api-key"] || ""} ${sent["x-goog-api-key"] || ""} ${sent.authorization || ""}`;
  const fail = (status, message = "server says no") => send(status, { type: "error", error: { type: "some_error", code: status, message } });
  if (!auth.includes(KEYS[service])) {
    return service === "google" ? send(400, { error: { code: 400, message: "API key not valid.", status: "INVALID_ARGUMENT", details: [{ reason: "API_KEY_INVALID" }] } }) : fail(401);
  }
  if (request.method() === "GET") return send(200, service === "openrouter" ? { data: { label: "x" } } : service === "google" ? { name: "models/x" } : { data: [], has_more: false, first_id: null, last_id: null });

  const body = request.postDataJSON(), { reply } = ai;
  ai.calls.push({ service, body, headers: sent, path: pathname });
  if (reply === "drop") return route.abort();
  if (reply === "hang") return;
  if (reply === "noSchema" && JSON.stringify(body).includes("additionalProperties")) return fail(400, "schema is not supported");
  if (reply.status) return fail(reply.status, reply.message);
  if (reply.inside) return send(200, { error: { code: reply.inside, message: "provider is down" } });
  const text = JSON.stringify(reply === "noSchema" ? LUNCH : reply), refused = reply.stop === "refusal", cut = reply.stop === "cut";
  if (service === "openrouter") return send(200, { model: body.model, usage: { cost: 0.0083 },
    choices: [{ finish_reason: refused ? "content_filter" : cut ? "length" : "stop", message: { content: "```json\n" + text + "\n```", refusal: null } }] });
  if (service === "google") return send(200, refused ? { promptFeedback: { blockReason: "SAFETY" } } : { modelVersion: "gemini-helium",
    usageMetadata: { promptTokenCount: 2000, candidatesTokenCount: 400, thoughtsTokenCount: 400 },
    candidates: [{ finishReason: cut ? "MAX_TOKENS" : "STOP", content: { parts: [{ thought: true, text: "мысли" }, { text }] } }] });
  return send(200, { id: "msg_1", type: "message", role: "assistant", model: body.model, stop_reason: refused ? "refusal" : cut ? "max_tokens" : "end_turn",
    usage: { input_tokens: 2500, output_tokens: 600 }, content: [{ type: "text", text }] });
}

/** Сервер общего ключа. Сам он проверяется в worker.test.mjs, здесь важно, как ведёт себя страница. */
async function answerServer(route, ai) {
  const request = route.request(), { server } = ai, headers = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "*" };
  const send = (json, status = 200) => route.fulfill({ status, json, headers });
  if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
  assert.equal((await request.allHeaders()).authorization, "Bearer id-token");
  const action = `${request.method()} ${new URL(request.url()).pathname}`;
  const status = () => send(server.config ? { ready: true, service: server.config.service, ...(server.admin && { model: server.config.model, limit: server.config.limit, tail: server.config.key.slice(-4) }) } : { ready: false, service: null });
  if (action === "GET /status") return status();
  if (action === "DELETE /key") { server.config = null; return status(); }
  const body = request.postDataJSON();
  if (action === "PUT /key") {
    if (body.key && body.key !== KEYS[body.service]) return send({ error: { code: "key", detail: "" } }, 502);
    server.config = { ...body, key: body.key || server.config.key };
    return status();
  }
  server.calls.push(body);
  if (server.wait) await server.wait;
  if (server.fail) return send({ error: { code: server.fail, detail: "" } }, 502);
  return send({ isFood: true, title: LUNCH.title, comment: LUNCH.comment, model: "google/gemini-helium", cost: 0.0083, items: LUNCH.items.map(({ protein, fat, carbs, ...it }) => ({ ...it, p: protein, f: fat, c: carbs })) });
}

/** Страница с подменённой сетью и помощники для неё. */
async function open(browser, name, { remote = {}, server = null, first = ".fd-summary" } = {}) {
  const context = await browser.newContext({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 }, locale: "ru-RU", serviceWorkers: "block",
    userAgent: "Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36" }); // иначе главная страница уходит на десктопную
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const errors = [], ai = { reply: LUNCH, calls: [], offlineList: false, server };
  page.on("pageerror", e => errors.push(e.message));
  page.on("console", m => { if (m.type() === "error" && !m.text().startsWith("Failed to load")) errors.push(m.text()); });

  // «Сервер» Firebase переживает перезагрузку страницы: хранится в sessionStorage.
  const stub = readFileSync("tests/firebase.stub.js", "utf8")
    .replace("globalThis.writes.push([path,data]);", "remoteWrite(path,data);")
    .replace("globalThis.writes.push([path,null])", "remoteWrite(path,null)")
    .replace("onValue = () => () => {}", "onValue = remoteWatch")
    .replace("uid:'tester1'}", "uid:'tester1',getIdToken:async()=>'id-token'}") +
    "export const MIN_PASSWORD_LEN=8,waitForInitialAuth=async()=>sessionStorage.guest?null:({uid:'tester1',displayName:'Алексей',email:'test@example.org'}),onAuthChange=()=>()=>{};";
  await context.addInitScript(start => {
    if (!sessionStorage.getItem("remote")) sessionStorage.setItem("remote", JSON.stringify(start));
    const all = () => JSON.parse(sessionStorage.getItem("remote") || "{}"), watchers = [];
    window.remoteWrite = (p, data) => {
      const map = all();
      const put = (k, v) => { if (v === null) delete map[k]; else map[k] = JSON.parse(JSON.stringify(v, (_, x) => (x === null ? undefined : x))); };
      if (/^fitnessApp$|\/users\/\w+$/.test(p)) for (const [k, v] of Object.entries(data)) put(`${p}/${k}`, v); else put(p, data);
      sessionStorage.setItem("remote", JSON.stringify(map));
      if (p === "fitnessApp") for (const [path, cb] of watchers) if (/\/(food|people)/.test(path)) cb({ val: () => remoteRead(path) }); // доступ меняется на лету
    };
    window.remoteWatch = (path, cb) => {
      if (!sessionStorage.silent) { watchers.push([path, cb]); queueMicrotask(() => cb({ val: () => remoteRead(path) })); }
      return () => { const i = watchers.findIndex(w => w[1] === cb); if (i >= 0) watchers.splice(i, 1); };
    };
    window.remoteRead = p => {
      if (p in all()) return all()[p];
      const found = Object.entries(all()).filter(([k]) => k.startsWith(p + "/"));
      return found.length ? Object.fromEntries(found.map(([k, v]) => [k.slice(p.length + 1), v])) : null;
    };
    window.remoteFood = () => Object.values(all()).filter(d => String(d.id).startsWith("food-"));
  }, remote);
  await context.route("**/*", async route => {
    const { hostname, pathname } = new URL(route.request().url());
    if (["openrouter.ai", "generativelanguage.googleapis.com", "api.anthropic.com"].includes(hostname)) return answerAi(route, ai);
    if (hostname === "food.invalid") return answerServer(route, ai);
    if (pathname === "/firebase-config.js") return route.fulfill({ contentType: "text/javascript", body: readFileSync("firebase-config.js", "utf8").replace(/FOOD_SERVER = ".*?"/, `FOOD_SERVER = "${server ? "https://food.invalid" : ""}"`) }); // живой сервер тестам не нужен
    if (pathname === "/native-photo.jpg" && ai.native) return route.fulfill({ body: ai.native, contentType: "image/jpeg" });
    if (hostname === "www.gstatic.com" || pathname === "/js/auth.js")
      return route.fulfill({ body: stub, contentType: "text/javascript", headers: { "Access-Control-Allow-Origin": "*" } });
    if (hostname === "fitness.invalid" && pathname === "/") return route.fulfill({ contentType: "text/html", body: "<title>home</title>" });
    // Шрифт на телефоне может оказаться шире, чем здесь: вёрстку проверяем самым широким из обычных.
    if (pathname === "/food.css" && !shots) return route.fulfill({ contentType: "text/css", body: readFileSync("food.css", "utf8") + '\n* { font-family: Verdana, "DejaVu Sans", sans-serif !important; }' });
    if (hostname === "fitness.invalid" && /^\/(js\/(views\/)?\w+\.js|vendor\/anthropic\.js|firebase-config\.js|styles\.css|food\.(html|css)|index\.html|recap\.css|icons\/icon.svg)$/.test(pathname))
      return route.fulfill({ path: pathname.slice(1) });
    return route.abort();
  });

  const button = label => page.getByRole("button", { name: label, exact: true });
  const items = page.locator(".fd-item");
  await page.goto("https://fitness.invalid/food.html");
  await page.locator(first).waitFor();
  // Снимок больше, чем нужно ИИ: проверяем уменьшение.
  const photo = { name: "lunch.png", mimeType: "image/png", buffer: Buffer.from(await page.evaluate(() => {
    const c = document.createElement("canvas"); c.width = 2400; c.height = 1800;
    const x = c.getContext("2d"); x.fillStyle = "#c98"; x.fillRect(0, 0, 2400, 1800); x.fillStyle = "#fff"; x.beginPath(); x.arc(1200, 900, 700, 0, 7); x.fill();
    return c.toDataURL("image/png").split(",")[1];
  }), "base64") };
  return {
    page, ai, errors, photo, button, items,
    field: (item, i) => items.nth(item).locator(".fd-fields input").nth(i), // вес, ккал, Б, Ж, У
    total: page.locator(".fd-total strong"),
    status: page.locator(".fd-status"),
    meals: page.locator(".fd-meal:not(.fd-job)"),
    jobs: page.locator(".fd-job"),
    camera: page.locator("input[type=file][capture]"),
    gallery: page.locator("input[type=file]:not([capture])"),
    key: page.locator(".sheet input[type=password]"),
    service: page.locator(".sheet select").first(),
    model: page.locator(".sheet select").nth(1),
    closeSheet: () => page.locator(".sheet-head .btn.icon").last().tap(),
    // Закрытие листа ещё возвращает историю назад, и перезагрузка в этот момент срывается: ждём, пока лист исчезнет.
    sheetsClosed: () => page.waitForFunction(() => !document.querySelector(".sheet-wrap")),
    stored: slot => page.evaluate(s => localStorage.getItem("fitness:tester1:food:" + s), slot),
    remoteFood: () => page.evaluate(() => remoteFood()),
    shot: async id => { if (shots) { await page.waitForTimeout(400); await page.screenshot({ path: path.join(shots, `${name}-${id}.png`) }); } },
    noOverflow: async where => assert.deepEqual(await page.evaluate(() => Array.from(document.querySelectorAll("body *"))
      .filter(el => el.clientWidth > 0 && !el.closest(".fd-quick .btn") && el.getBoundingClientRect().right > innerWidth + 1).map(el => el.className?.baseVal ?? el.className).slice(0, 5)), [], "overflow: " + where)
  };
}

/** Главный сценарий с ключом OpenRouter: ключ, фото, правка, дневник, очередь, экраны. */
async function diary(browser) {
  const { page, ai, errors, photo, button, items, field, total, status, meals, camera, gallery, key, model, closeSheet, sheetsClosed, stored, remoteFood, shot, noOverflow, jobs } = await open(browser, "diary");
  const dayKcal = page.locator(".fd-kcal strong");
  assert.equal(await dayKcal.textContent(), "0");
  await noOverflow("empty day");
  await shot("1-empty");

  // Камера открывается и без ключа: снимок ждёт, пока ключ введут. OpenRouter выбран сразу, список моделей приходит с сервера.
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), button("Снять еду").tap()]);
  await chooser.setFiles(photo);
  await status.getByText("нужен ключ ИИ").waitFor();
  assert.equal(ai.calls.length, 0);
  await shot("2-photo-without-key");
  await status.getByRole("button", { name: "Ввести ключ" }).tap();
  await model.locator("optgroup").nth(1).waitFor({ state: "attached" });
  assert.deepEqual(await model.locator("optgroup").nth(1).locator("option").allTextContents(), ["Acme: Vision (free): 0 / 0 $"], "only models that can do the job");
  assert.equal(await model.locator("option").first().textContent(), "Google: Gemini Helium: 2 / 9 $", "today's price");
  await button("Сохранить").last().tap();
  await page.getByText("Вставьте ключ").waitFor();
  for (const wrong of ["ключ", "sk-or-test-bad"]) {
    await key.fill(wrong);
    await button("Сохранить").last().tap();
    await page.getByText("Ключ не подошёл").waitFor();
  }
  assert.equal(await stored("key:openrouter"), null, "a rejected key is not saved");
  await noOverflow("settings");
  await shot("2-key");
  await key.fill(` ${KEYS.openrouter} `);
  await button("Сохранить").last().tap();
  await page.getByText("Ключ работает").waitFor();
  await page.getByText("Подключите ИИ").waitFor({ state: "detached" });
  assert.equal(await stored("key:openrouter"), KEYS.openrouter);

  // Расчёт продолжается сам, снимать заново не нужно.
  await items.nth(1).waitFor();
  assert.equal(await total.textContent(), "508 ккал");
  await status.getByText("Рис посчитан без масла.").waitFor();
  await noOverflow("meal");
  await shot("3-meal");

  // Правка веса: первая цифра не теряется, калории идут следом. Правка калорий становится новой основой.
  await field(0, 0).tap();
  await field(0, 0).pressSequentially("300", { delay: 40 });
  assert.equal(await field(0, 0).inputValue(), "300");
  assert.equal(await field(0, 1).inputValue(), "390");
  assert.equal(await field(0, 4).inputValue(), "84");
  assert.equal(await total.textContent(), "638 ккал");
  await field(0, 1).fill("400");
  await field(0, 0).fill("150");
  assert.equal(await field(0, 1).inputValue(), "200");
  await field(0, 0).fill(""); // стёртый вес: в полях то же, что попадёт в запись
  assert.equal(await field(0, 1).inputValue(), "400");
  assert.equal(await total.textContent(), "648 ккал");
  await field(0, 0).fill("300");
  assert.equal(await field(0, 1).inputValue(), "400");
  await page.getByLabel("Название").fill("Обед у мамы");

  // Закрыть с правками можно только после вопроса.
  await closeSheet();
  await page.getByText("Закрыть без сохранения?").waitFor();
  await button("Отмена").tap();

  // Пересчёт с уточнением: ИИ получает уже исправленный список.
  ai.reply = { ...LUNCH, items: [...LUNCH.items.map((it, i) => (i ? it : { ...it, grams: 300, kcal: 400 })), { name: "Масло сливочное", grams: 10, kcal: 75, protein: 0.1, fat: 8.3, carbs: 0.1 }] };
  await page.getByPlaceholder("Например: 200 г риса, соус без сахара").fill("добавил 10 г масла");
  await button("Пересчитать").tap();
  await items.nth(2).waitFor();
  const text = ai.calls.at(-1).body.messages[1].content[0].text;
  assert.match(text, /"grams":300,"kcal":400/);
  assert.match(text, /добавил 10 г масла/);
  assert.equal(await total.textContent(), "723 ккал");
  await items.nth(1).getByRole("button", { name: "Удалить продукт" }).tap();
  assert.equal(await total.textContent(), "475 ккал");
  await button("Сохранить").tap();
  await sheetsClosed();

  // Запись в дневнике и в базе; ключа в базе нет; миниатюра переживает перезагрузку.
  assert.equal(await meals.count(), 1);
  assert.equal(await dayKcal.textContent(), "475");
  const [saved] = await remoteFood();
  assert.equal(saved.title, "Обед у мамы", "a title typed by hand survives the recalculation");
  assert.equal(saved.aiKcal, 723);
  assert.deepEqual(saved.items.map(i => i.kcal), [400, 75]);
  assert.equal(await page.evaluate(k => sessionStorage.getItem("remote").includes(k), KEYS.openrouter), false, "the key stays on the device");
  await page.reload();
  await meals.first().waitFor();
  await meals.first().locator("img").waitFor();
  assert.equal(await dayKcal.textContent(), "475");

  // Цель на день.
  await button("Задать цель на день").tap();
  await page.locator(".sheet input").first().fill("2000");
  await page.locator(".sheet input").nth(1).fill("120");
  await button("Сохранить").tap();
  await page.getByText("Осталось 1525 ккал").waitFor();
  await sheetsClosed();

  // Правка сохранённой записи: фото для ИИ уже нет, поэтому пересчёта нет, а поля работают.
  await meals.first().tap();
  await items.first().waitFor();
  assert.equal(await button("Пересчитать").isVisible(), false);
  await status.getByText("ИИ оценил в 723 ккал").waitFor();
  await field(0, 1).fill("450");
  await button("Сохранить").tap();
  await sheetsClosed();
  assert.equal(await dayKcal.textContent(), "525");

  // Удаление и отмена.
  await meals.first().tap();
  await button("Удалить").tap();
  await page.getByText("За этот день записей нет").waitFor();
  assert.deepEqual(await remoteFood(), []);
  await button("Отменить").tap();
  await meals.first().waitFor();
  assert.equal((await remoteFood()).length, 1);
  await sheetsClosed();

  // Лист закрыт во время расчёта: строка в списке дня. Страницу убрали совсем: расчёт повторяется при следующем открытии и сам становится записью.
  ai.reply = "hang";
  await camera.setInputFiles(photo);
  await status.getByText("Считаю калории").waitFor();
  await shot("4-thinking");
  await closeSheet();
  await page.getByText("Посчитаю и запишу сам").waitFor();
  await sheetsClosed();
  await jobs.getByText("считается").waitFor();
  await shot("4-background");
  assert.equal((await remoteFood()).length, 1);
  ai.reply = LUNCH;
  await page.reload();
  await page.getByText("Записано: Курица с рисом, 508 ккал").waitFor();
  assert.equal(await jobs.count(), 0);
  assert.equal(await meals.count(), 2);
  await meals.nth(1).locator("img").waitFor();
  assert.equal(await dayKcal.textContent(), "1033");

  // Связь пропала: снимок ждёт и считается, когда она вернётся. Лишний расчёт можно удалить.
  ai.reply = "drop";
  await gallery.setInputFiles(photo);
  await status.getByText("Нет связи с ИИ").waitFor();
  await closeSheet();
  await sheetsClosed();
  await jobs.getByText("когда появится связь").waitFor();
  await jobs.first().tap();
  await button("Удалить").tap();
  await sheetsClosed();
  assert.equal(await jobs.count(), 0);
  await gallery.setInputFiles(photo);
  await status.getByText("Нет связи с ИИ").waitFor();
  await closeSheet();
  await sheetsClosed();
  ai.reply = LUNCH;
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await meals.nth(2).waitFor();
  assert.equal(await jobs.count(), 0);

  // Ответ пришёл, пока лист открыт: решает человек. Порции меняют всё блюдо, правка руками начинает отсчёт заново.
  await gallery.setInputFiles(photo);
  await items.nth(1).waitFor();
  await button("½").tap();
  assert.equal(await total.textContent(), "254 ккал");
  await button("2").tap();
  assert.equal(await total.textContent(), "1016 ккал");
  assert.equal(await field(0, 0).inputValue(), "400");
  assert.equal(await button("2").getAttribute("aria-pressed"), "true");
  await shot("4-portion");
  await button("1").tap();
  assert.equal(await total.textContent(), "508 ккал", "back to exactly the same numbers");
  await field(0, 1).fill("300");
  await button("2").tap();
  assert.equal(await total.textContent(), "1096 ккал");
  await closeSheet();
  await button("Закрыть").last().tap();
  await sheetsClosed();
  assert.equal((await remoteFood()).length, 3, "discarded for good");
  assert.equal(await jobs.count(), 0);

  // Описание словами вместо фото.
  await button("Вручную").tap();
  await button("Посчитать").tap();
  await page.getByText("Напишите, что вы съели").waitFor();
  await page.getByLabel("Опишите, что съели").fill("курица с рисом, большая тарелка");
  await shot("4-describe");
  await noOverflow("describe");
  await button("Посчитать").tap();
  await items.nth(1).waitFor();
  assert.deepEqual(ai.calls.at(-1).body.messages[1].content.map(c => c.type), ["text"]);
  assert.match(ai.calls.at(-1).body.messages[1].content[0].text, /Description by the person: курица с рисом, большая тарелка/);
  await page.getByLabel("Название").fill("Плов");
  await button("Сохранить").tap();
  await sheetsClosed();
  assert.equal(await meals.count(), 4);

  // Частые блюда: одно касание записывает, «Отменить» убирает.
  const chips = page.locator(".fd-quick button");
  assert.deepEqual(await chips.allTextContents(), ["Курица с рисом508", "Плов508", "Обед у мамы525"], "frequent first, then recent");
  await chips.first().tap();
  await page.getByText("Записано: Курица с рисом, 508 ккал").waitFor();
  assert.equal(await meals.count(), 5);
  await meals.nth(4).locator("img").waitFor(); // фото переходит в новую запись
  assert.equal((await remoteFood()).length, 5);
  await shot("4-quick");
  await button("Отменить").tap();
  assert.equal((await remoteFood()).length, 4);

  // Прежние записи дальше не нужны: оставляем одну.
  for (const n of [4, 3, 2]) {
    await meals.last().tap();
    await button("Удалить").tap();
    await sheetsClosed();
    assert.equal(await meals.count(), n - 1);
  }

  // Вручную за вчера, без связи с базой: запись остаётся в очереди и уходит при следующем запуске.
  await button("Предыдущий день").tap();
  await page.getByText("Вчера").waitFor();
  await page.evaluate(() => { failWrite = true; });
  await button("Вручную").tap();
  await button("Сохранить").tap();
  await page.getByText("Добавьте хотя бы один продукт").waitFor();
  await items.first().locator("input").first().fill("Яблоко");
  await field(0, 1).fill("52,4");
  await button("Сохранить").tap();
  await sheetsClosed();
  assert.equal(await dayKcal.textContent(), "52");
  assert.equal((await remoteFood()).length, 1);
  errors.splice(0, errors.length, ...errors.filter(e => !e.startsWith("save meal"))); // ожидаемая запись об отказе сети
  await page.reload();
  await page.waitForFunction(() => remoteFood().length === 2);
  await button("Предыдущий день").tap();
  await meals.getByText("Яблоко").waitFor();
  await button("Следующий день").tap();
  assert.ok(await button("Следующий день").isDisabled());

  // Узкий телефон, компьютер, светлая тема.
  for (const [width, height] of [[320, 568], [390, 844], [1280, 800]]) {
    await page.setViewportSize({ width, height });
    await noOverflow(width + " day");
    await shot(`5-day-${width}`);
    await meals.last().tap();
    await items.first().waitFor();
    await noOverflow(width + " meal");
    await closeSheet();
    await sheetsClosed();
    await button("Настройки ИИ").tap();
    await key.waitFor();
    await noOverflow(width + " settings");
    await shot(`6-settings-${width}`);
    await closeSheet();
    await sheetsClosed();
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => { document.documentElement.dataset.theme = "light"; });
  await shot("7-light");

  // Галерея не открылась (старое Android-приложение отменяет выбор сразу): объясняем и предлагаем вписать вручную.
  await gallery.evaluate(el => { el.click = () => el.dispatchEvent(new Event("cancel")); });
  await button("Галерея").tap();
  await page.getByText("Фото не открылось").waitFor();
  await shot("8-picker");
  await button("Вписать вручную").tap();
  await items.first().waitFor();
  await closeSheet();
  await sheetsClosed();
  await gallery.evaluate(el => { el.click = () => setTimeout(() => el.dispatchEvent(new Event("cancel")), 800); });
  await button("Галерея").tap();
  await page.waitForTimeout(1000);
  assert.equal(await page.locator(".sheet-wrap").count(), 0, "an ordinary cancel is not an error");

  // База молчит, копии на устройстве нет: пустая форма не должна затереть сохранённые цели.
  await page.evaluate(() => { sessionStorage.silent = "1"; localStorage.removeItem("fitness:tester1:cache:meta"); });
  await page.reload();
  await button("Задать цель на день").tap();
  await page.getByText("Цели ещё загружаются").waitFor();
  await page.evaluate(() => { delete sessionStorage.silent; });
  await page.reload();
  await page.getByText("из 2000 ккал").waitFor();

  // Удаление ключа с устройства.
  await button("Настройки ИИ").tap();
  await button("Удалить ключ с устройства").tap();
  await page.getByText("Подключите ИИ").waitFor();
  assert.equal(await stored("key:openrouter"), "");
  await sheetsClosed();

  // Без входа — приглашение войти.
  await page.evaluate(() => { sessionStorage.guest = "1"; });
  await page.reload();
  await page.getByText("Войдите в аккаунт").waitFor();
  assert.equal(await page.locator("#food-bar").isVisible(), false);
  await button("Войти").tap();
  await page.waitForURL("https://fitness.invalid/");
  assert.deepEqual(errors, []);
}

/** Общий ключ: запрос доступа, панель управления, расчёт через сервер, итоги недели, запуск с иконки. */
async function sharing(browser) {
  const me = "tester1", root = "fitnessApp/";
  const someone = { name: "Мария", email: "maria@example.org", t: Date.now() };

  // Закрытая «Еда»: только просьба о доступе, даже если на телефоне есть свой ключ. Откроют доступ — страница оживает сама.
  const guest = await open(browser, "guest", { first: ".fd-key-actions", server: { config: { service: "openrouter", key: KEYS.openrouter }, calls: [] } });
  await guest.page.getByText("«Еда» пока закрыта").waitFor();
  const closed = async where => {
    for (const name of ["Панель управления", "Настройки ИИ", "Снять еду", "Ввести ключ"]) assert.equal(await guest.button(name).isVisible(), false, where + name);
    assert.equal(await guest.page.locator(".fd-summary").count(), 0);
  };
  await closed("closed: ");
  await guest.shot("closed");
  await guest.button("Попросить доступ").tap();
  await guest.page.getByText("Запрос отправлен").waitFor();
  await guest.shot("asked");
  await guest.noOverflow("asked");
  const shown = await guest.page.evaluate(() => remoteRead("fitnessApp/people/tester1"));
  assert.deepEqual([shown.name, shown.email], ["Алексей", "test@example.org"], "the owner sees who uses the app");
  const asked = await guest.page.evaluate(() => remoteRead("fitnessApp/foodRequests/tester1"));
  assert.deepEqual([asked.name, asked.email], ["Алексей", "test@example.org"]);
  assert.equal(guest.ai.server.calls.length, 0);
  await guest.page.evaluate(() => remoteWrite("fitnessApp", { "foodAccess/tester1": { name: "", email: "x", t: 1 }, "foodRequests/tester1": null }));
  await guest.page.locator(".fd-summary").waitFor();
  await guest.gallery.setInputFiles(guest.photo);
  await guest.items.nth(1).waitFor();
  await guest.button("Сохранить").tap();
  await guest.sheetsClosed();
  assert.equal(guest.ai.calls.length, 0, "the phone never talks to the AI itself");
  assert.deepEqual(Object.keys(guest.ai.server.calls[0]).sort(), ["hint", "items", "lang", "photo", "run"]);
  assert.equal(await guest.page.getByText("Подключите ИИ").count(), 0);

  // Настройки: общий ключ стоит сам, но можно перейти на свой и вернуться.
  await guest.button("Настройки ИИ").tap();
  assert.equal(await guest.service.inputValue(), "shared");
  assert.equal(await guest.key.isVisible(), false);
  await guest.shot("settings");
  await guest.service.selectOption("google");
  await guest.key.fill(KEYS.google);
  await guest.button("Сохранить").tap();
  await guest.sheetsClosed();
  await guest.gallery.setInputFiles(guest.photo);
  await guest.items.nth(1).waitFor();
  assert.deepEqual([guest.ai.calls.length, guest.ai.server.calls.length], [1, 1]);
  await guest.button("Сохранить").tap();
  await guest.sheetsClosed();
  await guest.button("Настройки ИИ").tap();
  await guest.service.selectOption("shared");
  await guest.button("Сохранить").tap();
  await guest.sheetsClosed();

  // Сбой общего ключа чинит владелец; тот же расчёт повторяется под тем же номером, чтобы не платить дважды.
  guest.ai.server.fail = "credit";
  await guest.gallery.setInputFiles(guest.photo);
  await guest.status.getByText("Напишите владельцу приложения").waitFor();
  guest.ai.server.fail = "daily";
  await guest.button("Повторить").tap();
  await guest.status.getByText("На сегодня расчёты закончились").waitFor();
  guest.ai.server.fail = null;
  await guest.button("Повторить").tap();
  await guest.items.nth(1).waitFor();
  const runs = guest.ai.server.calls.slice(1).map(c => c.run);
  assert.equal(runs.length, 3);
  assert.equal(new Set(runs).size, 1);
  await guest.closeSheet();
  await guest.button("Закрыть").last().tap();
  await guest.sheetsClosed();

  // Верхняя панель и настройки основного приложения: «Еда» видна, пока доступ открыт. Панель управления — только владельцу.
  const grant = value => guest.page.evaluate(v => remoteWrite("fitnessApp", { "foodAccess/tester1": v }), value);
  await guest.page.goto("https://fitness.invalid/index.html");
  await guest.page.locator("#food-btn").waitFor();
  await guest.page.locator("#splash").waitFor({ state: "detached" });
  await guest.page.locator("#settings-btn").tap();
  await guest.page.getByText("Еда по фото (тест)").waitFor();
  assert.equal(await guest.page.getByText("Панель управления").count(), 0);
  await guest.closeSheet();
  await guest.sheetsClosed();
  await grant(null);
  await guest.page.locator("#food-btn").waitFor({ state: "hidden" });
  await guest.page.locator("#settings-btn").tap();
  await guest.page.getByText("Выйти").first().waitFor({ state: "attached" });
  assert.equal(await guest.page.getByText("Еда по фото (тест)").count(), 0);
  await guest.shot("main-closed");

  // Доступ закрыли — страница закрыта, хотя свой ключ на телефоне остался.
  await guest.page.goto("https://fitness.invalid/food.html");
  await guest.button("Попросить доступ").waitFor();
  await closed("revoked: ");
  assert.equal(await guest.stored("key:google"), KEYS.google);
  await grant({ name: "", email: "x", t: 1 });
  await guest.page.locator(".fd-summary").waitFor();
  // Без связи с базой тот, кому «Еда» была открыта, продолжает ею пользоваться.
  await guest.page.evaluate(() => { sessionStorage.silent = "1"; });
  await guest.page.reload();
  await guest.page.locator(".fd-summary").waitFor();
  assert.deepEqual(guest.errors, []);

  // Владелец: вводит ключ, видит запрос и всех пользователей, открывает и закрывает доступ.
  const boss = await open(browser, "owner", { server: { admin: true, config: null, calls: [] },
    remote: { [root + "admins/" + me]: true, [root + "foodRequests/maria1"]: someone,
      [root + "people/maria1"]: someone, [root + "people/ivan01"]: { name: "", email: "ivan.ivanov.with.a.long.address@example.org", t: Date.now() - 864e5 } } });
  // Главная кнопка вводит общий ключ. Если ключ всё же ввели как свой, после сохранения общим копия уходит с телефона.
  await boss.button("Ввести общий ключ").tap();
  await boss.page.getByLabel("Расчётов в день на человека").waitFor();
  await boss.closeSheet();
  await boss.sheetsClosed();
  await boss.shot("connect");
  await boss.button("Ввести свой ключ").tap();
  await boss.key.fill(KEYS.openrouter);
  await boss.button("Сохранить").tap();
  await boss.sheetsClosed();
  await boss.page.getByText("Подключите ИИ").waitFor({ state: "detached" });
  await boss.button("Панель управления, новых запросов: 1").tap();
  await boss.button("Ввести общий ключ").tap();
  assert.deepEqual(await boss.service.locator("option").allTextContents(), ["OpenRouter", "Google"]);
  await boss.button("Сохранить").tap();
  await boss.page.getByText("Вставьте ключ").waitFor();
  await boss.key.fill("sk-or-test-bad");
  await boss.button("Сохранить").tap();
  await boss.page.getByText("Ключ не подошёл").waitFor();
  await boss.key.fill(KEYS.openrouter);
  await boss.page.getByLabel("Расчётов в день на человека").fill("12");
  await boss.shot("key");
  await boss.noOverflow("shared key");
  await boss.button("Сохранить").tap();
  await boss.page.getByText("До 12 расчётов в день").waitFor();
  assert.equal(await boss.page.evaluate(k => JSON.stringify([Object.entries(localStorage), Object.entries(sessionStorage)]).includes(k), KEYS.openrouter), false, "the shared key is not kept on the phone");
  await boss.page.getByText("maria@example.org").waitFor();
  await boss.page.getByText("«Еда» открыта: 1 из 3").waitFor();
  assert.deepEqual(await boss.page.locator(".fd-person strong").allTextContents(), ["Мария", "Алексей", "ivan.ivanov.with.a.long.address@example.org"]);
  await boss.shot("panel");
  await boss.page.setViewportSize({ width: 320, height: 640 });
  await boss.noOverflow("panel 320");
  await boss.shot("panel-320");
  await boss.page.setViewportSize({ width: 390, height: 844 });
  await boss.button("Разрешить: maria@example.org").tap();
  await boss.page.getByText("Запросы доступа").waitFor({ state: "detached" });
  await boss.page.getByText("«Еда» открыта: 2 из 3").waitFor();
  assert.equal((await boss.page.evaluate(() => remoteRead("fitnessApp/foodAccess/maria1"))).email, someone.email);
  const toggle = email => boss.page.getByRole("checkbox", { name: "Доступ к «Еде»: " + email });
  const ivan = "ivan.ivanov.with.a.long.address@example.org";
  assert.deepEqual([await toggle(someone.email).isChecked(), await toggle(ivan).isChecked()], [true, false]);
  await toggle(ivan).tap(); // открыть можно любому, запрос не нужен
  await boss.page.getByText("«Еда» открыта: 3 из 3").waitFor();
  assert.equal((await boss.page.evaluate(() => remoteRead("fitnessApp/foodAccess/ivan01"))).email, ivan);
  await boss.shot("users");
  await toggle(someone.email).tap();
  await boss.page.getByText("«Еда» открыта: 2 из 3").waitFor();
  assert.equal(await boss.page.evaluate(() => remoteRead("fitnessApp/foodAccess/maria1")), null);
  await boss.page.evaluate(() => { failWrite = true; });
  await toggle(ivan).tap();
  await boss.page.getByText("Не получилось").waitFor();
  assert.equal(await toggle(ivan).isChecked(), true, "a failed change does not look done");
  await boss.page.evaluate(() => { failWrite = true; remoteWrite("fitnessApp", { "foodRequests/maria1": { name: "", email: "maria@example.org", t: 1 } }); });
  await boss.button("Отклонить: maria@example.org").tap();
  await boss.page.getByText("Не получилось").waitFor();
  await boss.page.evaluate(() => { failWrite = false; });
  await boss.button("Изменить").tap();
  assert.match(await boss.key.getAttribute("placeholder"), /good$/);
  await boss.model.selectOption("google/gemini-4-carbon");
  await boss.button("Сохранить").tap();
  await boss.page.getByText("google/gemini-4-carbon").waitFor();
  assert.equal(boss.ai.server.config.limit, 12);
  await boss.closeSheet();
  await boss.sheetsClosed();
  await boss.gallery.setInputFiles(boss.photo);
  await boss.items.nth(1).waitFor();
  await boss.button("Сохранить").tap();
  await boss.sheetsClosed();
  assert.deepEqual([boss.ai.calls.length, boss.ai.server.calls.length], [0, 1]);
  // В настройках приложения есть вход прямо в панель.
  await boss.page.goto("https://fitness.invalid/index.html");
  await boss.page.locator("#food-btn").waitFor();
  await boss.page.locator("#splash").waitFor({ state: "detached" });
  await boss.page.locator("#settings-btn").tap();
  await boss.page.getByText("Панель управления").waitFor();
  await boss.shot("settings-row");
  await boss.page.getByText("Панель управления").tap();
  await boss.page.getByText("«Еда» открыта: 2 из 3").waitFor();
  assert.equal(new URL(boss.page.url()).search, "", "a reload does not open the panel again");
  assert.deepEqual(boss.errors, []);

  // Итоги недели.
  const monday = new Date(); monday.setHours(12, 0, 0, 0); monday.setDate(monday.getDate() - (monday.getDay() + 6) % 7 - 7);
  const at = i => new Date(monday).setDate(monday.getDate() + i), meta = root + `users/${me}/meta/`;
  const meal = (i, kcal, p) => ({ id: "food-w" + i, t: at(i), title: "Обед", items: [{ name: "x", grams: 100, kcal, p, f: 1, c: 1 }] });
  const week = await open(browser, "week", { remote: {
    ...Object.fromEntries([[0, 1800, 100], [1, 2200, 120], [3, 2600, 80]].map(a => [meta + "food-w" + a[0], meal(...a)])),
    [meta + "foodGoals"]: { id: "foodGoals", kcal: 2100, p: 110 },
    [meta + "bodyweight"]: { id: "bodyweight", items: [{ t: at(-3), weight: 81 }, { t: at(2), weight: 80.2 }] },
    [root + `users/${me}/sessions/s1`]: { id: "s1", status: "done", startedAt: at(1), durationMin: 65 },
    [root + `users/${me}/sessions/s2`]: { id: "s2", status: "done", startedAt: at(3), durationMin: 55 },
    [root + `users/${me}/sessions/s3`]: { id: "s3", status: "active", startedAt: at(3) } } });
  await week.button("Итоги недели").tap();
  await week.button("Предыдущая неделя").tap();
  assert.deepEqual(await week.page.locator(".fd-fact strong").allTextContents(), ["2200 ккал", "100 г", "80,2 кг", "2"]);
  assert.deepEqual(await week.page.locator(".fd-fact small:last-child").allTextContents(), ["цель 2100 ккал", "цель 110 г", "−0,8 кг за неделю", "2 ч"]);
  await week.shot("week");
  for (const width of [320, 1280]) { await week.page.setViewportSize({ width, height: 700 }); await week.noOverflow("week " + width); await week.shot("week-" + width); }
  await week.page.setViewportSize({ width: 390, height: 844 });
  await week.page.evaluate(() => { document.documentElement.dataset.theme = "light"; });
  await week.shot("week-light");
  await week.page.locator(".fd-week-day").nth(1).tap();
  await week.sheetsClosed();
  assert.equal(await week.page.locator(".fd-kcal strong").textContent(), "2200");

  // Ярлык PWA: одна большая кнопка. Ярлык APK: снимок уже сделан.
  await week.page.goto("https://fitness.invalid/food.html?shoot");
  const big = week.page.locator(".fd-shoot-now");
  await big.waitFor();
  await week.shot("shortcut");
  assert.equal(new URL(week.page.url()).search, "", "a reload does not ask again");
  await Promise.all([week.page.waitForEvent("filechooser"), big.tap()]);
  await week.page.waitForFunction(() => !history.state?.overlayDepth); // закрытый лист ещё откатывает историю
  week.ai.native = week.photo.buffer;
  await week.page.goto("https://fitness.invalid/food.html?photo");
  await week.status.getByText("нужен ключ ИИ").waitFor();
  assert.equal(await week.page.locator(".fd-photo").isVisible(), true);
  assert.deepEqual(week.errors, []);
}

/** Один сервис на своей странице: свой ключ, свой запрос, своя цена, понятные ошибки. */
async function connection(browser, name) {
  const { page, ai, errors, photo, button, items, total, status, gallery, key, service, model, closeSheet, sheetsClosed, stored, shot } = await open(browser, name);
  const imageSize = data => page.evaluate(async src => { const img = new Image(); img.src = src; await img.decode(); return [img.naturalWidth, img.naturalHeight]; }, "data:image/jpeg;base64," + data);
  const connect = async (id, wrong) => {
    await button("Настройки ИИ").tap();
    if (wrong) { // вид ключа сам выбирает сервис
      await key.fill(wrong);
      assert.equal(await service.inputValue(), id);
      await button("Сохранить").tap();
      await page.getByText("Ключ не подошёл").waitFor();
    }
    await key.fill(KEYS[id]);
    assert.equal(await service.inputValue(), id);
    if (id === "google") await shot("google");
    await button("Сохранить").tap();
    await sheetsClosed();
  };
  const estimate = async cost => {
    ai.reply = LUNCH;
    await gallery.setInputFiles(photo);
    await items.nth(1).waitFor();
    assert.equal(await total.textContent(), "508 ккал");
    assert.match(await status.textContent(), cost);
    await closeSheet();
    await button("Закрыть").last().tap();
    await sheetsClosed();
    return ai.calls.at(-1);
  };
  const failures = async list => {
    for (const [answer, message] of list) {
      ai.reply = answer;
      await gallery.setInputFiles(photo);
      await status.getByText(message).waitFor();
      if (answer.status === 429) { // снимок не пропадает, «Повторить» работает
        await shot("error");
        ai.reply = LUNCH;
        await button("Повторить").tap();
        await items.nth(1).waitFor();
        await closeSheet();
        await button("Закрыть").last().tap();
      } else await closeSheet();
      await sheetsClosed();
    }
  };
  const withoutSchema = async () => {
    ai.reply = "noSchema";
    await gallery.setInputFiles(photo);
    await items.nth(1).waitFor();
    assert.match(JSON.stringify(ai.calls.at(-1).body), /single JSON object/);
    await closeSheet();
    await button("Закрыть").last().tap();
    await sheetsClosed();
  };
  const common = [[{ status: 429 }, "исчерпан лимит"], [{ status: 503 }, "перегружен"], [{ status: 404 }, "модель недоступна"], [{ status: 400 }, "server says no"],
    [{ stop: "refusal" }, "отказался"], [{ stop: "cut" }, "неполный ответ"], ["drop", "Нет связи с ИИ"]];

  // Google: ключ в заголовке, а не в адресе; рассуждения входят в цену и не попадают в ответ.
  let call;
  if (name === "google") {
    await connect("google", "AIza-test-bad");
    call = await estimate(/gemini-helium, около 0,0090 \$/);
    assert.equal(call.path, "/v1beta/models/gemini-helium:generateContent");
    assert.equal(call.body.generationConfig.responseFormat.text.mimeType, "APPLICATION_JSON");
    assert.deepEqual(call.body.generationConfig.responseFormat.text.schema.required, ["is_food", "title", "items", "comment"]);
    assert.match(call.body.systemInstruction.parts[0].text, /Russian/);
    assert.deepEqual(await imageSize(call.body.contents[0].parts[1].inlineData.data), [1280, 960]);
    await failures(common);
    await withoutSchema();
  }

  // Claude: запасная модель при отказе есть у Opus и Sonnet, Haiku такого параметра не знает.
  if (name === "claude") {
    // Память браузера заполнена: не говорим, что всё сохранено.
    await page.evaluate(() => { window.realSet = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (this === localStorage) throw new Error("quota"); realSet.call(this, k, v); }; });
    await button("Настройки ИИ").tap();
    await key.fill(KEYS.claude);
    await button("Сохранить").tap();
    await page.getByText("сохранить его на устройстве не удалось").waitFor();
    await closeSheet();
    await sheetsClosed();
    await button("Вручную").tap();
    await items.first().locator("input").first().fill("Яблоко");
    await page.evaluate(() => { failWrite = true; });
    await button("Сохранить").tap();
    await page.getByText("Память браузера заполнена").waitFor();
    await sheetsClosed();
    await page.evaluate(() => { failWrite = false; Storage.prototype.setItem = realSet; });
    errors.splice(0, errors.length, ...errors.filter(e => !e.startsWith("save meal")));

    await connect("claude", "sk-ant-test-bad");
    call = await estimate(/claude-opus-5-6, около 0,022 \$/);
    assert.equal(call.body.model, "claude-opus-5-6");
    assert.equal(call.body.output_config.format.type, "json_schema");
    assert.equal(call.body.fallbacks, "default");
    assert.match(call.headers["anthropic-beta"], /server-side-fallback-2026-07-01/);
    assert.match(call.body.system, /Russian/);
    assert.deepEqual(await imageSize(call.body.messages[0].content[0].source.data), [1280, 960]);
    await failures(common);
    await withoutSchema();
    await button("Настройки ИИ").tap();
    await model.selectOption("claude-haiku-5-5");
    await button("Сохранить").tap();
    await sheetsClosed();
    call = await estimate(/claude-haiku-5-5/);
    assert.equal(call.body.model, "claude-haiku-5-5");
    assert.equal(call.body.fallbacks, undefined);
  }

  // OpenRouter: без списка моделей с сервера остаётся короткий, цену сообщает сам ответ.
  if (name === "openrouter") {
    await connect("google");
    await connect("claude");
    ai.offlineList = true;
    await connect("openrouter");
    ai.offlineList = false;
    call = await estimate(/google\/gemini-helium, около 0,0083 \$/);
    assert.equal(call.body.model, "google/gemini-helium");
    assert.equal(call.body.response_format.json_schema.strict, true);
    assert.deepEqual(call.body.provider, { require_parameters: true });
    assert.match(call.body.messages[0].content, /Russian/);
    const [text, image] = call.body.messages[1].content;
    assert.equal(text.type, "text");
    assert.match(image.image_url.url, /^data:image\/jpeg;base64,/);
    assert.deepEqual(await imageSize(image.image_url.url.split(",")[1]), [1280, 960]);
    await failures([...common, [{ status: 402 }, "закончились деньги"], [{ status: 403, message: "Key limit exceeded (total limit)." }, "закончились деньги"],
      [{ status: 403 }, "запрещён"], [{ inside: 502 }, "перегружен"], [{ is_food: false, title: "", items: [], comment: "" }, "не видно еды"]]);
    await withoutSchema();
    await gallery.setInputFiles({ name: "broken.jpg", mimeType: "image/jpeg", buffer: Buffer.from("not a picture") });
    await status.getByText("Не удалось открыть это фото").waitFor();
    await closeSheet();
    await sheetsClosed();

    // Модель из полного списка запоминается; у каждого сервиса остаются свои ключ и модель.
    await button("Настройки ИИ").tap();
    await model.locator("optgroup").nth(1).waitFor({ state: "attached" });
    await model.selectOption("acme/vision:free");
    await button("Сохранить").tap();
    await sheetsClosed();
    assert.equal((await estimate(/acme\/vision:free/)).body.model, "acme/vision:free");
    await button("Настройки ИИ").tap();
    await service.selectOption("claude");
    assert.equal(await model.inputValue(), "claude-opus-5-6");
    assert.match(await key.getAttribute("placeholder"), /good$/);
    await button("Удалить ключ с устройства").tap();
    await sheetsClosed();
    assert.deepEqual([await stored("key:claude"), await stored("key:google"), await stored("key:openrouter")], ["", KEYS.google, KEYS.openrouter]);
    assert.equal(await stored("service"), "openrouter", "removing another key does not switch the service");
  }
  assert.deepEqual(errors, []);
}

(async () => {
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    // node tests/food.browser.cjs diary — только один сценарий
    const only = process.argv[2], scenarios = { diary, sharing, ...Object.fromEntries(Object.keys(KEYS).map(name => [name, b => connection(b, name)])) };
    const parts = await Promise.allSettled(Object.entries(scenarios).filter(([name]) => !only || name === only).map(([, run]) => run(browser)));
    for (const p of parts) if (p.status === "rejected") { console.error(p.reason); process.exitCode = 1; }
    if (!process.exitCode) console.log("Chrome: food diary, photo, text, background counting, shared key, week, shortcuts, OpenRouter, Google and Claude passed");
  } finally { await browser.close(); }
})();
