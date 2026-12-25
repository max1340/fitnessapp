// Тестовая страница «Еда» (food.html): фото → калории и БЖУ от ИИ → правка → дневник по дням.
// Живёт отдельно от основного приложения и читает из базы только раздел meta.
import { h, clear, icon, iconBtn, sheet, toast, showUndoSnackbar, confirmDialog, haptic, parseNum, fmtNum, fmtShortDate } from "./ui.js";
import { waitForInitialAuth, onAuthChange } from "./auth.js";
import { activateUserSession, uid } from "./store.js";
import { watchCollection, saveDoc, removeDoc, flushOfflineQueue, lsGetUser, lsSetUser, storageWarning } from "./db.js";
import { getLang } from "./i18n.js";
import { FOOD_PREFIX, GOALS_ID, NUTRIENTS, cleanItem, isEmptyItem, scaleItem, totals, readMeal, isSameDay, addDays, mealsOfDay } from "./food.js";
import { SERVICES, findService, serviceOfKey, checkKey, estimateMeal } from "./foodAi.js";
import { preparePhoto, savePhoto, loadPhoto, prunePhotos } from "./foodPhotos.js";
import { foodStrings } from "./foodStrings.js";

const view = document.getElementById("view");
const bar = document.getElementById("food-bar");

let S = foodStrings();
let owner = null;
let meals = [];
let goals = {};
let loaded = false;
let synced = false; // цели известны точно: ответила база или они есть в копии на устройстве
let day = null; // null — сегодня, поэтому страница, открытая с вечера, утром покажет новый день

const currentDay = () => day ?? Date.now();
// Ключ и модель запоминаются отдельно для каждого сервиса.
const keySlot = service => "food:key:" + service.id;
const modelSlot = service => "food:model:" + service.id;
const aiService = () => findService(lsGetUser(owner, "food:service"));
const aiKey = (service = aiService()) => lsGetUser(owner, keySlot(service)) || "";
const aiModel = (service = aiService()) => lsGetUser(owner, modelSlot(service)) || service.models[0].id;
const macros = sum => `${S.P} ${fmtNum(sum.p)} · ${S.F} ${fmtNum(sum.f)} · ${S.C} ${fmtNum(sum.c)}`;

/* ---------- Миниатюры ---------- */
const thumbs = new Map(); // id → Promise<url | null>

function thumbImage(id, cls) {
  const img = h("img", { class: cls, alt: "", hidden: true });
  if (!thumbs.has(id)) thumbs.set(id, loadPhoto(owner, id).then(b => (b ? URL.createObjectURL(b) : null)).catch(() => null));
  thumbs.get(id).then(url => { if (url) { img.src = url; img.hidden = false; } });
  return img;
}

/* ---------- Экран дня ---------- */
function dayTitle() {
  if (day === null) return S.today;
  return isSameDay(day, addDays(Date.now(), -1)) ? S.yesterday : fmtShortDate(day);
}

function moveDay(step) {
  const next = addDays(currentDay(), step);
  day = isSameDay(next, Date.now()) || next > Date.now() ? null : next;
  render();
}

function dayNav() {
  const next = iconBtn("chevronRight", S.nextDay, () => moveDay(1));
  next.disabled = day === null;
  return h("div", { class: "fd-days" }, iconBtn("chevronLeft", S.prevDay, () => moveDay(-1)),
    h("h2", { "aria-live": "polite" }, dayTitle()), next);
}

const meter = (value, goal) => h("span", { class: "fd-meter", "aria-hidden": "true" },
  h("span", { style: `width:${Math.min(100, Math.round(value / goal * 100))}%` }));

function summary(sum) {
  const diff = goals.kcal ? goals.kcal - sum.kcal : 0;
  const macro = (key, label) => h("div", { class: "fd-macro" },
    h("small", {}, label),
    h("strong", {}, fmtNum(sum[key]), h("small", {}, goals[key] ? ` / ${fmtNum(goals[key])} ${S.g}` : ` ${S.g}`)),
    goals[key] ? meter(sum[key], goals[key]) : null);
  return h("section", { class: "panel fd-summary" },
    h("div", { class: "fd-kcal" },
      h("strong", {}, String(sum.kcal)),
      h("span", {}, goals.kcal ? S.ofGoal(goals.kcal) : S.kcal)),
    goals.kcal ? meter(sum.kcal, goals.kcal) : null,
    goals.kcal ? h("p", { class: "small muted" }, diff > 0 ? S.left(diff) : diff < 0 ? S.over(-diff) : S.exact) : null,
    h("div", { class: "fd-macros" }, macro("p", S.protein), macro("f", S.fat), macro("c", S.carbs)),
    h("button", { class: "btn small", type: "button", onclick: openGoals }, NUTRIENTS.some(k => goals[k]) ? S.editGoal : S.setGoal));
}

