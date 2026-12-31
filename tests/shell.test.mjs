// Mobile shell in installed Chrome: updates, Back, icon actions, shortcuts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { app, published, sheets, settle, activeName, workout } from "./shell.harness.js";

/* ---------- Start before the sign-in server answers ---------- */
async function lateAuth(t, who) {
  const page = await (await app(t))();
  await page.evaluate(v => localStorage.setItem("test:auth", v), who);
  await page.reload();
  await page.locator(".home-orb-btn").waitFor({ timeout: 1500 }); // the answer comes in 2 s
  assert.equal(await page.locator("#auth-screen").isVisible(), false);
  return page;
}
const lastUid = page => page.evaluate(() => JSON.parse(localStorage.getItem("fitness:device:user"))?.uid ?? null);

test("start: what was written before the sign-in is confirmed gets sent after it", async t => {
  const page = await lateAuth(t, "same");
  const waiting = await page.evaluate(async () => {
    const store = await import("/js/store.js");
    globalThis.failWrite = true; // the database refuses everything until the sign-in
    store.logBodyweight(81.5);
    await new Promise(r => setTimeout(r, 50));
    globalThis.failWrite = false;
    return [store.pendingCount(), JSON.stringify(globalThis.writes)];
  });
  assert.ok(waiting[0] > 0);
  assert.doesNotMatch(waiting[1], /81\.5/);
  await page.evaluate(async () => {
    const { pendingCount } = await import("/js/store.js");
    for (let i = 0; pendingCount() && i < 60; i++) await new Promise(r => setTimeout(r, 100));
  });
  assert.match(await page.evaluate(() => JSON.stringify(globalThis.writes)), /users\/tester1.*81\.5/);
  assert.equal(await lastUid(page), "tester1");
});

test("start: another account takes over with a clean page", async t => {
  const page = await lateAuth(t, "other");
  await page.waitForEvent("load");
  await page.locator(".home-orb-btn").waitFor();
  assert.equal(await page.evaluate(() => import("/js/store.js").then(s => s.state.user.uid)), "tester2");
  assert.equal(await lastUid(page), "tester2");
});

test("start: a finished session leads to the sign-in screen", async t => {
  const page = await lateAuth(t, "none");
  await page.locator("#auth-screen").waitFor();
  assert.equal(await lastUid(page), null);
  await page.reload();
  await page.locator("#auth-screen").waitFor();
});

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
  published.version = name;
  await page.evaluate(() => navigator.serviceWorker.getRegistration().then(r => r.update()));
}
const hasWaiting = page => page.evaluate(() => navigator.serviceWorker.getRegistration().then(r => !!r.waiting));
const cachedTimer = (page, version) => page.evaluate(async v => (await (await caches.open("fitness-shell-" + v)).match("js/timer.js", { ignoreSearch: true })).text(), version);
const servedTimer = page => page.evaluate(() => fetch("js/timer.js").then(r => r.text()));
const sameDocument = page => page.evaluate(() => window.sameDocument === true);

test("a new version waits, the offer stays, the button reloads once", async t => {
  const page = await (await app(t, { sw: true }))();
  await controlled(page);
  const loads = await watchReloads(page);
  await release(page, "v102");
  await page.locator(UPDATE_BTN).waitFor();
  await page.waitForTimeout(1000);
  assert.equal(loads.n, 0);
  assert.equal(await sameDocument(page), true);
  assert.equal(await hasWaiting(page), true);
  assert.equal(await page.locator(UPDATE_BTN).isVisible(), true);
  // another message must not swallow the offer
  await page.evaluate(() => import("/js/ui.js").then(ui => ui.toast("Сохранено")));
  await page.locator(UPDATE_BTN).waitFor();
  // the previous worker keeps its own complete set of files: old and new modules never mix
  assert.match(await cachedTimer(page, "v101"), /release v101$/);
  await Promise.all([page.waitForEvent("load"), page.locator(UPDATE_BTN).click()]);
  await page.waitForTimeout(800);
  assert.equal(loads.n, 1);
  assert.equal(await hasWaiting(page), false);
  assert.match(await servedTimer(page), /release v102$/);
});

