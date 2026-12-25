// Лист приёма пищи: новый по фото, новый по описанию, незаконченный расчёт или уже записанный.
import { h, clear, icon, iconBtn, sheet, toast, dismissUndo, confirmDialog, haptic, parseNum, fmtNum } from "./ui.js";
import { uid } from "./store.js";
import { storageWarning } from "./db.js";
import { FOOD_PREFIX, NUTRIENTS, cleanItem, isEmptyItem, scaleItem, portionOf, totals } from "./food.js";
import { preparePhoto } from "./foodPhotos.js";
import { addJob, ask, closeView, dropJob, isRunning, run } from "./foodJobs.js";
import { openAiSettings, keyActions } from "./foodSettings.js";
import { foodStrings } from "./foodStrings.js";

const PORTIONS = [[0.5, "½"], [1, "1"], [1.5, "1½"], [2, "2"]];

export const macros = (S, sum) => `${S.P} ${fmtNum(sum.p)} · ${S.F} ${fmtNum(sum.f)} · ${S.C} ${fmtNum(sum.c)}`;

export function numberField(label, value, onInput) {
  const input = h("input", { type: "text", inputmode: "decimal", autocomplete: "off", placeholder: "0", value: value ? fmtNum(value) : "" });
  // Как в подходах тренировки: выделяем сразу и ещё раз после касания, но набор отменяет второе выделение.
  let timer = null;
  input.addEventListener("focus", () => { input.select(); clearTimeout(timer); timer = setTimeout(() => input.select(), 0); });
  input.addEventListener("input", () => { clearTimeout(timer); onInput(Math.max(0, parseNum(input.value) ?? 0)); });
  return { input, set: v => { input.value = v ? fmtNum(v) : ""; }, el: h("label", { class: "field mini" }, h("span", {}, label), input) };
}

