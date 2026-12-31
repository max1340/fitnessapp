// npm run test:browser uses an installed Chrome. No server or live Firebase calls.
const assert = require("node:assert/strict");
const { chromium } = require("playwright-core");

async function run() {
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    const page = await browser.newPage({
      hasTouch: true, isMobile: true, viewport: {width:390,height:844},
      locale: "ru-RU", serviceWorkers: "block"
    });
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.route("**/*", route => {
      const {hostname,pathname} = new URL(route.request().url());
      if (hostname === "www.gstatic.com" || pathname === "/js/auth.js")
        return route.fulfill({path:"tests/firebase.stub.js",contentType:"text/javascript",headers:{"Access-Control-Allow-Origin":"*"}});
      if (hostname !== "fitness.invalid") return route.abort();
      if (pathname === "/") return route.fulfill({contentType:"text/html",body:`
        <!doctype html><html lang="ru"><meta charset="utf-8">
        <meta name="viewport" content="width=device-width,initial-scale=1">
        <link rel="stylesheet" href="/styles.css"><link rel="stylesheet" href="/share.css">
        <main></main><div id="toast" hidden></div><div id="sheets"></div>
        <script type="module">
          import {activateUserSession,state} from "/js/store.js";
          import {mount,buildEntry} from "/js/views/workout.js";
          activateUserSession({uid:"tester1"});
          const ex={id:"custom",name:"Жим штанги",unit:"kg",defaultSets:3};
          state.exercises=[ex];
          state.sessions=[{id:"demo",startedAt:Date.now(),status:"active",programName:"Demo",
            entries:[{...buildEntry(ex,null,0),extra:true}]}];
          mount(document.querySelector("main"));
        </script></html>`});
      if (/^\/(js\/(views\/)?\w+\.js|firebase-config\.js|styles\.css|share\.css)$/.test(pathname))
        return route.fulfill({path:pathname.slice(1)});
      return route.abort();
    });
    await page.goto("https://fitness.invalid/");
    const step = page.locator(".set-main .step");
    const input = page.locator(".set-main input");
    await step.first().waitFor({timeout:5000});
    const value = async i => Number((await input.nth(i).inputValue()).replace(",","."));
    await step.nth(1).tap();
    await step.nth(3).tap();
    await page.waitForTimeout(1250);
    assert.equal(await value(0),2.5);
    assert.equal(await value(1),1);
    await step.nth(0).tap();
    await step.nth(2).tap();
    await page.waitForTimeout(750);
    assert.equal(await value(0),0);
    assert.equal(await value(1),0);
    const cdp = await page.context().newCDPSession(page);
    for (const i of [0,1]) {
      const box = await step.nth(2*i+1).boundingBox();
      await cdp.send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[{x:box.x+box.width/2,y:box.y+box.height/2}]});
      await page.waitForTimeout(950);
      await cdp.send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});
      const held = await value(i);
      assert.ok(held > (i ? 1 : 2.5));
      await page.waitForTimeout(750);
      assert.equal(await value(i),held);
    }
    await input.first().fill("");
    await input.first().pressSequentially("62,5",{delay:60});
    assert.equal(await value(0),62.5);
    await page.waitForTimeout(500);
    assert.equal(await page.evaluate(()=>writes.at(-1)[1].entries[0].sets[0].weight),62.5);
    assert.deepEqual(errors,[]);
    console.log("Chrome: touch tap, hold, release, decimal input and autosave passed");
    await checkWorkoutSharing(page);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
}

async function checkWorkoutSharing(page) {
  const results = await page.evaluate(async () => {
    const { state } = await import("/js/store.js");
    const { openSessionShare } = await import("/js/views/workout.js");
    const { renderShareCards } = await import("/js/views/workoutShare.js");
    const { sessionStats } = await import("/js/metrics.js");
    const { setLang } = await import("/js/i18n.js");
    setLang("ru");
    const muscles = ["Грудь", "Грудь", "Плечи", "Плечи", "Трицепс", "Трицепс", "Спина"];
    const session = (n, singleGroup = false) => ({
      id: "share", programName: "Верх тела", startedAt: Date.now(), durationMin: 64, status: "done",
      entries: Array.from({ length: n }, (_, i) => ({
        exerciseId: "lift" + i, exerciseName: "Упр-" + String(i).padStart(2, "0") + (i === 3 ? " длинное название упражнения с переносом" : ""),
        muscleGroup: singleGroup ? "Спина" : muscles[i % muscles.length], unit: "kg",
        sets: [{ done: true, reps: 4, weight: 80, isWarmup: true }, { done: false, reps: 5, weight: 90 },
          { done: true, reps: 6, weight: 57.5 }, { done: true, reps: 10, weight: 57.5 }]
      }))
    });
    const checks = [];
    for (const [ratio, height] of [["9:16", 1920], ["4:5", 1350], ["1:1", 1080], ["auto", null]]) {
      for (const n of [7, 20]) {
        const s = session(n, n === 20);
        const cards = renderShareCards(s, { stats: sessionStats(s) }, "light", ratio);
        const labels = cards.map(c => c.getAttribute("aria-label")).join(" ");
        const names = labels.match(/Упр-\d+/g) || [];
        checks.push({ ratio, n, pages: cards.length, exactSize: cards.every(c => c.width === 1080 && (!height || c.height === height)),
          complete: names.length === n && new Set(names).size === n, best: labels.includes("Сеты 2, 57,5 кг × 10") });
        for (const c of cards) c.width = c.height = 0;
      }
    }
    setLang("en");
    const bw = session(1);
    bw.bodyweightKg = 75;
    Object.assign(bw.entries[0], { isBodyweight: true, unit: "lb", muscleGroup: "Спина" });
    const [en] = renderShareCards(bw, { stats: sessionStats(bw) }, "dark", "auto");
    const english = en.getAttribute("aria-label");
    setLang("ru");
    state.settings.vibration = false;
    document.documentElement.dataset.theme = "light";
    Object.defineProperties(navigator, {
      canShare: { value: ({ files }) => files.length > 0 },
      share: { value: async ({ files }) => { window.sent = files.map(f => [f.name, f.type, f.size]); } }
    });
    openSessionShare(session(20));
    return { checks, english };
  });
  for (const check of results.checks) {
    const details = JSON.stringify(check);
    assert.ok(check.exactSize && check.complete && check.best, details);
    assert.equal(check.pages === 1, check.n === 7 || check.ratio === "auto", details);
  }
  assert.match(results.english, /Back.*165\.3\+57\.5 lb × 10/);
  const cards = page.locator(".share-canvas");
  const count = await cards.count();
  assert.ok(count >= 2);
  await page.getByRole("button", { name: "Поделиться всеми" }).click();
  await page.waitForFunction(() => window.sent?.length > 0);
  const sent = await page.evaluate(() => window.sent);
  assert.equal(sent.length, count);
  assert.equal(new Set(sent.map(([name]) => name)).size, count);
  assert.ok(sent.every(([, type, size]) => type === "image/jpeg" && size > 1000));
  await page.getByRole("button", { name: "Авто" }).click();
  assert.equal(await cards.count(), 1);
  assert.equal(await page.evaluate(() => localStorage.getItem("fitness.shareRatio")), "auto");
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Сохранить" }).click()]);
  assert.match(download.suggestedFilename(), /-auto\.jpg$/);
  assert.equal(await download.failure(), null);
  console.log("Chrome: workout card formats, all exercises, best sets, sharing and JPEG download passed");
}
run().catch(e=>{ console.error(e); process.exitCode=1; });
