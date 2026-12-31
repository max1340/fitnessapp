// Таймер отдыха в APK: о конце отдыха сообщает приложение (FitnessRest), страница не сигналит второй раз.
import { test } from "node:test";
import assert from "node:assert/strict";
import { app } from "./shell.harness.js";

async function timer(t, { bridge = true } = {}) {
  const page = await (await app(t))();
  await page.evaluate(async withApp => {
    window.log = []; window.hidden = false; window.told = 0; window.beeps = 0;
    Object.defineProperty(document, "hidden", { get: () => window.hidden, configurable: true });
    OscillatorNode.prototype.start = () => { window.beeps++; }; OscillatorNode.prototype.stop = () => {};
    navigator.vibrate = () => true;
    if (withApp) window.FitnessRest = {
      schedule: (at, title, body, sound, vibration) => log.push(["schedule", Math.round((at - Date.now()) / 1000), title, body, sound, vibration]),
      cancel: () => log.push(["cancel"]), enabled: () => window.allowed !== false, signalled: at => at === window.told, ask: () => log.push(["ask"])
    };
    window.T = await import("/js/timer.js");
    window.S = await import("/js/store.js");
  }, bridge);
  return page;
}
const last = page => page.evaluate(() => log.at(-1));
const beeps = async page => { await page.waitForTimeout(1500); return page.evaluate(() => window.beeps); };

test("rest in the app: the alarm follows start, shift, pause, resume and skip", async t => {
  const page = await timer(t);
  await page.evaluate(() => T.startRest(60, "Жим, 3 подход"));
  assert.deepEqual(await last(page), ["schedule", 60, "Отдых окончен", "Жим, 3 подход", true, true]);
  await page.evaluate(() => T.addRest(30));
  assert.equal((await last(page))[1], 90);
  await page.evaluate(() => T.pauseRest());
  assert.deepEqual(await last(page), ["cancel"]);
  await page.evaluate(() => T.resumeRest());
  assert.equal((await last(page))[1], 90);
  await page.evaluate(() => T.stopRest());
  assert.deepEqual(await last(page), ["cancel"]);
  await page.evaluate(() => { S.updateSettings({ notifications: false }); log.length = 0; T.startRest(60); });
  assert.equal(await page.evaluate(() => log.some(x => x[0] === "schedule")), false, "switched off in the settings");
});

test("rest in the app: one signal, from the page or from the app", async t => {
  const page = await timer(t);
  const run = state => page.evaluate(s => { window.beeps = 0; window.told = 0; window.allowed = true; Object.assign(window, s); T.startRest(1); log.length = 0; }, state);
  await run({ hidden: false });
  assert.equal(await beeps(page), 3, "the open screen beeps itself");
  assert.deepEqual(await last(page), ["cancel"]);
  await run({ hidden: true });
  assert.equal(await beeps(page), 0, "in the background the app does it");
  assert.deepEqual(await page.evaluate(() => log), [], "and its alarm is not cancelled a moment before it rings");
  await run({ hidden: true, allowed: false });
  assert.equal(await beeps(page), 3, "notifications are forbidden: the page still tries");
  await page.evaluate(() => { window.beeps = 0; window.hidden = false; T.startRest(1); window.told = JSON.parse(localStorage.getItem("fitness.restTimer.v1")).endAt; });
  assert.equal(await beeps(page), 0, "already announced while the page was asleep");
});

test("rest in a browser and in an old APK works as before", async t => {
  const page = await timer(t, { bridge: false });
  await page.evaluate(() => T.startRest(1));
  assert.equal(await beeps(page), 3);
  await page.evaluate(() => { T.addRest(30); T.pauseRest(); T.resumeRest(); T.stopRest(); });
});
