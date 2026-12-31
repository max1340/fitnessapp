// Shared by shell.test.mjs and live-workout.test.mjs: the app in installed Chrome, a local server, a Firebase stub.
import http from "node:http";
import { readFileSync } from "node:fs";
import { before, after } from "node:test";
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
  const items = localStorage.getItem("test:items");
  if (items) seed.programs.p1.items = JSON.parse(items);
  const timer = setTimeout(() => cb({ val: () => seed[name] || null }), Number(localStorage.getItem("test:delay") || 0));
  return () => clearTimeout(timer);
};
// test:auth — the sign-in server answers late: "same" person, "other" person or "none"
const person = uid => ({ uid, displayName: "A", email: "t@example.org" }), late = localStorage.getItem("test:auth");
const answer = late === "none" ? null : person(late === "other" ? "tester2" : "tester1");
if (late) auth.currentUser = null;
export const MIN_PASSWORD_LEN = 8, waitForInitialAuth = async () => answer;
export const onAuthChange = cb => {
  if (late) setTimeout(() => { auth.currentUser = answer; cb(answer); }, 2000);
  return () => {};
};
`;

/** What the server publishes; the update tests change it. */
export const published = { version: "v101", legacy: false, requests: [] };
let server, browser, url;

before(async () => {
  server = http.createServer((req, res) => {
    let path = new URL(req.url, "http://x").pathname;
    if (path === "/") path = "/index.html";
    published.requests.push(path);
    if (!/^\/(js\/(views\/)?|icons\/)?[\w.-]+\.(js|html|css|webmanifest|svg|png)$/.test(path)) { res.writeHead(404); return res.end(); }
    res.setHeader("Content-Type", TYPES[path.slice(path.lastIndexOf("."))]);
    res.setHeader("Cache-Control", "no-store");
    if (path === "/js/auth.js" || path === "/js/stub.js") return res.end(stub);
    let body;
    try { body = readFileSync("." + path); } catch { res.writeHead(404); return res.end(); }
    if (path === "/sw.js") {
      body = String(body).replace(/const CACHE_VERSION = "v\d+"/, `const CACHE_VERSION = "${published.version}"`).replace(/const CDN = \[[\s\S]*?\];/, "const CDN = [];");
      if (published.legacy) body += `\nself.addEventListener("install", () => self.skipWaiting());`;
    }
    if (path === "/js/db.js") body = String(body).replace(/https:\/\/www\.gstatic\.com\/[^"]+/g, "./stub.js");
    if (path === "/js/timer.js") body = String(body) + `\n// release ${published.version}`;
    res.end(body);
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  url = `http://127.0.0.1:${server.address().port}/`;
  browser = await chromium.launch({ channel: "chrome", headless: true });
});
after(async () => { await browser?.close(); server?.close(); });

export async function app(t, { sw = false, desktop = false } = {}) {
  Object.assign(published, { version: "v101", legacy: false, requests: [] });
  const context = await browser.newContext(desktop ? { viewport: { width: 1280, height: 800 }, locale: "ru-RU" } : {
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
    if (desktop) { await page.locator("#desktop-view-container > *").first().waitFor(); return page; }
    await page.locator("#nav a").first().waitFor();
    await page.locator("#splash").waitFor({ state: "detached" });
    return page;
  };
  t.after(() => assert.deepEqual(errors, []));
  return open;
}

export const sheets = page => page.locator(".sheet-wrap:not(.closing)");
export const settle = page => page.waitForTimeout(350);
export const activeName = page => page.evaluate(() => import("/js/store.js").then(s => s.activeSession()?.programName ?? null));
export async function workout(t) {
  const page = await (await app(t))();
  await page.locator(".home-orb-btn").click();
  await page.locator(".set .done-btn").first().waitFor();
  return page;
}
