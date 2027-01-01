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

const ADVICE = { use: 2190, summary: "Расчёт близок к правде: дома вы тратите мало.", tips: ["Записывайте ужины: по вечерам записей почти нет.", "Взвешивайтесь по понедельникам и четвергам утром."] };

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

  const body = request.postDataJSON(), reply = ai.reply === LUNCH && JSON.stringify(body).includes("Check these numbers") ? ADVICE : ai.reply;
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
  if (action === "GET /usage") return send(server.usage || {});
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
  if (action === "POST /review") return send({ ...ADVICE, model: "google/gemini-helium", cost: 0.004 });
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
    "export const MIN_PASSWORD_LEN=8,waitForInitialAuth=async()=>sessionStorage.slowAuth?new Promise(()=>{}):sessionStorage.guest?null:({uid:'tester1',displayName:'Алексей',email:'test@example.org'}),onAuthChange=cb=>{waitForInitialAuth().then(cb);return()=>{}};";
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
    window.remoteWatch = (path, cb, denied) => {
      if (sessionStorage.denied && /\/sessions$/.test(path) && !path.includes("/tester1/")) { queueMicrotask(() => denied?.(new Error("permission_denied"))); return () => {}; }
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
    if (hostname === "fitness.invalid" && pathname === "/") return route.fulfill({ path: "index.html" });
    // Шрифт на телефоне может оказаться шире, чем здесь: вёрстку проверяем самым широким из обычных.
    if (pathname === "/food.css" && !shots) return route.fulfill({ contentType: "text/css", body: readFileSync("food.css", "utf8") + '\n* { font-family: Verdana, "DejaVu Sans", sans-serif !important; }' });
    if (hostname === "fitness.invalid" && /^\/(js\/(views\/)?[\w-]+\.js|vendor\/anthropic\.js|firebase-config\.js|(styles|share|recap|food)\.css|(index|food|admin)\.html|icons\/icon.svg)$/.test(pathname))
      return route.fulfill({ path: pathname.slice(1) });
    return route.abort();
  });

  const button = label => page.getByRole("button", { name: label, exact: true });
  const items = page.locator(".fd-item"), rowOf = name => page.locator(".sheet-wrap:not(.closing) button.fd-row").filter({ hasText: name });
  const field = i => page.locator(".fd-fields input").nth(i); // вес, ккал, Б, Ж, У
  await page.goto("https://fitness.invalid/food.html");
  await page.locator(first).waitFor();
  await page.locator("#splash").waitFor({ state: "detached" });
  // Снимок больше, чем нужно ИИ: проверяем уменьшение.
  const photo = { name: "lunch.png", mimeType: "image/png", buffer: Buffer.from(await page.evaluate(() => {
    const c = document.createElement("canvas"); c.width = 2400; c.height = 1800;
    const x = c.getContext("2d"); x.fillStyle = "#c98"; x.fillRect(0, 0, 2400, 1800); x.fillStyle = "#fff"; x.beginPath(); x.arc(1200, 900, 700, 0, 7); x.fill();
    return c.toDataURL("image/png").split(",")[1];
  }), "base64") };
  return {
    page, ai, errors, photo, button, items, rowOf, field,
    /** Числа продукта: строка открывает лист, «Готово» закрывает. */
    edit: async (item, task) => {
      await items.nth(item).tap();
      await task();
      await button("Готово").tap();
      await page.locator(".fd-fields").waitFor({ state: "detached" });
    },
    settings: async (name = "Расчёт калорий") => { await button("Настройки").tap(); await rowOf(name).tap(); },
    other: async name => { await button("Другие способы").tap(); await rowOf(name).tap(); },
    more: () => page.locator(".fd-more summary").tap(),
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
    noOverflow: async where => { await page.locator("#splash").waitFor({ state: "detached" }); assert.deepEqual(await page.evaluate(() => Array.from(document.querySelectorAll("body *"))
      .filter(el => el.clientWidth > 0 && el.getBoundingClientRect().right > innerWidth + 1).map(el => el.className?.baseVal ?? el.className).slice(0, 5)), [], "overflow: " + where); }
  };
}

