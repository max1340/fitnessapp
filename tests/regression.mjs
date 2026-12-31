import "fake-indexeddb/auto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { JSDOM } from "jsdom";

const { window } = new JSDOM('<div id="sheets"></div><div id="toast"></div>', { url: "https://test.invalid", pretendToBeVisual: true });
for (const k of ["window","document","location","localStorage","Node","HTMLElement","requestAnimationFrame","AbortController","CustomEvent"])
  globalThis[k] = window[k];
window.matchMedia = () => ({matches:false, addEventListener(){}});
globalThis.matchMedia = window.matchMedia;
const mock = readFileSync('tests/firebase.stub.js','utf8');
registerHooks({resolve(spec,ctx,next) {
  if (spec.endsWith("/auth.js") || spec.startsWith("https://www.gstatic.com/"))
    return { shortCircuit:true, url:"data:text/javascript,"+encodeURIComponent(mock) };
  return next(spec,ctx);
}});
const { entryCard, calcPlates, checkSetPR } = await import("../js/views/entryCard.js");
const store = await import("../js/store.js");
const db = await import("../js/db.js");
db.setSpaceUser("tester1");
function fixture(name="Жим штанги", weight=null) {
  const sets = Array.from({length:3},()=>({weight,reps:null,done:false}));
  const card = entryCard({exerciseName:name,unit:"kg",sets},{index:0,onChange(){}});
  document.body.append(card);
  return {sets,card,button:i=>card.querySelectorAll(".step")[i],input:i=>card.querySelectorAll(".stepper input")[i]};
}
function pointer(el,type,id=1,x=0) {
  el.dispatchEvent(Object.assign(new window.MouseEvent(type,{bubbles:true,clientX:x}),{pointerId:id}));
}
test("tap stops after one step, including barbell rows", t=>{
  t.mock.timers.enable({apis:["setTimeout","setInterval"]});
  for(const name of ["Жим штанги","Сгибание рук"]) {
    const {sets,button} = fixture(name);
    for(const [i,key,val] of [[1,"weight",2.5],[3,"reps",1],[0,"weight",0],[2,"reps",0]]) {
      pointer(button(i),"pointerdown");
      pointer(button(i),"pointerup");
      t.mock.timers.tick(2000);
      assert.equal(sets[0][key],val);
    }
  }
});

test("held button stops on release, cancellation, blur, pagehide or removal", t=>{
  t.mock.timers.enable({apis:["setTimeout"]});
  for (const event of ["pointerup","pointercancel","lostpointercapture","pointerleave","blur","pagehide","remove"]) {
    const {sets,button,card} = fixture();
    pointer(button(3),"pointerdown");
    pointer(window,"pointerup",2);
    t.mock.timers.tick(460);
    assert.equal(sets[0].reps,2);
    if(event==="remove") card.remove();
    else if(["blur","pagehide"].includes(event)) window.dispatchEvent(new window.Event(event));
    else pointer(button(3),event);
    t.mock.timers.tick(2000);
    assert.equal(sets[0].reps,2,event);
  }
});

test("typing preserves focus, plate label and manual reps", ()=>{
  const {sets,input,card}=fixture();
  function type(i,value) {
    const el=input(i);
    el.focus();
    el.value=value;
    el.dispatchEvent(new window.Event("input"));
    assert.equal(document.activeElement,el);
  }
  type(0,"6"); type(0,"62,5");
  assert.equal(sets[0].weight,62.5);
  assert.ok(card.querySelector(".plate-math").textContent.includes("20"));
  type(1,"1"); type(1,"12");
  assert.deepEqual(sets.map(s=>s.reps),[12,12,12]);
  type(3,"7"); type(1,"14");
  assert.deepEqual(sets.map(s=>s.reps),[14,7,14]);
});

