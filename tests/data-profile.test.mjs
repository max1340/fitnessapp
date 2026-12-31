import "fake-indexeddb/auto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { JSDOM } from "jsdom";

const { window } = new JSDOM('<div id="sheets"></div><div id="toast"></div>', { url: "https://test.invalid", pretendToBeVisual: true });
for (const k of ["window","document","location","localStorage","Node","HTMLElement","requestAnimationFrame","AbortController","CustomEvent"])
  globalThis[k] = window[k];
window.matchMedia = () => ({ matches: false, addEventListener() {} });
globalThis.matchMedia = window.matchMedia;
const mock = readFileSync("tests/firebase.stub.js", "utf8");
registerHooks({ resolve(spec, ctx, next) {
  if (spec.endsWith("/auth.js") || spec.startsWith("https://www.gstatic.com/"))
    return { shortCircuit: true, url: "data:text/javascript," + encodeURIComponent(mock) };
  return next(spec, ctx);
}});

const store = await import("../js/store.js");
// Язык задан явно: по умолчанию он берётся из системы, а тексты ниже русские.
store.DEFAULT_SETTINGS.lang = "ru";
const db = await import("../js/db.js");
const metrics = await import("../js/metrics.js");
const backups = await import("../js/backups.js");
const settings = await import("../js/views/settings.js");
const progress = await import("../js/views/progress.js");

const PROFILE = "fitnessApp/users/tester1/meta/profile";
const tick = () => new Promise(r => setTimeout(r, 10));
const onLine = v => Object.defineProperty(navigator, "onLine", { value: v, configurable: true });
const toastText = () => document.getElementById("toast").textContent;
const clearSheets = () => { document.getElementById("sheets").innerHTML = ""; document.getElementById("toast").textContent = ""; };

/** Вход как после перезагрузки: имя из Auth, данные из локального кэша. */
async function reload(authName, profile) {
  localStorage.clear();
  const meta = profile ? { profile } : {};
  for (const [name, map] of Object.entries({ exercises: {}, programs: {}, sessions: {}, meta }))
    localStorage.setItem("fitness:tester1:cache:" + name, JSON.stringify(map));
  store.activateUserSession({ uid: "tester1", email: "a@test.invalid", displayName: authName });
  await store.init();
}

function rename(name) {
  clearSheets();
  settings.openSettings();
  document.querySelector(".stg-profile-card").click();
  const sheetEl = document.querySelector("#sheets > :last-child");
  sheetEl.querySelector("input.auth-input").value = name;
  sheetEl.querySelector(".btn.primary").click();
}

test("the name from meta/profile survives a reload and wins over a stale Auth name", async () => {
  await reload("Старое имя", { id: "profile", displayName: "Новое имя", createdAt: 5 });
  assert.equal(store.state.user.displayName, "Новое имя");
  await reload("Из Auth", null);
  assert.equal(store.state.user.displayName, "Из Auth");
  await reload("Из Auth", { id: "profile", displayName: "  " });
  assert.equal(store.state.user.displayName, "Из Auth");
});

test("renaming updates Auth and meta/profile, keeps other fields and re-renders", async () => {
  await reload("Old", { id: "profile", displayName: "Old", createdAt: 5 });
  onLine(true);
  let emitted = 0;
  const off = store.subscribe(() => emitted++);
  rename("  Анна  ");
  await tick();
  off();
  assert.equal(globalThis.authName, "Анна");
  assert.deepEqual(writes.filter(w => w[0] === PROFILE).at(-1)[1], { id: "profile", displayName: "Анна", createdAt: 5 });
  assert.equal(store.state.user.displayName, "Анна");
  assert.ok(emitted > 0);
  assert.equal(document.querySelector("#sheets .stg-profile-name").textContent, "Анна");
  assert.equal(JSON.parse(localStorage.getItem("fitness:tester1:cache:meta")).profile.displayName, "Анна");
});

for (const [title, setup] of [
  ["offline", () => onLine(false)],
  ["when Auth fails", () => { globalThis.failAuth = true; }]
]) {
  test("renaming " + title + " changes nothing and does not claim success", async () => {
    await reload("Old", { id: "profile", displayName: "Old", createdAt: 5 });
    onLine(true);
    const count = writes.length;
    setup();
    try {
      rename("Новое");
      await tick();
    } finally { onLine(true); globalThis.failAuth = false; }
    assert.equal(store.state.user.displayName, "Old");
    assert.equal(writes.length, count);
    assert.equal(db.pendingCount(), 0);
    assert.doesNotMatch(toastText(), /сохранено|saved/i);
    assert.ok(toastText());
    assert.ok(document.querySelector("#sheets input.auth-input"), "форма остаётся открытой");
  });
}

