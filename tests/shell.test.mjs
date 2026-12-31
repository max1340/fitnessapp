// Mobile shell in installed Chrome: real service worker, local server, Firebase stub.
import http from "node:http";
import { readFileSync } from "node:fs";
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const TYPES = { ".js": "text/javascript", ".html": "text/html", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".webmanifest": "application/manifest+json" };
const exercises = Object.fromEntries(Array.from({ length: 45 }, (_, i) => [`e${i}`, { id: `e${i}`, name: `Упражнение ${i}`, muscleGroup: "Грудь", unit: "kg", defaultSets: 3, startWeight: 50, startReps: [8, 8, 8] }]));
const seed = {
  exercises,
  programs: { p1: { id: "p1", name: "Push", items: [{ exerciseId: "e0", sets: 3 }, { exerciseId: "e1", sets: 3 }] } },
  meta: { settings: { id: "settings", lang: "ru", theme: "dark" } }
};
const stub = readFileSync("tests/firebase.stub.js", "utf8").replace("onValue = () => () => {}", "unused = 0") + `
const seed = ${JSON.stringify(seed)};
export const onValue = (path, cb) => {
  const name = path.split("/").pop();
  const extra = localStorage.getItem("test:programName");
  if (extra) seed.programs.p1.name = extra;
  const timer = setTimeout(() => cb({ val: () => seed[name] || null }), Number(localStorage.getItem("test:delay") || 0));
  return () => clearTimeout(timer);
};
export const MIN_PASSWORD_LEN = 8, waitForInitialAuth = async () => ({ uid: "tester1", displayName: "A", email: "t@example.org" }), onAuthChange = () => () => {};
`;

let version = "v1", legacy = false, server, browser, url;