function mealRow(meal) {
  const sum = totals(meal.items);
  const time = new Date(meal.t).toLocaleTimeString(getLang(), { hour: "2-digit", minute: "2-digit" });
  return h("button", { class: "list-item fd-meal", type: "button", onclick: () => openMeal({ meal }) },
    h("span", { class: "fd-thumb" }, icon("list", 20), thumbImage(meal.id, "")),
    h("span", { class: "grow" }, h("strong", {}, meal.title || S.untitled), h("small", { class: "muted" }, `${time} · ${macros(sum)}`)),
    h("span", { class: "fd-row-kcal" }, h("strong", {}, String(sum.kcal)), h("small", { class: "muted" }, S.kcal)));
}

function render() {
  clear(view);
  if (!loaded) { view.append(h("p", { class: "empty" }, S.loading)); return; }
  const list = mealsOfDay(meals, currentDay());
  view.append(dayNav(), summary(totals(list.flatMap(m => m.items))));
  if (!aiKey()) {
    view.append(h("section", { class: "panel" }, h("h3", {}, S.connectTitle), h("p", { class: "small muted" }, S.connectText),
      h("button", { class: "btn primary", type: "button", onclick: () => openAiSettings() }, S.connectBtn)));
  }
  view.append(list.length ? h("div", { class: "fd-list" }, list.map(mealRow))
    : h("div", { class: "empty" }, h("strong", {}, S.empty), h("p", { class: "small" }, S.emptyHint)));
}

function buildChrome() {
  document.title = S.page;
  document.getElementById("food-head").append(
    h("a", { class: "btn icon", href: "./", "aria-label": S.back, title: S.back,
      onclick: e => { e.preventDefault(); location.replace("./"); } }, icon("arrowLeft")),
    h("h1", {}, S.page, " ", h("span", { class: "fd-beta" }, S.beta)));
}

/** Камера или галерея не открылись: старая версия Android-приложения или запрещённый доступ. */
function explainPicker() {
  const inApp = /; wv\)/.test(navigator.userAgent);
  const sh = sheet(h("div", { class: "stack" }, h("p", {}, inApp ? S.pickerApp : S.pickerBrowser),
    h("button", { class: "btn primary", type: "button", onclick: () => { sh.close(); openMeal({}); } }, S.manualLong)), { title: S.pickerTitle });
}

function buildBar() {
  let opened = 0;
  const picker = capture => {
    const input = h("input", { type: "file", accept: "image/*", capture: capture ? "environment" : null, hidden: true });
    input.addEventListener("cancel", () => { if (performance.now() - opened < 700) explainPicker(); }); // человек так быстро не отменяет
    input.addEventListener("change", () => {
      const file = input.files[0];
      input.value = ""; // тот же снимок можно выбрать ещё раз
      if (file) openMeal({ file });
    });
    return input;
  };
  const camera = picker(true), gallery = picker(false);
  const open = input => () => { opened = performance.now(); input.click(); };
  const side = (name, label, onclick) => h("button", { class: "btn fd-side", type: "button", onclick }, icon(name, 20), h("span", {}, label));
  bar.append(camera, gallery,
    h("button", { class: "btn primary fd-shoot", type: "button", onclick: open(camera) }, icon("camera", 22), S.takePhoto),
    side("image", S.gallery, open(gallery)), side("pencil", S.manual, () => openMeal({})));
  bar.hidden = false;
  document.getElementById("food-head").append(iconBtn("gear", S.aiTitle, () => openAiSettings()));
}

/* ---------- Запись в дневник ---------- */
function storeMeal(meal) {
  meals = [...meals.filter(m => m.id !== meal.id), meal];
  saveDoc("meta", meal).catch(e => console.error("save meal", e));
  render();
}

