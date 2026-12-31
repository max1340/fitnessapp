import { h, clear, sheet, confirmDialog, toast, fmtRest, fmtRelativeDate, icon, iconBtn, enableDragSort, haptic, showUndoSnackbar, dismissUndo } from "../ui.js";
import { movement } from "../bodyMap.js";
import { state, saveProgram, deleteProgram, getExercise, activeSession, doneSessions, uid, saveExercise, COMMON_LIBRARY_EXERCISES, userUnit } from "../store.js";
import { pickExercise } from "./exercises.js";
import { startSession } from "./workout.js";
import { renderBodyMap } from "../bodyMap.js";
import { t, isEn } from "../i18n.js";

export const PROGRAM_TEMPLATES = [
  {
    id: "tpl-fullbody",
    nameRu: "Full Body (Фулбоди)",
    nameEn: "Full Body",
    descRu: "Базовая программа на всё тело. 2–3 тренировки в неделю с равномерной нагрузкой.",
    descEn: "Full-body workout for 2–3 sessions per week. Balanced volume across all major muscle groups.",
    tagRu: "Все мышцы · 5 упр. · ~55 мин",
    tagEn: "All Muscles · 5 ex · ~55 min",
    items: [
      { exerciseId: "ex-squat", name: "Приседания со штангой", nameEn: "Barbell Squat", muscleGroup: "Квадрицепс", sets: 3, targetReps: "8-10", restSec: 180 },
      { exerciseId: "ex-bench-press", name: "Жим штанги лёжа", nameEn: "Barbell Bench Press", muscleGroup: "Грудь", sets: 3, targetReps: "8-10", restSec: 180 },
      { exerciseId: "seed-pullups", name: "Подтягивания", nameEn: "Pull-ups", muscleGroup: "Спина", sets: 3, targetReps: "8-10", restSec: 180, isBodyweight: true },
      { exerciseId: "ex-ohp-db", name: "Жим гантелей сидя", nameEn: "Seated Dumbbell OHP", muscleGroup: "Плечи", sets: 3, targetReps: "10-12", restSec: 120 },
      { exerciseId: "ex-rdl", name: "Румынская тяга", nameEn: "Romanian Deadlift", muscleGroup: "Задняя поверхность бедра", sets: 3, targetReps: "10-12", restSec: 150 }
    ]
  },
  {
    id: "tpl-upper",
    nameRu: "Верх тела (Upper Body)",
    nameEn: "Upper Body",
    descRu: "Грудь, спина, дельты и руки. Верхняя половина сплита Верх / Низ.",
    descEn: "Intense upper body focus: chest, lats, shoulders, and arms. Core of an Upper/Lower split.",
    tagRu: "Грудь + Спина + Плечи · 5 упр. · ~50 мин",
    tagEn: "Chest + Back + Shoulders · 5 ex · ~50 min",
    items: [
      { exerciseId: "ex-bench-press", name: "Жим штанги лёжа", nameEn: "Barbell Bench Press", muscleGroup: "Грудь", sets: 4, targetReps: "6-8", restSec: 180 },
      { exerciseId: "ex-bb-row", name: "Тяга штанги в наклоне", nameEn: "Bent-over Barbell Row", muscleGroup: "Спина", sets: 4, targetReps: "8-10", restSec: 150 },
      { exerciseId: "ex-incline-db", name: "Жим гантелей наклонный (30°)", nameEn: "Incline DB Press (30°)", muscleGroup: "Грудь", sets: 3, targetReps: "8-10", restSec: 120 },
      { exerciseId: "seed-pullups", name: "Подтягивания", nameEn: "Pull-ups", muscleGroup: "Спина", sets: 3, targetReps: "8-12", restSec: 150, isBodyweight: true },
      { exerciseId: "ex-db-lat-raise", name: "Махи гантелями в стороны", nameEn: "DB Lateral Raises", muscleGroup: "Плечи (Средняя)", sets: 3, targetReps: "12-15", restSec: 90 }
    ]
  },
  {
    id: "tpl-lower",
    nameRu: "Низ тела (Lower Body)",
    nameEn: "Lower Body",
    descRu: "Квадрицепсы, задняя цепь, ягодицы и икры. Нижняя половина сплита Верх / Низ.",
    descEn: "Targeted quad, hamstring, glute, and calf training. The lower half of an Upper/Lower split.",
    tagRu: "Ноги + Ягодицы · 4 упр. · ~45 мин",
    tagEn: "Quads + Hamstrings + Glutes · 4 ex · ~45 min",
    items: [
      { exerciseId: "ex-squat", name: "Приседания со штангой", nameEn: "Barbell Squat", muscleGroup: "Квадрицепс", sets: 4, targetReps: "6-8", restSec: 180 },
      { exerciseId: "ex-rdl", name: "Румынская тяга", nameEn: "Romanian Deadlift", muscleGroup: "Задняя поверхность бедра", sets: 4, targetReps: "8-10", restSec: 150 },
      { exerciseId: "ex-leg-press", name: "Жим ногами в тренажёре", nameEn: "Leg Press", muscleGroup: "Квадрицепс", sets: 3, targetReps: "10-12", restSec: 120 },
      { exerciseId: "ex-leg-curl", name: "Сгибания ног лёжа", nameEn: "Lying Leg Curls", muscleGroup: "Задняя поверхность бедра", sets: 3, targetReps: "12-15", restSec: 90 }
    ]
  },
  {
    id: "tpl-push",
    nameRu: "Push (Грудь / Плечи / Трицепс)",
    nameEn: "Push (Chest, Shoulders, Triceps)",
    descRu: "Жимовой день сплита Push / Pull / Legs.",
    descEn: "All pushing motions: chest, anterior delts, and triceps. Standard Push/Pull/Legs session.",
    tagRu: "Грудь + Плечи + Трицепс · 5 упр. · ~50 мин",
    tagEn: "Chest + Delts + Triceps · 5 ex · ~50 min",
    items: [
      { exerciseId: "ex-bench-press", name: "Жим штанги лёжа", nameEn: "Barbell Bench Press", muscleGroup: "Грудь", sets: 4, targetReps: "6-8", restSec: 180 },
      { exerciseId: "ex-incline-db", name: "Жим гантелей наклонный (30°)", nameEn: "Incline DB Press (30°)", muscleGroup: "Грудь", sets: 3, targetReps: "8-10", restSec: 120 },
      { exerciseId: "ex-ohp-db", name: "Жим гантелей сидя", nameEn: "Seated Dumbbell OHP", muscleGroup: "Плечи", sets: 3, targetReps: "8-10", restSec: 120 },
      { exerciseId: "ex-dips", name: "Отжимания на брусьях", nameEn: "Parallel Bar Dips", muscleGroup: "Грудь", sets: 3, targetReps: "8-12", restSec: 120, isBodyweight: true },
      { exerciseId: "ex-rope-pushdown", name: "Разгибания на блоке с канатом", nameEn: "Cable Rope Pushdown", muscleGroup: "Трицепс", sets: 3, targetReps: "12-15", restSec: 90 }
    ]
  },
  {
    id: "tpl-pull",
    nameRu: "Pull (Спина / Бицепс / Задняя дельта)",
    nameEn: "Pull (Back, Rear Delts, Biceps)",
    descRu: "Тяговый день сплита Push / Pull / Legs.",
    descEn: "All pulling motions: lat width, back thickness, rear delts, and biceps.",
    tagRu: "Спина + Бицепс + Дельты · 5 упр. · ~50 мин",
    tagEn: "Back + Biceps + Delts · 5 ex · ~50 min",
    items: [
      { exerciseId: "seed-pullups", name: "Подтягивания", nameEn: "Pull-ups", muscleGroup: "Спина", sets: 4, targetReps: "6-10", restSec: 180, isBodyweight: true },
      { exerciseId: "ex-bb-row", name: "Тяга штанги в наклоне", nameEn: "Bent-over Barbell Row", muscleGroup: "Спина", sets: 4, targetReps: "8-10", restSec: 150 },
      { exerciseId: "ex-seated-row", name: "Тяга горизонтального блока", nameEn: "Seated Cable Row", muscleGroup: "Спина", sets: 3, targetReps: "10-12", restSec: 120 },
      { exerciseId: "ex-rear-delt", name: "Разведение гантелей в наклоне", nameEn: "Reverse Fly / Rear Delt", muscleGroup: "Плечи (Задняя)", sets: 3, targetReps: "12-15", restSec: 90 },
      { exerciseId: "ex-bb-curl", name: "Подъём EZ-штанги на бицепс", nameEn: "EZ-Bar Biceps Curl", muscleGroup: "Бицепс", sets: 3, targetReps: "10-12", restSec: 90 }
    ]
  },
  {
    id: "tpl-arms",
    nameRu: "Руки и плечи (Arms & Shoulders)",
    nameEn: "Arms & Shoulders",
    descRu: "Специализация на дельты, бицепс и трицепс.",
    descEn: "Hypertrophy-focused arm and shoulder volume for maximal pump and shape.",
    tagRu: "Плечи + Бицепс + Трицепс · 5 упр. · ~45 мин",
    tagEn: "Shoulders + Biceps + Triceps · 5 ex · ~45 min",
    items: [
      { exerciseId: "ex-ohp-db", name: "Жим гантелей сидя", nameEn: "Seated Dumbbell OHP", muscleGroup: "Плечи", sets: 4, targetReps: "8-10", restSec: 120 },
      { exerciseId: "ex-db-lat-raise", name: "Махи гантелями в стороны", nameEn: "DB Lateral Raises", muscleGroup: "Плечи (Средняя)", sets: 4, targetReps: "12-15", restSec: 75 },
      { exerciseId: "ex-bb-curl", name: "Подъём EZ-штанги на бицепс", nameEn: "EZ-Bar Biceps Curl", muscleGroup: "Бицепс", sets: 3, targetReps: "10-12", restSec: 90 },
      { exerciseId: "ex-skullcrusher", name: "Французский жим с EZ-штангой", nameEn: "EZ-Bar Skull Crusher", muscleGroup: "Трицепс", sets: 3, targetReps: "10-12", restSec: 90 },
      { exerciseId: "ex-hammer-curl", name: "Молотковые сгибания", nameEn: "Hammer Curls", muscleGroup: "Бицепс", sets: 3, targetReps: "12-15", restSec: 75 }
    ]
  }
];

