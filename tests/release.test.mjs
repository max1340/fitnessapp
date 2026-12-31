// Проверки сборки целиком: офлайн-список, номера версий, старые браузеры, вход в «Итоги» из истории.
import "fake-indexeddb/auto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { JSDOM } from "jsdom";

const { window } = new JSDOM('<div id="app"><div id="view"></div></div><div id="sheets"></div><div id="toast"></div>', { url: "https://test.invalid", pretendToBeVisual: true });
for (const k of ["window","document","location","localStorage","Node","HTMLElement","requestAnimationFrame","AbortController","CustomEvent"])
  globalThis[k] = window[k];
window.matchMedia = () => ({ matches: false, addEventListener() {} });
globalThis.matchMedia = window.matchMedia;
window.scrollTo = () => {};
const mock = readFileSync("tests/firebase.stub.js", "utf8");
registerHooks({ resolve(spec, ctx, next) {
  if (spec.endsWith("/auth.js") || spec.startsWith("https://www.gstatic.com/"))
    return { shortCircuit: true, url: "data:text/javascript," + encodeURIComponent(mock) };
  return next(spec, ctx);
}});
const store = await import("../js/store.js");
const db = await import("../js/db.js");
const history = await import("../js/views/history.js");

const scripts = readdirSync("js", { recursive: true }).map(f => "js/" + f.replaceAll("\\", "/")).filter(f => f.endsWith(".js"));
const sw = readFileSync("sw.js", "utf8");

test("every script and stylesheet works offline", () => {
  const styles = readdirSync(".").filter(f => f.endsWith(".css"));
  assert.deepEqual([...scripts, ...styles].filter(f => !sw.includes(`"${f}"`)), []);
});

test("pages and service worker carry the same release number", () => {
  const release = sw.match(/CACHE_VERSION = "v(\d+)"/)[1];
  for (const page of ["index.html", "desktop.html"])
    assert.deepEqual([...new Set([...readFileSync(page, "utf8").matchAll(/\?v=(\d+)/g)].map(m => m[1]))], [release], page);
});

test("old addresses of Food and Admin lead into the app", () => {
  // Их открывают Android-приложение и ярлыки: ?photo и ?shoot не должны потеряться.
  assert.match(readFileSync("food.html", "utf8"), /location\.replace\("\.\/" \+ location\.search \+ "#\/food"\)/);
  assert.match(readFileSync("admin.html", "utf8"), /location\.replace\("\.\/#\/admin"\)/);
});

test("the icon offers the same quick actions in the web app and in the APK", () => {
  const res = "android-webview/app/src/main/res/", read = f => readFileSync(res + f, "utf8");
  const quick = JSON.parse(readFileSync("manifest.webmanifest", "utf8")).shortcuts;
  const xml = read("xml/shortcuts.xml"), java = readFileSync("android-webview/app/src/main/java/com/max1340/fitnessapp/MainActivity.java", "utf8");
  const all = (text, re) => [...text.matchAll(re)].map(m => m[1]);
  const names = lang => Object.fromEntries([...read(lang + "/strings.xml").matchAll(/name="(\w+)">([^<]+)</g)].map(m => [m[1], m[2]]));
  const long = all(xml, /LongLabel="@string\/(\w+)"/g), short = all(xml, /ShortLabel="@string\/(\w+)"/g);
  assert.deepEqual(long.map(k => names("values")[k]), quick.map(q => q.name));
  assert.deepEqual(short.map(k => names("values")[k]), quick.map(q => q.short_name));
  assert.deepEqual([...long, ...short].filter(k => !names("values-en")[k]), []);
  for (const icon of all(xml, /icon="@drawable\/(\w+)"/g)) assert.ok(existsSync(res + `drawable/${icon}.xml`), icon);
  for (const q of quick) assert.ok(existsSync(q.icons[0].src), q.icons[0].src);
  for (const action of all(xml, /action="([\w.]+)"/g)) assert.ok(java.includes(`"${action}"`), action);
});

test("no regular expression breaks older iPhones", () => {
  // Safari до 16.4 не знает lookbehind: одна такая строка не даёт загрузиться всему приложению.
  assert.deepEqual(scripts.filter(f => /\(\?<[!=]/.test(readFileSync(f, "utf8"))), []);
});

test("history offers the recap in season, and later only for a year picked in the filter", t => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date(2027, 5, 10).getTime() });
  db.setSpaceUser("tester1");
  store.state.user = { uid: "tester1" };
  const done = (id, y, m) => ({ id, status: "done", programName: "Своя", startedAt: new Date(y, m, 5, 19).getTime(), durationMin: 60,
    entries: [{ exerciseId: "mine", exerciseName: "Моё упражнение", unit: "kg", sets: [{ weight: 50, reps: 8, done: true }] }] });
  store.state.sessions = [2025, 2026, 2027].flatMap(y => [0, 1, 2].map(m => done(`${y}-${m}`, y, m)));
  const root = document.getElementById("view");
  const screen = history.mount(root);
  const year = () => root.querySelector(".rc-card-year")?.textContent;
  const period = root.querySelector(".hist-period");
  const choose = v => { period.value = v; period.dispatchEvent(new window.Event("change", { bubbles: true })); };

  assert.equal(year(), undefined, "out of season nothing hangs there");
  for (const [date, shown] of [[[2027, 0, 31], "2026"], [[2027, 1, 1], undefined], [[2027, 11, 14], undefined], [[2027, 11, 15], "2027"]]) {
    t.mock.timers.setTime(new Date(...date).getTime());
    screen.update();
    assert.equal(year(), shown, date.join());
  }
  t.mock.timers.setTime(new Date(2027, 5, 10).getTime());
  choose("y:2025");
  assert.equal(year(), "2025");
  choose("m:2025-02");
  assert.equal(year(), "2025", "a month leads to its year");
  choose("y:2027");
  assert.equal(year(), undefined, "the year is not over yet");

  choose("y:2026");
  root.querySelector(".rc-card-open").click();
  assert.ok(document.querySelector(".rc[role=dialog]"));
  document.querySelector(".rc-close").click();

  store.state.sessions = [];
  screen.update();
  assert.equal(year(), undefined, "nothing to show without workouts");
  screen.destroy();
});