function deleteMeal(meal) {
  meals = meals.filter(m => m.id !== meal.id);
  removeDoc("meta", meal.id).catch(e => console.error("remove meal", e));
  render();
  // Миниатюру уберёт prunePhotos при следующем запуске: до этого удаление можно отменить.
  showUndoSnackbar(S.removed, S.undo, () => storeMeal(meal));
}

/* ---------- Приём пищи: новый по фото, новый вручную или уже записанный ---------- */
function numberField(label, value, onInput) {
  const input = h("input", { type: "text", inputmode: "decimal", autocomplete: "off", placeholder: "0", value: value ? fmtNum(value) : "" });
  // Как в подходах тренировки: выделяем сразу и ещё раз после касания, но набор отменяет второе выделение.
  let timer = null;
  input.addEventListener("focus", () => { input.select(); clearTimeout(timer); timer = setTimeout(() => input.select(), 0); });
  input.addEventListener("input", () => { clearTimeout(timer); onInput(Math.max(0, parseNum(input.value) ?? 0)); });
  return { input, set: v => { input.value = v ? fmtNum(v) : ""; }, el: h("label", { class: "field mini" }, h("span", {}, label), input) };
}

function openMeal({ meal = null, file = null }) {
  const isNew = !meal;
  const draft = meal ? { ...meal, items: meal.items.map(it => ({ ...it })) }
    : { id: FOOD_PREFIX + uid(), t: currentDay(), title: "", comment: "", model: "", aiKcal: null, items: [] };
  let photo = null, busy = false, error = null, cost = null, notFood = false, renamed = false, controller = null, sh = null;

  const image = file ? h("img", { class: "fd-photo", alt: S.photoAlt, hidden: true }) : thumbImage(draft.id, "fd-photo");
  const status = h("div", { class: "fd-status", role: "status" });
  const titleInput = h("input", { type: "text", maxlength: 80, autocomplete: "off", placeholder: S.untitled });
  titleInput.addEventListener("input", () => { draft.title = titleInput.value; renamed = !!draft.title.trim(); });
  const itemsBox = h("div", { class: "fd-items" });
  const scaleHint = h("p", { class: "small muted" }, S.scaleHint);
  const totalLine = h("p", { class: "fd-total" });
  const hintInput = h("input", { type: "text", maxlength: 300, autocomplete: "off", placeholder: S.hintPlaceholder });
  const recalcBtn = h("button", { class: "btn", type: "button", onclick: () => analyze() }, icon("refresh", 18), S.recalc);
  const refine = h("div", { class: "fd-refine", hidden: true }, h("label", { class: "field" }, h("span", {}, S.hintLabel), hintInput), recalcBtn);
  const saveBtn = h("button", { class: "btn primary grow", type: "button", onclick: save }, S.save);
  const actions = h("div", { class: "row gap" },
    isNew ? null : h("button", { class: "btn danger-ghost", type: "button", onclick: () => { sh.close(); deleteMeal(meal); } }, S.remove), saveBtn);
  const form = h("div", { class: "stack" },
    h("label", { class: "field" }, h("span", {}, S.titleLabel), titleInput),
    itemsBox, scaleHint,
    h("button", { class: "btn", type: "button", onclick: () => {
      draft.items.push(cleanItem({}));
      paintItems();
      itemsBox.lastElementChild.querySelector("input").focus();
    } }, icon("plus", 18), S.addItem),
    totalLine);

  const filledItems = () => draft.items.map(cleanItem).filter(it => !isEmptyItem(it));
  const snapshot = () => JSON.stringify([draft.title, filledItems()]);

  function paintTotal() {
    const sum = totals(draft.items);
    clear(totalLine).append(h("span", {}, S.total), h("strong", {}, `${sum.kcal} ${S.kcal}`), h("small", { class: "muted" }, macros(sum)));
  }

  function itemCard(item) {
    let base = { ...item };
    const name = h("input", { type: "text", maxlength: 80, autocomplete: "off", value: item.name, placeholder: S.itemName, "aria-label": S.itemName });
    name.addEventListener("input", () => { item.name = name.value; });
    const fields = {};
    const nutrient = (key, label) => fields[key] = numberField(label, item[key], v => {
      item[key] = v;
      base = { ...item };
      paintTotal();
    });
    fields.grams = numberField(`${S.weight}, ${S.g}`, item.grams, v => {
      const scaled = scaleItem(base, v);
      for (const k of NUTRIENTS) { item[k] = scaled[k]; fields[k].set(scaled[k]); }
      item.grams = v;
      paintTotal();
    });
    nutrient("kcal", S.kcal); nutrient("p", S.P); nutrient("f", S.F); nutrient("c", S.C);
    return h("div", { class: "fd-item" },
      h("div", { class: "row gap" }, name, iconBtn("trash", S.removeItem, () => {
        draft.items.splice(draft.items.indexOf(item), 1);
        paintItems();
      })),
      h("div", { class: "fd-fields" }, ["grams", ...NUTRIENTS].map(k => fields[k].el)));
  }

  function paintItems() {
    clear(itemsBox).append(...draft.items.map(itemCard));
    scaleHint.hidden = !draft.items.length;
    paintTotal();
  }

  function paintStatus() {
    const lines = [];
    if (busy) lines.push(h("p", { class: "fd-busy" }, icon("refresh", 18), draft.items.length ? S.recalculating : S.thinking));
    else if (error?.code === "nokey") lines.push(h("p", {}, S.needKey),
      h("button", { class: "btn primary", type: "button", onclick: () => openAiSettings(analyze) }, S.connectBtn));
    else if (error) {
      const button = (label, onclick) => h("button", { class: "btn small", type: "button", onclick }, label);
      lines.push(h("p", { class: "fd-error" }, S.errors[error.code] || S.errors.request),
        error.detail ? h("p", { class: "small muted" }, error.detail) : null,
        photo ? h("div", { class: "row gap" }, button(S.retry, analyze),
          ["key", "denied", "model", "credit"].includes(error.code) ? button(S.aiTitle, () => openAiSettings(analyze)) : null) : null);
    } else {
      if (notFood) lines.push(h("p", {}, S.notFood));
      else if (draft.comment) lines.push(h("p", {}, draft.comment));
      const sum = totals(draft.items).kcal;
      const facts = [draft.aiKcal !== null && !notFood && (!isNew || draft.aiKcal !== sum) ? S.aiSaid(draft.aiKcal) : "",
        cost !== null ? S.cost(draft.model, fmtNum(cost < 0.01 ? cost.toFixed(4) : cost.toFixed(3))) : ""].filter(Boolean);
      if (facts.length) lines.push(h("p", { class: "small muted" }, facts.join(". ")));
    }
    clear(status).append(...lines.filter(Boolean));
    status.hidden = !status.childElementCount;
    // Пока первого ответа нет, править нечего. При пересчёте форма остаётся видна, но не меняется.
    form.hidden = actions.hidden = busy && !draft.items.length;
    form.inert = busy;
    refine.hidden = !photo || form.hidden;
    recalcBtn.disabled = hintInput.disabled = saveBtn.disabled = busy;
  }

  async function analyze() {
    if (busy || sh.closed) return;
    if (!aiKey()) { error = { code: "nokey" }; paintStatus(); return; }
    const mine = controller = new AbortController();
    busy = true; error = null;
    paintStatus();
    try {
      const answer = await estimateMeal({ serviceId: aiService().id, key: aiKey(), modelId: aiModel(), base64: photo.base64, hint: hintInput.value.trim(),
        items: filledItems(), lang: getLang(), signal: mine.signal });
      if (sh.closed) return;
      notFood = !answer.isFood;
      cost = answer.cost;
      draft.comment = answer.comment;
      draft.model = answer.model;
      if (answer.isFood) {
        draft.items = answer.items;
        if (!renamed) draft.title = answer.title || draft.title;
        draft.aiKcal = totals(answer.items).kcal;
        titleInput.value = draft.title;
        hintInput.value = "";
        haptic("success");
      }
      paintItems();
    } catch (e) {
      if (sh.closed || e.code === "aborted") return;
      console.warn("food ai:", e);
      error = e.code ? e : { code: "request", detail: String(e?.message || "") };
      haptic("error");
    } finally {
      busy = false;
      if (!sh.closed) paintStatus();
    }
  }

  function save() {
    const items = filledItems();
    if (!items.length) { haptic("error"); toast(S.needItem); return; }
    const title = draft.title.trim() || items.map(it => it.name).filter(Boolean).slice(0, 3).join(", ").slice(0, 80);
    if (photo) {
      thumbs.set(draft.id, Promise.resolve(URL.createObjectURL(photo.thumb)));
      savePhoto(owner, draft.id, photo.thumb).catch(e => console.warn("food photo:", e));
    }
    storeMeal({ ...draft, title, items });
    haptic("success");
    toast(storageWarning() ? S.storageFull : navigator.onLine ? S.saved : S.savedOffline);
    sh.close();
  }

  const initial = snapshot();
  sh = sheet(h("div", { class: "stack fd-sheet" }, image, status, form, refine, actions), {
    title: isNew ? S.newMeal : S.meal, full: true,
    beforeClose: () => snapshot() === initial || confirmDialog(S.discard, { ok: S.discardOk }),
    onClose: () => controller?.abort()
  });
  titleInput.value = draft.title;
  if (isNew && !file) draft.items.push(cleanItem({}));
  paintItems();
  paintStatus();

  if (file) {
    busy = true;
    paintStatus();
    preparePhoto(file).then(ready => {
      if (sh.closed) return;
      photo = ready;
      image.src = `data:image/jpeg;base64,${ready.base64}`;
      image.hidden = false;
      busy = false;
      return analyze();
    }, () => {
      if (sh.closed) return;
      busy = false;
      error = { code: "photo" };
      paintStatus();
    });
  }
}