test("files come from the device without asking the server", async t => {
  const page = await (await app(t, { sw: true }))();
  await controlled(page);
  published.requests.length = 0;
  await page.reload();
  await page.locator("#splash").waitFor({ state: "detached" });
  await page.goto(new URL("food.html", page.url()).href);
  await page.locator("#food-head h1").waitFor();
  assert.deepEqual(published.requests.filter(p => p !== "/sw.js"), []);
});

test("workers up to v93 fall back to the same release as the waiting one", async t => {
  const open = await app(t, { sw: true });
  published.version = "v93";
  const page = await open();
  await controlled(page);
  await release(page, "v94");
  await page.locator(UPDATE_BTN).waitFor();
  assert.match(await cachedTimer(page, "v93"), /release v94$/);
});

test("the desktop page offers the update too", async t => {
  const open = await app(t, { sw: true, desktop: true });
  const page = await open("desktop.html");
  await page.evaluate(() => navigator.serviceWorker.register("./sw.js")); // normally the sign-in page does it
  await page.waitForFunction(() => navigator.serviceWorker.controller);
  await page.reload();
  await page.locator("#desktop-view-container > *").first().waitFor();
  await release(page, "v102");
  await Promise.all([page.waitForEvent("load"), page.locator(UPDATE_BTN).click()]);
  await page.locator("#desktop-view-container > *").first().waitFor();
  assert.match(await servedTimer(page), /release v102$/);
});

test("an already waiting version is offered at startup without reloading", async t => {
  const page = await (await app(t, { sw: true }))();
  await controlled(page);
  await release(page, "v102");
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
  await release(first, "v102");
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
  published.legacy = true;
  await release(page, "v102");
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
  await release(page, "v102");
  await page.locator(UPDATE_BTN).waitFor();
  await Promise.all([page.waitForEvent("load"), page.locator(UPDATE_BTN).click()]);
});

/* ---------- Startup redraws ---------- */
test("server data equal to the cache does not redraw the screen", async t => {
  const page = await (await app(t))();
  for (const [hash, selector] of [["#/workout", ".home-hero"], ["#/programs", ".prog-row"]]) {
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
const position = page => page.evaluate(() => navigation.currentEntry.index);
async function back(page) { await page.evaluate(() => history.back()); await settle(page); }
const openSheet = (page, title, options = "{}") => page.evaluate(([title, options]) =>
  import("/js/ui.js").then(ui => { ui.sheet(ui.h("p", {}, title), { title, ...eval(`(${options})`) }); }), [title, options]);

async function onPrograms(t) {
  const page = await (await app(t))();
  await page.locator('#nav a[data-route="programs"]').click();
  await page.locator(".prog-row").first().waitFor();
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

test("icon: start offers the programs and the chosen one begins", async t => {
  const page = await (await app(t))("#/start");
  await sheets(page).first().waitFor();
  assert.equal(await route(page), "#/workout");
  assert.deepEqual(await page.locator(".sheet .home-dd-item-title").allTextContents(), ["Push", "Свободная тренировка"]);
  assert.equal(await activeName(page), null, "nothing starts by itself");
  await settle(page);
  if (shotDir) await page.screenshot({ path: shotDir + "/start.png" });
  await back(page);
  assert.equal(await sheets(page).count(), 0);
  await page.evaluate(() => { location.hash = "#/history"; });
  await settle(page);
  await page.evaluate(() => { location.hash = "#/start"; }); // the installed app is already open
  await page.locator(".sheet .home-dd-item").first().tap();
  await page.locator(".set .done-btn").first().waitFor();
  assert.equal(await activeName(page), "Push");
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

/* ---------- Keyboard during a workout ---------- */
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