before(async () => {
  server = http.createServer((req, res) => {
    let path = new URL(req.url, "http://x").pathname;
    if (path === "/") path = "/index.html";
    if (!/^\/(js\/(views\/)?|icons\/)?[\w.-]+\.(js|html|css|webmanifest|svg|png)$/.test(path)) { res.writeHead(404); return res.end(); }
    res.setHeader("Content-Type", TYPES[path.slice(path.lastIndexOf("."))]);
    res.setHeader("Cache-Control", "no-store");
    if (path === "/js/auth.js" || path === "/js/stub.js") return res.end(stub);
    let body;
    try { body = readFileSync("." + path); } catch { res.writeHead(404); return res.end(); }
    if (path === "/sw.js") {
      body = String(body).replace(/const CACHE_VERSION = "v\d+"/, `const CACHE_VERSION = "${version}"`).replace(/const CDN = \[[\s\S]*?\];/, "const CDN = [];");
      if (legacy) body += `\nself.addEventListener("install", () => self.skipWaiting());`;
    }
    if (path === "/js/db.js") body = String(body).replace(/https:\/\/www\.gstatic\.com\/[^"]+/g, "./stub.js");
    if (path === "/js/timer.js") body = String(body) + `\n// release ${version}`;
    res.end(body);
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  url = `http://127.0.0.1:${server.address().port}/`;
  browser = await chromium.launch({ channel: "chrome", headless: true });
});
after(async () => { await browser?.close(); server?.close(); });

async function app(t, { sw = false } = {}) {
  version = "v1"; legacy = false;
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: "ru-RU",
    serviceWorkers: sw ? "allow" : "block",
    userAgent: "Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Mobile Safari/537.36"
  });
  t.after(() => context.close());
  await context.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
  const errors = [];
  const open = async (hash = "") => {
    const page = await context.newPage();
    page.setDefaultTimeout(6000);
    page.on("pageerror", e => errors.push(e.message));
    await page.goto(url + hash);
    await page.locator("#nav a").first().waitFor();
    await page.locator("#splash").waitFor({ state: "detached" });
    return page;
  };
  t.after(() => assert.deepEqual(errors, []));
  return open;
}

/* ---------- Updates ---------- */
const UPDATE_BTN = "#toast .toast-btn";
async function controlled(page) {
  await page.waitForFunction(() => navigator.serviceWorker.controller);
  await page.reload(); // a returning visit: the page starts under the worker
  await page.locator("#splash").waitFor({ state: "detached" });
}
async function watchReloads(page) {
  const count = { n: 0 };
  page.on("load", () => count.n++);
  await page.evaluate(() => { window.sameDocument = true; });
  return count;
}
async function release(page, name) {
  version = name;
  await page.evaluate(() => navigator.serviceWorker.getRegistration().then(r => r.update()));
}
const hasWaiting = page => page.evaluate(() => navigator.serviceWorker.getRegistration().then(r => !!r.waiting));
const sameDocument = page => page.evaluate(() => window.sameDocument === true);

test("a new version waits, the offer stays, the button reloads once", async t => {
  const page = await (await app(t, { sw: true }))();
  await controlled(page);
  const loads = await watchReloads(page);
  await release(page, "v2");
  await page.locator(UPDATE_BTN).waitFor();
  await page.waitForTimeout(1000);
  assert.equal(loads.n, 0);
  assert.equal(await sameDocument(page), true);
  assert.equal(await hasWaiting(page), true);
  assert.equal(await page.locator(UPDATE_BTN).isVisible(), true);
  // another message must not swallow the offer
  await page.evaluate(() => import("/js/ui.js").then(ui => ui.toast("Сохранено")));
  await page.locator(UPDATE_BTN).waitFor();
  // the previous worker falls back to the same release as the waiting one
  const cached = await page.evaluate(async () => (await (await caches.open("fitness-shell-v1")).match("js/timer.js", { ignoreSearch: true })).text());
  assert.match(cached, /release v2$/);
  await Promise.all([page.waitForEvent("load"), page.locator(UPDATE_BTN).click()]);
  await page.waitForTimeout(800);
  assert.equal(loads.n, 1);
  assert.equal(await hasWaiting(page), false);
});

test("an already waiting version is offered at startup without reloading", async t => {
  const page = await (await app(t, { sw: true }))();
  await controlled(page);
  await release(page, "v2");
  await page.locator(UPDATE_BTN).waitFor();
  await page.reload();
  const loads = await watchReloads(page);
  await page.locator(UPDATE_BTN).waitFor();
  await page.waitForTimeout(800);
  assert.equal(loads.n, 0);
  assert.equal(await hasWaiting(page), true);
});

test("applying the update in one tab does not reload the others", async t => {
  const open = await app(t, { sw: true });
  const first = await open();
  await controlled(first);
  const second = await open();
  const loads = await watchReloads(second);
  await release(first, "v2");
  await first.locator(UPDATE_BTN).waitFor();
  await second.locator(UPDATE_BTN).waitFor();
  await Promise.all([first.waitForEvent("load"), first.locator(UPDATE_BTN).click()]);
  await second.waitForTimeout(1200);
  assert.equal(loads.n, 0);
  assert.equal(await sameDocument(second), true);
  await Promise.all([second.waitForEvent("load"), second.locator(UPDATE_BTN).click()]);
});

test("a worker that skips waiting (v76) does not reload the page", async t => {
  const page = await (await app(t, { sw: true }))();
  await controlled(page);
  const loads = await watchReloads(page);
  legacy = true;
  await release(page, "v2");
  await page.waitForTimeout(2000);
  assert.equal(loads.n, 0);
  assert.equal(await sameDocument(page), true);
});

test("a cancelled rest reminder does not hold the update back", async t => {
  const page = await (await app(t, { sw: true }))();
  await controlled(page);
  await page.evaluate(() => {
    const worker = navigator.serviceWorker.controller;
    worker.postMessage({ type: "SCHEDULE_REST_NOTIFICATION", endAt: Date.now() + 120000 });
    worker.postMessage({ type: "CANCEL_REST_NOTIFICATION" });
  });
  await release(page, "v2");
  await page.locator(UPDATE_BTN).waitFor();
  await Promise.all([page.waitForEvent("load"), page.locator(UPDATE_BTN).click()]);
});

/* ---------- Startup redraws ---------- */
test("server data equal to the cache does not redraw the screen", async t => {
  const page = await (await app(t))();
  for (const [hash, selector] of [["#/workout", ".home-hero"], ["#/programs", ".card"]]) {
    await page.evaluate(h => { location.hash = h; localStorage.setItem("test:delay", "1500"); }, hash);
    await page.reload();
    await page.locator(selector).first().evaluate(el => { el.dataset.first = "1"; });
    await page.waitForTimeout(2200);
    assert.equal(await page.locator(`${selector}[data-first]`).count(), 1, hash);
  }
  await page.evaluate(() => localStorage.setItem("test:programName", "Новое имя"));
  await page.reload();
  await page.getByText("Новое имя").waitFor();
});

/* ---------- Back ---------- */
const sheets = page => page.locator(".sheet-wrap:not(.closing)");
const position = page => page.evaluate(() => navigation.currentEntry.index);
const settle = page => page.waitForTimeout(350);
async function back(page) { await page.evaluate(() => history.back()); await settle(page); }
const openSheet = (page, title, options = "{}") => page.evaluate(([title, options]) =>
  import("/js/ui.js").then(ui => { ui.sheet(ui.h("p", {}, title), { title, ...eval(`(${options})`) }); }), [title, options]);

async function onPrograms(t) {
  const page = await (await app(t))();
  await page.locator('#nav a[data-route="programs"]').click();
  await page.locator(".card").first().waitFor();
  return { page, start: await position(page) };
}
const route = page => page.evaluate(() => location.hash);

test("Back closes sheets one at a time and keeps the section", async t => {
  const { page, start } = await onPrograms(t);
  await openSheet(page, "Первый");
  await openSheet(page, "Второй");
  await settle(page);
  await back(page);
  assert.equal(await sheets(page).count(), 1);
  assert.equal(await route(page), "#/programs");
  await back(page);
  assert.equal(await sheets(page).count(), 0);
  assert.equal(await route(page), "#/programs");
  assert.equal(await position(page), start);
  await back(page);
  assert.notEqual(await route(page), "#/programs");
});

test("closing by button, backdrop, swipe or Escape leaves no history entry", async t => {
  const { page, start } = await onPrograms(t);
  const ways = {
    button: () => page.locator(".sheet-head .btn.icon").click(),
    backdrop: () => page.locator(".sheet-backdrop").click({ position: { x: 20, y: 20 } }),
    swipe: async () => {
      const box = await page.locator(".sheet-head h2").boundingBox();
      await page.mouse.move(box.x + 5, box.y + 5);
      await page.mouse.down();
      await page.mouse.move(box.x + 5, box.y + 200, { steps: 5 });
      await page.mouse.up();
    },
    escape: () => page.keyboard.press("Escape")
  };
  for (const [name, close] of Object.entries(ways)) {
    await openSheet(page, name);
    await settle(page);
    await close();
    await settle(page);
    assert.equal(await sheets(page).count(), 0, name);
    assert.equal(await position(page), start, name);
  }
});

test("full sheets cover the whole screen without strips above and below", async t => {
  const page = await (await app(t))();
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: { top: 59, bottom: 34 } });
  const opened = { settings: "m.openSettings()", exercises: "m.openExerciseForm(state.exercises[0])", programs: "m.openProgramEditor(state.programs[0])" };
  for (const short of [false, true]) { // iOS с ошибкой 313800 отдаёт странице меньше высоты
    await page.evaluate(on => document.documentElement.classList.toggle("short-view", on), short);
    for (const [file, call] of Object.entries(opened)) {
      await page.evaluate(`import("/js/views/${file}.js").then(async m => { const { state } = await import("/js/store.js"); ${call}; })`);
      await sheets(page).waitFor();
      await settle(page);
      const seen = await page.evaluate(() => {
        const el = document.querySelector(".sheet-wrap:not(.closing) .sheet"), { x, y, width, height } = el.getBoundingClientRect(), style = getComputedStyle(el);
        return [x, y, width, height, style.backgroundColor === getComputedStyle(document.body).backgroundColor, style.paddingTop, style.paddingBottom, style.borderTopLeftRadius];
      });
      assert.deepEqual(seen, [0, 0, 390, 844, true, "59px", short ? "8px" : "34px", "0px"], file);
      await page.evaluate(() => import("/js/ui.js").then(ui => { ui.closeTopSheet(); }));
      await settle(page);
    }
  }
});