/* ---------- Цель на день ---------- */
function openGoals() {
  if (!synced) { toast(S.goalWait); return; } // иначе пустая форма затёрла бы сохранённые цели
  const next = {};
  const field = (key, label) => numberField(label, goals[key], v => { next[key] = Math.round(v); }).el;
  const sh = sheet(h("form", { class: "stack", onsubmit: e => {
    e.preventDefault();
    goals = { ...goals, ...next };
    saveDoc("meta", { id: GOALS_ID, ...goals }).catch(err => console.error("save goals", err));
    haptic("success");
    sh.close();
    render();
  } },
    field("kcal", S.kcal),
    h("div", { class: "fd-goal-macros" }, field("p", `${S.protein}, ${S.g}`), field("f", `${S.fat}, ${S.g}`), field("c", `${S.carbs}, ${S.g}`)),
    h("p", { class: "small muted" }, S.goalHint),
    h("button", { class: "btn primary", type: "submit" }, S.save)), { title: S.goalTitle });
}

/* ---------- Сервис, ключ и модель ---------- */
const priceLabel = model => (model.price ? `: ${model.price.map(p => fmtNum(Number(p.toFixed(2)))).join(" / ")} $` : "");

/** onSaved — продолжить расчёт, из-за которого открыли настройки. */
function openAiSettings(onSaved) {
  let service = aiService();
  const serviceSelect = h("select", {}, SERVICES.map(s => h("option", { value: s.id }, s.name)));
  const keyLabel = h("span", {});
  const input = h("input", { type: "password", autocomplete: "off", autocapitalize: "off", spellcheck: "false" });
  const help = h("p", { class: "small muted" });
  const model = h("select", {});
  const message = h("p", { class: "fd-error", role: "alert", hidden: true });
  const submit = h("button", { class: "btn primary", type: "submit" }, S.save);
  const removeBtn = h("button", { class: "btn danger-ghost", type: "button", onclick: () => {
    lsSetUser(owner, keySlot(service), "");
    toast(S.keyRemoved);
    sh.close();
    render();
  } }, S.removeKey);
  const privacy = h("p", { class: "small muted" });
  const fail = (text, detail) => { message.textContent = [text, detail].filter(Boolean).join(" "); message.hidden = false; };

  function paintModels(chosen, all = []) {
    const top = service.models.map(m => all.find(a => a.id === m.id) || m); // в живом списке цены свежее
    const rest = all.filter(a => !top.some(m => m.id === a.id));
    if (![...top, ...rest].some(m => m.id === chosen)) top.push({ id: chosen, name: chosen });
    const options = list => list.map(m => h("option", { value: m.id }, m.name + priceLabel(m)));
    clear(model).append(...(rest.length
      ? [h("optgroup", { label: S.modelsTop }, options(top)), h("optgroup", { label: S.modelsAll }, options(rest))] : options(top)));
    model.value = chosen;
  }

  function paint() {
    const saved = aiKey(service), mine = service;
    serviceSelect.value = service.id;
    keyLabel.textContent = S.keyLabel(service.name);
    input.placeholder = saved ? S.keySaved(saved.slice(-4)) : service.sample;
    clear(help).append(S.keyHelp[service.id], " ", h("a", { href: service.keysPage, target: "_blank", rel: "noopener noreferrer" }, S.keyLink));
    privacy.textContent = `${S.keyPrivacy} ${S.photoPrivacy[service.id]}`;
    removeBtn.hidden = !saved;
    message.hidden = true;
    paintModels(aiModel(service));
    // Без сети остаётся короткий список: выбрать модель всё равно можно.
    service.loadModels?.().then(all => { if (service === mine && !sh.closed) paintModels(model.value, all); }).catch(() => {});
  }

  serviceSelect.addEventListener("change", () => { service = findService(serviceSelect.value); input.value = ""; paint(); });
  input.addEventListener("input", () => {
    const found = serviceOfKey(input.value.trim());
    if (found && found !== service) { service = found; paint(); } // вставили ключ другого сервиса
  });

  const sh = sheet(h("form", { class: "stack", onsubmit: async e => {
    e.preventDefault();
    message.hidden = true;
    const key = input.value.trim(), target = service, modelId = model.value;
    if (!key && !aiKey(target)) { fail(S.keyEmpty); return; }
    if (key) {
      const locked = [submit, input, serviceSelect, model];
      for (const el of locked) el.disabled = true;
      submit.textContent = S.checking;
      try { await checkKey(target.id, key, modelId); }
      catch (err) { haptic("error"); fail(S.errors[err.code] || S.errors.request, err.detail); return; }
      finally { for (const el of locked) el.disabled = false; submit.textContent = S.save; }
      if (sh.closed) return;
      lsSetUser(owner, keySlot(target), key);
      if (aiKey(target) !== key) { haptic("error"); fail(S.keyNotStored); return; }
    }
    lsSetUser(owner, modelSlot(target), modelId);
    lsSetUser(owner, "food:service", target.id);
    haptic("success");
    toast(key ? S.keyOk : S.saved);
    sh.close();
    render();
    onSaved?.();
  } },
    h("label", { class: "field" }, h("span", {}, S.serviceLabel), serviceSelect),
    h("label", { class: "field" }, keyLabel, input), help,
    h("label", { class: "field" }, h("span", {}, S.modelLabel), model),
    h("p", { class: "small muted" }, S.modelHint),
    message, submit, removeBtn, privacy), { title: S.aiTitle });
  paint();
}