export function ensureExerciseInStore(exDef) {
  let ex = getExercise(exDef.exerciseId);
  if (!ex) {
    const common = COMMON_LIBRARY_EXERCISES.find(e => e.id === exDef.exerciseId);
    ex = saveExercise({
      id: exDef.exerciseId,
      name: isEn() ? (exDef.nameEn || common?.name || exDef.name) : (exDef.name || common?.name),
      muscleGroup: exDef.muscleGroup || common?.muscleGroup || "Другое",
      unit: userUnit(),
      defaultSets: exDef.sets || 3,
      defaultRestSec: exDef.restSec || 180,
      isBodyweight: !!(exDef.isBodyweight || common?.isBodyweight),
      note: ""
    });
  }
  return ex;
}

function getRepTip(val) {
  if (!val) return t("builder.tipHyp");
  const str = String(val).trim();
  const m = str.match(/(\d+)/g);
  if (!m || !m.length) return t("builder.tipHyp");
  const nums = m.map(Number);
  const avg = nums.reduce((a, b) => a + b, 0) / nums.length;

  if (avg <= 5.5) return t("builder.tipStrength");
  if (avg <= 8) return t("builder.tipPower");
  if (avg <= 11) return t("builder.tipHyp");
  if (avg <= 14) return t("builder.tipVolume");
  return t("builder.tipPump");
}