test("a digit typed right after focus is not selected and lost",t=>{
  t.mock.timers.enable({apis:["setTimeout"]});
  const {input}=fixture("Жим штанги",60);
  const el=input(0), selected=()=>el.value.slice(el.selectionStart,el.selectionEnd);
  el.focus();
  assert.equal(selected(),"60","typing replaces the old value at once");
  el.value="6"; el.setSelectionRange(1,1);
  el.dispatchEvent(new window.Event("input"));
  t.mock.timers.tick(10);
  assert.equal(selected(),"","a late timer must not select what was just typed");
  el.blur(); el.focus(); el.setSelectionRange(1,1); // the tap itself moves the caret
  t.mock.timers.tick(10);
  assert.equal(selected(),"6");
});
test("cancelled swipe and last set are protected",t=>{
  t.mock.timers.enable({apis:["setTimeout"]});
  const {sets,card}=fixture();
  function swipe(event) {
    pointer(card.querySelector(".set"),"pointerdown");
    pointer(window,"pointermove",1,-80);
    pointer(window,event,1,-80);
    t.mock.timers.tick(200);
  }
  swipe("pointercancel");
  assert.equal(sets.length,3);
  swipe("pointerup"); swipe("pointerup"); swipe("pointerup");
  assert.equal(sets.length,1);
});

test("plates are exact and warmups stay below working load",()=>{
  assert.equal(calcPlates(24),null);
  assert.equal(calcPlates(60),"20");
  assert.equal(calcPlates(135,"lb"),"45");
  for (const [name,w] of [["Жим штанги",20],["Жим штанги",60],["Гантели",10]]) {
    const {sets,card}=fixture(name,w);
    card.querySelector(".add-warmup-btn").click();
    assert.equal(sets.length>3,w!==20);
    assert.ok(sets.every(s=>!s.isWarmup || s.weight<w));
  }
});

const metrics = await import("../js/metrics.js");
const workout = await import("../js/views/workout.js");
const desktop = await import("../js/views/desktopViews.js");
const sample = {id:"test",status:"done",programId:"p",programName:"Test",startedAt:100000,durationMin:30,bodyweightKg:80,
  entries:[{exerciseId:"a",exerciseName:"Pullups",unit:"lb",isBodyweight:true,sets:[
    {weight:90,reps:3,isWarmup:true,done:true},{weight:0,reps:10,done:true},{weight:100,reps:1,done:false}
  ]}]};
test("work sets, bodyweight PRs, unit conversion, pauses, program references",()=>{
  const entry=sample.entries[0];
  assert.equal(metrics.sessionStats(sample).volume,800);
  const pr=metrics.personalRecords([sample]).get("a");
  assert.equal(pr.weightKg,0);
  assert.equal(checkSetPR({weight:5,reps:10,done:true},"lb",pr,entry,80).beatE1,true);
  assert.equal(metrics.trackedSets({...entry,skipped:true}).length,2);
  assert.equal(metrics.elapsedSec({startedAt:1000,pausedAt:10000,pausedTotalMs:2000},50000),7);
  const copy=structuredClone(sample);
  copy.entries[0].sets[1].weight=100;
  store.state.sessions=[copy];
  const ex={id:"a",unit:"kg",name:"Test"};
  assert.equal(workout.buildEntry(ex,"p",0).sets[0].weight,45.36);
  assert.equal(copy.entries[0].sets[1].weight,100);
  store.state.programs=[{id:"p",name:"Test",items:[{exerciseId:"b",sets:3}]}];
  assert.equal(store.isExerciseUsed("b"),true);
});
const historyPath = "fitnessApp/users/tester1/sessions/test";
async function until(condition) {
  for(let i=0;i<100 && !condition();i++) await new Promise(r=>setTimeout(r,5));
  assert.ok(condition());
}
test("desktop history renders and persists edits",async()=>{
  store.state.sessions=[structuredClone(sample)];
  globalThis.remote=new Map([[historyPath,structuredClone(sample)]]);
  const view=desktop.renderDesktopHistory();
  document.body.append(view);
  view.querySelector('button[title="Редактировать тренировку"], button[title="Edit workout"]').click();
  const note=document.querySelector("textarea");
  note.value="edited";
  document.querySelector('input[type="number"]').value="40";
  note.parentElement.querySelector(".btnP").click();
  await until(()=>store.state.sessions[0]?.note==="edited");
  assert.equal(store.state.sessions[0].note,"edited");
  assert.equal(writes.at(-1)[1].finishedAt,2500000);
});

