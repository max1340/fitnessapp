// Active workout in installed Chrome: typing reps, the exercise list, moving between sections.
import { test } from "node:test";
import assert from "node:assert/strict";
import { app, sheets, settle, activeName, workout } from "./shell.harness.js";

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
    await page.locator(".training-item .training-line").nth(1).click();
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

/** Program of the given exercises, already started. */
async function startedWith(t, ids, sets = 3) {
  const open = await app(t);
  const first = await open();
  await first.evaluate(items => localStorage.setItem("test:items", items), JSON.stringify(ids.map(exerciseId => ({ exerciseId, sets }))));
  await first.close();
  const page = await open();
  await page.locator(".home-orb-btn").click();
  await page.locator(".live-title").waitFor();
  await page.waitForTimeout(750); // the entrance animation
  return page;
}
const queue = page => page.locator(".training-item").evaluateAll(items => items.map(el =>
  (el.querySelector("[aria-current]") ? "*" : "") + ["number", "count"].map(c => el.querySelector(".training-" + c).textContent.trim()).join(" ")));
const names = page => page.locator(".training-name").evaluateAll(els => els.map(el => el.firstChild.textContent));
const reps = (page, row) => page.locator(".live-entry .set").nth(row).locator(".reps-value");
const plus = (page, row) => page.locator(".live-entry .set").nth(row).locator(".step").nth(3);
const editable = page => page.evaluate(() => document.activeElement.matches("input, textarea, [contenteditable]"));
const openRow = async (page, i) => { await page.locator(".training-line").nth(i).tap(); await settle(page); };
async function finishSets(page, n = 3) {
  for (let i = 0; i < n; i++) await page.locator(".live-entry .set:not(.done) .done-btn").first().tap();
  await page.waitForTimeout(500);
}

test("reps: a tap selects the set without a keyboard, typing is a separate button", async t => {
  const page = await startedWith(t, ["e0", "e1"]);
  await page.evaluate(() => {
    window.typed = 0;
    document.addEventListener("focusin", e => { if (e.target.matches("input")) window.typed++; });
  });
  const columns = () => page.locator(".live-entry .set").evaluateAll(rows => rows.map(row => [...row.querySelectorAll(".stepper")].map(el => Math.round(el.getBoundingClientRect().x))));
  const before = await columns();
  await reps(page, 1).tap();
  assert.equal(await page.locator(".set").nth(1).evaluate(el => el.classList.contains("is-current")), true);
  await reps(page, 1).tap(); // the selected set as well
  await plus(page, 1).tap();
  await plus(page, 1).tap();
  assert.equal(await reps(page, 1).textContent(), "10");
  assert.ok(await page.locator(".live-history strong").textContent(), "the previous values stay above the sets");
  assert.equal(await page.locator(".hint-chip").count(), 0, "and are not repeated in the changed set");
  assert.equal(await page.locator(".set.done").count(), 0);
  assert.equal(await page.locator(".set").nth(1).evaluate(el => el.classList.contains("is-current")), true);
  await page.locator(".set.is-current .done-btn").tap();
  await reps(page, 1).tap(); // and a completed one
  assert.equal(await page.evaluate(() => window.typed), 0, "no field was focused, even for a moment");
  assert.deepEqual(await columns(), before);

  const type = page.locator(".set.is-current .reps-manual");
  await type.tap();
  assert.equal(await editable(page), true);
  assert.equal(await page.evaluate(() => { const el = document.activeElement; return el.inputMode + el.selectionStart + el.selectionEnd; }), "numeric02");
  assert.deepEqual(await columns(), before);
  await page.waitForTimeout(50);
  await page.keyboard.type("12");
  await page.keyboard.press("Enter");
  assert.equal(await editable(page), false);
  assert.equal(await reps(page, 1).textContent(), "12");
  assert.equal(await page.locator(".set.done").count(), 1, "Enter confirms the number and completes nothing");
  await type.tap();
  await page.waitForTimeout(50);
  await page.keyboard.type("15");
  await type.tap(); // the same button reads «Готово»
  assert.equal(await editable(page), false);
  assert.equal(await reps(page, 1).textContent(), "15");
  await page.waitForTimeout(450);
  const saved = await page.evaluate(() => import("/js/store.js").then(s => s.activeSession().entries[0].sets.map(x => [x.reps, x.done])));
  assert.deepEqual(saved, [[8, false], [15, true], [8, false]]);
});

test("reps: an empty set shows what to fill in and keeps the keyboard closed", async t => {
  const page = await startedWith(t, ["e0"]);
  await page.locator(".set.is-current .reps-manual").tap();
  await page.keyboard.press("Backspace");
  await page.locator(".live-title").evaluate(() => document.activeElement.blur());
  await page.locator(".set.is-current .done-btn").tap();
  assert.equal(await editable(page), false);
  assert.equal(await page.locator(".set.done").count(), 0);
  assert.equal(await page.locator(".reps-value.is-missing[aria-invalid=true]").count(), 1);
  assert.equal(await page.locator("#toast").innerText(), "Укажите повторы");
  await plus(page, 0).tap();
  assert.equal(await reps(page, 0).textContent(), "1");
  assert.equal(await page.locator(".is-missing").count(), 0);
  await page.locator(".set").nth(0).locator("input").first().tap(); // weight keeps typing at once
  assert.equal(await page.evaluate(() => document.activeElement.inputMode), "decimal");
});

test("reps: a physical keyboard changes and types the value", async t => {
  const page = await startedWith(t, ["e0"]);
  await page.locator(".set").nth(0).locator(".step").nth(2).focus();
  await page.keyboard.press("Tab");
  await page.keyboard.press("ArrowUp");
  assert.equal(await reps(page, 0).textContent(), "9");
  await page.keyboard.type("20");
  await page.keyboard.press("Enter");
  assert.equal(await reps(page, 0).textContent(), "20");
  assert.equal(await page.locator(".set.done").count(), 0);
  assert.equal(await page.evaluate(() => document.activeElement.className), "reps-value");
});