const REP_PRESETS = ["3-5", "6-8", "8-10", "10-12", "15-20"];
const DEFAULT_REPS = "8-10"; // так же трактуется пустое значение во время тренировки

/** Границы диапазона для двух полей; to пустое, если задано одно число. */
function repBounds(value) {
  const [from = "", to = ""] = String(value || "").match(/\d+/g) || [];
  return [from, to];
}

/** Выбор целевых повторов: пресеты и свой диапазон. Значение меняется только действием пользователя. */
function targetRepsField(it, onChange) {
  let ownOpen = !REP_PRESETS.includes(it.targetReps || DEFAULT_REPS);
  const chips = REP_PRESETS.map(value => h("button", {
    type: "button",
    class: "builder-reps-chip",
    onclick: () => {
      ownOpen = false;
      set(value);
      fillInputs();
      paint();
      haptic("light");
    }
  }, value));
  const ownChip = h("button", {
    type: "button",
    class: "builder-reps-chip builder-reps-own",
    onclick: () => {
      ownOpen = true;
      paint();
      from.focus();
      from.select();
    }
  }, t("builder.repsOwn"));
  const input = key => h("input", {
    type: "text", inputmode: "numeric", pattern: "[0-9]*", maxlength: "3",
    class: "builder-reps-input", "aria-label": t(key)
  });
  const from = input("builder.repsFrom");
  const to = input("builder.repsTo");
  const own = h("div", { class: "builder-reps-custom" },
    h("span", {}, t("builder.repsCustom")), from, h("span", { "aria-hidden": "true" }, "–"), to);
  const tip = h("small", { class: "builder-reps-tip" });

  function paint() {
    const current = it.targetReps || DEFAULT_REPS;
    for (const chip of [...chips, ownChip]) {
      const on = chip === ownChip ? ownOpen : !ownOpen && chip.textContent === current;
      chip.classList.toggle("active", on);
      chip.setAttribute("aria-pressed", String(on));
    }
    own.hidden = !ownOpen;
    tip.textContent = getRepTip(current);
  }
  function fillInputs() {
    [from.value, to.value] = repBounds(it.targetReps);
  }
  function set(value) {
    if (value === (it.targetReps || "")) return;
    it.targetReps = value;
    paint();
    onChange();
  }
  const bounds = () => [from, to].map(el => el.value.replace(/\D/g, "").replace(/^0+/, ""));
  for (const el of [from, to]) {
    el.addEventListener("input", () => {
      const [a, b] = bounds();
      set(a && b && a !== b ? `${a}-${b}` : a || b);
    });
    el.addEventListener("change", () => {
      const [a, b] = bounds();
      if (a && b && Number(a) > Number(b)) {
        from.value = b;
        to.value = a;
        set(`${b}-${a}`);
      }
    });
  }
  paint();
  fillInputs();

  return h("div", { class: "builder-reps" },
    h("small", { class: "pg-label" }, t("programs.reps")),
    h("div", { class: "pg-chips" }, ...chips, ownChip),
    own, tip);
}

function calcProgramStats(items) {
  let totalSets = 0;
  let totalRestSec = 0;
  const byMuscle = new Map();

  for (const it of items) {
    const ex = getExercise(it.exerciseId);
    const sets = Number(it.sets) || 3;
    totalSets += sets;
    const rest = it.restSec != null ? it.restSec : (ex ? ex.defaultRestSec : 120);
    totalRestSec += sets * (rest || 120);

    const mg = (ex?.muscleGroup || it.muscleGroup || t("common.other")).trim();
    if (mg) {
      if (!byMuscle.has(mg)) byMuscle.set(mg, { muscle: mg, sets: 0, exercises: [] });
      const rec = byMuscle.get(mg);
      rec.sets += sets;
      rec.exercises.push(ex ? ex.name : it.name);
    }
  }

  const estMinutes = Math.max(items.length > 0 ? 10 : 0, Math.round((totalSets * 45 + totalRestSec) / 60));
  return {
    totalSets,
    estMinutes,
    exerciseCount: items.length,
    muscleCount: byMuscle.size,
    byMuscle: [...byMuscle.values()]
  };
}