/* ---------- Запуск ---------- */
function showMessage(text, label, onclick) {
  clear(view).append(h("div", { class: "empty stack" }, h("p", {}, text), h("button", { class: "btn primary", type: "button", onclick }, label)));
}

function watchDiary() {
  let shown = "", pruned = false;
  watchCollection("meta", (docs, fromCache) => {
    meals = docs.map(readMeal).filter(Boolean);
    const saved = docs.find(d => d.id === GOALS_ID) || {};
    goals = Object.fromEntries(NUTRIENTS.map(k => [k, Number(saved[k]) || 0]));
    loaded = true;
    synced ||= !fromCache || !!saved.id;
    if (!fromCache && !pruned) {
      pruned = true;
      prunePhotos(owner, new Set(meals.map(m => m.id))).catch(() => {});
    }
    const data = JSON.stringify([meals, goals]);
    if (data !== shown) { shown = data; render(); }
  }, err => {
    console.error("food diary:", err);
    if (!loaded) showMessage(S.loadError, S.reload, () => location.reload());
  });
  // Без сети и без сохранённой копии ответа не будет: показываем пустой день, записи уйдут из очереди позже.
  setTimeout(() => { if (!loaded) { loaded = true; render(); } }, 2500);
}

function start(user) {
  owner = user.uid;
  activateUserSession(user);
  if (S !== foodStrings()) { // язык аккаунта отличается от языка устройства
    S = foodStrings();
    clear(document.getElementById("food-head"));
    buildChrome();
  }
  buildBar();
  flushOfflineQueue();
  watchDiary();
  document.addEventListener("visibilitychange", () => { if (!document.hidden && loaded) render(); });
}

async function boot() {
  buildChrome();
  render();
  const user = await waitForInitialAuth();
  if (user) start(user);
  else showMessage(S.login, S.loginBtn, () => location.replace("./"));
  onAuthChange(u => {
    if (!owner && u) start(u); // вход подтвердился позже, чем истекло ожидание
    else if (owner && u?.uid !== owner) location.reload(); // выход или другой аккаунт в соседней вкладке
  });
}

boot().catch(e => {
  console.error(e);
  showMessage(S.loadError, S.reload, () => location.reload());
});