test("exercise list: seven rows keep their places while the mark moves", async t => {
  const page = await startedWith(t, ["e0", "e1", "e2", "e3", "e4", "e5", "e6"]);
  const order = await names(page);
  assert.equal(await page.locator(".training-heading").innerText(), "Упражнения");
  assert.deepEqual(await queue(page), ["*1 0 / 3", "2 0 / 3", "3 0 / 3", "4 0 / 3", "5 0 / 3", "6 0 / 3", "7 0 / 3"]);
  await page.locator(".training-item").evaluateAll(els => els.forEach((el, i) => { el.dataset.first = i; }));
  await plus(page, 0).tap();
  await plus(page, 0).tap();
  await finishSets(page, 1);
  assert.equal((await queue(page))[0], "*1 1 / 3");
  await finishSets(page, 2);
  assert.deepEqual((await queue(page)).slice(0, 3), ["1 3 / 3", "*2 0 / 3", "3 0 / 3"]);
  assert.deepEqual(await names(page), order);
  assert.deepEqual(await page.locator(".training-item").evaluateAll(els => els.map(el => el.dataset.first).join("")), "0123456", "the same rows, not repainted ones");

  await page.evaluate(() => { document.querySelector("#timer-bar button:last-child")?.click(); });
  await openRow(page, 0);
  assert.equal((await queue(page))[0], "*1 3 / 3", "opening resets nothing");
  assert.equal(await page.locator("#timer-bar").isVisible(), false, "and starts no rest");
  await page.waitForTimeout(500);
  assert.equal(await page.locator(".live-title").textContent(), order[0], "and does not jump back");
  await reps(page, 0).tap();
  await page.locator(".set.is-current .reps-manual").tap();
  await page.waitForTimeout(50);
  await page.keyboard.type("12");
  await openRow(page, 1); // straight from the open field
  await openRow(page, 0);
  assert.equal(await reps(page, 0).textContent(), "12");
  for (const route of ["history", "workout"]) {
    await page.locator(`#nav a[data-route="${route}"]`).click();
    await page.locator(`#nav a.active[data-route="${route}"]`).waitFor();
  }
  assert.equal(await page.locator(".live-title").textContent(), order[0]);
  assert.equal(await reps(page, 0).textContent(), "12");
  await page.locator(".set.done .done-btn").first().tap();
  assert.equal((await queue(page))[0], "*1 2 / 3", "the mark can be taken back");
});

test("exercise list: twenty exercises, the finished workout keeps the list", async t => {
  const page = await startedWith(t, Array.from({ length: 20 }, (_, i) => "e" + i), 1);
  assert.equal((await queue(page)).length, 20);
  await openRow(page, 19);
  assert.equal((await queue(page))[19], "*20 0 / 1");
  await finishSets(page, 1);
  assert.equal((await queue(page))[0], "*1 0 / 1", "the search for an unfinished exercise wraps around");
  await page.evaluate(async () => {
    for (let i = 0; i < 19; i++) {
      document.querySelector(".live-entry .set:not(.done) .done-btn").click();
      await new Promise(r => setTimeout(r, 340));
    }
  });
  assert.deepEqual(await queue(page), Array.from({ length: 20 }, (_, i) => (i === 18 ? "*" : "") + (i + 1) + " 1 / 1"), "nothing left: the last choice stays");
  assert.ok(await activeName(page), "finishing stays a separate action");
  await openRow(page, 0);
  assert.equal((await queue(page))[0], "*1 1 / 1");
  assert.equal(await page.evaluate(() => scrollY), 0);
});

test("exercise list: the mark follows the entry through repeats, sorting, skipping and a reload", async t => {
  const page = await startedWith(t, ["e0", "e1", "e0"]);
  await openRow(page, 2);
  await finishSets(page, 1);
  assert.deepEqual(await queue(page), ["1 0 / 3", "2 0 / 3", "*3 1 / 3"]);
  const from = await page.locator(".training-item .drag-handle").nth(2).boundingBox();
  const to = await page.locator(".training-item").nth(0).boundingBox();
  await page.mouse.move(from.x + 10, from.y + 10);
  await page.mouse.down();
  await page.mouse.move(from.x + 10, to.y + 4, { steps: 8 });
  await page.mouse.up();
  assert.deepEqual(await queue(page), ["*1 1 / 3", "2 0 / 3", "3 0 / 3"]);
  await openRow(page, 1);
  await page.locator(".live-more").click();
  await page.getByRole("button", { name: "Переместить ниже" }).click();
  assert.deepEqual(await queue(page), ["1 1 / 3", "2 0 / 3", "*3 0 / 3"]);
  await page.waitForTimeout(450);
  await page.locator(".live-more").click();
  await page.getByRole("button", { name: "Пропустить упражнение" }).click();
  assert.deepEqual(await queue(page), ["*1 1 / 3", "2 0 / 3", "3 Вернуть"]);
  await openRow(page, 1);
  assert.equal((await queue(page))[1], "*2 0 / 3");
  await openRow(page, 2);
  assert.deepEqual(await queue(page), ["1 1 / 3", "2 0 / 3", "*3 0 / 3"]);
  await openRow(page, 1);
  await page.waitForTimeout(450);
  await page.reload(); // the way back from the Food page as well
  await page.locator(".live-title").waitFor();
  assert.deepEqual(await queue(page), ["1 1 / 3", "*2 0 / 3", "3 0 / 3"]);
});