/** app: { day(), save(meal), remove(meal), thumb(id, cls), keepThumb(id, blob) }. Без meal, file и job — описание словами. */
export function openMeal({ meal = null, file = null, job = null }, app) {
  const S = foodStrings();
  dismissUndo(); // иначе «Отменить» восемь секунд закрывает собой кнопку «Сохранить»
  const isNew = !meal, byText = isNew && !file && !job?.base64;
  const draft = meal ? { ...meal, items: meal.items.map(it => ({ ...it })) }
    : { id: job?.id || FOOD_PREFIX + uid(), t: job?.t ?? app.day(), title: job?.title || "", comment: "", model: "", aiKcal: null, items: (job?.items || []).map(cleanItem) };
  let preparing = !!file, photoError = false, cost = null, notFood = false, renamed = !!job?.title, shown = null, sh = null;
  let whole = null, portion = 1; // продукты целой порции, пока выбрана другая
  const busy = () => preparing || isRunning(job);

  const image = file ? h("img", { class: "fd-photo", alt: S.photoAlt, hidden: true }) : app.thumb(draft.id, "fd-photo");
  const status = h("div", { class: "fd-status", role: "status" });
  const titleInput = h("input", { type: "text", maxlength: 80, autocomplete: "off", placeholder: S.untitled });
  titleInput.addEventListener("input", () => { draft.title = titleInput.value; renamed = !!draft.title.trim(); });
  const portions = h("div", { class: "fd-portions", role: "group", "aria-label": S.portion }, h("span", { class: "small muted" }, S.portion),
    ...PORTIONS.map(([k, label]) => h("button", { class: "btn small", type: "button", dataset: { k }, onclick: () => setPortion(k) }, label)));
  const itemsBox = h("div", { class: "fd-items" });
  const scaleHint = h("p", { class: "small muted" }, S.scaleHint);
  const totalLine = h("p", { class: "fd-total" });
  const hintInput = h("input", { type: "text", maxlength: 300, autocomplete: "off", placeholder: byText ? S.describePlaceholder : S.hintPlaceholder, value: job?.hint || "" });
  hintInput.addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); analyze(); } });
  const recalcBtn = h("button", { class: "btn" + (byText ? " primary" : ""), type: "button", onclick: () => analyze() }, icon("refresh", 18), byText ? S.count : S.recalc);
  const refine = h("div", { class: "fd-refine" + (byText ? " first" : "") }, h("label", { class: "field" }, h("span", {}, byText ? S.describeLabel : S.hintLabel), hintInput), recalcBtn);
  const saveBtn = h("button", { class: "btn primary grow", type: "button", onclick: save }, S.save);
  const removeBtn = h("button", { class: "btn danger-ghost", type: "button", onclick: () => {
    if (meal) app.remove(meal); else dropJob(job.id);
    sh.close();
  } }, S.remove);
  const actions = h("div", { class: "row gap" }, removeBtn, saveBtn);
  const form = h("div", { class: "stack" },
    h("label", { class: "field" }, h("span", {}, S.titleLabel), titleInput),
    portions, itemsBox, scaleHint,
    h("button", { class: "btn", type: "button", onclick: () => {
      touched();
      draft.items.push(cleanItem({}));
      paintItems();
      itemsBox.lastElementChild.querySelector("input").focus();
    } }, icon("plus", 18), S.addItem),
    totalLine);

  const filledItems = () => draft.items.map(cleanItem).filter(it => !isEmptyItem(it));
  const snapshot = () => JSON.stringify([draft.title, filledItems()]);

  function paintPortions() {
    portions.hidden = !filledItems().length;
    for (const btn of portions.querySelectorAll("button")) btn.setAttribute("aria-pressed", String(Number(btn.dataset.k) === portion));
  }

  function setPortion(k) {
    whole ??= draft.items.map(cleanItem);
    portion = k;
    draft.items = whole.map(it => portionOf(it, k));
    haptic("light");
    paintItems();
  }

  /** Правка руками: введённые числа и есть новая целая порция. */
  function touched() { whole = null; portion = 1; paintPortions(); }

  function paintTotal() {
    const sum = totals(draft.items);
    clear(totalLine).append(h("span", {}, S.total), h("strong", {}, `${sum.kcal} ${S.kcal}`), h("small", { class: "muted" }, macros(S, sum)));
    paintPortions();
  }

  function itemCard(item) {
    let base = { ...item };
    const name = h("input", { type: "text", maxlength: 80, autocomplete: "off", value: item.name, placeholder: S.itemName, "aria-label": S.itemName });
    name.addEventListener("input", () => { item.name = name.value; touched(); });
    const fields = {};
    const nutrient = (key, label) => fields[key] = numberField(label, item[key], v => {
      item[key] = v;
      base = { ...item };
      touched();
      paintTotal();
    });
    fields.grams = numberField(`${S.weight}, ${S.g}`, item.grams, v => {
      const scaled = scaleItem(base, v);
      for (const k of NUTRIENTS) { item[k] = scaled[k]; fields[k].set(scaled[k]); }
      item.grams = v;
      touched();
      paintTotal();
    });
    nutrient("kcal", S.kcal); nutrient("p", S.P); nutrient("f", S.F); nutrient("c", S.C);
    return h("div", { class: "fd-item" },
      h("div", { class: "row gap" }, name, iconBtn("trash", S.removeItem, () => {
        draft.items.splice(draft.items.indexOf(item), 1);
        touched();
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
    const wait = busy(), error = photoError ? { code: "photo" } : job?.error, lines = [];
    const button = (label, onclick) => h("button", { class: "btn small", type: "button", onclick }, label);
    if (wait) lines.push(h("p", { class: "fd-busy" }, icon("refresh", 18), draft.items.length ? S.recalculating : S.thinking));
    else if (error?.code === "nokey") lines.push(h("p", {}, S.needKey), keyActions(retry));
    else if (error) {
      lines.push(h("p", { class: "fd-error" }, S.errors[error.code] || S.errors.request),
        error.detail ? h("p", { class: "small muted" }, error.detail) : null,
        job ? h("div", { class: "row gap" }, button(S.retry, retry),
          ["key", "denied", "model", "credit"].includes(error.code) ? button(S.aiTitle, () => openAiSettings(retry)) : null) : null);
    } else {
      if (notFood) lines.push(h("p", {}, byText ? S.notFoodText : S.notFood));
      else if (draft.comment) lines.push(h("p", {}, draft.comment));
      const sum = totals(draft.items).kcal;
      const facts = [draft.aiKcal !== null && !notFood && (!isNew || draft.aiKcal !== sum) ? S.aiSaid(draft.aiKcal) : "",
        cost !== null ? S.cost(draft.model, fmtNum(cost < 0.01 ? cost.toFixed(4) : cost.toFixed(3))) : ""].filter(Boolean);
      if (facts.length) lines.push(h("p", { class: "small muted" }, facts.join(". ")));
    }
    clear(status).append(...lines.filter(Boolean));
    status.hidden = !status.childElementCount;
    // Пока первого ответа нет, править нечего. При пересчёте форма остаётся видна, но не меняется.
    form.hidden = actions.hidden = wait && !filledItems().length;
    form.inert = wait;
    refine.hidden = byText ? form.hidden : !job || form.hidden;
    recalcBtn.disabled = hintInput.disabled = saveBtn.disabled = wait;
    removeBtn.hidden = isNew && !job?.error;
  }

  function apply(answer) {
    shown = answer;
    notFood = !answer.isFood;
    cost = answer.cost;
    draft.comment = answer.comment;
    draft.model = answer.model;
    if (answer.isFood) {
      draft.items = answer.items.map(cleanItem);
      if (!renamed) draft.title = answer.title || draft.title;
      draft.aiKcal = totals(answer.items).kcal;
      titleInput.value = draft.title;
      hintInput.value = "";
      whole = null; portion = 1;
      haptic("success");
    }
    paintItems();
  }

  const view = {
    update() {
      if (sh.closed) return;
      if (job.answer && job.answer !== shown) apply(job.answer);
      if (job.error) haptic("error");
      paintStatus();
    },
    touched: () => !busy() && filledItems().length > 0
  };

  function analyze() {
    if (busy()) return;
    const hint = hintInput.value.trim();
    if (!job) {
      if (!hint) { haptic("error"); toast(S.describeFirst); hintInput.focus(); return; }
      job = addJob({ id: draft.id, t: draft.t, base64: "", view });
    }
    ask(job, { hint, items: filledItems(), title: renamed ? draft.title.trim() : "" });
  }

  function retry() {
    if (sh.closed) return;
    if (hintInput.value.trim() === job.hint) run(job); else analyze();
  }

  function save() {
    const items = filledItems();
    if (!items.length) { haptic("error"); toast(S.needItem); return; }
    const title = draft.title.trim() || items.map(it => it.name).filter(Boolean).slice(0, 3).join(", ").slice(0, 80);
    app.save({ ...draft, title, items });
    if (job) dropJob(job.id);
    haptic("success");
    toast(storageWarning() ? S.storageFull : navigator.onLine ? S.saved : S.savedOffline);
    sh.close();
  }

  // Снимок становится расчётом, даже если лист уже закрыли.
  async function takePhoto() {
    const ready = await preparePhoto(file).catch(() => null);
    preparing = false;
    if (!ready) { photoError = true; if (!sh.closed) paintStatus(); else toast(S.errors.photo); return; }
    app.keepThumb(draft.id, ready.thumb);
    image.src = `data:image/jpeg;base64,${ready.base64}`;
    image.hidden = false;
    job = addJob({ id: draft.id, t: draft.t, base64: ready.base64, view: sh.closed ? null : view });
    ask(job, { hint: "", items: [], title: "" });
  }

  const initial = snapshot();
  sh = sheet(h("div", { class: "stack fd-sheet" }, image, byText ? refine : null, status, form, byText ? null : refine, actions), {
    title: isNew ? S.newMeal : S.meal, full: true,
    beforeClose: async () => {
      if (busy()) return true; // досчитается и запишется само
      const same = snapshot() === initial;
      if (same && !job?.answer) return true; // незаконченный расчёт остаётся в списке дня
      if (!same && !(await confirmDialog(S.discard, { ok: S.discardOk }))) return false;
      if (job) dropJob(job.id);
      return true;
    },
    onClose: () => {
      if (busy()) toast(S.background);
      if (job) closeView(job);
    }
  });
  titleInput.value = draft.title;
  if (byText && !draft.items.length) draft.items.push(cleanItem({}));
  if (job) { job.view = view; if (job.base64) image.src = `data:image/jpeg;base64,${job.base64}`; }
  paintItems();
  paintStatus();
  if (job && !job.error && !isRunning(job)) view.update();
  if (file) takePhoto();
}
