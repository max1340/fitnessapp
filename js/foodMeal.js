// Лист приёма пищи: новый по фото, новый по описанию, незаконченный расчёт или уже записанный.
// Сразу видно только название и калории; числа каждого продукта открываются нажатием на его строку.
import { h, clear, icon, sheet, toast, dismissUndo, confirmDialog, haptic } from "./ui.js";
import { uid } from "./store.js";
import { storageWarning } from "./db.js";
import { FOOD_PREFIX, NUTRIENTS, cleanItem, isEmptyItem, scaleItem, portionOf, totals } from "./food.js";
import { preparePhoto } from "./foodPhotos.js";
import { addJob, ask, closeView, dropJob, isRunning, run } from "./foodJobs.js";
import { openAiSettings, keyActions } from "./foodSettings.js";
import { group, macroGrid, numberRow, row } from "./foodList.js";
import { foodStrings } from "./foodStrings.js";

const PORTIONS = [[0.5, "½"], [1, "1"], [1.5, "1½"], [2, "2"]];

/** app: { day(), save(meal), remove(meal), thumb(id, cls), keepThumb(id, blob) }. Без meal, file и job — описание словами. */
export function openMeal({ meal = null, file = null, job = null }, app) {
  const S = foodStrings();
  dismissUndo(); // иначе «Отменить» восемь секунд закрывает собой кнопку «Сохранить»
  const isNew = !meal, byText = isNew && !file && !job?.base64;
  const draft = meal ? { ...meal, items: meal.items.map(it => ({ ...it })) }
    : { id: job?.id || FOOD_PREFIX + uid(), t: job?.t ?? app.day(), title: job?.title || "", comment: "", model: "", aiKcal: null, items: (job?.items || []).map(cleanItem) };
  let preparing = !!file, photoError = false, notFood = false, renamed = !!job?.title, shown = null, sh = null;
  let whole = null, portion = 1; // продукты целой порции, пока выбрана другая
  const busy = () => preparing || isRunning(job);
  const button = (label, cls, onclick) => h("button", { class: "btn " + cls, type: "button", onclick }, label);

  const image = file ? h("img", { class: "fd-photo", alt: S.photoAlt, hidden: true }) : app.thumb(draft.id, "fd-photo");
  const shot = h("div", { class: "fd-shot" }, image);
  const status = h("div", { class: "fd-status", role: "status" });

  const title = h("textarea", { class: "fd-title", rows: 1, maxlength: 80, autocomplete: "off", placeholder: S.untitled, "aria-label": S.titleLabel });
  title.addEventListener("input", () => { draft.title = title.value.replace(/\s+/g, " "); renamed = !!draft.title.trim(); fitTitle(); paint(); });
  title.addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); title.blur(); } });
  const total = h("p", { class: "fd-total" });
  const macros = h("div", {});
  const portions = h("div", { class: "fd-seg", role: "group", "aria-label": S.portion },
    PORTIONS.map(([k, label]) => h("button", { type: "button", dataset: { k }, onclick: () => setPortion(k) }, label)));
  const itemsBox = h("div", {});
  const form = h("div", { class: "stack" }, h("div", { class: "fd-result" }, title, total, macros),
    group(h("div", { class: "fd-row" }, h("span", { class: "grow" }, S.portion), portions)), itemsBox);

  // Слова человека: описание вместо снимка или уточнение, если на снимке не видно еды.
  const words = (value, submit, attrs) => {
    const input = h("textarea", { rows: 3, maxlength: 300, autocomplete: "off", value, ...attrs });
    input.addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); submit(); } });
    return input;
  };
  const askText = byText ? S.describeLabel : S.whatLabel;
  const hintInput = words(job?.hint || "", analyze, { placeholder: S.describePlaceholder, "aria-label": askText });
  const askBox = h("div", { class: "stack fd-ask" }, h("h2", {}, askText), hintInput, button(S.count, "primary", analyze));
  const refineRow = group(row(S.refine, refine, { lead: icon("pencil", 20), mark: null }));

  const manualBtn = button(S.manualLong, "fd-quiet", addItem);
  const removeBtn = button(S.remove, "fd-quiet fd-danger", () => {
    if (meal) app.remove(meal); else dropJob(job.id);
    sh.close();
  });
  const saveBtn = button(S.save, "primary", save);
  const foot = h("div", { class: "fd-foot" }, saveBtn);

  const filledItems = () => draft.items.map(cleanItem).filter(it => !isEmptyItem(it));
  const snapshot = () => JSON.stringify([draft.title, filledItems()]);
  const initial = snapshot();

  /** Название переносится на вторую строку. Новые браузеры растягивают поле сами (field-sizing в food.css). */
  function fitTitle() {
    if (globalThis.CSS?.supports?.("field-sizing", "content")) return;
    title.style.height = "0";
    title.style.height = title.scrollHeight + "px";
  }

  function setPortion(k) {
    whole ??= draft.items.map(cleanItem);
    portion = k;
    draft.items = whole.map(it => portionOf(it, k));
    haptic("light");
    paintItems();
  }

  /** Правка руками: введённые числа и есть новая целая порция. */
  function touched() { whole = null; portion = 1; }

  function addItem() {
    const item = cleanItem({});
    draft.items.push(item);
    editItem(item, true);
  }

  /** Числа одного продукта. Закрыть лист — значит согласиться с ними, поэтому отдельного сохранения нет. */
  function editItem(item, fresh = false) {
    let base = { ...item }, removed = false;
    const before = JSON.stringify(item), fields = {};
    const name = h("input", { type: "text", maxlength: 80, autocomplete: "off", value: item.name, placeholder: S.itemName, "aria-label": S.itemName });
    name.addEventListener("input", () => { item.name = name.value; });
    const nutrient = (key, label, unit) => fields[key] = numberRow(label, unit, item[key], v => { item[key] = v; base = { ...item }; });
    fields.grams = numberRow(S.weight, S.g, item.grams, v => {
      const scaled = scaleItem(base, v);
      for (const k of NUTRIENTS) { item[k] = scaled[k]; fields[k].set(scaled[k]); }
      item.grams = v;
    });
    nutrient("kcal", S.calories, S.kcal); nutrient("p", S.protein, S.g); nutrient("f", S.fat, S.g); nutrient("c", S.carbs, S.g);
    const one = sheet(h("div", { class: "stack fd-form" },
      group(h("div", { class: "fd-row" }, name)),
      group(["grams", ...NUTRIENTS].map(k => fields[k].el), { note: fresh ? null : S.scaleHint, cls: "fd-fields" }),
      button(S.done, "primary", () => one.close()),
      fresh ? null : button(S.removeItem, "fd-quiet fd-danger", () => { removed = true; one.close(); })), {
      title: S.itemTitle,
      onClose: () => {
        const i = draft.items.indexOf(item);
        if (i >= 0 && (removed || isEmptyItem(cleanItem(item)))) draft.items.splice(i, 1);
        if (removed || JSON.stringify(item) !== before) touched();
        paintItems();
      }
    });
    if (fresh) name.focus({ preventScroll: true });
  }

  function paintItems() {
    const sum = totals(draft.items);
    clear(total).append(h("strong", {}, String(sum.kcal), h("small", {}, ` ${S.kcal}`)));
    clear(macros).append(macroGrid(sum));
    for (const btn of portions.children) btn.setAttribute("aria-pressed", String(Number(btn.dataset.k) === portion));
    clear(itemsBox).append(group([...draft.items.map(item => row(item.name || S.itemTitle, () => editItem(item),
      { sub: item.grams ? `${Math.round(item.grams)} ${S.g}` : "", value: `${Math.round(item.kcal)} ${S.kcal}`, cls: "fd-item" })),
    row(S.addItem, addItem, { lead: icon("plus", 20), mark: null })], { title: S.items, note: draft.comment }));
    paint();
  }

  /** Что сейчас показать: ожидание, ошибку, вопрос «что вы съели» или готовый расчёт. */
  function paint() {
    const wait = busy(), has = filledItems().length > 0, error = photoError ? { code: "photo" } : job?.error, lines = [];
    if (wait) lines.push(h("p", { class: "fd-busy" }, icon("refresh", 18), has ? S.recalculating : S.thinking), has ? null : h("p", { class: "small muted" }, S.canClose));
    else if (error?.code === "nokey") lines.push(h("p", {}, S.needKey), keyActions(retry));
    else if (error) {
      lines.push(h("p", {}, S.errors[error.code] || S.errors.request), error.detail ? h("p", { class: "small muted" }, error.detail) : null,
        job ? h("div", { class: "row gap" }, button(S.retry, "small", retry),
          ["key", "denied", "model", "credit"].includes(error.code) ? button(S.settings, "small", () => openAiSettings(retry)) : null) : null);
    } else if (notFood) lines.push(h("p", {}, byText ? S.notFoodText : S.notFood));
    clear(status).append(...lines.filter(Boolean));
    status.hidden = !status.childElementCount;
    shot.classList.toggle("busy", wait);

    form.hidden = !has;
    form.inert = wait; // при пересчёте числа видны, но не меняются
    askBox.hidden = wait || has || !(byText || (job && !error));
    refineRow.hidden = wait || !has || !job;
    manualBtn.hidden = has || wait;
    removeBtn.hidden = isNew && !job?.error;
    foot.hidden = !has || (!isNew && snapshot() === initial); // в сохранённой записи кнопка появляется вместе с правкой
    saveBtn.disabled = wait;
    if (has) fitTitle();
  }

  function apply(answer) {
    shown = answer;
    notFood = !answer.isFood;
    draft.comment = answer.comment;
    draft.model = answer.model;
    if (answer.isFood) {
      draft.items = answer.items.map(cleanItem);
      if (!renamed) draft.title = answer.title || draft.title;
      draft.aiKcal = totals(answer.items).kcal;
      title.value = draft.title;
      hintInput.value = "";
      touched();
      haptic("success");
    }
    paintItems();
  }

  const view = {
    update() {
      if (sh.closed) return;
      if (job.answer && job.answer !== shown) apply(job.answer);
      if (job.error) haptic("error");
      paint();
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
    hintInput.blur(); // клавиатура закрывала бы ответ
    ask(job, { hint, items: filledItems(), title: renamed ? draft.title.trim() : "" });
  }

  /** Поправить готовый расчёт словами: ИИ пересчитает с учётом уточнения. */
  function refine() {
    const submit = () => {
      if (!input.value.trim()) { input.focus(); return; }
      hintInput.value = input.value;
      one.close();
      analyze();
    };
    const input = words(hintInput.value, submit, { placeholder: S.hintPlaceholder, "aria-label": S.hintLabel });
    const one = sheet(h("div", { class: "stack fd-form" }, input, button(S.recalc, "primary", submit)), { title: S.hintLabel });
    input.focus({ preventScroll: true });
  }

  function retry() {
    if (sh.closed) return;
    if (hintInput.value.trim() === job.hint) run(job); else analyze();
  }

  function save() {
    const items = filledItems();
    const name = draft.title.trim() || items.map(it => it.name).filter(Boolean).slice(0, 3).join(", ").slice(0, 80);
    app.save({ ...draft, title: name, items });
    if (job) dropJob(job.id);
    haptic("success");
    toast(storageWarning() ? S.storageFull : navigator.onLine ? S.saved : S.savedOffline);
    sh.close();
  }

  // Снимок становится расчётом, даже если лист уже закрыли.
  async function takePhoto() {
    const ready = await preparePhoto(file).catch(() => null);
    preparing = false;
    if (!ready) { photoError = true; if (!sh.closed) paint(); else toast(S.errors.photo); return; }
    app.keepThumb(draft.id, ready.thumb);
    image.src = `data:image/jpeg;base64,${ready.base64}`;
    image.hidden = false;
    job = addJob({ id: draft.id, t: draft.t, base64: ready.base64, view: sh.closed ? null : view });
    ask(job, { hint: "", items: [], title: "" });
  }

  sh = sheet(h("div", { class: "stack fd-sheet" }, shot, status, form, askBox, refineRow, manualBtn, removeBtn, foot), {
    title: isNew ? S.newMeal : S.meal, full: true, bodyClass: "fd-body",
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
  sh.el.classList.add("fd-meal-sheet"); // название блюда крупно стоит ниже, второй заголовок не нужен
  title.value = draft.title;
  if (job) { job.view = view; if (job.base64) image.src = `data:image/jpeg;base64,${job.base64}`; }
  paintItems();
  if (job && !job.error && !isRunning(job)) view.update();
  if (file) takePhoto();
  else if (byText && !job) hintInput.focus({ preventScroll: true });
}