test("a failed database write is queued and reported as not yet synced", async () => {
  await reload("Old", { id: "profile", displayName: "Old", createdAt: 5 });
  onLine(true);
  globalThis.failWrite = true;
  try {
    rename("Позже");
    await tick();
  } finally { globalThis.failWrite = false; }
  assert.equal(toastText(), "Сохранено на устройстве"); // не «Имя сохранено»
  assert.equal(store.state.user.displayName, "Позже");
  assert.equal(db.pendingCount(), 1);
  await db.flushOfflineQueue();
});

const pullups = (startedAt, extra = {}) => ({
  id: "s" + startedAt, status: "done", programId: "p", startedAt, durationMin: 30, bodyweightKg: 80,
  entries: [{ exerciseId: "pull", exerciseName: "Подтягивания", unit: "kg", isBodyweight: true,
    sets: [{ weight: 0, reps: 10, done: true }] }], ...extra
});

test("per-exercise chart counts bodyweight like the records, in the records' unit", () => {
  store.activateUserSession({ uid: "tester1" });
  store.state.programs = [{ id: "p", name: "P", items: [] }, { id: "q", name: "Q", items: [] }];
  const later = pullups(3e11, { programId: "q" });
  later.entries[0].unit = "lb";
  store.state.sessions = [pullups(1e11), pullups(2e11), later];
  localStorage.setItem("fitness.progress.program", "p");
  const root = document.createElement("main");
  progress.mount(root);
  [...root.querySelectorAll("button.pg-one")].find(b => b.textContent.includes("По упражнению")).click();
  const charts = root.querySelectorAll(".prog-charts > div");
  assert.equal(charts.length, 3);
  const text = i => charts[i].innerHTML.replace(/\s/g, " ");
  const pr = metrics.personalRecords(store.state.sessions).get("pull");
  const lb = v => metrics.formatNum(metrics.fromKg(v, "lb"), 1);
  assert.equal(pr.unit, "lb");
  assert.ok(text(1).includes(`${lb(pr.e1rmKg)} lb`), "e1RM");
  assert.ok(text(2).includes(`${lb(800)} lb`), "volume");
});

test("a workout with no completed sets is never the baseline", () => {
  const entries = done => [{ exerciseId: "a", unit: "kg", sets: [{ weight: 50, reps: 8, done }] }];
  const mk = (id, startedAt, done) => ({ id, status: "done", programId: "p", startedAt, durationMin: 30, entries: entries(done) });
  const sessions = [mk("empty", 1, false), mk("one", 2, true), mk("two", 3, true)];
  const before = structuredClone(sessions);
  assert.equal(metrics.pickBaseline(sessions).id, "one");
  assert.equal(metrics.pickBaseline(sessions, "empty").id, "one");
  assert.equal(metrics.pickBaseline(sessions, "two").id, "two");
  assert.deepEqual(metrics.liSeries(sessions).map(p => [p.session.id, Math.round(p.li)]), [["one", 100], ["two", 100]]);
  assert.equal(metrics.liSeries(sessions, "empty").length, 2);
  assert.equal(metrics.pickBaseline([sessions[0]]), null);
  assert.deepEqual(metrics.liSeries([sessions[0]]), []);
  assert.deepEqual(sessions, before);
});

test("the baseline picker does not offer workouts with no completed sets", () => {
  store.activateUserSession({ uid: "tester1" });
  store.state.programs = [{ id: "p", name: "P", items: [] }];
  const empty = pullups(1e11);
  empty.entries[0].sets[0].done = false;
  store.state.sessions = [empty, pullups(2e11)];
  localStorage.setItem("fitness.progress.program", "p");
  const root = document.createElement("main");
  progress.mount(root);
  clearSheets();
  root.querySelector(".prog-li .training-link").click();
  assert.equal(document.querySelectorAll("#sheets .list-item").length, 2); // «Авто» и одна тренировка
});