test("one Escape closes one sheet", async t => {
  const { page } = await onPrograms(t);
  await openSheet(page, "Первый");
  await openSheet(page, "Второй");
  await page.keyboard.press("Escape");
  await settle(page);
  assert.equal(await sheets(page).count(), 1);
});

test("a sheet that opens another while closing keeps one history entry", async t => {
  const { page, start } = await onPrograms(t);
  await page.evaluate(() => import("/js/ui.js").then(ui => {
    const open = (title, onClose) => ui.sheet(ui.h("p", {}, title), { title, onClose });
    window.first = open("Первый", () => open("Следующий"));
  }));
  await settle(page);
  await page.evaluate(() => window.first.close());
  await settle(page);
  assert.equal(await sheets(page).count(), 1);
  assert.equal(await position(page), start + 1);
  await back(page);
  assert.equal(await sheets(page).count(), 0);
  assert.equal(await position(page), start);
});

test("unsaved changes: Back asks, Back again stays", async t => {
  const { page, start } = await onPrograms(t);
  await openSheet(page, "Редактор", `{ beforeClose: () => ui.confirmDialog("Закрыть без сохранения?") }`);
  await settle(page);
  for (let i = 0; i < 2; i++) {
    await back(page);
    assert.equal(await sheets(page).count(), 2);
    await back(page);
    assert.equal(await sheets(page).count(), 1);
    assert.equal(await route(page), "#/programs");
  }
  await back(page);
  await page.getByRole("button", { name: "Да", exact: true }).click();
  await settle(page);
  assert.equal(await sheets(page).count(), 0);
  assert.equal(await position(page), start);
});

