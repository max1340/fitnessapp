// Карточка упражнения с сетами. Используется и в активной тренировке, и в редактировании истории.
import { h, icon, iconBtn, fmtNum, fmtRest, parseNum, toast, haptic, sheet, showUndoSnackbar } from "../ui.js";
import { state, getExercise, stepFor, unitLabel, fmtWeight, warmupSymbol } from "../store.js";
import { effectiveWeightKg, toKg, epley, MAX_E1RM_REPS } from "../metrics.js";
import { openExerciseHistory } from "./exercises.js";
import { t, isEn, localizeHintString } from "../i18n.js";

let stopRepeat = null;
const round = n => Math.round(n * 100) / 100;
const COACH_WARMUP_KEY = "fitness.coachmark.warmup";

/** Рассчитывает блины на одну сторону для штанговых упражнений */
export function calcPlates(totalWeight, unit = "kg") {
  const isLb = unit === "lb";
  const bar = isLb ? 45 : 20;
  if (!Number.isFinite(totalWeight) || totalWeight > 5000 || totalWeight <= bar) return null;
  let side = Math.round(((totalWeight - bar) / 2) * 100) / 100;
  if (side <= 0) return null;
  const available = isLb ? [45, 35, 25, 10, 5, 2.5] : [25, 20, 15, 10, 5, 2.5, 1.25];
  const used = [];
  for (const p of available) {
    while (side >= p - 1e-6) {
      used.push(p);
      side = Math.round((side - p) * 100) / 100;
    }
  }
  if (!used.length || Math.abs(totalWeight - bar - 2 * used.reduce((a,b) => a+b, 0)) > 1e-6) return null;
  return used.join("+");
}

/** Проверяет, побил ли выполненный рабочий сет исторический рекорд упражнения. */
export function checkSetPR(set, unit, basePr, entry = { unit }, bodyweightKg = 0) {
  if (!basePr || !set || !set.done || set.isWarmup || !(set.reps > 0)) return null;
  if (basePr.weightKg === null && basePr.e1rmKg === null) return null;
  const wKg = toKg(set.weight ?? 0, unit);
  const load = effectiveWeightKg(set, entry, bodyweightKg);
  if (!(load > 0)) return null;
  const beatW = basePr.weightKg !== null && wKg > basePr.weightKg + 1e-6;
  const e1 = set.reps <= MAX_E1RM_REPS ? epley(load, set.reps) : null;
  const beatE1 = e1 !== null && basePr.e1rmKg !== null && e1 > basePr.e1rmKg + 1e-6;
  if (!beatW && !beatE1) return null;
  return { beatW, beatE1, wKg, e1 };
}

/**
 * entry — объект записи (мутируется напрямую).
 * ctx: { index, count, key, reorder:bool, collapsible:bool, prBaseline, onChange(), rerender(), onSetDone(entry,set,pr), onMove(d), onSkip(), onRemove() }
 */
