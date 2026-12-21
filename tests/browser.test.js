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
        <link rel="stylesheet" href="/styles.css">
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
      if (/^\/(js\/(views\/)?\w+\.js|firebase-config\.js|styles\.css)$/.test(pathname))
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
  } finally {
    await browser.close();
  }
}
run().catch(e=>{ console.error(e); process.exitCode=1; });