test("a sheet that refuses to close survives repeated Back", async t => {
  const { page } = await onPrograms(t);
  await openSheet(page, "Занят", `{ beforeClose: () => false }`);
  await settle(page);
  for (let i = 0; i < 3; i++) await back(page);
  assert.equal(await sheets(page).count(), 1);
  assert.equal(await route(page), "#/programs");
});

test("pushOverlay: Back calls close, release leaves no history entry", async t => {
  const { page, start } = await onPrograms(t);
  const overlay = () => page.evaluate(() => import("/js/ui.js").then(ui => {
    window.overlayClosed = 0;
    window.release = ui.pushOverlay(() => { window.overlayClosed++; window.release(); });
  }));
  await overlay();
  await settle(page);
  await page.keyboard.press("Escape"); // overlays own their keys
  await back(page);
  assert.equal(await page.evaluate(() => window.overlayClosed), 1);
  assert.equal(await position(page), start);
  await overlay();
  await settle(page);
  await page.evaluate(() => window.release());
  await settle(page);
  assert.equal(await position(page), start);
  assert.equal(await page.evaluate(() => window.overlayClosed), 0);
});

test("leaving for another section from a sheet does not leave a dead Back step", async t => {
  const { page } = await onPrograms(t);
  await openSheet(page, "Меню");
  await settle(page);
  await page.evaluate(() => { document.querySelector(".sheet-head .btn.icon").click(); location.hash = "#/history"; });
  await settle(page);
  await back(page);
  assert.equal(await route(page), "#/programs");
  await back(page);
  assert.notEqual(await route(page), "#/programs");
});

/* ---------- Quick actions of the app icon ---------- */
const shotDir = process.env.SHELL_SHOTS;
const active = page => page.evaluate(() => import("/js/store.js").then(s => s.activeSession()?.programName ?? null));

test("icon: start offers the programs and the chosen one begins", async t => {
  const page = await (await app(t))("#/start");
  await sheets(page).first().waitFor();
  assert.equal(await route(page), "#/workout");
  assert.deepEqual(await page.locator(".sheet .home-dd-item-title").allTextContents(), ["Push", "Свободная тренировка"]);
  assert.equal(await active(page), null, "nothing starts by itself");
  await settle(page);
  if (shotDir) await page.screenshot({ path: shotDir + "/start.png" });
  await back(page);
  assert.equal(await sheets(page).count(), 0);
  await page.evaluate(() => { location.hash = "#/history"; });
  await settle(page);
  await page.evaluate(() => { location.hash = "#/start"; }); // the installed app is already open
  await page.locator(".sheet .home-dd-item").first().tap();
  await page.locator(".set .done-btn").first().waitFor();
  assert.equal(await active(page), "Push");
  await page.evaluate(() => { location.hash = "#/start"; });
  await settle(page);
  assert.equal(await sheets(page).count(), 0, "a running workout is simply shown");
  assert.equal(await page.locator(".set .done-btn").first().isVisible(), true);
  await page.reload();
  await page.locator(".set .done-btn").first().waitFor();
  assert.equal(await sheets(page).count(), 0, "a reload does not repeat the action");
});

test("icon: weight waits for the records, then takes one number", async t => {
  const open = await app(t);
  const first = await open();
  await first.evaluate(() => { localStorage.clear(); localStorage.setItem("test:delay", "4000"); }); // a new phone, a slow network
  await first.close();
  const page = await open("#/weight");
  assert.equal(await sheets(page).count(), 0, "without earlier records the log would be overwritten");
  await sheets(page).first().waitFor();
  await page.evaluate(() => { location.hash = "#/weight"; });
  await settle(page);
  assert.equal(await sheets(page).count(), 1, "the same action twice keeps one sheet");
  if (shotDir) await page.screenshot({ path: shotDir + "/weight.png" });
  const field = page.locator(".sheet input");
  await field.tap();
  await page.keyboard.type("78,9");
  await page.locator(".sheet .btn.primary").tap();
  await settle(page);
  assert.equal(await sheets(page).count(), 0);
  assert.equal(await route(page), "#/workout");
  const saved = () => page.evaluate(() => import("/js/store.js").then(s => s.state.bodyweightLog.map(x => x.weight)));
  assert.deepEqual(await saved(), [78.9]);
  await page.evaluate(() => { location.hash = "#/weight"; });
  await sheets(page).first().waitFor();
  await field.tap();
  await page.waitForTimeout(50);
  await page.keyboard.type("78,4"); // over the previous value
  await page.locator(".sheet .btn.primary").tap();
  await settle(page);
  assert.deepEqual(await saved(), [78.4], "one record a day");
});