export function entryCard(entry, ctx) {
  const cardKey = ctx.key || String(ctx.index);
  if (entry.skipped) {
    return h("article", { class: "entry skipped", dataset: { key: cardKey } },
      h("div", { class: "entry-head" },
        ctx.reorder ? h("button", { class: "btn icon drag-handle", type: "button", "aria-label": t("entry.dragAria") }, icon("drag", 18)) : null,
        h("div", { class: "grow" }, h("strong", {}, `${ctx.index + 1}. ${entry.exerciseName}`), h("small", { class: "muted" }, t("entry.skipped"))),
        h("button", { class: "btn small", type: "button", onclick: () => { entry.skipped = false; ctx.onChange(); ctx.rerender(); } }, t("entry.restore"))));
  }

  const unit = entry.unit, step = stepFor(unit);
  const initialAllDone = ctx.collapsible !== false && entry.sets.length > 0 && entry.sets.every(s => s.done);
  const isBarbell = /штан|гриф|barbell|bench\s*press|жим\s*лежа|жим\s*лёжа|присед|squat|deadlift|становая|тяга\s*в\s*наклоне/i.test(entry.exerciseName || "") && !/гантел|db|dumbbell|кроссов|кабел|cable|блок/i.test(entry.exerciseName || "");

  const setsBox = h("div", { class: "sets" });
  // сет → функция, которая показывает новое значение, не перерисовывая строку
  const showWeight = new Map();
  const showReps = new Map();
  const askReps = new Map();
  const manualButtons = new Map();
  const autoReps = new WeakMap();
  const refreshRows = new Map();
  let currentSet, updatePrevious;
  const tr = (ru, en) => isEn() ? en : ru;
  function selectSet(set) {
    if (!ctx.live) return;
    currentSet = set;
    updatePrevious?.(set);
    const rows = setsBox.querySelectorAll(".set");
    entry.sets.forEach((s, i) => rows[i]?.classList.toggle("is-current", s === set));
  }

  // Новый вес автоматически переносится на следующие невыполненные сеты, которые его ещё не меняли
  function propagateWeight(fromIdx, oldVal) {
    const nv = entry.sets[fromIdx].weight;
    for (let j = fromIdx + 1; j < entry.sets.length; j++) {
      const s = entry.sets[j];
      if (s.done || s.isWarmup || entry.sets[fromIdx].isWarmup) continue;
      if (s.weight === oldVal || s.weight == null) {
        s.weight = nv;
        showWeight.get(s)?.(nv);
      }
    }
  }

  // Повторы переносятся в следующие пустые (не заполненные) рабочие сеты
  function propagateReps(fromIdx) {
    const nv = entry.sets[fromIdx].reps;
    const source = entry.sets[fromIdx];
    autoReps.delete(source);
    if (source.isWarmup) return;
    for (let j = fromIdx + 1; j < entry.sets.length; j++) {
      const s = entry.sets[j];
      if (s.done || s.isWarmup) continue;
      if (s.reps == null || autoReps.get(s) === source) {
        autoReps.set(s, source);
        s.reps = nv;
        showReps.get(s)?.(nv);
      }
    }
  }

  function stepper(set, key, stepSize, placeholder, label) {
    // Повторы — целые; у веса два знака после запятой. Верхняя граница отсекает опечатки вроде «8080».
    const clean = v => v === null ? null
      : key === "reps" ? Math.min(999, Math.max(0, Math.trunc(v))) : Math.min(2000, Math.max(0, round(v)));
    const inp = h("input", { type: "text", inputmode: key === "reps" ? "numeric" : "decimal", autocomplete: "off", enterkeyhint: "done", value: fmtNum(set[key]), placeholder, "aria-label": label });
    const manual = ctx.live && key === "reps" ? repsControl(set, inp, label, d => bump(d)) : null;
    const show = v => { inp.value = fmtNum(v); manual?.paint(); };
    (key === "weight" ? showWeight : showReps).set(set, show);
    function update(value, syncInput) {
      const idx = entry.sets.indexOf(set);
      if (idx < 0) return;
      const old = set[key];
      set[key] = value;
      if (syncInput) show(value);
      else manual?.paint();
      if (key === "weight") propagateWeight(idx, old);
      else propagateReps(idx);
      ctx.onChange();
      // Keep the focused input and the pressed button mounted.
      refreshRows.forEach(refresh => refresh());
    }
    // Select at once, and again after the tap has moved the caret. Typing cancels
    // the second one: it would select the first digit, and the next would erase it.
    let selectTimer = null;
    inp.addEventListener("input", () => { clearTimeout(selectTimer); update(clean(parseNum(inp.value)), false); });
    inp.addEventListener("change", () => show(set[key])); // показываем то, что сохранено
    inp.addEventListener("focus", () => {
      selectSet(set);
      inp.select();
      clearTimeout(selectTimer);
      selectTimer = setTimeout(() => inp.select(), 0);
    });
    const bump = d => update(clean((set[key] ?? 0) + d), true);

    // Long-press auto-increment with acceleration
    const setupAutoIncrement = (btn, delta) => {
      btn.addEventListener("pointerdown", e => {
        if (e.button !== 0 || e.isPrimary === false) return;
        stopRepeat?.();
        const controller = new AbortController();
        const options = { capture: true, signal: controller.signal };
        let timer, delay = 120, count = 0;
        const stop = () => {
          controller.abort();
          clearTimeout(timer);
          if (stopRepeat === stop) stopRepeat = null;
        };
        const end = ev => { if (ev.pointerId === e.pointerId && (ev.type !== "pointerleave" || ev.target === btn)) stop(); };
        stopRepeat = stop;
        if (btn.hasPointerCapture?.(e.pointerId) === false && e.pointerType === "mouse") {
          btn.setPointerCapture(e.pointerId);
          btn.addEventListener("pointermove", ev => {
            if (ev.pointerId !== e.pointerId) return;
            const r = btn.getBoundingClientRect();
            if (!ev.buttons || ev.clientX < r.left || ev.clientX > r.right || ev.clientY < r.top || ev.clientY > r.bottom) stop();
          }, options);
        }
        for (const type of ["pointerup", "pointercancel"]) window.addEventListener(type, end, options);
        for (const type of ["pointerleave", "lostpointercapture"]) btn.addEventListener(type, end, options);
        for (const type of ["blur", "pagehide"]) window.addEventListener(type, stop, options);
        document.addEventListener("visibilitychange", stop, options);
        const repeat = () => {
          if (!btn.isConnected || document.hidden || !entry.sets.includes(set)) return stop();
          bump(delta);
          if (++count % 6 === 0) delay = Math.max(40, delay - 25);
          if (!controller.signal.aborted) timer = setTimeout(repeat, delay);
        };
        haptic("light");
        bump(delta);
        timer = setTimeout(repeat, 460);
      });
      btn.addEventListener("click", e => { if (e.detail === 0) bump(delta); });
    };

    const minusBtn = h("button", { class: "btn step", type: "button", "aria-label": t("entry.minusAria", { label }) }, icon("minus", 14));
    const plusBtn = h("button", { class: "btn step", type: "button", "aria-label": t("entry.plusAria", { label }) }, icon("plus", 14));

    setupAutoIncrement(minusBtn, -stepSize);
    setupAutoIncrement(plusBtn, stepSize);

    return h("div", { class: "stepper" }, minusBtn, manual?.value, inp, plusBtn);
  }

  /**
   * Повторы в текущей тренировке: касание числа только выбирает сет, поэтому показываем обычный текст.
   * Поле ввода появляется на его месте по кнопке с клавиатурой — иначе телефон открывал бы её при каждом касании.
   */
  function repsControl(set, inp, label, bump) {
    inp.hidden = true;
    const value = h("div", { class: "reps-value", role: "spinbutton", tabindex: "0", "aria-label": label, "aria-valuemin": "0", "aria-valuemax": "999" });
    const button = h("button", { class: "reps-manual", type: "button" });
    // Кнопка не забирает фокус у поля: иначе «Готово» сначала закрыло бы ввод, а затем открыло его снова.
    button.addEventListener("mousedown", e => e.preventDefault());
    button.addEventListener("click", () => (inp.hidden ? open() : close()));
    function paint() {
      value.textContent = set.reps == null ? "0" : fmtNum(set.reps);
      value.classList.toggle("is-empty", set.reps == null);
      value.setAttribute("aria-valuenow", String(set.reps ?? 0));
      value.setAttribute("aria-valuetext", set.reps == null ? tr("не указано", "not set") : fmtNum(set.reps));
      if (set.reps > 0) { value.classList.remove("is-missing"); value.removeAttribute("aria-invalid"); }
    }
    function sync() {
      value.hidden = !inp.hidden;
      button.replaceChildren(icon(inp.hidden ? "keyboard" : "check", 16), inp.hidden ? tr("Ввести", "Type") : t("common.done"));
      button.setAttribute("aria-label", inp.hidden ? tr("Ввести повторы с клавиатуры", "Type reps") : tr("Закончить ввод повторов", "Finish typing reps"));
    }
    function open() {
      inp.hidden = false;
      sync();
      inp.focus(); // сразу, в обработчике касания: позже iOS клавиатуру не откроет
    }
    function close(refocus = false) {
      if (inp.hidden) return;
      inp.hidden = true; // скрытое поле теряет фокус, и клавиатура закрывается
      inp.blur();
      show();
      if (refocus) value.focus({ preventScroll: true });
    }
    function show() { inp.value = fmtNum(set.reps); paint(); sync(); }
    inp.addEventListener("blur", () => close());
    inp.addEventListener("keydown", e => {
      if (e.key !== "Enter" && e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation(); // Enter подтверждает число, а не отмечает сет
      close(true);
    });
    value.addEventListener("focus", () => { if (value.matches(":focus-visible")) selectSet(set); });
    value.addEventListener("keydown", e => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const step = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 }[e.key];
      if (step) { e.preventDefault(); bump(step); }
      else if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); open(); }
      else if (/^\d$/.test(e.key)) open(); // цифра попадёт уже в поле и заменит прежнее число
    });
    askReps.set(set, () => {
      selectSet(set);
      value.classList.add("is-missing");
      value.setAttribute("aria-invalid", "true");
      value.focus({ preventScroll: true });
      value.scrollIntoView?.({ block: "nearest" });
      toast(tr("Укажите повторы", "Enter the reps"));
    });
    manualButtons.set(set, button);
    paint();
    sync();
    return { value, paint };
  }

  function attachSwipeDelete(row, bg, iconWrap, onDelete) {
    let startX = 0, startY = 0, dx = 0, swiping = false, crossed = false;
    row.addEventListener("pointerdown", e => {
      if (e.target.closest("input, button, .reps-value")) return;
      startX = e.clientX; startY = e.clientY; dx = 0; swiping = false; crossed = false;
      const move = ev => {
        if (ev.pointerId !== e.pointerId) return;
        const curX = ev.clientX - startX, curY = ev.clientY - startY;
        if (!swiping) {
          if (Math.abs(curY) > 10 && Math.abs(curY) > Math.abs(curX)) { cleanup(); return; }
          if (curX < -14 && Math.abs(curX) > Math.abs(curY) * 1.3) {
            swiping = true;
            row.style.transition = "none";
          }
        }
        if (swiping) {
          dx = Math.max(-120, Math.min(0, curX));
          row.style.transform = `translateX(${dx}px)`;
          const ratio = Math.min(1, Math.abs(dx) / 70);
          bg.style.opacity = String(Math.min(1, Math.abs(dx) / 36));
          iconWrap.style.transform = `scale(${(0.75 + ratio * 0.35).toFixed(2)})`;
          if (dx < -70 && !crossed) {
            crossed = true;
            bg.classList.add("armed");
            haptic("medium");
          } else if (dx >= -70 && crossed) {
            crossed = false;
            bg.classList.remove("armed");
            haptic("light");
          }
        }
      };
      const end = ev => {
        if (ev.pointerId !== e.pointerId) return;
        cleanup();
        if (!swiping) return;
        row.style.transition = "transform .18s cubic-bezier(.2, .8, .2, 1), opacity .18s ease";
        if (ev.type === "pointerup" && dx < -70 && entry.sets.length > 1) {
          haptic("warning");
          row.style.transform = "translateX(-105%)";
          row.style.opacity = "0";
          setTimeout(onDelete, 160);
        } else {
          row.style.transform = "";
          bg.style.opacity = "0";
          bg.classList.remove("armed");
          iconWrap.style.transform = "";
        }
      };
      const cleanup = () => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", end);
        window.removeEventListener("pointercancel", end);
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", end);
      window.addEventListener("pointercancel", end);
    });
  }

  // Кружок статуса упражнения: пустой контур -> точка в процессе -> залитый черный с галочкой
  const doneCheckEl = h("span", { class: "entry-status-circle status-empty", role: "img" });
  function updateEntryStatus() {
    const total = entry.sets.length;
    const doneCount = entry.sets.filter(s => s.done).length;
    doneCheckEl.className = "entry-status-circle";
    if (doneCount === 0 || total === 0) {
      doneCheckEl.classList.add("status-empty");
      doneCheckEl.setAttribute("aria-label", t("entry.statusNotStarted"));
      doneCheckEl.setAttribute("title", t("entry.statusNotStarted"));
      doneCheckEl.replaceChildren();
    } else if (doneCount === total) {
      doneCheckEl.classList.add("status-done");
      doneCheckEl.setAttribute("aria-label", t("entry.statusDone"));
      doneCheckEl.setAttribute("title", t("entry.statusDone"));
      doneCheckEl.replaceChildren(icon("check", 14));
    } else {
      doneCheckEl.classList.add("status-in-progress");
      doneCheckEl.setAttribute("aria-label", t("entry.statusInProgress", { done: doneCount, total }));
      doneCheckEl.setAttribute("title", t("entry.statusInProgress", { done: doneCount, total }));
      doneCheckEl.replaceChildren(h("span", { class: "status-dot" }));
    }
  }

  let showWarmupCoach = !localStorage.getItem(COACH_WARMUP_KEY);

  function paintSets() {
    setsBox.replaceChildren();
    refreshRows.clear(); showWeight.clear(); showReps.clear(); askReps.clear(); manualButtons.clear();
    let n = 0;
    const wSym = warmupSymbol();
    if (ctx.live && !entry.sets.includes(currentSet)) currentSet = entry.sets.find(s => !s.done) || entry.sets.at(-1);
    updatePrevious?.(currentSet);
    entry.sets.forEach((set, i) => {
      if (!set.isWarmup) n++;
      const toggleWarm = () => {
        selectSet(set);
        set.isWarmup = !set.isWarmup;
        localStorage.setItem(COACH_WARMUP_KEY, "1");
        showWarmupCoach = false;
        ctx.onChange();
        paintSets();
      };
      const idxBtn = h("button", {
        class: "set-idx" + (set.isWarmup ? " warm" : ""), type: "button",
        title: t("entry.warmupTapTitle"), "aria-label": set.isWarmup ? t("entry.warmupAria") : t("entry.setAria", { n }),
        onclick: toggleWarm
      }, set.isWarmup ? wSym : String(n));

      const doneBtn = h("button", {
        class: "btn done-btn", type: "button", "aria-pressed": String(!!set.done), "aria-label": t("entry.setDoneAria"),
        onclick: () => toggleDone(set, row, doneBtn, rowA)
      }, icon("check", 19));

      const rowA = h("div", { class: "set-main" },
        idxBtn,
        stepper(set, "weight", step, "0", t("entry.weightLabel")),
        stepper(set, "reps", 1, "0", t("entry.repsLabel")),
        doneBtn);

      // Кнопка-чип подсказки. В текущей тренировке её нет: прошлые значения выбранного сета видны в шапке карточки.
      const showHint = !ctx.live && !!set.hint;
      const hintDiffers = () => showHint && !set.done && (
        (set.hintWeight != null && set.weight !== set.hintWeight) ||
        (set.hintReps != null && set.reps !== set.hintReps)
      );
      const hintEl = showHint
        ? h("button", {
            class: "hint-chip", type: "button", title: t("entry.applyHintTitle"),
            onclick: () => {
              const oldW = set.weight;
              if (set.hintWeight != null) { set.weight = set.hintWeight; showWeight.get(set)?.(set.weight); propagateWeight(i, oldW); }
              if (set.hintReps != null) { set.reps = set.hintReps; showReps.get(set)?.(set.reps); propagateReps(i); }
              ctx.onChange();
              paintSets();
              toast(t("entry.appliedToast", { hint: localizeHintString(set.hint) }));
            }
          }, "↺ " + localizeHintString(set.hint))
        : null;

      const prSlot = h("span", { class: "pr-slot" });
      const plateEl = h("span", { class: "plate-math" });
      const rowB = ctx.live
        ? h("div", { class: "set-sub" }, h("div", { class: "set-info" }, plateEl, prSlot), manualButtons.get(set))
        : h("div", { class: "set-sub" }, hintEl, plateEl, prSlot);
      const refresh = () => {
        const plates = isBarbell && calcPlates(set.weight, unit);
        plateEl.hidden = !plates;
        plateEl.textContent = plateEl.title = !plates ? "" : ctx.live
          ? plates.split("+").join(" + ") + " " + unitLabel(unit) + tr(" на сторону", " per side")
          : t("entry.plateSide", { plates });
        const pr = checkSetPR(set, unit, ctx.prBaseline, entry, ctx.bodyweightKg);
        prSlot.replaceChildren(pr ? h("span", { class: "pr-badge", title: t("entry.prTitle") }, "PR") : "");
        if (hintEl) hintEl.hidden = !hintDiffers();
        rowB.hidden = !(ctx.live || pr || plates || hintDiffers()); // в тренировке здесь ещё и ручной ввод
        rowB.classList.toggle("has-pr", !!pr);
      };
      refreshRows.set(set, refresh);
      refresh();

      const delSet = () => {
        const deletedIdx = entry.sets.indexOf(set);
        if (deletedIdx < 0 || entry.sets.length <= 1) return;
        const deletedSet = set;
        entry.sets.splice(deletedIdx, 1);
        ctx.onChange();
        paintSets();
        setCollapsed(!entry._expanded);
        updateEntryStatus();
        showUndoSnackbar(
          t("entry.setDeletedToast"),
          t("common.undo"),
          () => {
            entry.sets.splice(deletedIdx, 0, deletedSet);
            ctx.onChange();
            paintSets();
            setCollapsed(!entry._expanded);
            updateEntryStatus();
          },
          6000
        );
      };

      const row = h("div", { class: "set" + (set.done ? " done" : "") + (set.isWarmup ? " warm" : "") }, rowA, rowB);
      if (ctx.live) {
        row.classList.toggle("is-current", set === currentSet);
        row.addEventListener("click", ev => {
          if (!ev.target.closest("button")) selectSet(set);
        });
      }
      const bgIcon = h("span", { class: "set-swipe-icon" }, icon("trash", 18));
      const bg = h("div", { class: "set-swipe-bg", "aria-hidden": "true" }, bgIcon);
      const wrap = h("div", { class: "set-swipe-wrap" }, bg, row);
      attachSwipeDelete(row, bg, bgIcon, delSet);
      setsBox.append(wrap);
    });
  }

  let collapseTimer = null;
  function toggleDone(set, row, btn, rowA) {
    if (!set.done && !(set.reps > 0)) {
      haptic("error");
      if (ctx.live) return askReps.get(set)?.();
      const inputs = rowA.querySelectorAll("input"); inputs[1] && inputs[1].focus(); return;
    }
    clearTimeout(collapseTimer);
    set.done = !set.done;
    set.completedAt = set.done ? Date.now() : null;
    selectSet(set.done ? entry.sets.find(s => !s.done) || set : set);
    row.classList.toggle("done", set.done);
    btn.setAttribute("aria-pressed", String(set.done));
    const pr = checkSetPR(set, unit, ctx.prBaseline, entry, ctx.bodyweightKg);
    refreshRows.get(set)?.();
    const allCompleted = entry.sets.length > 0 && entry.sets.every(s => s.done);
    updateEntryStatus();
    if (!set.done) {
      haptic("light");
      setCollapsed(false);
    } else {
      haptic(pr ? "pr" : allCompleted ? "success" : "medium");
      if (ctx.collapsible !== false && allCompleted) {
        collapseTimer = setTimeout(() => setCollapsed(true), 220);
      } else {
        setCollapsed(false);
      }
    }
    ctx.onChange();
    if (set.done && ctx.onSetDone) ctx.onSetDone(entry, set, pr);
  }

  paintSets();
  updateEntryStatus();

  const note = h("input", { type: "text", class: "entry-note", value: entry.note || "", placeholder: t("entry.notePlaceholder"), "aria-label": t("entry.noteAria") });
  note.addEventListener("input", () => { entry.note = note.value; ctx.onChange(); });
  const noteWrap = h("div", { class: "entry-note-wrap" },
    h("span", { class: "entry-note-icon", "aria-hidden": "true" }, icon("pencil", 14)),
    note
  );

  const exObj = getExercise(entry.exerciseId);
  const muscle = exObj?.muscleGroup || "";
  const isBw = !!(entry.isBodyweight || exObj?.isBodyweight);
  const rawHint = (entry.sets.find(s => s.hint) || {}).hint || "";
  const firstHint = rawHint ? localizeHintString(rawHint) : "";
  const subParts = [];
  if (isBw && state.settings.bodyweightKg) subParts.push(t("entry.bwSub", { bw: fmtWeight(state.settings.bodyweightKg).replace(" ", "\u00A0") }));
  if (entry.targetReps) subParts.push(t("entry.targetSub", { target: entry.targetReps }));
  if (entry.programNote) subParts.push(entry.programNote);
  else if (firstHint) subParts.push(firstHint);

  function buildSummaryText() {
    const workSets = entry.sets.filter(s => !s.isWarmup && s.done);
    const weights = [...new Set(workSets.map(s => fmtNum(s.weight ?? 0)))].join("/");
    const reps = workSets.map(s => s.reps ?? 0).join("/");
    return workSets.length
      ? t("entry.summaryWork", { count: workSets.length, weights, u: unitLabel(unit), reps })
      : t("entry.summarySets", { count: entry.sets.length });
  }

  const progBanner = entry.progression && !entry.sets.some(s => s.done)
    ? h("button", {
        class: "prog-banner", type: "button",
        onclick: () => {
          haptic("success");
          const { nextWeight, resetReps, step: st } = entry.progression;
          entry.sets.forEach(s => {
            if (!s.isWarmup && !s.done) {
              s.weight = nextWeight;
              if (resetReps) s.reps = resetReps;
            }
          });
          entry.progression = null;
          ctx.onChange();
          ctx.rerender();
          toast(t("entry.progIncreasedToast", { step: fmtNum(st), u: unitLabel(unit) }));
        }
      }, t("entry.progBanner", {
        max: entry.progression.maxTarget,
        step: fmtNum(entry.progression.step),
        u: unitLabel(unit),
        next: fmtNum(entry.progression.nextWeight)
      }))
    : null;

  const headPrBadge = h("span", { class: "pr-badge", hidden: true }, "PR");
  const muscleTagEl = muscle ? h("span", { class: "muscle-tag" }, muscle) : null;
  const clockIconEl = h("span", { class: "entry-clock-ico", title: t("entry.restHint") }, icon("clock", 13));
  const subEl = h("span", { class: "entry-sub-text" });

  const foldBtn = h("button", {
    class: "btn icon entry-fold-btn",
    type: "button",
    hidden: !initialAllDone,
    onclick: () => setCollapsed(!article.classList.contains("collapsed"))
  }, icon("up", 20));

  const extraActions = h("div", { class: "entry-extra-actions" },
    ctx.onSwap ? iconBtn("swap", t("entry.swapHint"), ctx.onSwap) : null,
    ctx.onSkip ? iconBtn("skip", t("entry.skipHint"), ctx.onSkip) : null,
    ctx.onRemove ? iconBtn("trash", t("entry.removeEx"), ctx.onRemove) : null
  );

  const addWarmupBtn = h("button", {
    class: "btn small add-warmup-btn",
    type: "button",
    title: t("entry.addWarmupBtn"),
    onclick: () => {
      const firstWork = entry.sets.find(s => !s.isWarmup && (s.weight > 0 || s.hintWeight > 0));
      const workWeight = firstWork ? (firstWork.weight || firstWork.hintWeight || 0) : 0;
      const bar = unit === "lb" ? 45 : 20;
      const floor = isBarbell ? bar : step;
      if (!(workWeight > floor) || !(step > 0)) {
        toast(isEn() ? "Enter a working weight above " + floor + " " + unitLabel(unit) : "Укажите рабочий вес больше " + floor + " " + unitLabel(unit));
        return;
      }
      const percentages = [0.45, 0.60, 0.75, 0.85];
      const repsList = [10, 6, 4, 2];
      const newWarmups = percentages.map((pct, idx) => {
        const w = round(Math.max(floor, Math.round(workWeight * pct / step) * step));
        return {
          reps: repsList[idx],
          weight: w,
          done: false,
          isWarmup: true,
          completedAt: null,
          hint: "",
          hintWeight: w,
          hintReps: repsList[idx]
        };
      }).filter((s, i, list) => s.weight < workWeight && (!i || s.weight !== list[i-1].weight));
      if (!newWarmups.length) return;
      entry.sets.unshift(...newWarmups);
      if (ctx.live) currentSet = newWarmups[0];
      ctx.onChange();
      paintSets();
      updateEntryStatus();
      toast(t("entry.warmupAddedToast", { n: newWarmups.length }));
      haptic("success");
    }
  }, t("entry.addWarmupBtn"));

  function addSet() {
    const prev = entry.sets.at(-1);
    const added = { reps: prev?.reps ?? null, weight: prev?.weight ?? null, done: false, isWarmup: false,
      completedAt: null, hint: "", hintWeight: prev?.weight ?? null, hintReps: prev?.reps ?? null };
    entry.sets.push(added);
    if (ctx.live) currentSet = added;
    setCollapsed(false);
    ctx.onChange(); paintSets(); updateEntryStatus();
    if (ctx.live) setsBox.lastElementChild?.scrollIntoView({ block: "nearest" });
  }

  function removeLastSet() {
    if (entry.sets.length <= 1) return;
    entry.sets.pop();
    ctx.onChange(); paintSets(); updateEntryStatus();
    setCollapsed(!entry._expanded);
  }

  if (ctx.live) {
    const history = () => openExerciseHistory(entry.exerciseId, entry.exerciseName, entry.unit);
    const restBtn = h("button", { class: "live-rest", type: "button", title: t("entry.restHint"), onclick: chooseRest });
    function syncRest() {
      restBtn.replaceChildren(icon("clock", 14), fmtRest(entry.restSec ?? state.settings.restSec));
    }
    function chooseRest() {
      const value = entry.restSec ?? state.settings.restSec;
      const times = [...new Set([0, 30, 60, 90, 120, 150, 180, 240, 300, value])].sort((a, b) => a - b);
      const sh = sheet(h("div", { class: "live-options" }, times.map(sec => h("button", {
        type: "button", "aria-pressed": String(sec === value),
        onclick: () => { entry.restSec = sec; ctx.onChange(); syncRest(); sh.close(); }
      }, icon(sec === value ? "check" : "clock", 18), fmtRest(sec)))), { title: t("entry.restHint") });
    }
    syncRest();
    function actions() {
      const action = (ico, label, run, danger = false) => run && h("button", {
        type: "button", class: danger ? "live-destructive" : "",
        onclick: () => { sh.close(); run(); }
      }, icon(ico, 18), label);
      const sh = sheet(h("div", { class: "live-options" },
        action("clock", tr("История упражнения", "Exercise history"), history),
        action("swap", t("entry.swapHint"), ctx.onSwap),
        action("skip", t("entry.skipHint"), ctx.onSkip),
        ctx.index > 0 && action("up", tr("Переместить выше", "Move up"), () => ctx.onMove(-1)),
        ctx.index < ctx.count - 1 && action("down", tr("Переместить ниже", "Move down"), () => ctx.onMove(1)),
        currentSet && action("refresh", currentSet.isWarmup ? tr("Сделать рабочим", "Mark as working set") :
          tr("Сделать разминочным", "Mark as warm-up"), () => setsBox.querySelector(".is-current .set-idx")?.click()),
        entry.sets.length > 1 && action("minus", t("entry.removeSetTitle"), removeLastSet),
        action("trash", t("entry.removeEx"), ctx.onRemove, true)
      ), { title: entry.exerciseName });
    }
    const detail = [muscle, isBw && state.settings.bodyweightKg ? t("entry.bwSub", { bw: fmtWeight(state.settings.bodyweightKg) }) : "",
      entry.targetReps ? t("entry.targetSub", { target: entry.targetReps }) : ""].filter(Boolean).join(" · ");
    const previous = h("span", { class: "grow" });
    function showPrevious(set) {
      const hint = set?.hint ? localizeHintString(set.hint) : firstHint;
      const match = hint.match(/^(прошл|last|старт|start):\s*(.*)$/i);
      if (!match) {
        previous.textContent = hint || tr("История упражнения", "Exercise history");
        return;
      }
      const label = /^(старт|start)$/i.test(match[1]) ? tr("На старте", "Starting values") : tr("В прошлый раз", "Last time");
      previous.replaceChildren(label + " ", h("strong", {}, match[2]));
    }
    showPrevious(currentSet);
    updatePrevious = showPrevious;
    noteWrap.hidden = !entry.note;
    const noteToggle = h("button", { type: "button", "aria-expanded": String(!noteWrap.hidden), onclick: () => {
      noteWrap.hidden = !noteWrap.hidden;
      noteToggle.setAttribute("aria-expanded", String(!noteWrap.hidden));
      if (!noteWrap.hidden) note.focus();
    } }, icon("pencil", 16), tr("Заметка", "Note"));
    return h("article", { class: "entry live-entry", dataset: { key: cardKey } },
      h("div", { class: "live-entry-head" },
        h("div", { class: "grow" },
          h("button", { class: "live-title", type: "button", title: t("entry.historyTitle"), onclick: history }, entry.exerciseName),
          h("div", { class: "live-details" }, detail ? h("span", {}, detail) : null, restBtn)),
        iconBtn("more", tr("Действия с упражнением", "Exercise actions"), actions, "live-more")),
      entry.programNote ? h("p", { class: "live-program-note" }, entry.programNote) : null,
      h("button", { type: "button", class: "live-history", onclick: history }, icon("history", 16),
        previous, icon("chevronRight", 14)),
      progBanner,
      h("div", { class: "set-cols" },
        h("span", { title: t("entry.colNumTitle") }, tr("Сет", "Set")),
        h("span", {}, t(isBw ? "entry.colWeightAdded" : "entry.colWeight", { u: unitLabel(unit) })),
        h("span", {}, t("entry.colReps"))),
      setsBox,
      h("div", { class: "live-tools" },
        h("button", { class: "add-set-btn", type: "button", onclick: addSet }, icon("plus", 16), tr("Сет", "Set")),
        addWarmupBtn, noteToggle),
      noteWrap);
  }

  const bodyCollapse = h("div", { class: "entry-body-collapse" },
    h("div", { class: "entry-body-inner" },
      progBanner,
      h("div", { class: "set-cols" },
        h("span", { title: t("entry.colNumTitle") }, t("entry.colNum")),
        h("span", {}, t(isBw ? "entry.colWeightAdded" : "entry.colWeight", { u: unitLabel(unit) })),
        h("span", {}, t("entry.colReps")),
        h("span", {}, t("entry.colDone"))),
      setsBox,
      h("div", { class: "entry-foot" },
        h("div", { class: "entry-foot-btns" },
          h("button", { class: "btn small add-set-btn", type: "button", onclick: addSet }, t("entry.addSet")),
          addWarmupBtn,
          h("button", { class: "btn small add-set-btn", type: "button", title: t("entry.removeSetTitle"), onclick: removeLastSet }, t("entry.removeSet"))
        ),
        noteWrap)
    )
  );

  const article = h("article", { class: "entry", dataset: { key: cardKey }, style: `--ci:${ctx.index || 0}` },
    h("div", { class: "entry-head" },
      ctx.reorder ? h("button", { class: "btn icon drag-handle", type: "button", "aria-label": t("entry.dragExAria"), title: t("entry.dragExTitle") }, icon("drag", 18)) : null,
      h("button", {
        class: "entry-title-btn grow", type: "button", title: t("entry.historyTitle"),
        onclick: () => {
          if (article.classList.contains("collapsed")) {
            setCollapsed(false);
          } else {
            openExerciseHistory(entry.exerciseId, entry.exerciseName, entry.unit);
          }
        }
      },
        h("div", { class: "entry-title-row" },
          doneCheckEl,
          h("strong", { class: "entry-title-text" }, `${ctx.index + 1}. ${entry.exerciseName}`),
          headPrBadge),
        h("div", { class: "entry-sub-row" },
          muscleTagEl,
          clockIconEl,
          subEl)),
      h("div", { class: "entry-head-actions" },
        foldBtn,
        extraActions)),
    bodyCollapse
  );

  function setCollapsed(collapsed) {
    if (ctx.live) return;
    const canCollapse = ctx.collapsible !== false && entry.sets.length > 0 && entry.sets.every(s => s.done);
    const isCol = canCollapse && !!collapsed;
    entry._expanded = !isCol;
    article.classList.toggle("collapsed", isCol);
    foldBtn.hidden = !canCollapse;
    const lbl = isCol ? t("entry.expand") : t("entry.collapse");
    foldBtn.setAttribute("aria-label", lbl);
    foldBtn.setAttribute("title", lbl);
    const hasEntryPR = entry.sets.some(s => checkSetPR(s, unit, ctx.prBaseline, entry, ctx.bodyweightKg));
    headPrBadge.hidden = !(isCol && hasEntryPR);
    if (muscleTagEl) muscleTagEl.hidden = isCol;
    if (clockIconEl) clockIconEl.hidden = isCol;
    if (extraActions) extraActions.hidden = isCol;
    subEl.textContent = isCol ? buildSummaryText() : subParts.join(" · ");
    subEl.hidden = !subEl.textContent;
  }

  setCollapsed(initialAllDone && !entry._expanded);
  return article;
}
