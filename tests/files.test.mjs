// Сохранение и «Поделиться»: браузер, новая APK с FitnessFiles и старая без него.
import "fake-indexeddb/auto";
import { readFileSync } from "node:fs";
import { beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { JSDOM } from "jsdom";

const { window } = new JSDOM('<div id="sheets"></div><div id="toast"></div>', { url: "https://test.invalid", pretendToBeVisual: true });
for (const k of ["window","document","location","localStorage","Node","HTMLElement","requestAnimationFrame","CustomEvent","File","FileReader"])
  globalThis[k] = window[k];
window.matchMedia = () => ({ matches: false, addEventListener() {} });
globalThis.matchMedia = window.matchMedia;

let clicks, agent, web;
Object.defineProperty(globalThis, "navigator", { configurable: true, get: () => ({ userAgent: agent, language: "ru", ...web }) });
URL.createObjectURL = () => "blob:1";
URL.revokeObjectURL = () => {};
window.HTMLAnchorElement.prototype.click = function () { clicks.push(this.download); };

const stub = readFileSync("tests/firebase.stub.js", "utf8");
registerHooks({ resolve(spec, ctx, next) {
  if (spec.endsWith("/auth.js") || spec.startsWith("https://www.gstatic.com/"))
    return { shortCircuit: true, url: "data:text/javascript," + encodeURIComponent(stub) };
  return next(spec, ctx);
} });
const { t, setLang } = await import("../js/i18n.js");
const { saveCsv, saveFile, saveJson, shareFiles, canShareFiles } = await import("../js/files.js");
setLang("ru");

const said = () => document.getElementById("toast").textContent;
const picture = (name = "card.jpg") => new File(["привет"], name, { type: "image/jpeg" });
/** Приложение: запоминает вызовы и отвечает, что велено. */
function app({ save = true, share = true } = {}) {
  const calls = [];
  window.FitnessFiles = {
    save: files => { calls.push(["save", JSON.parse(files)]); return save; },
    share: (files, title) => { calls.push(["share", JSON.parse(files), title]); return share; }
  };
  return calls;
}

beforeEach(() => {
  clicks = []; web = {};
  agent = "Mozilla/5.0 (Linux; Android 15; Pixel 8) Chrome/141.0.0.0 Mobile Safari/537.36";
  delete window.FitnessFiles;
  document.getElementById("toast").textContent = "";
});

test("a browser downloads the file", async () => {
  await saveFile(picture(), "Готово");
  assert.deepEqual(clicks, ["card.jpg"]);
  assert.equal(said(), "Готово");
});

test("the app receives the whole file and success is reported only after it", async () => {
  const calls = app();
  await saveFile(picture(), "Готово");
  const [[kind, [file]]] = calls;
  assert.deepEqual([kind, file.name, file.type], ["save", "card.jpg", "image/jpeg"]);
  assert.equal(Buffer.from(file.data, "base64").toString(), "привет");
  assert.equal(said(), "Готово");
  assert.deepEqual(clicks, []);
});

test("CSV and the backup go through the app too", async () => {
  const calls = app();
  await saveCsv("Готово");
  await saveJson('{"a":1}', "copy.json");
  assert.deepEqual(calls.map(([, [f]]) => f.type), ["text/csv", "application/json"]);
  assert.match(calls[0][1][0].name, /^fitness-history-\d{4}-\d\d-\d\d\.csv$/);
  assert.equal(said(), t("files.backupSaved"));
});

test("when the app cannot save, the share menu opens, and a failure is not called success", async () => {
  let calls = app({ save: false });
  await saveFile(picture(), "Готово");
  assert.deepEqual(calls.map(c => c[0]), ["save", "share"]);
  assert.equal(said(), "");
  app({ save: false, share: false });
  await saveFile(picture(), "Готово");
  assert.equal(said(), t("files.failed"));
});

test("an old app says that the file is not saved", async () => {
  agent = agent.replace("Pixel 8", "Pixel 8; wv");
  await saveFile(picture(), "Готово");
  assert.equal(said(), t("files.oldApp"));
  assert.deepEqual(clicks, []);
  assert.equal(canShareFiles(), false);
  assert.equal(await shareFiles([picture()], "День 1"), false);
});

test("several cards are shared at once", async () => {
  const calls = app();
  assert.equal(canShareFiles(), true);
  assert.equal(await shareFiles([picture("1.jpg"), picture("2.jpg")], "День 1"), true);
  assert.deepEqual([calls[0][1].map(f => f.name), calls[0][2]], [["1.jpg", "2.jpg"], "День 1"]);
});

test("closing the browser's share menu is not an error, a refusal is", async () => {
  const refuse = name => ({ canShare: () => true, share: async () => { throw Object.assign(new Error(name), { name }); } });
  web = refuse("AbortError");
  assert.equal(await shareFiles([picture()], ""), true);
  web = refuse("NotAllowedError");
  assert.equal(await shareFiles([picture()], ""), false);
});