test("history trash and bottom delete both respect cancellation and persist confirmation",async()=>{
  for(const selector of [".icBtn.danger",".btn.danger"]){
    store.state.sessions=[structuredClone(sample)];
  globalThis.remote=new Map([[historyPath,structuredClone(sample)]]);
    const view=desktop.renderDesktopHistory();
    document.body.append(view);
    const btn=view.querySelector(selector);
    btn.click();
    document.querySelector("#sheets > :last-child .row .btn").click();
    await Promise.resolve();
    assert.equal(store.state.sessions.length,1);
    btn.click();
    document.querySelector("#sheets > :last-child .btn.primary").click();
    await Promise.resolve();
    await until(()=>store.state.sessions.length===0);
    assert.ok(writes.some(([path,data])=>path.endsWith("/sessions/test") && data===null));
  }
});

test("apply template, save program and delete it",async()=>{
  store.activateUserSession({uid:"tester1"});
  store.state.programs=[{id:"p",name:"Test",items:[]}];
  const view=desktop.renderDesktopPrograms();
  document.body.append(view);
  view.querySelector('[data-t="tpl"]').click();
  view.querySelector(".edPanel .btnP").click();
  document.querySelector("#sheets > :last-child .btn.primary").click();
  await Promise.resolve();
  view.querySelector(".edFoot .btnP").click();
  assert.equal(store.state.programs[0].items.length,5);
  assert.ok(store.state.programs[0].items.every(it=>store.getExercise(it.exerciseId)));
  view.querySelector(".icBtn.danger").click();
  document.querySelector("#sheets > :last-child .btn.primary").click();
  await Promise.resolve();
  assert.equal(store.state.programs.length,0);
  assert.equal(view.querySelector(".edTabs [data-t=ex]").textContent.includes("0"),true);
});
test("finish and undo restore pause and skipped sets",t=>{
  t.mock.timers.enable({apis:["setInterval","setTimeout"]});
  const session=structuredClone(sample);
  const now=Date.now();
  Object.assign(session,{status:"active",startedAt:now-900000,pausedAt:now-300000,durationMin:null});
  session.entries[0].skipped=true;
  session.entries[0].isBodyweight=false;
  session.entries[0].sets[1].weight=1000;
  store.state.settings.defaultUnit="lb";
  store.state.sessions=[session];
  const root=document.createElement("main");
  document.body.append(root);
  const screen=workout.mount(root);
  try {
    root.querySelector(".finish-btn-top").click();
    const dialog=document.querySelector(".finish-confirm-sheet");
    assert.match(dialog.textContent,/2\/2/);
    assert.match(dialog.textContent,/10\s000\s*lb/); // объём — в единицах из настроек, а не в тоннах
    dialog.querySelector(".btn.primary").click();
    assert.equal(store.state.sessions[0].durationMin,10);
    assert.equal(store.state.sessions[0].entries[0].sets.length,2);
    document.querySelector(".undo-workout-btn").click();
    assert.equal(store.activeSession().pausedAt,now-300000);
    assert.equal(store.activeSession().entries[0].sets.length,3);
  } finally { screen.destroy(); }
});
test("desktop metrics match the mobile calculation",()=>{
  store.state.settings.defaultUnit="kg";
  store.state.sessions=[{...sample,startedAt:Date.now()}];
  const view=desktop.renderDesktopProgress();
  const values=[...view.querySelectorAll(".kpi .val")].map(x=>x.textContent);
  assert.match(values[1],/^800/);
  assert.equal(values[2],"1");
});
test("desktop logout executes only after confirmation",async()=>{
  const view=desktop.renderDesktopSettings();
  const btn=view.querySelector("#sec-account .btnGhost");
  btn.click();
  document.querySelector("#sheets > :last-child .row .btn").click();
  await Promise.resolve();
  assert.equal(db.getSpaceUser(),"tester1");
  btn.click();
  document.querySelector("#sheets > :last-child .btn.primary").click();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(db.getSpaceUser(),null);
  store.activateUserSession({uid:"tester1"});
});
test("service worker preserves unrelated caches and all shell files exist",async()=>{
  const {existsSync}=await import("node:fs");
  const {runInNewContext}=await import("node:vm");
  const handlers={},deleted=[];
  const shell=runInNewContext(readFileSync("sw.js","utf8")+"\n[SHELL, RUNTIME_CACHE]",{
    self:{addEventListener:(k,fn)=>handlers[k]=fn,clients:{claim(){}}},
    caches:{keys:async()=>["other","fitness-shell-v75","fitness-runtime-v75",shell[1]],delete:async k=>deleted.push(k)}
  });
  for(const path of shell[0]) assert.ok(existsSync(path),path);
  let done;
  handlers.activate({waitUntil:p=>done=p});
  await done;
  assert.deepEqual(deleted,["fitness-shell-v75","fitness-runtime-v75"]);
});
test("failed save survives disconnection and syncs after reconnect", async()=>{
  globalThis.failWrite=true;
  try {
    await assert.rejects(db.saveDoc("sessions",sample),/offline/);
    assert.equal(db.pendingCount(),1);
  } finally { globalThis.failWrite=false; }
  assert.equal(await db.flushOfflineQueue(),true);
  assert.equal(db.pendingCount(),0);
  assert.deepEqual(writes.at(-1)[1]["sessions/"+sample.id], JSON.parse(JSON.stringify(sample)));
});
test("storage quota warns, keeps pending data isolated, recovers on next save",async t=>{
  const stub=t.mock.method(window.Storage.prototype,"setItem",()=>{throw Error("quota")});
  const save=db.saveDoc("sessions",sample);
  assert.equal(db.pendingCount(),1);
  assert.ok(document.getElementById("storage-warning"));
  db.lsSetUser("tester1","settings","{}");
  assert.equal(db.pendingCount(),1);
  db.setSpaceUser("tester2");
  assert.equal(db.pendingCount(),0);
  db.setSpaceUser("tester1");
  assert.equal(db.pendingCount(),1);
  await save;
  stub.mock.restore();
  await db.saveDoc("sessions",sample);
  assert.equal(db.storageWarning(),false);
  assert.equal(db.pendingCount(),0);
});
test("partial account removal can be retried without replaying stale sessions",async()=>{
  Object.defineProperty(navigator,"onLine",{value:true,configurable:true});
  store.activateUserSession({uid:"tester1"});
  await db.saveDoc("sessions",sample);
  globalThis.failAuth=true;
  await assert.rejects(store.deleteAccount("test"),{code:"auth/partial-delete"});
  assert.equal(localStorage.getItem("fitness:tester1:cache:sessions"),null);
  assert.equal(db.getSpaceUser(),"tester1");
  globalThis.failAuth=false;
  await store.deleteAccount("test");
  assert.equal(db.getSpaceUser(),null);
});