/* ---------- Live workout and navigation ---------- */
for (const [theme, width] of [["light", 320], ["dark", 390]]) {
  test(`workout in ${theme}: all tabs remain pages, edited exercise survives navigation`, async t => {
    const page = await (await app(t))();
    await page.setViewportSize({ width, height: 844 });
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
    await page.locator(".training-heading button").click();
    await page.locator(".training-map svg").first().waitFor();
    await page.locator(".training-heading button").click();
    assert.equal(await page.locator(".training-line").count(), 2);
    await page.locator(".home-orb-btn").click();
    await page.locator(".training-item .training-line").first().click();
    const title = page.locator(".live-title");
    assert.equal(await title.textContent(), "Упражнение 1");
    const rows = page.locator(".live-entry .set");
    assert.equal(await rows.count(), 3);
    await rows.nth(1).locator("input").first().fill("102,5");
    assert.equal(await rows.nth(1).locator(".step:visible").count(), 4);
    assert.equal(await page.locator(".live-entry .step:visible").count(), 4);
    assert.ok(await rows.nth(1).locator("input").first().evaluate(el => el.scrollWidth <= el.clientWidth));
    await page.locator(".live-tools button").last().click();
    await page.locator(".entry-note").fill("Техника");
    for (const route of ["programs", "exercises", "progress", "history", "workout"]) {
      await page.locator(`#nav a[data-route="${route}"]`).click();
      await page.locator(`#nav a.active[data-route="${route}"]`).waitFor();
      assert.equal(new URL(page.url()).hash, "#/" + route);
      assert.equal(await sheets(page).count(), 0);
      assert.equal(await page.locator(".live-heading").count(), Number(route === "workout"));
    }
    assert.equal(await title.textContent(), "Упражнение 1");
    assert.equal(await page.locator(".entry-note").inputValue(), "Техника");
    assert.equal((await rows.nth(1).locator("input").first().inputValue()).replace(",", "."), "102.5");
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  });
}

test("workout: automatically advance, restore a skipped exercise and add sets", async t => {
  const page = await workout(t);
  for (let i = 0; i < 3; i++) await page.locator(".is-current .done-btn").click();
  await page.locator(".live-title", { hasText: "Упражнение 1" }).waitFor();
  await page.locator(".live-more").click();
  await page.getByRole("button", { name: "Пропустить упражнение" }).click();
  await page.locator(".training-line", { hasText: "Вернуть" }).click();
  assert.equal(await page.locator(".live-title").textContent(), "Упражнение 1");
  await page.locator(".add-set-btn").click();
  assert.equal(await page.locator(".set").count(), 4);
  await page.locator(".add-warmup-btn").click();
  assert.ok(await page.locator(".set.is-current.warm").count());
});

/* ---------- Keyboard during a workout ---------- */
async function workout(t) {
  const page = await (await app(t))();
  await page.locator(".home-orb-btn").click();
  await page.locator(".set .done-btn").first().waitFor();
  return page;
}
const done = page => page.locator(".set.done").count();
const finishButton = page => page.getByRole("button", { name: /^Завершить/ }).first();

test("Enter presses the focused button instead of completing a set", async t => {
  const page = await workout(t);
  await finishButton(page).focus();
  await page.keyboard.press("Enter");
  await sheets(page).first().waitFor();
  assert.equal(await done(page), 0);
});

test("workout shortcuts are off while a sheet is open and on otherwise", async t => {
  const page = await workout(t);
  await openSheet(page, "Лист");
  for (const key of ["Enter", "r", "j", "k"]) await page.keyboard.press(key);
  assert.equal(await done(page), 0);
  assert.equal(await page.locator("#timer-bar").isVisible(), false);
  await page.keyboard.press("Escape");
  await settle(page);
  const browserReloadKept = await page.evaluate(() => document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "r", ctrlKey: true, bubbles: true, cancelable: true })));
  assert.equal(browserReloadKept, true);
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.press("Enter");
  await settle(page);
  assert.equal(await done(page), 1);
});