function getProgramAnalysis(items) {
  if (!items.length) return [];
  const findings = [];
  let totalSets = 0;
  let pushSets = 0;
  let pullSets = 0;
  let legSets = 0;

  for (const it of items) {
    const ex = getExercise(it.exerciseId);
    const sets = Number(it.sets) || 3;
    totalSets += sets;
    const kind = movement(ex?.muscleGroup || it.muscleGroup);
    if (kind === "push") pushSets += sets;
    else if (kind === "pull") pullSets += sets;
    else if (kind === "legs") legSets += sets;
  }

  // 1. Antagonist push vs pull
  if (pushSets > 0 && pullSets > 0) {
    if (pushSets > 2 * pullSets) {
      findings.push({ type: "bad", text: t("builder.analysisImbalancePush", { push: pushSets, pull: pullSets }) });
    } else if (pullSets > 2 * pushSets) {
      findings.push({ type: "bad", text: t("builder.analysisImbalancePull", { push: pushSets, pull: pullSets }) });
    } else if (Math.abs(pushSets - pullSets) <= 2 || pushSets === pullSets) {
      findings.push({ type: "ok", text: t("builder.analysisBalancedUpper", { push: pushSets, pull: pullSets }) });
    }
  } else if (pushSets >= 4 && pullSets === 0) {
    findings.push({ type: "warn", text: t("builder.analysisNeedPull") });
  } else if (pullSets >= 4 && pushSets === 0) {
    findings.push({ type: "warn", text: t("builder.analysisNeedPush") });
  }

  // 2. Volume
  if (totalSets >= 12 && totalSets <= 22) {
    findings.push({ type: "ok", text: t("builder.analysisOptVolume", { sets: totalSets }) });
  } else if (totalSets > 22) {
    findings.push({ type: "warn", text: t("builder.analysisHigh", { sets: totalSets }) });
  } else if (items.length > 0 && items.length < 3) {
    findings.push({ type: "warn", text: t("builder.analysisFew", { n: items.length }) });
  }

  // 3. Legs
  if (legSets === 0 && (pushSets > 0 || pullSets > 0)) {
    findings.push({ type: "warn", text: t("builder.analysisNoLegs") });
  } else if (legSets > 0 && pushSets > 0 && pullSets > 0) {
    findings.push({ type: "ok", text: t("builder.analysisBalancedFull") });
  }

  if (findings.length === 0) {
    findings.push({ type: "ok", text: t("builder.analysisBalanced") });
  }

  return findings;
}

const REST_PRESETS = [60, 90, 120, 150, 180];

/** Подпись и единая капсула [ −  значение  + ]. */
const stepperField = (label, valueEl, onStep) => h("div", { class: "pg-field" },
  h("small", { class: "pg-label" }, label),
  h("div", { class: "pg-stepper" },
    h("button", { type: "button", "aria-label": label + " −", onclick: () => onStep(-1) }, icon("minus", 16)),
    valueEl,
    h("button", { type: "button", "aria-label": label + " +", onclick: () => onStep(1) }, icon("plus", 16))));

