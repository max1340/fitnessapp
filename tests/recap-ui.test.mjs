// Открытие, листание и закрытие «Итогов года», карточка на главной, карта мышц.
import "fake-indexeddb/auto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { JSDOM } from "jsdom";

const { window } = new JSDOM('<div id="app"><button id="opener">x</button></div><div id="sheets"></div><div id="toast"></div>', { url: "https://test.invalid", pretendToBeVisual: true });
for (const k of ["window", "document", "location", "localStorage", "Node", "HTMLElement", "requestAnimationFrame", "AbortController", "CustomEvent"])
  globalThis[k] = window[k];
window.matchMedia = () => ({ matches: false, addEventListener() {} });
globalThis.matchMedia = window.matchMedia;
window.HTMLCanvasElement.prototype.getContext = () => null;
const mock = readFileSync("tests/firebase.stub.js", "utf8");
registerHooks({ resolve(spec, ctx, next) {
  if (spec.endsWith("/auth.js") || spec.startsWith("https://www.gstatic.com/"))
    return { shortCircuit: true, url: "data:text/javascript," + encodeURIComponent(mock) };
  return next(spec, ctx);
} });

const { state } = await import("../js/store.js");
const { setLang } = await import("../js/i18n.js");
const { mapMuscleToZones } = await import("../js/bodyMap.js");
const view = await import("../js/views/recap.js");

const at = (m, d) => new Date(2026, m - 1, d, 19).getTime();
const sessions = Array.from({ length: 12 }, (_, i) => ({
  id: "s" + i, status: "done", startedAt: at(1 + i, 5), durationMin: 60, bodyweightKg: 80,
  entries: [{ exerciseId: "a", exerciseName: "<img src=x> Моё", unit: "kg", sets: [{ weight: 50 + i * 2.5, reps: 8, done: true }] }]
}));
state.user = { uid: "u1", email: "secret@example.org", displayName: "secret@example.org" };
state.exercises = [{ id: "a", name: "Моё", muscleGroup: "Грудь" }];
state.sessions = sessions;
setLang("ru");

const $ = sel => document.querySelector(sel);
const key = (k, extra = {}) => window.dispatchEvent(new window.KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...extra }));
const click = label => [...document.querySelectorAll(".rc button")].find(b => b.textContent === label || b.getAttribute("aria-label") === label).click();

test("карта мышц: все стандартные группы", () => {
  const cases = {
    "Спина|Back": "back,traps", "Грудь|Chest": "chest", "Ноги|Legs": "quads,hamstrings,glutes", "Бицепс|Biceps": "biceps",
    "Трицепс|Triceps": "triceps", "Трицепс (Lateral)|Triceps (Lateral)": "triceps", "Трицепс (Long)|Triceps (Long)": "triceps",
    "Дельты|Shoulders": "delts_front,rear_delts", "Средняя дельта|Side Delts": "delts_front,rear_delts", "Задняя дельта|Rear Delts": "rear_delts",
    "Пресс|Abs": "abs", "Предплечья|Forearms": "forearms_f,forearms_b", "Икры|Calves": "calves_f,calves_b", "Ягодицы|Glutes": "glutes",
    "Трапеции|Traps": "traps", "Квадрицепс|Quads": "quads", "Бицепс бедра|Hamstrings": "hamstrings", "Другое|Other": "", "Без группы|Uncategorized": "",
    "Широчайшие|Lats": "back,traps", "Lat|Latissimus": "back,traps", "Боковая дельта|Lateral Delts": "delts_front,rear_delts", "Кор|Мышцы кора|Core": "abs", "Стабилизаторы корпуса": ""
  };
  for (const [names, zones] of Object.entries(cases))
    for (const n of names.split("|")) assert.equal(mapMuscleToZones(n).join(), zones, n);
});

test("открытие, листание всех экранов, закрытие и возврат фокуса", () => {
  $("#opener").focus();
  view.openRecap(2026);
  const root = $(".rc");
  assert.equal(root.getAttribute("role"), "dialog");
  assert.equal(document.activeElement, root);
  assert.ok($("#app").hasAttribute("inert"));

  const seen = [root.dataset.screen];
  for (let i = 0; i < 12; i++) {
    key("ArrowRight");
    if (seen.at(-1) !== root.dataset.screen) seen.push(root.dataset.screen);
    assert.ok($(".rc-sr").textContent.length > 10);
  }
  assert.deepEqual(seen, ["months", "time", "weight", "main", "growth", "muscles", "clock", "streak", "share"].filter(id => id !== "streak"));
  assert.equal(root.querySelector("img"), null, "имя упражнения — только текст");
  assert.ok(!root.textContent.includes("secret@"));

  key("ArrowLeft");
  assert.equal(root.dataset.screen, "clock");
  click("Далее");
  assert.equal(root.dataset.screen, "share");
  click("Назад");
  assert.equal(root.dataset.screen, "clock");

  for (let i = 0; i < 4; i++) { key("Tab"); assert.ok(root.contains(document.activeElement)); }

  key("Escape");
  assert.equal($(".rc"), null);
  assert.ok(!$("#app").hasAttribute("inert"));
  assert.equal(document.activeElement, $("#opener"));
});

test("тап и смахивание листают, кнопка закрытия и «Готово» закрывают", () => {
  view.openRecap(2026);
  const root = $(".rc"), stage = $(".rc-stage");
  root.getBoundingClientRect = () => ({ left: 0, width: 390 });
  const gesture = (x0, x1) => {
    stage.dispatchEvent(new window.MouseEvent("pointerdown", { bubbles: true, clientX: x0 }));
    stage.dispatchEvent(new window.MouseEvent("pointerup", { bubbles: true, clientX: x1 }));
  };
  gesture(300, 300);
  assert.equal(root.dataset.screen, "time");
  gesture(40, 40);
  assert.equal(root.dataset.screen, "months");
  gesture(300, 100);
  assert.equal(root.dataset.screen, "time");
  gesture(100, 300);
  assert.equal(root.dataset.screen, "months");
  click("Закрыть");
  assert.equal($(".rc"), null);

  view.openRecap(2026);
  while ($(".rc").dataset.screen !== "share") click("Далее");
  click("Готово");
  assert.equal($(".rc"), null);
});

test("карточка: только в сезон, скрытие запоминается по пользователю и году", () => {
  assert.equal(view.homeRecapCard(new Date(2026, 10, 1)), null);
  const card = view.homeRecapCard(new Date(2026, 11, 20));
  assert.match(card.textContent, /Итоги 2026 года/);
  card.querySelector(".rc-card-dismiss").click();
  assert.equal(localStorage.getItem("fitness.recap.dismissed.u1.2026"), "1");
  assert.equal(view.homeRecapCard(new Date(2027, 0, 10)), null);
  state.user = { uid: "u2" };
  assert.ok(view.homeRecapCard(new Date(2027, 0, 10)));
  assert.ok(view.recapCard(2026));
  assert.equal(view.recapCard(2025), null);
  assert.deepEqual(view.availableRecapYears(state), [2026]);
});

test("английский язык", () => {
  setLang("en");
  view.openRecap(2026);
  assert.match($(".rc-title").textContent, /Your 2026/);
  key("Escape");
  setLang("ru");
});