/** Главный сценарий с ключом OpenRouter: ключ, фото, правка, дневник, очередь, экраны. */
async function diary(browser) {
  const { page, ai, errors, photo, button, items, rowOf, field, edit, settings, other, total, status, meals, camera, gallery, key, model, closeSheet, sheetsClosed, stored, remoteFood, shot, noOverflow, jobs } = await open(browser, "diary");
  const dayKcal = page.locator(".fd-kcal strong");
  assert.equal(await dayKcal.textContent(), "0");
  await noOverflow("empty day");
  await shot("1-empty");

  // Камера открывается и без ключа: снимок ждёт, пока ключ введут. OpenRouter выбран сразу, список моделей приходит с сервера.
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), button("Снять еду").tap()]);
  await chooser.setFiles(photo);
  await status.getByText("нужен ключ").waitFor();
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
  await page.getByText("Рис посчитан без масла.").waitFor();
  assert.doesNotMatch(await page.locator(".fd-sheet").innerText(), /\$|gemini|ИИ/i, "no model names or prices");
  await noOverflow("meal");
  await shot("3-meal");
  // Лист закрывает весь экран и цветом не отличается от страницы: на айфоне не остаётся полос.
  assert.deepEqual(await page.evaluate(() => {
    const el = document.querySelector(".sheet.full"), { x, y, width, height } = el.getBoundingClientRect();
    return [x, y, width, height, getComputedStyle(el).backgroundColor === getComputedStyle(document.body).backgroundColor];
  }), [0, 0, 390, 844, true]);
  // Ошибка iOS: высота страницы меньше экрана на строку состояния. Запас под полоску «домой» тогда не удваивается.
  const shortView = (standalone, gap) => page.evaluate(([on, px]) => {
    Object.defineProperty(navigator, "standalone", { value: on, configurable: true });
    Object.defineProperty(screen, "height", { value: innerHeight + px, configurable: true });
    dispatchEvent(new Event("resize"));
    return [document.documentElement.classList.contains("short-view"), getComputedStyle(document.getElementById("page-food")).getPropertyValue("--safe-b").trim()];
  }, [standalone, gap]);
  assert.deepEqual(await shortView(true, 59), [true, "8px"]);
  assert.equal((await shortView(true, 0))[0], false);
  assert.equal((await shortView(false, 59))[0], false, "Safari and Android are not touched");

  // Правка веса: первая цифра не теряется, калории идут следом. Правка калорий становится новой основой.
  await edit(0, async () => {
    await field(0).tap();
    await field(0).pressSequentially("300", { delay: 40 });
    assert.equal(await field(0).inputValue(), "300");
    assert.equal(await field(1).inputValue(), "390");
    assert.equal(await field(4).inputValue(), "84");
    await noOverflow("item");
    await shot("3-item");
  });
  assert.equal(await total.textContent(), "638 ккал");
  await edit(0, async () => {
    await field(1).fill("400");
    await field(0).fill("150");
    assert.equal(await field(1).inputValue(), "200");
    await field(0).fill(""); // стёртый вес: в полях то же, что попадёт в запись
    assert.equal(await field(1).inputValue(), "400");
    await field(0).fill("300");
    assert.equal(await field(1).inputValue(), "400");
  });
  assert.equal(await total.textContent(), "648 ккал");
  await page.getByLabel("Название", { exact: true }).fill("Обед у мамы");

  // Закрыть с правками можно только после вопроса.
  await closeSheet();
  await page.getByText("Закрыть без сохранения?").waitFor();
  await button("Отмена").tap();

  // Пересчёт с уточнением: ИИ получает уже исправленный список.
  ai.reply = { ...LUNCH, items: [...LUNCH.items.map((it, i) => (i ? it : { ...it, grams: 300, kcal: 400 })), { name: "Масло сливочное", grams: 10, kcal: 75, protein: 0.1, fat: 8.3, carbs: 0.1 }] };
  await rowOf("Поправить словами").tap();
  await shot("3-refine");
  await page.getByRole("textbox", { name: "Что поправить?" }).fill("добавил 10 г масла");
  await button("Пересчитать").tap();
  await items.nth(2).waitFor();
  const text = ai.calls.at(-1).body.messages[1].content[0].text;
  assert.match(text, /"grams":300,"kcal":400/);
  assert.match(text, /добавил 10 г масла/);
  assert.equal(await total.textContent(), "723 ккал");
  await items.nth(1).tap();
  await button("Удалить продукт").tap();
  await page.locator(".fd-fields").waitFor({ state: "detached" });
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

  // Цель: калории можно вписать и руками, без вопросов о себе.
  await button("Задать цель").tap();
  await page.getByText("Вписать вручную").tap();
  await page.getByLabel("Калории").fill("2000");
  await page.getByLabel("Белки").fill("120");
  await shot("3-goal");
  await button("Сохранить").tap();
  await page.getByText("из 2000 ккал").waitFor();
  await sheetsClosed();
  await button("Настройки").tap();
  await rowOf("Цель").getByText("2000 ккал", { exact: true }).waitFor();
  assert.ok(await page.evaluate(() => getComputedStyle(document.querySelector(".sheet")).backgroundColor === getComputedStyle(document.body).backgroundColor), "no strip under a short sheet");
  await shot("3-menu");
  await closeSheet();
  await sheetsClosed();

  // Правка сохранённой записи: фото для ИИ уже нет, поэтому пересчёта нет, а поля работают.
  await meals.first().tap();
  await items.first().waitFor();
  assert.equal(await rowOf("Поправить словами").isVisible(), false);
  assert.equal(await button("Сохранить").isVisible(), false, "nothing to save yet");
  await shot("3-saved");
  await edit(0, () => field(1).fill("450"));
  await button("Сохранить").tap();
  await sheetsClosed();
  assert.equal(await dayKcal.textContent(), "525");

  // Удаление и отмена.
  await meals.first().tap();
  await button("Удалить").tap();
  await page.getByText("Сфотографируйте еду").waitFor();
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
  await jobs.getByText("Считаю").waitFor();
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
  assert.match(await items.first().textContent(), /400 г/);
  assert.equal(await button("2").getAttribute("aria-pressed"), "true");
  await shot("4-portion");
  await button("1").tap();
  assert.equal(await total.textContent(), "508 ккал", "back to exactly the same numbers");
  await edit(0, () => field(1).fill("300"));
  await button("2").tap();
  assert.equal(await total.textContent(), "1096 ккал");
  await closeSheet();
  await button("Закрыть").last().tap();
  await sheetsClosed();
  assert.equal((await remoteFood()).length, 3, "discarded for good");
  assert.equal(await jobs.count(), 0);

  // Описание словами вместо фото.
  await other("Описать словами");
  await button("Посчитать").tap();
  await page.getByText("Напишите, что вы съели").waitFor();
  await page.getByLabel("Что вы съели?").fill("курица с рисом, большая тарелка");
  await shot("4-describe");
  await noOverflow("describe");
  await button("Посчитать").tap();
  await items.nth(1).waitFor();
  assert.deepEqual(ai.calls.at(-1).body.messages[1].content.map(c => c.type), ["text"]);
  assert.match(ai.calls.at(-1).body.messages[1].content[0].text, /Description by the person: курица с рисом, большая тарелка/);
  await page.getByLabel("Название", { exact: true }).fill("Плов");
  await button("Сохранить").tap();
  await sheetsClosed();
  assert.equal(await meals.count(), 4);

  // Частые блюда: одно касание записывает, «Отменить» убирает.
  const often = page.locator(".fd-often");
  await button("Другие способы").tap();
  assert.deepEqual(await often.allTextContents(), ["Курица с рисом508 ккал", "Плов508 ккал", "Обед у мамы525 ккал"], "frequent first, then recent");
  await shot("4-add");
  await often.first().tap();
  await page.getByText("Записано: Курица с рисом, 508 ккал").waitFor();
  assert.equal(await meals.count(), 5);
  await meals.nth(4).locator("img").waitFor(); // фото переходит в новую запись
  assert.equal((await remoteFood()).length, 5);
  await sheetsClosed();
  await shot("4-day");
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
  await other("Описать словами");
  await button("Вписать вручную").tap();
  await button("Готово").tap(); // ничего не вписали: пустой продукт не остаётся
  await page.locator(".fd-fields").waitFor({ state: "detached" });
  assert.equal(await items.count(), 0);
  assert.equal(await button("Сохранить").isVisible(), false);
  await button("Вписать вручную").tap();
  await page.getByLabel("Название продукта").fill("Яблоко");
  await field(1).fill("52,4");
  await button("Готово").tap();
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
    await shot(`5-meal-${width}`);
    await closeSheet();
    await sheetsClosed();
    await settings();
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
  await other("Выбрать фото");
  await page.getByText("Фото не открылось").waitFor();
  await shot("8-picker");
  await button("Вписать вручную").last().tap();
  await page.getByLabel("Что вы съели?").waitFor();
  await closeSheet();
  await sheetsClosed();
  await gallery.evaluate(el => { el.click = () => setTimeout(() => el.dispatchEvent(new Event("cancel")), 800); });
  await other("Выбрать фото");
  await page.waitForTimeout(1000);
  assert.equal(await page.locator(".sheet-wrap").count(), 0, "an ordinary cancel is not an error");

  // База молчит, копии на устройстве нет: пустая форма не должна затереть сохранённые цели.
  await page.evaluate(() => { sessionStorage.silent = "1"; localStorage.removeItem("fitness:tester1:cache:meta"); });
  await page.reload();
  await button("Задать цель").tap();
  await page.getByText("Цель ещё загружается").waitFor();
  await page.evaluate(() => { delete sessionStorage.silent; });
  await page.reload();
  await page.getByText("из 2000 ккал").waitFor();

  // Удаление ключа с устройства.
  await settings();
  await button("Удалить ключ с устройства").tap();
  await page.getByText("Подключите ИИ").waitFor();
  assert.equal(await stored("key:openrouter"), "");
  await sheetsClosed();

  // Вход кончился: прежний человек помнится, но сервер ответил «не вошли» — остаётся только экран входа.
  await page.evaluate(() => { sessionStorage.guest = "1"; });
  await page.reload();
  await page.locator("#auth-screen").waitFor();
  assert.equal(await page.locator("#page-food").isVisible(), false);
  assert.equal(await page.evaluate(() => localStorage.getItem("fitness:device:user")), null, "nobody is remembered after that");
  assert.deepEqual(errors, []);
}

const me = "tester1", root = "fitnessApp/";
const someone = { name: "Мария", email: "maria@example.org", t: Date.now() };