export function openProgramEditor(program) {
  const isNew = !program;
  const p = program ? JSON.parse(JSON.stringify(program)) : { name: "", items: [] };
  p.items.forEach(it => (it._key = it._key || uid()));

  let dirty = false;
  let activeTab = "items"; // "items" | "balance" | "templates"
  let openKey = p.items[0]?._key ?? null; // раскрыто всегда не больше одного упражнения
  let selectedTemplateId = PROGRAM_TEMPLATES[0].id;

  const progTitle = () => p.name || t("builder.defaultProgName");
  const metaText = h("span", {});
  const statusDot = h("span", { class: "builder-status-dot" });
  const statusText = h("span", { class: "sr-only", "aria-live": "polite" });

  function setDirty(isDirty) {
    dirty = isDirty;
    statusDot.className = "builder-status-dot" + (dirty ? " dirty" : "");
    statusText.textContent = dirty ? t("builder.statusDirty") : "";
  }
  function paintMeta() {
    const stats = calcProgramStats(p.items);
    metaText.textContent = t("builder.meta", { n: stats.exerciseCount, sets: stats.totalSets, min: stats.estMinutes });
  }
  function changed() {
    setDirty(true);
    paintMeta();
  }

  const TABS = [["items", "builder.tabItems"], ["balance", "builder.tabBalance"], ["templates", "builder.tabTemplates"]];
  const tabButtons = TABS.map(([id, key]) => h("button", {
    type: "button", role: "tab", "aria-selected": String(id === activeTab), onclick: () => switchTab(id)
  }, t(key)));

  function switchTab(tab) {
    activeTab = tab;
    TABS.forEach(([id], i) => tabButtons[i].setAttribute("aria-selected", String(id === tab)));
    haptic("light");
    paintPane();
  }

  const pane = h("div", { class: "builder-content" });

  function addItem() {
    pickExercise(ex => {
      const it = {
        _key: uid(),
        exerciseId: ex.id,
        name: ex.name,
        muscleGroup: ex.muscleGroup,
        sets: ex.defaultSets || 3,
        targetReps: DEFAULT_REPS,
        restSec: ex.defaultRestSec || 120,
        note: ""
      };
      p.items.push(it);
      openKey = it._key;
      changed();
      renderItemsTab();
      revealOpen();
    });
  }
  /** Раскрытая строка не должна уехать под шапку или кнопку «Сохранить». */
  function revealOpen() {
    setTimeout(() => pane.querySelector(".builder-ex-item.is-open")?.scrollIntoView?.({ block: "nearest", behavior: "smooth" }), 260);
  }

  // Вкладка 1: состав
  function renderItemsTab() {
    clear(pane);
    if (!p.items.length) {
      pane.append(h("div", { class: "pg-empty" },
        h("strong", {}, t("builder.emptyTitle")),
        h("p", {}, t("builder.emptySub")),
        h("button", { type: "button", class: "btn primary block", onclick: addItem }, t("builder.emptyAdd")),
        h("button", { type: "button", class: "btn block", onclick: () => switchTab("templates") }, t("builder.emptyTpl"))));
      return;
    }

    const listEl = h("div", { class: "pg-list builder-ex-list" });
    const setOpen = key => {
      openKey = key;
      for (const row of listEl.children) {
        const on = row.dataset.key === key;
        row.classList.toggle("is-open", on);
        row.querySelector(".builder-ex-header").setAttribute("aria-expanded", String(on));
      }
      haptic("light");
      if (key) revealOpen();
    };
    p.items.forEach((it, idx) => listEl.append(itemRow(it, idx, setOpen)));
    enableDragSort(listEl, newKeys => {
      const map = new Map(p.items.map(it => [it._key, it]));
      p.items = newKeys.map(k => map.get(k)).filter(Boolean);
      changed();
    });

    pane.append(listEl, h("button", { type: "button", class: "pg-add", onclick: addItem }, icon("plus", 18), t("builder.addExDashed")));
  }

  function itemRow(it, idx, setOpen) {
    const ex = getExercise(it.exerciseId);
    const name = (ex ? (isEn() ? ex.nameEn || ex.name : ex.name) : it.name) || t("programs.exDeleted");
    const isOpen = openKey === it._key;

    const summaryEl = h("span", { class: "builder-ex-summary" });
    const paintSummary = () => { summaryEl.textContent = `${it.sets || 3} × ${it.targetReps || DEFAULT_REPS}`; };
    paintSummary();

    const setsVal = h("strong", {}, String(it.sets || 3));
    const setsField = stepperField(t("programs.sets"), setsVal, d => {
      it.sets = Math.max(1, Math.min(20, (it.sets || 3) + d));
      setsVal.textContent = String(it.sets);
      paintSummary();
      changed();
      haptic("light");
    });

    const restVal = h("strong", {});
    const restChips = REST_PRESETS.map(sec => h("button", { type: "button", onclick: () => setRest(sec) }, fmtRest(sec)));
    const paintRest = () => {
      const cur = it.restSec ?? 120;
      restVal.textContent = fmtRest(cur);
      REST_PRESETS.forEach((sec, i) => {
        restChips[i].classList.toggle("active", sec === cur);
        restChips[i].setAttribute("aria-pressed", String(sec === cur));
      });
    };
    const setRest = sec => {
      it.restSec = sec;
      paintRest();
      changed();
      haptic("light");
    };
    const restField = stepperField(t("builder.restLabel"), restVal, d => setRest(Math.max(15, Math.min(600, (it.restSec || 120) + d * 15))));
    paintRest();

    const note = h("input", { type: "text", value: it.note || "", placeholder: t("builder.notePlaceholder"), "aria-label": t("builder.note") });
    note.addEventListener("input", () => { it.note = note.value; setDirty(true); });

    const replace = () => pickExercise(next => {
      const at = p.items.indexOf(it), before = { ...it };
      if (next.id === it.exerciseId || at < 0) return;
      Object.assign(it, { exerciseId: next.id, name: next.name, muscleGroup: next.muscleGroup });
      changed();
      renderItemsTab();
      showUndoSnackbar(t("builder.replaced"), t("common.undo"), () => {
        Object.assign(it, before);
        changed();
        renderItemsTab();
      }, 10000);
    }, { preferMuscle: ex?.muscleGroup || it.muscleGroup || "" });

    const duplicate = () => {
      const clone = { ...JSON.parse(JSON.stringify(it)), _key: uid() };
      p.items.splice(p.items.indexOf(it) + 1, 0, clone);
      openKey = clone._key;
      changed();
      renderItemsTab();
      revealOpen();
      haptic("light");
    };

    const remove = () => {
      const at = p.items.indexOf(it);
      p.items.splice(at, 1);
      openKey = null;
      changed();
      renderItemsTab();
      haptic("light");
      showUndoSnackbar(t("builder.itemDeleted"), t("common.undo"), () => {
        p.items.splice(at, 0, it);
        openKey = it._key;
        changed();
        renderItemsTab();
      }, 10000);
    };

    return h("div", { class: "builder-ex-item" + (isOpen ? " is-open" : ""), "data-key": it._key },
      h("div", { class: "pg-row" },
        h("span", { class: "drag-handle", role: "img", "aria-label": t("entry.dragExAria"), title: t("entry.dragExTitle") }, icon("drag", 18)),
        h("button", {
          type: "button", class: "builder-ex-header pg-tap", "aria-expanded": String(isOpen),
          onclick: () => setOpen(openKey === it._key ? null : it._key)
        },
          h("span", { class: "builder-ex-idx" }, String(idx + 1)),
          h("span", { class: "pg-main" }, h("strong", {}, name), h("small", {}, ex ? ex.muscleGroup : it.muscleGroup || "")),
          summaryEl,
          h("span", { class: "pg-chev" }, icon("down", 16)))),
      h("div", { class: "builder-ex-collapse", role: "region", "aria-label": name },
        h("div", { class: "builder-ex-body" },
          h("div", { class: "pg-two" }, setsField, restField),
          h("div", { class: "pg-chips builder-rest-chips", role: "group", "aria-label": t("builder.restLabel") }, ...restChips),
          targetRepsField(it, () => { paintSummary(); setDirty(true); }),
          h("label", { class: "pg-note" }, icon("pencil", 15), note),
          h("div", { class: "builder-item-actions" },
            h("button", { type: "button", class: "builder-replace", onclick: replace }, icon("swap", 16), t("builder.replace")),
            h("button", { type: "button", class: "builder-copy", onclick: duplicate }, icon("copy", 16), t("builder.copy")),
            h("button", { type: "button", class: "builder-remove live-destructive", onclick: remove }, icon("trash", 16), t("builder.removeEx"))))));
  }

  // Вкладка 2: баланс
  function renderBalanceTab() {
    clear(pane);
    const stats = calcProgramStats(p.items);
    const muscles = [...stats.byMuscle].sort((a, b) => b.sets - a.sets);
    const findings = getProgramAnalysis(p.items);
    pane.append(
      h("div", { class: "pg-card" },
        renderBodyMap(stats.byMuscle, { compact: false }),
        muscles.length
          ? h("div", { class: "muscle-bars" }, muscles.map(m => {
              const pct = stats.totalSets > 0 ? Math.round((m.sets / stats.totalSets) * 100) : 0;
              return h("div", { class: "muscle-row" },
                h("div", { class: "muscle-head" }, h("strong", {}, m.muscle), h("small", { class: "muted" }, t("builder.volumeSetsPct", { sets: m.sets, pct }))),
                h("div", { class: "muscle-track" }, h("div", { class: "muscle-fill", style: `width: ${pct}%;` })));
            }))
          : h("p", { class: "muted small" }, t("builder.emptySub"))));
    if (findings.length) pane.append(
      h("div", { class: "training-heading" }, h("h3", {}, t("builder.analysis"))),
      h("div", { class: "pg-list" }, findings.map(f => h("div", { class: "builder-finding" },
        h("span", { class: "builder-finding-dot " + f.type, "aria-hidden": "true" }), h("span", {}, f.text)))));
  }

  // Вкладка 3: шаблоны
  function renderTemplatesTab() {
    clear(pane);
    const setsText = n => t("common.setsCount", { n });
    pane.append(h("p", { class: "pg-hint" }, t("builder.tplNotice")),
      h("div", { class: "pg-list" }, PROGRAM_TEMPLATES.map(tpl => {
        const on = selectedTemplateId === tpl.id;
        return h("div", { class: "builder-tpl" + (on ? " selected" : "") },
          h("button", {
            type: "button", class: "pg-row pg-tap", "aria-expanded": String(on),
            onclick: () => { selectedTemplateId = on ? null : tpl.id; renderTemplatesTab(); haptic("light"); }
          },
            h("span", { class: "pg-main" },
              h("strong", {}, isEn() ? tpl.nameEn : tpl.nameRu),
              h("small", {}, isEn() ? tpl.tagEn : tpl.tagRu)),
            h("span", { class: "pg-chev" }, icon("down", 16))),
          on ? h("div", { class: "builder-tpl-body" },
            h("p", { class: "muted small" }, isEn() ? tpl.descEn : tpl.descRu),
            h("ol", {}, tpl.items.map(it => h("li", {}, h("span", {}, isEn() ? it.nameEn || it.name : it.name), h("small", {}, setsText(it.sets))))),
            h("button", { type: "button", class: "btn primary block builder-tpl-apply-btn", onclick: () => openTemplateDiffConfirm(tpl) }, t("builder.applyTpl"))) : null);
      })));
  }

  function openTemplateDiffConfirm(tpl) {
    const apply = () => {
      diffSheet.close();
      const backup = JSON.parse(JSON.stringify(p.items)), wasOpen = openKey;
      p.items = tpl.items.map(it => {
        ensureExerciseInStore(it);
        return {
          _key: uid(),
          exerciseId: it.exerciseId,
          name: it.name,
          muscleGroup: it.muscleGroup,
          sets: it.sets || 3,
          targetReps: it.targetReps || DEFAULT_REPS,
          restSec: it.restSec || 120,
          note: ""
        };
      });
      openKey = null;
      changed();
      switchTab("items");
      haptic("success");
      showUndoSnackbar(t("builder.tplAppliedToast", { name: isEn() ? tpl.nameEn : tpl.nameRu }), t("common.undo"), () => {
        p.items = backup;
        openKey = wasOpen;
        changed();
        switchTab("items");
        toast(t("builder.tplUndone"));
      }, 10000);
    };
    const diffSheet = sheet(h("div", { class: "stack" },
      h("p", { class: "muted" }, t("builder.tplDiffText", { from: p.items.length, to: tpl.items.length })),
      h("div", { class: "pg-buttons" },
        h("button", { type: "button", class: "btn primary block", onclick: apply }, t("builder.tplDiffOk")),
        h("button", { type: "button", class: "btn block", onclick: () => diffSheet.close() }, t("common.cancel")))),
      { title: t("builder.tplDiffTitle") });
  }

  function paintPane() {
    if (activeTab === "items") renderItemsTab();
    else if (activeTab === "balance") renderBalanceTab();
    else renderTemplatesTab();
  }

  function openRenameSheet() {
    const input = h("input", { type: "text", value: p.name, placeholder: t("builder.renamePlaceholder"), "aria-label": t("builder.renameTitle"), autocomplete: "off" });
    const presets = [
      { label: t("builder.chipFullbodyA"), val: isEn() ? "Full Body A" : "Фулбоди А" },
      { label: t("builder.chipFullbodyB"), val: isEn() ? "Full Body B" : "Фулбоди Б" },
      { label: t("builder.chipUpper"), val: isEn() ? "Upper Body" : "Верх тела" },
      { label: t("builder.chipLower"), val: isEn() ? "Lower Body" : "Низ тела" },
      { label: t("builder.chipPush"), val: isEn() ? "Push (Chest/Delts)" : "Push (Жим)" },
      { label: t("builder.chipPull"), val: isEn() ? "Pull (Back/Biceps)" : "Pull (Тяга)" },
      { label: t("builder.chipLegs"), val: isEn() ? "Leg Day" : "День ног" },
      { label: t("builder.chipArms"), val: isEn() ? "Arms & Shoulders" : "Руки и плечи" }
    ];
    const done = () => {
      p.name = input.value.trim();
      sh.titleEl.textContent = progTitle();
      setDirty(true);
      renSheet.close();
    };
    input.addEventListener("keydown", e => { if (e.key === "Enter") done(); });
    const renSheet = sheet(h("div", { class: "stack" },
      input,
      h("div", { class: "pg-chips pg-chips-wrap" }, presets.map(x => h("button", {
        type: "button", onclick: () => { input.value = x.val; haptic("light"); input.focus(); }
      }, x.label))),
      h("button", { type: "button", class: "btn primary block", onclick: done }, t("builder.renameSave"))),
      { title: t("builder.renameTitle") });
    setTimeout(() => input.focus(), 150);
  }

  /** Удаление подтверждают, введя название программы. */
  function openDeleteConfirmSheet() {
    const progName = progTitle().trim();
    const input = h("input", { type: "text", placeholder: t("builder.deleteConfirmPlaceholder"), "aria-label": t("builder.deleteConfirmPlaceholder"), autocomplete: "off" });
    const confirmBtn = h("button", {
      type: "button", class: "btn primary danger block", disabled: true,
      onclick: () => {
        dirty = false;
        delSheet.close();
        deleteProgram(p.id);
        sh.close();
        toast(t("programs.deletedToast"));
      }
    }, t("builder.deleteConfirmBtn"));
    input.addEventListener("input", () => { confirmBtn.disabled = input.value.trim() !== progName; });
    const delSheet = sheet(h("div", { class: "stack" },
      h("p", { class: "muted" }, t("builder.deleteConfirmText", { name: progName })), input, confirmBtn),
      { title: t("builder.deleteConfirmTitle") });
    setTimeout(() => input.focus(), 150);
  }

  function openEditorMenu() {
    const act = fn => () => { menu.close(); fn(); };
    const menu = sheet(h("div", { class: "live-options" },
      h("button", { type: "button", onclick: act(openRenameSheet) }, icon("pencil", 20), t("common.rename")),
      h("button", { type: "button", class: "live-destructive builder-delete", onclick: act(openDeleteConfirmSheet) }, icon("trash", 20), t("builder.deleteProg"))),
      { title: progTitle() });
  }

  function save() {
    const name = progTitle().trim();
    p.name = name;
    const items = p.items.map(it => ({
      exerciseId: it.exerciseId,
      sets: it.sets || 3,
      targetReps: it.targetReps ?? DEFAULT_REPS,
      restSec: it.restSec ?? null,
      note: it.note || ""
    }));
    saveProgram({ ...p, name, items });
    setDirty(false);
    haptic("success");
    toast(t("builder.savedToast"));
    sh.close();
  }

  /** «Сохранить / Отменить правки / Продолжить». true — редактор можно закрыть. */
  function askUnsaved() {
    return new Promise(resolve => {
      let choice = null;
      const pick = value => () => { choice = value; confirmSheet.close(); };
      const confirmSheet = sheet(h("div", { class: "stack" },
        h("p", { class: "muted" }, t("builder.unsavedText")),
        h("div", { class: "pg-buttons" },
          h("button", { type: "button", class: "btn primary block", onclick: pick("save") }, t("builder.unsavedSave")),
          h("button", { type: "button", class: "btn block", onclick: pick("stay") }, t("builder.unsavedStay")),
          h("button", { type: "button", class: "btn block pg-danger", onclick: pick("discard") }, t("builder.unsavedDiscard")))), {
        title: t("builder.unsavedTitle"),
        onClose: () => {
          if (choice === "save") save();
          if (choice) dirty = choice === "stay" ? dirty : false;
          resolve(choice === "save" || choice === "discard");
        }
      });
    });
  }

  paintMeta();
  const sh = sheet(h("div", { class: "builder-studio" },
    h("div", { class: "builder-tabs-sticky" }, h("div", { class: "pg-seg", role: "tablist" }, ...tabButtons)),
    pane,
    h("div", { class: "pg-foot builder-sticky-footer" },
      h("button", { type: "button", class: "btn primary builder-btn-save", onclick: save }, statusDot, t("common.save"), statusText),
      isNew ? null : iconBtn("more", t("common.actions"), openEditorMenu, "pg-round"))), {
    title: progTitle(), sub: metaText, cls: "page-sheet", full: true, bodyClass: "builder-sheet-body",
    actions: iconBtn("pencil", t("common.rename"), openRenameSheet),
    onClose: dismissUndo, // «Отменить» относится к закрытому редактору и уже ничего бы не вернуло
    beforeClose: () => !dirty || askUnsaved()
  });
  paintPane();
}

