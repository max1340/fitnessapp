const { chromium } = require("playwright-core");
const { readFileSync } = require("node:fs");
const assert = require("node:assert/strict");
const path = require("node:path");

async function review() {
  const browser = await chromium.launch({channel:"chrome",headless:true});
  try {
    const page = await browser.newPage({locale:"ru-RU",deviceScaleFactor:0.7,serviceWorkers:"block"});
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on("pageerror", e=>errors.push(e.message));
    page.on("console", m=>{ if(m.type()==="error" && !m.text().startsWith("Failed to load")) errors.push(m.text()); });
    const stub = readFileSync("tests/firebase.stub.js","utf8").replace("onValue = () => () => {}",
      "onValue = (path,cb) => {queueMicrotask(()=>cb({val:()=>path.includes('/admins/')?sessionStorage.owner==='1':window.seed[path.split('/').pop()]||{}}));return ()=>{};}") +
      "export const MIN_PASSWORD_LEN=8,waitForInitialAuth=async()=>window.guest?null:({uid:'tester1',displayName:'Алексей',email:'test@example.org'}),onAuthChange=()=>()=>{};";
    await page.route("**/*",route=>{
      const {hostname,pathname} = new URL(route.request().url());
      if(hostname==="www.gstatic.com" || pathname==="/js/auth.js")
        return route.fulfill({body:stub,contentType:"text/javascript",headers:{"Access-Control-Allow-Origin":"*"}});
      if(hostname==="fitness.invalid" && pathname==="/") return route.fulfill({path:"index.html"});
      if(hostname==="fitness.invalid" && pathname==="/") return route.fulfill({contentType:"text/html",body:"<title>panel</title>"}); // сама страница проверяется в food.browser.cjs
      if(hostname==="fitness.invalid" && /^\/(js\/(views\/)?\w+\.js|firebase-config\.js|styles\.css|share\.css|desktop\.(html|css)|icons\/icon.svg)$/.test(pathname))
        return route.fulfill({path:pathname.slice(1)});
      return route.abort();
    });
    await page.addInitScript(()=>{
      window.guest=sessionStorage.getItem("guest");
      const exercises = Object.fromEntries(["Жим штанги лёжа на наклонной скамье","Сгибание рук с гантелями","Тяга верхнего блока к груди широким хватом","Приседания со штангой"].map((name,i)=>["ex"+i,{name,id:"ex"+i,unit:"kg",muscleGroup:["Грудь","Бицепс","Спина","Ноги"][i]}]));
      const items = Object.values(exercises).map(ex=>({exerciseId:ex.id,name:ex.name,sets:3,targetReps:"8–12",restSec:120}));
      const program = {id:"p1",name:"Грудь, спина и бицепс",items};
      const entries = items.map(it=>({...it,exerciseName:it.name,sets:[{done:true,reps:10,weight:70}],unit:"kg"}));
      const sessions = Object.fromEntries(Array.from({length:8},(_,i)=>["s"+i,{id:"s"+i,programId:"p1",programName:program.name,entries,startedAt:Date.now()-i*86400000,durationMin:60,status:"done",...(i%2?{}:{watch:{kcal:412+i,hr:120,max:150}})}]));
      window.seed={programs:{p1:program},sessions,exercises,meta:{settings:{id:"settings",lang:"ru",theme:"light"}}};
      window.remote = new Map(Object.values(window.seed.sessions).map(s=>["fitnessApp/users/tester1/sessions/"+s.id,s]));
    });
    await page.goto("https://fitness.invalid/desktop.html#/programs");
    for (const width of [960,1280,1536]) {
      await page.setViewportSize({width,height:800});
      for (const id of ["programs","exercises","progress","history","settings"]) {
        await page.locator('[data-v="'+id+'"]').click();
        await page.locator("#v-"+id).waitFor({timeout:3000});
        const overflow=await page.evaluate(()=>Array.from(document.querySelectorAll(".main,.main *"))
          .filter(el=>el.clientWidth>0 && el.scrollWidth>el.clientWidth+3 && !["hidden","auto"].includes(getComputedStyle(el).overflowX))
          .map(el=>[el.className?.baseVal||el.className,el.scrollWidth-el.clientWidth]).slice(0,6));
        assert.deepEqual(overflow,[],width+" "+id+" overflow "+JSON.stringify(overflow));
        assert.ok(await page.locator(".main").evaluate(el=>el.scrollWidth<=el.clientWidth+1),id);
        if (id==="programs") {
          await page.locator(".exHead").first().click();
          assert.ok(await page.locator(".exRow.open").first().evaluate(el=>el.scrollWidth<=el.clientWidth+1));
          await page.locator(".exHead").first().click();
        }
        if(process.env.DESKTOP_SHOTS && width!==1536)
          await page.screenshot({path:path.join(process.env.DESKTOP_SHOTS,id+width+".png")});
      }
    }
    const nav = id => page.locator('[data-v="'+id+'"]').click();
    await nav("programs");
    const handles = page.locator(".exHeading .drag");
    const names = page.locator(".exName b");
    await handles.first().waitFor();
    const original = await names.allTextContents();
    await handles.first().press("ArrowDown");
    assert.equal(await names.nth(1).textContent(), original[0]);
    await handles.nth(1).dragTo(handles.nth(3));
    assert.equal(await names.last().textContent(), original[0]);
    page.once("dialog", d => d.dismiss());
    await page.locator(".topbar .btnP").click();
    assert.equal(await names.last().textContent(), original[0]);
    page.once("dialog", d => d.dismiss());
    await nav("history");
    await page.waitForURL("**desktop.html#/programs");
    assert.equal(await names.last().textContent(), original[0]);
    await page.locator(".edFoot .btnP").click();
    await page.locator(".topbar .btnP").click();
    await page.locator(".edFoot .btnP").click();
    await nav("history");
    await nav("programs");
    assert.equal(await page.locator(".pCard.sel b").textContent(),"Новая программа");
    await page.locator(".pCard").filter({hasText:"Грудь"}).first().click();
    assert.equal(await names.last().textContent(), original[0]);
    await handles.last().press("ArrowUp");
    page.once("dialog", d => d.accept());
    await nav("settings");
    await page.locator('#sec-appearance .seg button').nth(2).click();
    assert.equal(await page.locator("html").getAttribute("data-theme"),"dark");
    const selected = page.locator("#sec-appearance .seg button.on").first();
    assert.ok(await selected.evaluate(el=>getComputedStyle(el).color!==getComputedStyle(el).backgroundColor));
    await page.locator('[data-v="history"]').click();
    await page.locator(".hRow").first().waitFor();
    assert.equal(await page.locator(".hRow").count(),8);
    await page.locator(".detail-heading .btnGhost").click();
    const card = page.locator(".share-canvas").first();
    assert.match(await card.getAttribute("aria-label"), /Грудь.*Бицепс.*Спина.*Ноги/);
    assert.ok(await card.evaluate(c => c.clientWidth <= c.parentElement.clientWidth));
    await page.keyboard.press("Escape");
    await page.locator(".share-editor").waitFor({state:"detached"});
    await page.locator(".icBtn.danger").click();
    await page.locator(".sheet .btn.primary").click();
    await page.waitForFunction(()=>document.querySelectorAll(".hRow").length===7);
    await page.locator('[data-v="settings"]').click();
    await page.locator("#sec-data .btnGhost").last().click();
    await page.locator(".sheet").getByText(/Дневная/).waitFor({timeout:3000});
    await page.getByRole("button",{name:"Восстановить",exact:true}).first().click();
    await page.locator(".sheet .btn.primary").last().click();
    await page.waitForFunction(()=>window.remote.get("fitnessApp/users/tester1/sessions/s0")?.status==="done");
    await page.keyboard.press("Escape");
    await page.locator('[data-v="history"]').click();
    await page.locator(".hRow").first().waitFor();
    assert.equal(await page.locator(".hRow").count(),8);
    // Вход в панель управления есть только у владельца
    await page.locator('[data-v="settings"]').click();
    await page.locator("#sec-account").waitFor();
    assert.equal(await page.getByText("Люди, тренировки и расходы").count(),0);
    await page.evaluate(()=>sessionStorage.setItem("owner","1"));
    await page.reload();
    await page.locator("#sec-account").getByText("Люди, тренировки и расходы").waitFor();
    if(process.env.DESKTOP_SHOTS) await page.locator("#sec-account").screenshot({path:path.join(process.env.DESKTOP_SHOTS,"owner-account.png")});
    await page.locator("#sec-account .btnGhost").filter({hasText:"Открыть"}).click();
    await page.waitForURL("**/#/admin");
    await page.goto("https://fitness.invalid/desktop.html#/settings");
    await page.evaluate(()=>sessionStorage.setItem("guest","1"));
    await page.reload();
    await page.locator("#auth-screen").waitFor({timeout:5000});
    assert.equal(new URL(page.url()).search,"?login=1");
    assert.deepEqual(errors,[]);
    console.log("5 desktop screens at 3 widths, daily copy and login passed");
  } finally { await browser.close(); }
}
review().catch(e=>{console.error(e);process.exitCode=1});