/** Общий ключ у того, кому «Еду» открывает владелец: запрос доступа, расчёт через сервер, свой ключ. */
async function guest(browser) {
  // Закрытая «Еда»: только просьба о доступе, даже если на телефоне есть свой ключ. Откроют доступ — страница оживает сама.
  const guest = await open(browser, "guest", { first: ".fd-key-actions", server: { config: { service: "openrouter", key: KEYS.openrouter }, calls: [] } });
  await guest.page.getByText("«Еда» пока закрыта").waitFor();
  const closed = async where => {
    for (const name of ["Итоги недели", "Настройки", "Снять еду", "Ввести ключ"]) assert.equal(await guest.button(name).isVisible(), false, where + name);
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
  await guest.settings();
  assert.equal(await guest.rowOf("Общий ключ").getAttribute("aria-pressed"), "true");
  assert.equal(await guest.key.isVisible(), false);
  await guest.shot("settings");
  await guest.rowOf("Свой ключ").tap();
  await guest.key.fill(KEYS.google);
  await guest.shot("own-key");
  await guest.noOverflow("own key");
  await guest.button("Сохранить").tap();
  await guest.sheetsClosed();
  await guest.gallery.setInputFiles(guest.photo);
  await guest.items.nth(1).waitFor();
  assert.deepEqual([guest.ai.calls.length, guest.ai.server.calls.length], [1, 1]);
  await guest.button("Сохранить").tap();
  await guest.sheetsClosed();
  await guest.settings();
  assert.equal(await guest.rowOf("Свой ключ").getAttribute("aria-pressed"), "true");
  await guest.rowOf("Общий ключ").tap();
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

  // Верхняя панель и настройки основного приложения: «Еда» видна, пока доступ открыт. Управление — только владельцу.
  const grant = value => guest.page.evaluate(v => remoteWrite("fitnessApp", { "foodAccess/tester1": v }), value);
  await guest.page.goto("https://fitness.invalid/index.html");
  await guest.page.locator("#food-btn").waitFor();
  await guest.page.locator("#splash").waitFor({ state: "detached" });
  await guest.page.locator("#settings-btn").tap();
  await guest.page.getByText("Калории по фото").waitFor();
  assert.equal(await guest.page.getByText("Люди, тренировки и расходы").count(), 0);
  await guest.closeSheet();
  await guest.sheetsClosed();
  await grant(null);
  await guest.page.locator("#food-btn").waitFor({ state: "hidden" });
  await guest.page.locator("#settings-btn").tap();
  await guest.page.getByText("Выйти").first().waitFor({ state: "attached" });
  assert.equal(await guest.page.getByText("Калории по фото").count(), 0);
  await guest.shot("main-closed");

  // Управление не для него, даже если знать адрес.
  await guest.page.goto("https://fitness.invalid/admin.html");
  await guest.page.getByText("только для владельца").waitFor();
  assert.equal(await guest.page.locator(".fd-group").count(), 0);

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
}

/** Владелец: вводит ключ, видит запрос и всех пользователей, открывает и закрывает доступ, смотрит тренировки и расходы. */
async function owner(browser) {
  const DAY = 864e5, day = new Date().toISOString().slice(0, 10), old = "2025-11-20";
  const set = (weight, reps, extra) => ({ weight, reps, done: true, isWarmup: false, ...extra });
  const workout = (id, ago, minutes) => ({ id, status: "done", programName: "Верх тела", startedAt: Date.now() - ago * DAY, durationMin: minutes,
    entries: [{ exerciseId: "x1", exerciseName: "Жим лёжа", unit: "kg", order: 0, sets: [set(20, 15, { isWarmup: true }), set(60, 8), set(60, 7), set(62.5, 6)] },
      { exerciseId: "x2", exerciseName: "Подтягивания", unit: "kg", order: 1, sets: { 0: set(0, 10), 2: set(0, 8) } }, { exerciseId: "x3", exerciseName: "Не делал", unit: "kg", order: 2, sets: [set(50, 8, { done: false })] }] });
  const trained = Object.fromEntries([1, 3, 6, 9, 13, 20, 40].map((ago, i) => [root + "users/ivan01/sessions/w" + i, workout("w" + i, ago, 50 + i)]));
  const boss = await open(browser, "owner", { server: { admin: true, config: null, calls: [], usage: { ivan01: { [old]: { count: 21, cost: 0.4 }, [day]: { count: 2, cost: 0.0166 } }, gone01: { [day]: { count: 10, cost: 0.1 } } } },
    remote: { ...trained, [root + "users/" + me + "/sessions/now"]: { id: "now", status: "active", startedAt: Date.now() - 6e5 }, [root + "admins/" + me]: true, [root + "foodRequests/maria1"]: someone,
      [root + "people/maria1"]: someone, [root + "people/ivan01"]: { name: "", email: "ivan.ivanov.with.a.long.address@example.org", t: Date.now() - 864e5 } } });
  // Главная кнопка вводит общий ключ. Если ключ всё же ввели как свой, после сохранения общим копия уходит с телефона.
  await boss.button("Ввести общий ключ").tap();
  await boss.page.getByLabel("Лимит в день").waitFor();
  await boss.closeSheet();
  await boss.sheetsClosed();
  await boss.shot("connect");
  await boss.button("Ввести свой ключ").tap();
  await boss.key.fill(KEYS.openrouter);
  await boss.button("Сохранить").tap();
  await boss.sheetsClosed();
  await boss.page.getByText("Подключите ИИ").waitFor({ state: "detached" });
  await boss.button("Настройки. Просят доступ: 1").tap();
  await boss.rowOf("Управление").getByText("Запросов: 1").waitFor();
  await boss.shot("menu");
  await boss.rowOf("Управление").tap();
  await boss.page.waitForURL(/#\/admin$/);
  // «Назад» возвращает на экран дня: меню закрыто, лишнего шага в истории нет.
  const steps = await boss.page.evaluate(() => history.length);
  await boss.page.getByRole("link", { name: "Назад" }).tap();
  await boss.page.waitForURL(/#\/food$/);
  await boss.page.locator(".fd-summary").waitFor();
  await boss.sheetsClosed();
  assert.equal(await boss.page.evaluate(() => history.state?.overlayDepth || 0), 0);
  await boss.button("Настройки. Просят доступ: 1").tap();
  await boss.rowOf("Управление").tap();
  await boss.page.waitForURL(/#\/admin$/);
  assert.equal(await boss.page.evaluate(() => history.length), steps);
  const sharedRow = boss.page.locator("#admin-view button.fd-row").filter({ hasText: "Общий ключ" });
  await sharedRow.getByText("Не задано").waitFor();
  await boss.shot("panel-new");
  await sharedRow.tap();
  assert.deepEqual(await boss.service.locator("option").allTextContents(), ["OpenRouter", "Google"]);
  await boss.button("Сохранить").tap();
  await boss.page.getByText("Вставьте ключ").waitFor();
  await boss.key.fill("sk-or-test-bad");
  await boss.button("Сохранить").tap();
  await boss.page.getByText("Ключ не подошёл").waitFor();
  await boss.key.fill(KEYS.openrouter);
  await boss.page.getByLabel("Лимит в день").fill("12");
  await boss.shot("key");
  await boss.noOverflow("shared key");
  await boss.button("Сохранить").tap();
  await sharedRow.getByText("OpenRouter").waitFor();
  assert.equal(boss.ai.server.config.limit, 12);
  assert.equal(await boss.page.evaluate(k => JSON.stringify([Object.entries(localStorage), Object.entries(sessionStorage)]).includes(k), KEYS.openrouter), false, "the shared key is not kept on the phone");
  await boss.page.getByText("maria@example.org").waitFor();
  const rows = () => boss.page.locator(".ad-users .grow > span").allTextContents(), subs = () => boss.page.locator(".ad-users .grow > small").allTextContents(), allowed = () => boss.page.evaluate(() => Object.keys(remoteRead("fitnessApp/foodAccess") || {}).sort());
  const ivan = "ivan.ivanov.with.a.long.address@example.org";
  await boss.page.getByText("Это вы, тренируется сейчас").waitFor();
  assert.deepEqual([await rows(), await subs()], [["Алексей", "ivan.ivanov.with.a.long.address"], ["Это вы, тренируется сейчас", "Тренировка вчера"]]);
  const plain = async locator => (await locator.allTextContents()).map(s => s.replace(/\s/g, " "));
  assert.deepEqual(await plain(boss.page.locator("#admin-view .fd-value")), ["0 $", "0,12 $", "OpenRouter"], "own month, everybody's month, the key");
  assert.equal(await boss.page.getByRole("searchbox").isVisible(), false, "a short list needs no search");
  await boss.page.getByText("Общий ключ сохранён").waitFor({ state: "hidden" });
  for (const [width, height] of [[390, 844], [320, 640], [1280, 800]]) {
    await boss.page.setViewportSize({ width, height });
    await boss.noOverflow("panel " + width);
    assert.ok(await boss.page.evaluate(() => [...document.querySelectorAll(".ad-users .grow > *")].every(el => el.getClientRects().length === 1 && el.offsetHeight < 32)), "names and emails stay on one line");
    await boss.shot("panel-" + width);
  }
  await boss.page.setViewportSize({ width: 390, height: 844 });
  await boss.button("Разрешить: maria@example.org").tap();
  await boss.page.getByText("Просят доступ").waitFor({ state: "hidden" });
  assert.deepEqual(await allowed(), ["maria1"]);
  assert.equal((await boss.page.evaluate(() => remoteRead("fitnessApp/foodAccess/maria1"))).email, someone.email);
  const toggle = email => boss.page.getByRole("checkbox", { name: "Доступ к «Еде»: " + email });
  const person = async uid => { await boss.page.locator(`[data-uid=${uid}]`).tap(); await boss.page.locator(".ad-person").waitFor(); };
  const leave = async () => { await boss.closeSheet(); await boss.sheetsClosed(); };
  await person("maria1");
  assert.equal(await toggle(someone.email).isChecked(), true);
  await boss.page.getByText("Тренировок пока нет.").waitFor();
  await boss.page.getByText("Пока ничего не потрачено.").waitFor();
  await leave();

  // Экран человека: доступ, тренировки, расходы. Открыть «Еду» можно любому, запрос не нужен.
  await person("ivan01");
  assert.equal(await toggle(ivan).isChecked(), false);
  assert.deepEqual([await boss.page.locator(".ad-who h3").textContent(), await boss.page.locator(".ad-who p").textContent()], [ivan.split("@")[0], ivan]);
  assert.equal(await boss.page.locator(".ad-train .fd-total").textContent(), "6тренировок за 30 дней");
  assert.deepEqual(await plain(boss.page.locator(".ad-train .fd-fact strong")), ["вчера", "7", "53 мин", "7 650 кг"]);
  assert.equal(await boss.page.locator(".ad-week").count(), 8);
  assert.equal((await boss.page.locator(".ad-week small").allTextContents()).reduce((a, n) => a + Number(n), 0), 7);
  assert.deepEqual(await plain(boss.page.locator(".ad-person .fd-value")), ["0,02 $", "0,40 $", "0,42 $"]);
  assert.match(await boss.page.locator(".ad-person").innerText(), /23 расчёта/);
  assert.match(await boss.page.locator(".ad-person").innerText(), /Учёт идёт с 20 ноя 2025/);
  await toggle(ivan).tap();
  await boss.page.waitForFunction(() => remoteRead("fitnessApp/foodAccess/ivan01"));
  await boss.page.locator(".ad-person").getByText("его ли это аккаунт").waitFor({ state: "detached" });
  for (const [width, height] of [[320, 640], [1280, 800], [390, 844]]) {
    await boss.page.setViewportSize({ width, height });
    await boss.noOverflow("person " + width);
    await boss.shot("person-" + width);
  }
  const history = boss.page.locator(".ad-person button.fd-row");
  assert.equal(await history.count(), 5);
  await boss.button("Показать ещё").tap();
  assert.equal(await history.count(), 7);
  assert.equal(await boss.button("Показать ещё").isVisible(), false);
  await history.first().tap();
  await boss.page.getByText("Жим лёжа").waitFor();
  const done = boss.page.locator(".sheet-wrap").last();
  assert.deepEqual(await plain(done.locator(".fd-row")), ["Жим лёжа60 кг × 8, 7; 62,5 кг × 6", "Подтягивания10, 8 повт."], "no warm-ups and nothing that was not done");
  assert.deepEqual((await plain(done.locator(".fd-fact strong"))).slice(1), ["50 мин", "1 275 кг", "2"]);
  await boss.noOverflow("workout");
  await boss.shot("workout");
  await boss.closeSheet();
  await done.waitFor({ state: "attached" });
  await boss.page.waitForFunction(() => document.querySelectorAll(".sheet-wrap").length === 1);
  await leave();
  assert.deepEqual([await rows(), await boss.page.locator(".ad-users h2").allTextContents()], [["Алексей", "Мария", "ivan.ivanov.with.a.long.address"], ["Кому открыта «Еда»"]]);
  await boss.shot("users");
  // Людей стало много — появляется поиск.
  await boss.page.evaluate(() => remoteWrite("fitnessApp", Object.fromEntries(Array.from({ length: 7 }, (_, i) => ["people/guest" + i, { name: "Гость " + i, email: `guest${i}@example.org`, t: 1 }]))));
  const search = boss.page.getByRole("searchbox", { name: "Имя или почта" });
  await search.fill("МАРИЯ");
  assert.deepEqual(await rows(), ["Мария"]);
  await search.fill("никто");
  await boss.page.getByText("Никого не нашлось").waitFor();
  await search.fill("");
  assert.equal((await rows()).length, 10);
  await boss.shot("many");
  assert.equal((await boss.page.evaluate(() => remoteRead("fitnessApp/foodAccess/ivan01"))).email, ivan);
  await person("maria1");
  await toggle(someone.email).tap();
  await boss.page.waitForFunction(() => !remoteRead("fitnessApp/foodAccess/maria1"));
  assert.deepEqual(await allowed(), ["ivan01"]);
  await leave();
  await person("ivan01");
  await boss.page.evaluate(() => { failWrite = true; });
  await toggle(ivan).tap();
  await boss.page.getByText("Не получилось").waitFor();
  assert.equal(await toggle(ivan).isChecked(), true, "a failed change does not look done");
  await leave();
  await boss.page.evaluate(() => { failWrite = true; remoteWrite("fitnessApp", { "foodRequests/maria1": { name: "", email: "maria@example.org", t: 1 } }); });
  await boss.button("Отклонить: maria@example.org").tap();
  await boss.page.getByText("Не получилось").waitFor();
  await boss.page.evaluate(() => { failWrite = false; });
  await sharedRow.tap();
  assert.match(await boss.key.getAttribute("placeholder"), /good$/);
  await boss.more();
  await boss.model.selectOption("google/gemini-4-carbon");
  await boss.shot("key-more");
  await boss.noOverflow("shared key, all options");
  await boss.button("Сохранить").tap();
  await boss.sheetsClosed();
  assert.deepEqual([boss.ai.server.config.model, boss.ai.server.config.limit], ["google/gemini-4-carbon", 12]);
  // Удаление общего ключа: только после вопроса.
  const kept = boss.ai.server.config;
  await sharedRow.tap();
  await boss.button("Удалить общий ключ").tap();
  await boss.button("Удалить").tap();
  await sharedRow.getByText("Не задано").waitFor();
  assert.equal(boss.ai.server.config, null);
  await boss.sheetsClosed();
  boss.ai.server.config = kept;
  // Сервер не ответил или база не пустила: видно почему, список людей и доступ работают, и можно повторить.
  for (const path of ["**/status", "**/usage"]) await boss.page.route(path, route => route.abort());
  await boss.page.evaluate(() => { sessionStorage.denied = "1"; });
  await boss.page.reload();
  await boss.page.getByText("Нет связи").waitFor();
  assert.equal((await subs())[1], "Тренировка вчера", "the last known answer stays on the screen");
  await person("ivan01");
  await boss.page.getByText("Не удалось загрузить тренировки").waitFor();
  assert.deepEqual(await plain(boss.page.locator(".ad-person .fd-value")), ["0,02 $", "0,40 $", "0,42 $"], "and so do the last known costs");
  await toggle(ivan).waitFor();
  await leave();
  for (const path of ["**/status", "**/usage"]) await boss.page.unroute(path);
  await sharedRow.tap();
  await sharedRow.getByText("OpenRouter").waitFor();
  await boss.page.getByText("0,12").waitFor();
  await boss.page.evaluate(() => { delete sessionStorage.denied; });
  await boss.page.evaluate(() => { document.documentElement.dataset.theme = "light"; });
  await boss.shot("panel-light");
  await boss.page.getByRole("link", { name: "Назад" }).tap();
  await boss.page.waitForURL(/#\/food$/);
  await boss.page.locator(".fd-summary").waitFor();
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
  await boss.page.getByText("Люди, тренировки и расходы").waitFor();
  await boss.shot("settings-row");
  await boss.page.getByText("Люди, тренировки и расходы").tap();
  await boss.page.waitForURL(/#\/admin$/);
  await boss.page.getByText("Тренировка вчера").waitFor();
  await boss.page.getByRole("link", { name: "Назад" }).tap();
  await boss.page.getByText("Люди, тренировки и расходы").waitFor(); // обратно в настройки
  await boss.page.evaluate(() => { sessionStorage.guest = "1"; });
  await boss.page.goto("https://fitness.invalid/admin.html");
  await boss.page.locator("#auth-screen").waitFor();
  assert.deepEqual(boss.errors, []);
}

/** Одно приложение: «Еда» и «Управление» открываются без перезагрузки, «Назад» возвращает туда, откуда ушли, данные видны до ответа серверов. */
async function single(browser) {
  const exercises = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [root + `users/${me}/exercises/e${i}`, { id: "e" + i, name: "Упражнение " + i, muscleGroup: "Группа " + i, unit: "kg", defaultSets: 3 }]));
  const { page, errors, button, rowOf, closeSheet, sheetsClosed } = await open(browser, "single", { server: { admin: true, config: { service: "openrouter", key: KEYS.openrouter, limit: 30 }, calls: [], usage: { [me]: { [new Date().toISOString().slice(0, 10)]: { count: 1, cost: 0.5 } } } },
    remote: { ...exercises, [root + "admins/" + me]: true, [root + "people/maria1"]: someone, [root + `users/${me}/programs/p1`]: { id: "p1", name: "Верх", items: [{ exerciseId: "e0", sets: 3 }] } } });
  const food = page.locator("#page-food"), admin = page.locator("#page-admin"), app = page.locator("#app"), day = page.locator(".fd-days h2");
  await page.goto("https://fitness.invalid/index.html");
  await page.locator("#splash").waitFor({ state: "detached" });
  await page.evaluate(() => { window.sameDocument = true; });
  assert.equal(await page.locator("#nav a").count(), 5, "no extra tabs");
  await page.locator('#nav a[data-route="exercises"]').tap();
  await page.locator("#view .pg-row").nth(20).waitFor();
  await page.waitForTimeout(800); // появление раздела закончилось
  await page.evaluate(() => scrollTo(0, 700));
  const from = await page.evaluate(() => scrollY);
  assert.ok(from > 300, String(from));

  // Кнопка «Еда» сверху; под ней остаётся живой раздел с той же прокруткой.
  const back = async () => { await app.waitFor(); assert.deepEqual([await food.isVisible(), await admin.isVisible()], [false, false]); };
  await page.locator("#food-btn").tap();
  await page.locator(".fd-summary").waitFor();
  assert.equal(await app.isVisible(), false);
  assert.equal(await page.evaluate(() => scrollY), 0);
  await button("Предыдущий день").tap();
  await day.getByText("Вчера").waitFor();
  await button("Настройки").tap();
  await rowOf("Управление").tap();
  await admin.getByText("Мария").waitFor();
  await page.goBack(); // системная кнопка «Назад»
  await day.getByText("Вчера").waitFor(); // тот же день
  await sheetsClosed();
  await page.goBack();
  await back();
  assert.equal(await page.evaluate(() => Math.round(scrollY)), Math.round(from), "the same place in the list");
  assert.equal(await page.locator("#nav a.active").getAttribute("data-route"), "exercises");
  await page.locator("#food-btn").tap();
  await day.getByText("Сегодня").waitFor(); // заново — снова сегодня
  const link = page.getByRole("link", { name: "К тренировкам" });
  await link.evaluate(el => { el.click(); el.click(); }); // двойное нажатие — всё равно один шаг
  await back();
  assert.equal(await page.locator("#nav a.active").getAttribute("data-route"), "exercises");

  // Из настроек «Управление» возвращает в настройки, и под ними тот же раздел.
  await page.locator("#settings-btn").tap();
  await page.getByText("Люди, тренировки и расходы").tap();
  await admin.getByText("Мария").waitFor();
  await page.goBack();
  await page.getByText("Люди, тренировки и расходы").waitFor();
  await closeSheet();
  await sheetsClosed();
  await back();
  assert.equal(await page.evaluate(() => window.sameDocument), true, "nothing was loaded anew");

  // База, сервер ключа и сервер входа молчат: всё, что видели в прошлый раз, на экране сразу.
  await page.route("https://food.invalid/**", () => {});
  await page.evaluate(() => { sessionStorage.silent = sessionStorage.slowAuth = "1"; });
  await page.goto("https://fitness.invalid/index.html#/exercises");
  await page.reload();
  await page.locator("#view .pg-row").nth(20).waitFor({ timeout: 2500 });
  await page.locator("#food-btn").tap();
  await page.locator(".fd-summary").waitFor({ timeout: 2500 });
  await page.goto("https://fitness.invalid/admin.html");
  await admin.getByText("Мария").waitFor({ timeout: 2500 });
  assert.deepEqual((await admin.locator(".fd-value").allTextContents()).map(v => v.replace(/\s/g, " ")), ["0,50 $", "0,50 $", "OpenRouter"]);
  assert.deepEqual(errors, []);
}

/** Итоги недели и запуск с иконки. */
async function week(browser) {
  const monday = new Date(); monday.setHours(12, 0, 0, 0); monday.setDate(monday.getDate() - (monday.getDay() + 6) % 7 - 7);
  const at = i => new Date(monday).setDate(monday.getDate() + i), meta = root + `users/${me}/meta/`;
  const dateOf = t => new Date(t).toLocaleDateString("sv");
  const meal = (i, kcal, p) => ({ id: "food-w" + i, t: at(i), title: "Обед", items: [{ name: "x", grams: 100, kcal, p, f: 1, c: 1 }] });
  const week = await open(browser, "week", { remote: {
    ...Object.fromEntries([[0, 1800, 100], [1, 2200, 120], [3, 2600, 80]].map(a => [meta + "food-w" + a[0], meal(...a)])),
    [meta + "foodGoals"]: { id: "foodGoals", kcal: 2100, p: 110, sex: "m", height: 178, born: new Date().getFullYear() - 28, day: "sit" },
    [meta + "bodyweight"]: { id: "bodyweight", items: [{ t: at(-3), weight: 81 }, { t: at(2), weight: 80.2 }] },
    [meta + "watchDays"]: { id: "watchDays", days: Object.fromEntries([[0, 700, 6], [1, 812, 20], [2, 612, 20], [3, 712, 20], [4, 712, 20], [5, 712, 20]].map(([i, a, h]) => [dateOf(at(i)), { a, m: 1440, h }])) },
    [root + `users/${me}/sessions/s1`]: { id: "s1", status: "done", startedAt: at(1), durationMin: 65, programName: "День 1", watch: { kcal: 412, hr: 120, max: 150 } },
    [root + `users/${me}/sessions/s2`]: { id: "s2", status: "done", startedAt: at(3), durationMin: 55 },
    [root + `users/${me}/sessions/s3`]: { id: "s3", status: "active", startedAt: at(3) } } });
  await week.button("Итоги недели").tap();
  await week.button("Предыдущая неделя").tap();
  assert.deepEqual(await week.page.locator(".fd-fact strong").allTextContents(), ["2200 ккал", "2770 ккал", "100 г", "80,2 кг", "2"]);
  assert.deepEqual(await week.page.locator(".fd-fact small:last-child").allTextContents(), ["цель 2100 ккал", "по часам за 5 дней", "цель 110 г", "−0,8 кг за неделю", "2 ч, сожжено 412 ккал"]);
  await week.shot("week");
  for (const width of [320, 1280]) { await week.page.setViewportSize({ width, height: 700 }); await week.noOverflow("week " + width); await week.shot("week-" + width); }
  await week.page.setViewportSize({ width: 390, height: 844 });
  await week.page.evaluate(() => { document.documentElement.dataset.theme = "light"; });
  await week.shot("week-light");
  await week.page.locator(".fd-week-day").nth(1).tap();
  await week.sheetsClosed();
  assert.equal(await week.page.locator(".fd-kcal strong").textContent(), "2200");
  // Сожжённое видно рядом с едой, но норму не меняет.
  assert.equal((await week.page.locator(".fd-burned").innerText()).replace(/\s+/g, " ").trim(), "Сожжено на тренировке День 1, 1 ч 5 мин 412 ккал");
  assert.equal(await week.page.locator(".fd-kcal span").textContent(), "из 2100 ккал");
  assert.equal((await week.page.locator(".fd-spent").innerText()).replace(/\s+/g, " ").trim(), "Расход за день из них 810 на движение и тренировки 2880 ккал");
  await week.shot("day-burned");
  await week.noOverflow("day with a workout");
  await week.button("Предыдущий день").tap();
  assert.equal(await week.page.locator(".fd-burned").count(), 0);
  assert.equal((await week.page.locator(".fd-spent").innerText()).replace(/\s+/g, " ").trim(), "Движение за день часы были надеты не весь день 700 ккал");
  // Расчёт цели идёт по часам, об обычном дне больше не спрашиваем.
  await week.button("Настройки").tap();
  await week.rowOf("Цель").tap();
  await week.page.locator(".fd-plan").getByText("По данным часов вы тратите в среднем 2750 ккал в день").waitFor();
  assert.equal(await week.page.locator(".fd-day").count(), 0);
  await week.shot("goal-watch");
  await week.closeSheet();
  await week.sheetsClosed();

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
  await week.status.getByText("нужен ключ").waitFor();
  assert.equal(await week.page.locator(".fd-photo").isVisible(), true);
  assert.deepEqual(week.errors, []);
}

/** Подсказка цели по весу и еде, запись веса прямо на странице. */
async function plan(browser) {
  const DAY = 864e5, noon = new Date().setHours(12, 0, 0, 0), meta = root + `users/${me}/meta/`;
  const days = Array.from({ length: 24 }, (_, i) => 24 - i);
  const start = { ...Object.fromEntries(days.map(ago => [meta + "food-d" + ago, { id: "food-d" + ago, t: noon - ago * DAY, title: "За день", items: [{ name: "x", kcal: 2200 + (ago % 3 - 1) * 60 }] }])),
    [meta + "bodyweight"]: { id: "bodyweight", items: days.map(ago => ({ t: noon - ago * DAY - 4 * 36e5, weight: Math.round((80 - (24 - ago) * 0.052 + [0.2, -0.3, 0.1][ago % 3]) * 10) / 10 })) },
    [meta + "settings"]: { id: "settings", lang: "ru", defaultUnit: "kg", restSec: 95, bodyweightKg: 78.9 },
    ...Object.fromEntries([2, 9, 16, 27].map(ago => [root + `users/${me}/sessions/s${ago}`, { id: "s" + ago, status: "done", startedAt: noon - ago * DAY + 36e5, durationMin: 60, programName: "Всё тело" }])) };
  const { page, errors, button, rowOf, settings, other, closeSheet, sheetsClosed, shot, noOverflow } = await open(browser, "plan", { remote: start });
  const saved = id => page.evaluate(p => remoteRead(p), meta + id), offer = page.locator("#food-view button.fd-row").filter({ hasText: "Цель по вашим записям" });
  const kcal = page.getByLabel("Калории"), text = async () => (await page.locator(".fd-plan").innerText()).replace(/\s+/g, " ").trim(), byHand = () => page.getByText("Вписать вручную").tap();
  const pressed = () => page.locator('.fd-aims [aria-pressed="true"]').allTextContents();
  await button("Задать цель").waitFor(); // цели нет: одной кнопки достаточно
  assert.equal(await offer.count(), 0);
  await shot("1-no-goal");
  await page.evaluate(p => remoteWrite(p, { id: "foodGoals", kcal: 2000, p: 130 }), meta + "foodGoals"); // цель вписана руками ещё в прежней версии
  await page.reload();
  await offer.waitFor();
  await shot("1-offer");
  await noOverflow("offer");
  await button("Предыдущий день").tap();
  assert.equal(await offer.count(), 0, "only on today's screen");
  await button("Следующий день").tap();

  // Число меняется от нажатия на цель, прогноз и выбранная цель идут и за числом, вписанным руками. О себе уже не спрашиваем.
  await offer.tap();
  assert.match(await text(), /^2000 ккал в день Вес должен снижаться примерно на 0,[56] кг в неделю\. Вы тратите около 2[56]\d0 ккал в день\.$/);
  const use = Number((await text()).match(/около (\d+)/)[1]);
  assert.deepEqual(await pressed(), ["Похудеть"]);
  assert.equal(await page.getByText("О вас").count(), 0);
  await button("Держать вес").tap();
  assert.match(await text(), new RegExp(`^${use} ккал в день Вес должен держаться`));
  await button("Набрать").tap();
  assert.match(await text(), /расти примерно на 0,2 кг в неделю/);
  await button("Похудеть").tap();
  await byHand();
  const lose = Number(await kcal.inputValue());
  assert.ok(lose < use - 350 && lose >= use * 0.8 - 25, String(lose));
  assert.match(await text(), /снижаться примерно на 0,4 кг в неделю/);
  assert.deepEqual(await pressed(), ["Похудеть"]);
  await byHand();
  await shot("2-goal");
  for (const width of [320, 1280]) { await page.setViewportSize({ width, height: 700 }); await noOverflow("goal " + width); await shot("2-goal-" + width); }
  await page.setViewportSize({ width: 390, height: 844 });
  await byHand();
  await kcal.fill(String(use + 220));
  assert.match(await text(), /расти примерно на 0,2 кг в неделю/);
  assert.deepEqual(await pressed(), ["Набрать"]);
  await kcal.fill("900");
  assert.match(await text(), /^900 ккал в день Вы тратите/, "no forecast for a dangerous goal");
  await button("Похудеть").tap();
  await button("Сохранить").tap();
  await page.getByText(`из ${lose} ккал`).waitFor();
  await sheetsClosed();
  assert.equal(await offer.count(), 0);
  const goals = await saved("foodGoals");
  assert.deepEqual([goals.kcal, goals.p, goals.aim, Date.now() - goals.at < 60000], [lose, 130, "lose", true]);
  await button("Настройки").tap();
  await rowOf("Цель").getByText(`Похудеть · ${lose} ккал`).waitFor();
  await shot("2-menu");
  await rowOf("Цель").tap();
  assert.deepEqual([await pressed(), await kcal.inputValue()], [["Похудеть"], String(lose)]);
  await closeSheet();
  await sheetsClosed();

  // Прошло три недели, расход изменился: новая цель вписана сразу, но сохраняет её человек.
  const later = kcalNow => page.evaluate(([p, v, at]) => { remoteWrite(p, { ...remoteRead(p), kcal: v, at }); localStorage.setItem("fitness:tester1:food:planSeen", String(at)); }, [meta + "foodGoals", kcalNow, Date.now() - 21 * DAY]);
  await later(lose + 150);
  await page.reload();
  const update = page.locator("#food-view button.fd-row").filter({ hasText: "Уточнить цель" });
  await update.getByText(`${lose} ккал`).waitFor();
  await shot("3-update");
  await update.tap();
  assert.equal(await kcal.inputValue(), String(lose));
  await closeSheet();
  await sheetsClosed();
  assert.equal((await saved("foodGoals")).kcal, lose + 150, "nothing changes without «Сохранить»");
  assert.equal(await update.count(), 0, "not offered again for two weeks");

  // Вес: прежние записи и чужие настройки целы.
  const before = Object.values((await saved("bodyweight")).items);
  await button("Другие способы").tap();
  await rowOf("Записать вес").getByText("кг").waitFor();
  await shot("4-add");
  await rowOf("Записать вес").tap();
  const weight = page.getByLabel("Вес тела");
  assert.equal(await weight.evaluate(el => el === document.activeElement), true, "ready to type");
  await weight.fill("7");
  await button("Сохранить").tap();
  await page.getByText("Введите вес от 20 до 300 кг").waitFor();
  await weight.fill("78,4");
  await shot("4-weight");
  await noOverflow("weight");
  await button("Сохранить").tap();
  await page.getByText("Вес тела записан: 78,4 кг").waitFor();
  await sheetsClosed();
  const after = Object.values((await saved("bodyweight")).items), own = await saved("settings");
  assert.deepEqual(after.slice(0, -1), before);
  assert.deepEqual([after.length, after.at(-1).weight], [before.length + 1, 78.4]);
  assert.deepEqual([own.restSec, own.bodyweightKg], [95, 78.4]);
  await other("Записать вес"); // второе взвешивание за день заменяет первое
  await weight.fill("78,2");
  await button("Сохранить").tap();
  await sheetsClosed();
  assert.deepEqual(Object.values((await saved("bodyweight")).items).slice(-2).map(w => w.weight), [before.at(-1).weight, 78.2]);
  await page.evaluate(() => { document.documentElement.dataset.theme = "light"; });
  await settings("Цель");
  await shot("5-light");
  await closeSheet();
  await sheetsClosed();

  // База молчит, копии на устройстве нет: журнал веса не затираем.
  await page.evaluate(() => { sessionStorage.silent = "1"; localStorage.removeItem("fitness:tester1:cache:meta"); });
  await page.reload();
  await other("Записать вес");
  await page.getByText("Вес ещё загружается").waitFor();
  await sheetsClosed();
  await page.evaluate(() => { delete sessionStorage.silent; });

  // Записей мало: цель всё равно выбирают сразу, спросив рост, возраст и пол. Вес уже записан.
  await page.evaluate(p => { const w = remoteRead(p); remoteWrite(p, { ...w, items: Object.values(w.items).slice(-2) }); remoteWrite(p.replace("bodyweight", "foodGoals"), null); }, meta + "bodyweight");
  await page.reload();
  await button("Задать цель").tap();
  assert.equal(await text(), "Выберите цель, и я посчитаю, сколько калорий съедать в день.");
  assert.deepEqual(await pressed(), [], "nothing is chosen for the person");
  assert.equal(await page.getByLabel("Вес тела").count(), 0);
  await shot("6-start");
  await noOverflow("goal start");
  await button("Похудеть").tap();
  assert.equal(await text(), "Заполните строки ниже, и я посчитаю калории.");
  await button("Сохранить").tap(); // сохранять ещё нечего: ставим курсор туда, где пусто
  const height = page.getByLabel("Рост"), age = page.getByLabel("Возраст");
  assert.equal(await height.evaluate(el => el === document.activeElement), true);
  assert.equal(await page.locator(".fd-plan.fd-error").count(), 1);
  assert.equal(await saved("foodGoals"), null);
  await height.fill("178");
  assert.equal(await page.locator(".fd-plan.fd-error").count(), 0);
  await age.fill("16");
  assert.match(await text(), /только взрослым/);
  await age.fill("31");
  await page.getByText("год", { exact: true }).waitFor();
  await button("Мужской").tap();
  assert.match(await text(), /^2\d\d0 ккал в день Вес должен снижаться примерно на 0,4 кг в неделю\. Беру средний расход, 2\d\d0 ккал в день\. Укажите ниже/);
  await shot("7-middle");
  const useNow = async () => Number((await text()).match(/(\d+) ккал в день[^\d]*(?:Укажите|, из них|\. Через)/)?.[1] ?? (await text()).match(/тратите (\d+)/)[1]);
  const middle = await useNow();
  await button("Тяжёлый труд").tap();
  assert.ok(await useNow() > middle + 300);
  await button("Сижу").tap(); // тренировки из приложения добавляются сами: 4 по часу за 27 дней
  assert.match(await text(), /По грубой оценке вы тратите 2\d\d0 ккал в день, из них 50 на тренировки\. Через 2–3 недели/);
  assert.ok(await useNow() < middle - 100);
  await shot("7-rough");
  for (const width of [320, 1280]) { await page.setViewportSize({ width, height: 700 }); await noOverflow("rough goal " + width); await shot("7-rough-" + width); }
  await page.setViewportSize({ width: 390, height: 844 });
  await height.fill("210"); // при таком росте 78 кг уже мало
  assert.match(await text(), /ниже нормы/);
  await height.fill("178");
  const rough = Number((await text()).match(/\d+/)[0]);
  await button("Сохранить").tap();
  await page.getByText(`из ${rough} ккал`).waitFor();
  await sheetsClosed();
  const body = await saved("foodGoals");
  assert.deepEqual([body.kcal, body.aim, body.sex, body.height, body.born, body.day, body.factor], [rough, "lose", "m", 178, new Date().getFullYear() - 31, "sit", 0]);
  await page.reload();
  await button("Настройки").tap();
  await rowOf("Цель").getByText(`Похудеть · ${rough} ккал`).waitFor();
  await rowOf("Цель").tap();
  assert.equal(await height.isVisible(), false, "asked only once");
  await shot("8-again");
  await page.getByText("О вас").tap();
  assert.deepEqual([await height.inputValue(), await age.inputValue(), await button("Сижу").getAttribute("aria-pressed")], ["178", "31", "true"]);
  assert.equal(await button("Сверить с ИИ").count(), 0, "no key, nothing to ask with");
  await closeSheet();
  await sheetsClosed();

  // Совсем новый человек: вес спрашиваем здесь же, и он попадает в общий журнал.
  await page.evaluate(p => { for (const id of ["foodGoals", "bodyweight"]) remoteWrite(p + id, null); const s = remoteRead(p + "settings"); delete s.bodyweightKg; remoteWrite(p + "settings", s); for (const k of ["bodyweight", "cache:meta"]) localStorage.removeItem("fitness:tester1:" + k); }, meta);
  await page.reload();
  await button("Задать цель").tap();
  await button("Держать вес").tap();
  await button("Женский").tap();
  await height.fill("165");
  await age.fill("35");
  assert.match(await text(), /Заполните/);
  await page.getByLabel("Вес тела").fill("60");
  assert.match(await text(), /^1900 ккал в день Вес должен держаться/);
  await shot("9-new");
  await button("Сохранить").tap();
  await page.getByText("из 1900 ккал").waitFor();
  await sheetsClosed();
  assert.deepEqual(Object.values((await saved("bodyweight")).items).map(w => w.weight), [60]);
  assert.equal((await saved("settings")).restSec, 95);
  assert.deepEqual(errors, []);
}

/** Сверка с ИИ: из цели и из итогов недели, общим ключом. */
async function advice(browser) {
  const DAY = 864e5, noon = new Date().setHours(12, 0, 0, 0), meta = root + `users/${me}/meta/`;
  const server = { config: { service: "openrouter", key: KEYS.openrouter, model: "google/gemini-helium", limit: 30 }, calls: [] };
  const { page, errors, button, settings, sheetsClosed, closeSheet, stored, shot, noOverflow } = await open(browser, "advice", { server, remote: {
    [root + "foodAccess/" + me]: { email: "test@example.org" },
    ...Object.fromEntries([1, 2, 3].map(ago => [meta + "food-d" + ago, { id: "food-d" + ago, t: noon - ago * DAY, title: "Борщ", items: [{ name: "x", kcal: 2000, p: 90 }] }])),
    [meta + "bodyweight"]: { id: "bodyweight", items: [{ t: noon - 3 * DAY, weight: 73 }] },
    [meta + "foodGoals"]: { id: "foodGoals", kcal: 2100, p: 120, aim: "lose", at: noon - DAY, sex: "m", height: 178, born: new Date().getFullYear() - 28 }, // цель из версии 87
    [root + `users/${me}/sessions/s1`]: { id: "s1", status: "done", startedAt: noon - 2 * DAY, durationMin: 70, programName: "Всё тело" } } });
  const text = async () => (await page.locator(".fd-plan").last().innerText()).replace(/\s+/g, " ").trim(), asked = page.getByLabel("Как проходит ваш обычный день?");
  const goals = () => page.evaluate(p => remoteRead(p), meta + "foodGoals");
  await settings("Цель");
  assert.match(await text(), /^2100 ккал в день Вес должен снижаться примерно на 0,4 кг в неделю\. Беру средний расход, 2500 ккал/);
  assert.equal(await button("На ногах").isVisible(), true, "the usual day is asked right away");
  await shot("1-goal");
  for (const width of [320, 1280]) { await page.setViewportSize({ width, height: 700 }); await noOverflow("goal with a day " + width); await shot("1-goal-" + width); }
  await page.setViewportSize({ width: 390, height: 844 });

  // Не ответил: вопрос на месте, повтор идёт с тем же номером и второй раз не оплачивается.
  await button("Сверить с ИИ").tap();
  await shot("2-ask");
  await noOverflow("advice question");
  await asked.fill("Весь день дома, раз в неделю тяжёлая тренировка");
  server.fail = "daily";
  await button("Сверить").tap();
  await page.getByText("На сегодня запросы к ИИ закончились").waitFor();
  assert.equal(await asked.inputValue(), "Весь день дома, раз в неделю тяжёлая тренировка");
  await shot("2-error");
  server.fail = "";
  let answer;
  server.wait = new Promise(done => { answer = done; });
  await button("Сверить").tap();
  await page.getByText("Смотрю записи…").waitFor();
  await shot("3-busy");
  const [first, second] = server.calls;
  assert.equal(first.run, second.run);
  assert.deepEqual([second.facts.use, second.facts.kg, second.facts.goal, second.facts.food.length, second.facts.workouts[0].name, second.facts.note], [2500, 73, 2100, 3, "Всё тело", "Весь день дома, раз в неделю тяжёлая тренировка"]);
  assert.doesNotMatch(JSON.stringify(second), /example\.org|Алексей/, "no name and no email");

  // Лист закрыли раньше ответа: ответ не пропал и второй раз не спрашивается.
  await closeSheet();
  answer();
  server.wait = null;
  await page.getByText("ИИ сверил ваши записи").waitFor();
  await button("Сверить с ИИ").tap();
  await page.getByText("Записывайте ужины").waitFor();
  assert.equal(await text(), "2200 ккал вы тратите в день Расчёт близок к правде: дома вы тратите мало.");
  assert.equal(server.calls.length, 2);
  await shot("4-answer");
  for (const width of [320, 1280]) { await page.setViewportSize({ width, height: 700 }); await noOverflow("advice " + width); await shot("4-answer-" + width); }
  await page.setViewportSize({ width: 390, height: 844 });
  await button("Пересчитать цель").tap();
  await page.locator(".fd-plan").nth(1).waitFor({ state: "detached" });
  assert.match(await text(), /^1800 ккал в день Вес должен снижаться примерно на 0,4 кг в неделю\. По оценке ИИ вы тратите 2200 ккал/);
  assert.equal((await goals()).kcal, 2100, "nothing is saved without «Сохранить»");
  await shot("5-goal");
  await button("Сохранить").tap();
  await page.getByText("из 1800 ккал").waitFor();
  await sheetsClosed();
  assert.equal((await goals()).factor > 1.2, true);

  // Из итогов недели: тот же ответ, цель уже по нему. Потом человек сам говорит, как проходит день.
  await button("Итоги недели").tap();
  await button("Разобрать с ИИ").scrollIntoViewIfNeeded();
  await shot("6-week");
  await button("Разобрать с ИИ").tap();
  await page.getByText("Записывайте ужины").waitFor();
  assert.equal(await button("Пересчитать цель").count(), 0);
  await button("Спросить ещё раз").tap();
  await asked.fill("Много хожу");
  await button("Сверить").tap();
  await page.getByText("Записывайте ужины").waitFor();
  assert.notEqual(server.calls[2].run, first.run);
  assert.match(await stored("advice"), /Много хожу/);
  await closeSheet();
  await closeSheet();
  await sheetsClosed();
  await settings("Цель");
  await page.getByText("О вас").tap();
  await button("На ногах").tap();
  assert.match(await text(), /^2[12]\d0 ккал в день .* По грубой оценке вы тратите 2[56]\d0 ккал в день, из них/);
  await button("Сверить с ИИ").tap();
  await button("Пересчитать цель").tap(); // оценка ИИ снова отличается от расчёта
  await page.locator(".fd-plan").nth(1).waitFor({ state: "detached" });
  assert.match(await text(), /По оценке ИИ вы тратите 2200/);
  await page.evaluate(() => { document.documentElement.dataset.theme = "light"; });
  await shot("7-light");
  await button("Сверить с ИИ").tap();
  await shot("8-light");
  await button("Спросить ещё раз").tap();
  await shot("9-light");
  await closeSheet();
  await closeSheet();
  await sheetsClosed();
  assert.equal((await goals()).kcal, 1800);

  // Записей хватает, расход уже измерен: ИИ его только объясняет.
  await page.evaluate(([p, t, DAY]) => {
    const days = Array.from({ length: 24 }, (_, i) => 24 - i);
    for (const ago of days) remoteWrite(p + "food-d" + ago, { id: "food-d" + ago, t: t - ago * DAY, title: "За день", items: [{ name: "x", kcal: 2200 }] });
    remoteWrite(p + "bodyweight", { id: "bodyweight", items: days.map(ago => ({ t: t - ago * DAY, weight: 73 + [0.2, -0.3, 0.1][ago % 3] })) });
  }, [meta, noon, DAY]);
  await page.reload();
  await settings("Цель");
  assert.match(await text(), /Вы тратите около 2[12]\d0 ккал в день\.$/);
  await button("Сверить с ИИ").tap();
  await page.getByText("Записывайте ужины").waitFor();
  assert.equal(await text(), "Расчёт близок к правде: дома вы тратите мало.");
  assert.equal(await button("Пересчитать цель").count(), 0);
  await button("Спросить ещё раз").tap();
  await button("Сверить").tap();
  await page.getByText("Записывайте ужины").waitFor();
  assert.deepEqual([server.calls.at(-1).facts.measured, server.calls.at(-1).facts.rest, server.calls.at(-1).facts.food.length], [true, 1705, 24]); // последний вес 72,7 кг
  await closeSheet();
  await closeSheet();
  await sheetsClosed();
  assert.deepEqual(errors, []);
}

/** Один сервис на своей странице: свой ключ, свой запрос, своя цена, понятные ошибки. */
async function connection(browser, name) {
  const { page, ai, errors, photo, button, items, field, settings, other, more, total, status, gallery, key, service, model, closeSheet, sheetsClosed, stored, shot } = await open(browser, name);
  const imageSize = data => page.evaluate(async src => { const img = new Image(); img.src = src; await img.decode(); return [img.naturalWidth, img.naturalHeight]; }, "data:image/jpeg;base64," + data);
  const connect = async (id, wrong) => {
    await settings();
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
  const estimate = async () => {
    ai.reply = LUNCH;
    await gallery.setInputFiles(photo);
    await items.nth(1).waitFor();
    assert.equal(await total.textContent(), "508 ккал");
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
    call = await estimate();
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
    await settings();
    await key.fill(KEYS.claude);
    await button("Сохранить").tap();
    await page.getByText("сохранить его на устройстве не удалось").waitFor();
    await closeSheet();
    await sheetsClosed();
    await other("Описать словами");
    await button("Вписать вручную").tap();
    await page.getByLabel("Название продукта").fill("Яблоко");
    await field(1).fill("52");
    await button("Готово").tap();
    await page.evaluate(() => { failWrite = true; });
    await button("Сохранить").tap();
    await page.getByText("Память браузера заполнена").waitFor();
    await sheetsClosed();
    await page.evaluate(() => { failWrite = false; Storage.prototype.setItem = realSet; });
    errors.splice(0, errors.length, ...errors.filter(e => !e.startsWith("save meal")));

    await connect("claude", "sk-ant-test-bad");
    call = await estimate();
    assert.equal(call.body.model, "claude-opus-5-6");
    assert.equal(call.body.output_config.format.type, "json_schema");
    assert.equal(call.body.fallbacks, "default");
    assert.match(call.headers["anthropic-beta"], /server-side-fallback-2026-07-01/);
    assert.match(call.body.system, /Russian/);
    assert.deepEqual(await imageSize(call.body.messages[0].content[0].source.data), [1280, 960]);
    await failures(common);
    await withoutSchema();
    await settings();
    await more();
    await model.selectOption("claude-haiku-5-5");
    await button("Сохранить").tap();
    await sheetsClosed();
    call = await estimate();
    assert.equal(call.body.model, "claude-haiku-5-5");
    assert.equal(call.body.fallbacks, undefined);
  }

  // Сверка своим ключом: тот же сервис, без фото, строго по своей схеме.
  if (name !== "openrouter") {
    ai.reply = LUNCH;
    await page.evaluate(p => { remoteWrite(p + "foodGoals", { id: "foodGoals", kcal: 2100, aim: "lose", sex: "m", height: 178, born: 1998, day: "sit" }); remoteWrite(p + "bodyweight", { id: "bodyweight", items: [{ t: Date.now() - 864e5, weight: 73 }] }); }, root + `users/${me}/meta/`);
    await page.reload();
    await settings("Цель");
    await button("Сверить с ИИ").tap();
    await button("Сверить").tap();
    await page.getByText("Записывайте ужины").waitFor();
    const { body } = ai.calls.at(-1);
    assert.deepEqual((name === "google" ? body.generationConfig.responseFormat.text.schema : body.output_config.format.schema).required, ["use", "summary", "tips"]);
    assert.equal((name === "google" ? body.contents[0].parts : body.messages[0].content).length, 1, "no photo");
    await closeSheet();
    await closeSheet();
    await sheetsClosed();
  }

  // OpenRouter: без списка моделей с сервера остаётся короткий, цену сообщает сам ответ.
  if (name === "openrouter") {
    await connect("google");
    await connect("claude");
    ai.offlineList = true;
    await connect("openrouter");
    ai.offlineList = false;
    call = await estimate();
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
    await settings();
    await more();
    await model.locator("optgroup").nth(1).waitFor({ state: "attached" });
    await model.selectOption("acme/vision:free");
    await button("Сохранить").tap();
    await sheetsClosed();
    assert.equal((await estimate()).body.model, "acme/vision:free");
    await settings();
    await more();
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
    const only = process.argv[2], scenarios = { diary, guest, owner, single, week, plan, advice, ...Object.fromEntries(Object.keys(KEYS).map(name => [name, b => connection(b, name)])) };
    const parts = await Promise.allSettled(Object.entries(scenarios).filter(([name]) => !only || name === only).map(([, run]) => run(browser)));
    for (const p of parts) if (p.status === "rejected") { console.error(p.reason); process.exitCode = 1; }
    if (!process.exitCode) console.log("Chrome: food diary, photo, text, background counting, shared key, week, goal advice, check with the AI, body weight, shortcuts, one app without reloads, OpenRouter, Google and Claude passed");
  } finally { await browser.close(); }
})();