const HOUR = 3600000;
const at = (day, hour) => new Date(2026, 4, day, hour).getTime();
const snapshot = (ids, extra = {}) => JSON.stringify({
  app: "fitness-tracker", version: 1, exercises: [{ id: "a" }], programs: [{ id: "p" }],
  sessions: ids.map(id => ({ id, status: "done", entries: [{ sets: [{ done: true }, { done: true }] }] })), ...extra
});
const ids = n => Array.from({ length: n }, (_, i) => "w" + i);
const daily = async owner => (await backups.loadCopies(owner)).filter(r => r.kind === "daily");

test("the day's copy follows the latest good state", async () => {
  await backups.keepCopy("o1", "daily", snapshot(ids(20)), at(10, 8));
  await backups.keepCopy("o1", "daily", snapshot(ids(21)), at(10, 20));
  let rows = await daily("o1");
  assert.deepEqual(rows.map(r => [r.json, r.time]), [[snapshot(ids(21)), at(10, 20)]]);
  // одна удалённая пользователем тренировка не замораживает копию
  await backups.keepCopy("o1", "daily", snapshot(ids(20)), at(10, 21));
  assert.equal((await daily("o1"))[0].json, snapshot(ids(20)));
});

test("a sudden loss never replaces a good copy", async () => {
  const good = snapshot(ids(20));
  await backups.keepCopy("o2", "daily", good, at(10, 8));
  const emptied = JSON.parse(good);
  emptied.sessions.forEach(s => { s.entries = []; });
  for (const bad of [
    "", "not json", snapshot([]), snapshot(ids(10)), snapshot(ids(21).slice(5)),
    JSON.stringify(emptied), snapshot(ids(20), { programs: [] }), snapshot(ids(20), { exercises: [] })
  ]) await backups.keepCopy("o2", "daily", bad, at(10, 20));
  const rows = await daily("o2");
  assert.equal(rows.length, 1);
  assert.equal(rows[0].json, good);
  await backups.keepCopy("o3", "daily", snapshot(ids(2)), at(10, 8));
  await backups.keepCopy("o3", "daily", snapshot(ids(1)), at(10, 9));
  assert.equal((await daily("o3"))[0].json, snapshot(ids(2)));
});

test("days are the user's local days, old records stay readable, seven are kept", async () => {
  // запись старого формата: номер UTC-суток
  const oldTime = at(1, 12);
  await new Promise((resolve, reject) => {
    const req = indexedDB.open("fitness-recovery", 1);
    req.onsuccess = () => {
      const tx = req.result.transaction("copies", "readwrite");
      tx.objectStore("copies").put({ owner: "o4", key: "daily-" + Math.floor(oldTime / 86400000), kind: "daily", time: oldTime, json: snapshot(ids(3)) });
      tx.oncomplete = () => { req.result.close(); resolve(); };
      tx.onerror = reject;
    };
  });
  await backups.keepCopy("o4", "daily", snapshot(ids(4)), oldTime + HOUR);
  let rows = await daily("o4");
  assert.deepEqual(rows.map(r => r.json), [snapshot(ids(4))]);
  // полночь по местному времени разделяет дни, начало и конец одних суток — нет
  await backups.keepCopy("o4", "daily", snapshot(ids(5)), at(2, 0));
  await backups.keepCopy("o4", "daily", snapshot(ids(6)), at(2, 23));
  await backups.keepCopy("o4", "daily", snapshot(ids(7)), at(3, 0));
  rows = await daily("o4");
  assert.deepEqual(rows.map(r => r.json), [7, 6, 4].map(n => snapshot(ids(n))));
  for (let d = 4; d <= 12; d++) await backups.keepCopy("o4", "daily", snapshot(ids(8)), at(d, 12));
  assert.equal((await daily("o4")).length, 7);
});

test("finishing a workout in the evening reaches the day's copy", async () => {
  await reload("Old", null);
  await backups.forgetCopies("tester1");
  store.saveSession(pullups(Date.now() - HOUR));
  await tick();
  store.saveSession(pullups(Date.now()));
  await tick();
  const rows = await daily("tester1");
  assert.equal(rows.length, 1);
  assert.equal(JSON.parse(rows[0].json).sessions.length, 2);
});

const meals = n => Array.from({ length: n }, (_, i) => ({ id: "food-" + i, t: 1000 + i, title: "Обед " + i, items: [{ name: "Рис", grams: 200, kcal: 260, p: 5, f: 1, c: 56 }] }));

