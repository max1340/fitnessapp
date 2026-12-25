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

/** Страница с подменённой сетью и помощники для неё. */
async function open(browser, name) {
  const context = await browser.newContext({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 }, locale: "ru-RU", serviceWorkers: "block" });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const errors = [], ai = { reply: LUNCH, calls: [], offlineList: false };
  page.on("pageerror", e => errors.push(e.message));
  page.on("console", m => { if (m.type() === "error" && !m.text().startsWith("Failed to load")) errors.push(m.text()); });

  // «Сервер» Firebase переживает перезагрузку страницы: хранится в sessionStorage.
  const stub = readFileSync("tests/firebase.stub.js", "utf8")
    .replace("globalThis.writes.push([path,data]);", "remoteWrite(path,data);")
    .replace("globalThis.writes.push([path,null])", "remoteWrite(path,null)")
    .replace("onValue = () => () => {}", "onValue = (path,cb) => { if (!sessionStorage.silent) queueMicrotask(() => cb({ val: () => remoteRead(path) })); return () => {}; }") +
    "export const MIN_PASSWORD_LEN=8,waitForInitialAuth=async()=>sessionStorage.guest?null:({uid:'tester1',displayName:'Алексей',email:'test@example.org'}),onAuthChange=()=>()=>{};";
  await context.addInitScript(() => {
    const all = () => JSON.parse(sessionStorage.getItem("remote") || "{}");
    window.remoteWrite = (p, data) => {
      const map = all();
      const put = (k, v) => { if (v === null) delete map[k]; else map[k] = JSON.parse(JSON.stringify(v, (_, x) => (x === null ? undefined : x))); };
      if (/\/users\/\w+$/.test(p)) for (const [k, v] of Object.entries(data)) put(`${p}/${k}`, v); else put(p, data);
      sessionStorage.setItem("remote", JSON.stringify(map));
    };
    window.remoteRead = p => {
      const found = Object.entries(all()).filter(([k]) => k.startsWith(p + "/"));
      return found.length ? Object.fromEntries(found.map(([k, v]) => [k.slice(p.length + 1), v])) : null;
    };
    window.remoteFood = () => Object.values(all()).filter(d => String(d.id).startsWith("food-"));
  });
  await context.route("**/*", async route => {
    const { hostname, pathname } = new URL(route.request().url());
    if (["openrouter.ai", "generativelanguage.googleapis.com", "api.anthropic.com"].includes(hostname)) return answerAi(route, ai);
    if (hostname === "www.gstatic.com" || pathname === "/js/auth.js")
      return route.fulfill({ body: stub, contentType: "text/javascript", headers: { "Access-Control-Allow-Origin": "*" } });
    if (hostname === "fitness.invalid" && pathname === "/") return route.fulfill({ contentType: "text/html", body: "<title>home</title>" });
    // Шрифт на телефоне может оказаться шире, чем здесь: вёрстку проверяем самым широким из обычных.
    if (pathname === "/food.css" && !shots) return route.fulfill({ contentType: "text/css", body: readFileSync("food.css", "utf8") + '\n* { font-family: Verdana, "DejaVu Sans", sans-serif !important; }' });
    if (hostname === "fitness.invalid" && /^\/(js\/(views\/)?\w+\.js|vendor\/anthropic\.js|firebase-config\.js|styles\.css|food\.(html|css)|icons\/icon.svg)$/.test(pathname))
      return route.fulfill({ path: pathname.slice(1) });
    return route.abort();
  });

  const button = label => page.getByRole("button", { name: label, exact: true });
  const items = page.locator(".fd-item");
  await page.goto("https://fitness.invalid/food.html");
  await page.getByText("Подключите ИИ").waitFor();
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
    meals: page.locator(".fd-meal"),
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
      .filter(el => el.clientWidth > 0 && el.getBoundingClientRect().right > innerWidth + 1).map(el => el.className?.baseVal ?? el.className).slice(0, 5)), [], "overflow: " + where)
  };
}

/** Главный сценарий с ключом OpenRouter: ключ, фото, правка, дневник, очередь, экраны. */
async function diary(browser) {
  const { page, ai, errors, photo, button, items, field, total, status, meals, camera, gallery, key, model, closeSheet, sheetsClosed, stored, remoteFood, shot, noOverflow } = await open(browser, "diary");
  const dayKcal = page.locator(".fd-kcal strong");
  assert.equal(await dayKcal.textContent(), "0");
  await noOverflow("empty day");
  await shot("1-empty");

  // Камера открывается и без ключа: снимок ждёт, пока ключ введут. OpenRouter выбран сразу, список моделей приходит с сервера.
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), button("Снять еду").tap()]);
  await chooser.setFiles(photo);
  await status.getByText("Фото готово").waitFor();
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

  // Закрытие во время расчёта отменяет запрос и ничего не записывает.
  ai.reply = "hang";
  await camera.setInputFiles(photo);
  await status.getByText("Считаю калории").waitFor();
  await shot("4-thinking");
  await closeSheet();
  await sheetsClosed();
  assert.equal((await remoteFood()).length, 1);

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
    const parts = await Promise.allSettled([diary(browser), ...Object.keys(KEYS).map(name => connection(browser, name))]);
    for (const p of parts) if (p.status === "rejected") { console.error(p.reason); process.exitCode = 1; }
    if (!process.exitCode) console.log("Chrome: food diary, photo, correction, offline queue, OpenRouter, Google and Claude passed");
  } finally { await browser.close(); }
})();