export function mount(root) {
  let archiveOpen = false;
  const view = h("div", { class: "stack pg-stack" });

  function openProgramMenu(p) {
    const act = fn => () => { menu.close(); fn(); };
    const menu = sheet(h("div", { class: "live-options" },
      h("button", {
        type: "button", onclick: act(() => {
          saveProgram({ ...p, id: uid(), name: p.name + t("programs.copySuffix"), baselineSessionId: null });
          toast(t("programs.duplicatedToast"));
          paint();
        })
      }, icon("copy", 20), t("programs.menuDuplicate")),
      h("button", {
        type: "button", onclick: act(async () => {
          if (p.archived || await confirmDialog(t("programs.archiveConfirm", { name: p.name }), { ok: t("programs.archive") })) {
            saveProgram({ ...p, archived: !p.archived });
            paint();
          }
        })
      }, icon("archive", 20), p.archived ? t("programs.menuUnarchive") : t("programs.menuArchive")),
      h("button", {
        type: "button", class: "live-destructive", onclick: act(async () => {
          if (await confirmDialog(t("programs.deleteConfirm", { name: p.name }), { ok: t("common.delete"), danger: true })) {
            deleteProgram(p.id);
            toast(t("programs.deletedToast"));
            paint();
          }
        })
      }, icon("trash", 20), t("programs.menuDelete"))), { title: p.name });
  }

  const paint = () => {
    clear(view);
    const act = activeSession();
    const last = new Map();
    for (const s of doneSessions()) last.set(s.programId, Math.max(last.get(s.programId) || 0, s.startedAt));

    const row = p => {
      const isCurrent = act?.programId === p.id;
      const sets = p.items.reduce((n, it) => n + (Number(it.sets) || 3), 0);
      const when = isCurrent ? t("programs.now") : last.has(p.id) ? fmtRelativeDate(last.get(p.id)) : t("programs.never");
      const startLabel = isCurrent ? t("programs.resume") : t("programs.start");
      return h("div", { class: "pg-row prog-row" + (p.archived ? " is-archived" : "") },
        h("button", { class: "pg-main pg-tap", type: "button", onclick: () => openProgramEditor(p) },
          h("strong", {}, p.name),
          h("small", {}, [t("exercises.groupCount", { n: p.items.length }), t("common.setsCount", { n: sets }), when].join(" · "))),
        iconBtn("more", `${t("programs.menuTitle")}: ${p.name}`, () => openProgramMenu(p), "pg-dots"),
        !p.archived && (!act || isCurrent) ? iconBtn("play", `${startLabel}: ${p.name}`, () => {
          haptic("medium");
          if (!act) startSession(p);
          sessionStorage.setItem("fitness.openActive", "1");
          location.hash = "#/workout";
        }, "pg-play" + (isCurrent ? " is-now" : "")) : null);
    };

    const sorted = [...state.programs].sort((a, b) => a.name.localeCompare(b.name));
    const live = sorted.filter(p => !p.archived), archived = sorted.filter(p => p.archived);
    if (live.length) view.append(h("div", { class: "pg-list" }, live.map(row)));
    else view.append(h("p", { class: "pg-empty" }, t("programs.emptyHint")));

    view.append(h("div", { class: "pg-list" },
      h("button", { class: "pg-row pg-tap pg-one prog-new", type: "button", onclick: () => openProgramEditor(null) },
        icon("plus", 19), h("span", { class: "pg-main" }, t("programs.newTitle"))),
      archived.length ? h("button", {
        class: "pg-row pg-tap pg-one prog-archive", type: "button", "aria-expanded": String(archiveOpen),
        onclick: () => { archiveOpen = !archiveOpen; paint(); }
      },
        icon("archive", 19), h("span", { class: "pg-main" }, t("programs.archiveRow")),
        h("span", { class: "pg-count" }, String(archived.length)),
        h("span", { class: "pg-chev" }, icon("down", 16))) : null,
      archiveOpen ? archived.map(row) : null));
  };
  root.append(view);
  paint();
  return { update: paint, action: iconBtn("plus", t("programs.newTitle"), () => openProgramEditor(null)) };
}