const recovery = await import("../js/backups.js");
test("7 daily snapshots survive across sessions, with separate trash per profile", async()=>{
  const now = Date.now();
  for(let i=0;i<10;i++) await recovery.keepCopy("tester2","daily",String(i), now-(9-i)*86400000);
  await recovery.keepCopy("tester2","daily","do not replace",now);
  await recovery.keepCopy("tester2","trash","expired",now-31*86400000);
  await recovery.keepCopy("tester2","trash","fresh",now);
  const rows=await recovery.loadCopies("tester2");
  assert.equal(rows.length,8);
  assert.deepEqual(rows.filter(r=>r.kind==="daily").map(r=>r.json),["9","8","7","6","5","4","3"]);
  assert.equal(rows.find(r=>r.kind==="trash").json,"fresh");
  assert.equal((await recovery.loadCopies("tester1")).length,0);
  await recovery.forgetCopies("tester2");
  assert.equal((await recovery.loadCopies("tester2")).length,0);
});
test("restore from trash is idempotent and preserves every set and note",async()=>{
  store.activateUserSession({uid:"tester1"});
  const old={...structuredClone(sample),note:"Мои подходы"};
  store.state.sessions=[old];
  globalThis.remote=new Map([[historyPath,structuredClone(old)]]);
  assert.ok(await store.changeHistory(old));
  assert.equal(store.state.sessions.length,0);
  const row=(await recovery.loadCopies("tester1")).find(r=>r.kind==="trash");
  assert.equal(await store.importData(row.json),1);
  assert.equal(await store.importData(row.json),0);
  const restored=store.state.sessions[0];
  assert.equal(restored.note,old.note);
  assert.equal(restored.startedAt,old.startedAt);
  for(const [i,set] of old.entries[0].sets.entries()) {
    for(const k of Object.keys(set)) assert.equal(restored.entries[0].sets[i][k],set[k]);
  }
  assert.equal(store.state.sessions.length,1);
});
test("another device wins over a stale edit, delete or import", async()=>{
  const old=store.state.sessions[0];
  const newer={...old,note:"from phone"};
  remote.set(historyPath,newer);
  const count=writes.length;
  assert.equal(await store.changeHistory(old,{...old,note:"stale"}),false);
  assert.equal(await store.changeHistory(old),false);
  const backup=store.exportData();
  store.state.sessions=[];
  assert.equal(await store.importData(backup),0);
  assert.equal(writes.length,count);
  assert.equal(remote.get(historyPath).note,"from phone");
  await assert.rejects(store.importData(backup,"tester2"));
});
test("legacy desktop JSON restores missing sessions and merges weigh-ins without changing preferences",async()=>{
  store.activateUserSession({uid:"tester1"});
  globalThis.remote=new Map();
  store.state.settings.stepKg=5;
  store.state.bodyweightLog=[{t:10,weight:75}];
  const sessions=Array.from({length:32},(_,i)=>({...sample,id:"workout"+i}));
  const json=JSON.stringify({exportedAt:"2026-12-01",sessions,programs:[],exercises:[],
    settings:{stepKg:1},bodyweightLog:[{t:10,weight:60},{t:11,weight:74}]});
  assert.equal(await store.importData(json),32);
  assert.equal(store.state.sessions.length,32);
  assert.equal(store.state.settings.stepKg,5);
  assert.deepEqual(store.state.bodyweightLog,[{t:10,weight:75},{t:11,weight:74}]);
  const count=writes.length;
  await assert.rejects(store.importData(JSON.stringify({app:"fitness-tracker",sessions:[sample,{...sample,id:"bad/id"}]})));
  assert.equal(writes.length,count);
  assert.equal(store.state.sessions.length,32);
});
test("failed local snapshot prevents history deletion",async t=>{
  const old=store.state.sessions[0];
  const count=writes.length;
  t.mock.method(IDBObjectStore.prototype,"put",()=>{throw new DOMException("full","QuotaExceededError")});
  await assert.rejects(store.changeHistory(old));
  assert.equal(writes.length,count);
  assert.equal(store.state.sessions.length,32);
});

test("stale pagehide and cleanup cannot reopen completed history or write to another profile",()=>{
  store.activateUserSession({uid:"tester1"});
  store.state.sessions=[{...structuredClone(sample),status:"active"}];
  const root=document.createElement("main");
  document.body.append(root);
  const screen=workout.mount(root);
  try {
    store.state.sessions=[structuredClone(sample)];
    const count=writes.length;
    window.dispatchEvent(new window.Event("pagehide"));
    assert.equal(store.state.sessions[0].status,"done");
    store.activateUserSession({uid:"tester2"});
    window.dispatchEvent(new window.Event("pagehide"));
    assert.equal(writes.length,count);
    assert.equal(store.state.sessions.length,0);
  } finally { screen.destroy(); }
});