test("a copy with meals is not replaced by one that lost them, and deleting a few is fine", async () => {
  const good = snapshot(ids(5), { food: meals(10) });
  await backups.keepCopy("o5", "daily", snapshot(ids(5)), at(10, 7)); // копия прежней версии, без еды
  await backups.keepCopy("o5", "daily", good, at(10, 8));
  await backups.keepCopy("o5", "daily", snapshot(ids(5)), at(10, 9));
  await backups.keepCopy("o5", "daily", snapshot(ids(5), { food: meals(4) }), at(10, 10));
  assert.equal((await daily("o5"))[0].json, good);
  const fewer = snapshot(ids(5), { food: meals(8) });
  await backups.keepCopy("o5", "daily", fewer, at(10, 11));
  assert.equal((await daily("o5"))[0].json, fewer);
  // Одна запись за день, и её удалили: копия тренировок из-за этого не застывает.
  await backups.keepCopy("o6", "daily", snapshot(ids(5), { food: meals(1) }), at(10, 8));
  await backups.keepCopy("o6", "daily", snapshot(ids(6)), at(10, 9));
  assert.equal((await daily("o6"))[0].json, snapshot(ids(6)));
  // Человек только записывает еду.
  await backups.keepCopy("o7", "daily", snapshot([], { food: meals(5) }), at(10, 8));
  await backups.keepCopy("o7", "daily", snapshot([], { food: meals(6) }), at(10, 9));
  assert.equal(JSON.parse((await daily("o7"))[0].json).food.length, 6);
});

test("meals and the daily goal are in the backup and come back without touching newer ones", async () => {
  const goals = { id: "foodGoals", kcal: 2200, p: 120, f: 0, c: 0, aim: "lose", at: 5, sex: "m", height: 178, born: 1998, day: "sit", factor: 1.4 }, META = "fitnessApp/users/tester1/meta/";
  await reload("Old", null);
  await backups.forgetCopies("tester1");
  localStorage.setItem("fitness:tester1:cache:meta", JSON.stringify(Object.fromEntries([...meals(30), goals, { id: "init", catalogVersion: 99 }, { id: "food-broken" }].map(d => [d.id, d]))));
  store.activateUserSession({ uid: "tester1", email: "a@test.invalid", displayName: "Old" });
  assert.deepEqual(store.state.food, []);
  await store.init();
  await tick();
  const json = store.exportData();
  assert.deepEqual(JSON.parse(json).food, [...meals(30), goals], "nothing else from meta");
  assert.equal(JSON.parse((await daily("tester1"))[0].json).food.length, 31, "the daily copy is made even without workouts");

  // Новый телефон и пустой аккаунт: возвращается всё. Повторное восстановление ничего не добавляет.
  onLine(true);
  await reload("Old", null);
  globalThis.remote = new Map();
  assert.equal(await store.importData(json), 31);
  assert.equal(remote.get(META + "food-7").title, "Обед 7");
  assert.deepEqual(remote.get(META + "food-7").items, meals(8)[7].items);
  assert.deepEqual(remote.get(META + "foodGoals"), goals);
  assert.equal(store.state.food.length, 31);
  assert.equal(await store.importData(json), 0);

  // Цель, заданная позже на другом устройстве, важнее той, что в копии.
  await reload("Old", null);
  globalThis.remote = new Map([[META + "foodGoals", { id: "foodGoals", kcal: 1900 }]]);
  assert.equal(await store.importData(json), 30);
  assert.equal(remote.get(META + "foodGoals").kcal, 1900);

  // Чужие документы под видом еды не проходят, и ничего не записывается.
  const count = writes.length;
  for (const food of [[{ id: "settings", t: 1 }], [{ id: "food-a/b", t: 1 }], [{ id: "food-1" }], [meals(1)[0], meals(1)[0]], [null], "еда"])
    await assert.rejects(store.importData(JSON.stringify({ app: "fitness-tracker", food })), JSON.stringify(food));
  assert.equal(writes.length, count);
  delete globalThis.remote;
});

test("settings show the real version and no unverified freshness claim", () => {
  assert.equal(store.APP_VERSION, "1.2.1");
  clearSheets();
  settings.openSettings();
  assert.equal(document.querySelector("#sheets .stg-version-badge").textContent, "1.2.1");
});
