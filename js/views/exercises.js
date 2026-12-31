import { h, clear, sheet, confirmDialog, toast, parseNum, fmtNum, fmtRest, fmtDate, fmtShortDate, icon, iconBtn, haptic } from "../ui.js";
import { state, saveExercise, deleteExercise, isExerciseUsed, getExercise, doneSessions, unitLabel, warmupSymbol } from "../store.js";
import { personalRecords, convertWeight, fromKg, formatNum } from "../metrics.js";
import { t, getMuscleHints } from "../i18n.js";

export const muscleOptions = () => [...new Set([...getMuscleHints(), ...state.exercises.map(e => e.muscleGroup).filter(Boolean)])];

/** Рекорды и последние выполнения упражнения. */
export function openExerciseHistory(exerciseId, fallbackName = t("exercises.defaultName"), fallbackUnit = "kg") {
  const done = doneSessions().sort((a, b) => b.startedAt - a.startedAt);
  const pr = personalRecords(done).get(exerciseId);
  const wSym = warmupSymbol();
  const body = h("div", { class: "stack pg-stack" });
  const sub = h("span", {});

  function paint() {
    const ex = getExercise(exerciseId);
    const unit = ex ? ex.unit : fallbackUnit, u = unitLabel(unit);
    sh.titleEl.textContent = ex ? ex.name : fallbackName;
    sub.textContent = ex ? [ex.muscleGroup, exerciseMeta(ex)].filter(Boolean).join(" · ") : "";

    const record = (label, kg, date) => h("div", { class: "pg-figure" },
      h("small", {}, label),
      h("strong", {}, kg !== null ? [formatNum(fromKg(kg, unit), 1), h("em", {}, u)] : "—"),
      date ? h("small", {}, fmtDate(date)) : null);
    clear(body);
    body.append(pr && (pr.weightKg !== null || pr.e1rmKg !== null)
      ? h("div", { class: "pg-card pg-duo" },
          record(t("exercises.weightPR"), pr.weightKg, pr.weightDate),
          record(t("exercises.e1rmLong"), pr.e1rmKg, pr.e1rmDate))
      : h("p", { class: "pg-hint" }, t("exercises.noPRs")));
    if (ex?.note) body.append(h("p", { class: "pg-hint" }, ex.note));

    const rows = [];
    for (const s of done) {
      const entries = (s.entries || []).filter(e => e.exerciseId === exerciseId && (e.sets || []).some(x => x.done));
      if (!entries.length) continue;
      const notes = entries.map(e => e.note).filter(Boolean).join("; ");
      const others = [...new Set(entries.map(e => e.unit).filter(x => x && x !== unit))].map(unitLabel); // записано в других единицах
      rows.push(h("div", { class: "ex-hist-row" },
        h("strong", {}, fmtShortDate(s.startedAt)),
        h("div", { class: "ex-hist-sets" }, entries.flatMap(e => e.sets.filter(x => x.done).map(x =>
          h("span", { class: x.isWarmup ? "warm" : "" }, `${x.isWarmup ? wSym + " " : ""}${x.weight || !e.isBodyweight ? fmtNum(x.weight ?? 0) + " " : ""}× ${x.reps}`)))),
        h("small", {}, [s.programName, ...others, notes].filter(Boolean).join(" · "))));
      if (rows.length >= 8) break;
    }
    body.append(h("div", { class: "training-heading" }, h("h3", {}, t("exercises.recentWorkouts")), rows.length ? h("small", {}, t("exercises.setsIn", { u })) : null),
      rows.length ? h("div", { class: "pg-list" }, rows) : h("p", { class: "pg-empty" }, t("exercises.noHistory")));
  }

  const sh = sheet(body, {
    title: fallbackName, sub, cls: "page-sheet", full: true,
    actions: getExercise(exerciseId) ? iconBtn("pencil", t("common.edit"), () => openExerciseForm(getExercise(exerciseId), paint)) : null
  });
  paint();
}

/** «3 сета · отдых 2:30 · свой вес» */
const exerciseMeta = ex => [
  t("common.setsCount", { n: ex.defaultSets || 3 }),
  t("exercises.restShort", { rest: fmtRest(ex.defaultRestSec ?? 210) }),
  ex.isBodyweight ? t("exercises.bwBadge").toLowerCase() : ""
].filter(Boolean).join(" · ");

export function openExerciseForm(ex, onSaved) {
  const isNew = !ex || !ex.id;
  const e = ex && ex.id ? { ...ex } : {
    name: "",
    muscleGroup: ex?.muscleGroup || "",
    unit: state.settings.defaultUnit || "kg",
    defaultSets: 3,
    defaultRestSec: state.settings.restSec || 210,
    isBodyweight: false,
    note: ""
  };

  let curUnit = e.unit === "lb" ? "lb" : "kg";
  const name = h("input", { type: "text", class: "ex-form-input", value: e.name, placeholder: t("exercises.namePlaceholder"), autocomplete: "off" });
  const muscle = h("input", { type: "text", class: "ex-form-input", value: e.muscleGroup, placeholder: t("exercises.musclePlaceholder"), autocomplete: "off" });
  const sets = h("input", { type: "text", inputmode: "numeric", value: String(e.defaultSets || 3) });
  const rest = h("input", { type: "text", inputmode: "numeric", value: String(e.defaultRestSec ?? 210) });
  const restBadge = h("strong", { class: "ex-form-val-badge" }, fmtRest(e.defaultRestSec ?? 210));
  const isBw = h("input", { type: "checkbox", class: "ios-switch", checked: !!e.isBodyweight });
  const note = h("textarea", { class: "ex-form-textarea", placeholder: t("exercises.notePlaceholder") }, e.note || "");
  const err = h("p", { class: "error", hidden: true });

  let dirty = false;
  [name, muscle, sets, rest, isBw, note].forEach(el => el.addEventListener("input", () => (dirty = true)));
  isBw.addEventListener("change", () => (dirty = true));

  // 1. Quick muscle chips
  const chipBtns = new Map();
  const chipsWrap = h("div", { class: "ex-form-chips" });
  const syncMuscleChips = () => {
    const val = muscle.value.trim().toLowerCase();
    for (const [m, b] of chipBtns) {
      b.classList.toggle("on", m.toLowerCase() === val);
    }
  };
  for (const m of muscleOptions().slice(0, 12)) {
    const b = h("button", {
      type: "button",
      class: "ex-form-chip",
      onclick: () => {
        muscle.value = m;
        dirty = true;
        syncMuscleChips();
      }
    }, m);
    chipBtns.set(m, b);
    chipsWrap.append(b);
  }
  muscle.addEventListener("input", syncMuscleChips);
  syncMuscleChips();

  // 2. Сегментированный контрол единиц веса (кг / lb)
  const unitKgBtn = h("button", {
    type: "button",
    class: "seg-btn" + (curUnit === "kg" ? " on" : ""),
    onclick: () => { curUnit = "kg"; dirty = true; unitKgBtn.classList.add("on"); unitLbBtn.classList.remove("on"); }
  }, unitLabel("kg"));
  const unitLbBtn = h("button", {
    type: "button",
    class: "seg-btn" + (curUnit === "lb" ? " on" : ""),
    onclick: () => { curUnit = "lb"; dirty = true; unitLbBtn.classList.add("on"); unitKgBtn.classList.remove("on"); }
  }, "lb");
  const unitSeg = h("div", { class: "seg-control ex-form-seg" }, unitKgBtn, unitLbBtn);

  // 3. Default sets stepper
  const bumpSets = d => {
    const cur = Math.round(parseNum(sets.value) || 3);
    const next = Math.max(1, Math.min(20, cur + d));
    sets.value = String(next);
    dirty = true;
  };
  const setsStepper = h("div", { class: "stepper ex-form-stepper" },
    h("button", { class: "step", type: "button", onclick: () => bumpSets(-1) }, icon("minus", 14)),
    sets,
    h("button", { class: "step", type: "button", onclick: () => bumpSets(1) }, icon("plus", 14))
  );

  // 4. Rest: presets + stepper
  const restPresetBtns = new Map();
  const syncRestUI = () => {
    const v = Math.max(0, Math.round(parseNum(rest.value) ?? 210));
    restBadge.textContent = fmtRest(v);
    for (const [sec, b] of restPresetBtns) {
      b.classList.toggle("on", sec === v);
    }
  };
  rest.addEventListener("input", syncRestUI);
  const restPresetsWrap = h("div", { class: "ex-form-rest-presets" });
  for (const sec of [60, 90, 120, 180, 210]) {
    const b = h("button", {
      type: "button",
      class: "ex-form-rest-preset",
      onclick: () => { rest.value = String(sec); dirty = true; syncRestUI(); }
    }, fmtRest(sec));
    restPresetBtns.set(sec, b);
    restPresetsWrap.append(b);
  }
  const bumpRest = d => {
    const cur = Math.max(0, Math.round(parseNum(rest.value) ?? 210));
    rest.value = String(Math.max(0, cur + d));
    dirty = true;
    syncRestUI();
  };
  const restStepper = h("div", { class: "stepper ex-form-stepper" },
    h("button", { class: "step", type: "button", onclick: () => bumpRest(-15) }, icon("minus", 14)),
    rest,
    h("button", { class: "step", type: "button", onclick: () => bumpRest(15) }, icon("plus", 14))
  );

  const save = () => {
    const nm = name.value.trim();
    if (!nm) { haptic("error"); err.textContent = t("common.enterName"); err.hidden = false; name.focus(); return; }
    const saved = saveExercise({
      ...e,
      name: nm,
      muscleGroup: muscle.value.trim(),
      unit: curUnit,
      startWeight: convertWeight(e.startWeight, e.unit, curUnit) ?? null,
      defaultSets: Math.min(20, Math.max(1, Math.round(parseNum(sets.value) || 3))),
      defaultRestSec: Math.min(3600, Math.max(0, Math.round(parseNum(rest.value) ?? 210))),
      isBodyweight: isBw.checked,
      note: note.value.trim()
    });
    dirty = false;
    haptic("success");
    sh.close();
    if (onSaved) onSaved(saved);
  };

  const archived = !!e.archived;
  const extra = [];
  if (!isNew) {
    extra.push(h("button", {
      class: "btn grow", type: "button",
      onclick: () => {
        dirty = false;
        saveExercise({ ...e, archived: !archived });
        sh.close();
        toast(archived ? t("exercises.unarchivedToast") : t("exercises.archivedToast"));
      }
    }, archived ? t("exercises.unarchiveBtn") : t("exercises.archiveBtn")));
    if (!isExerciseUsed(e.id)) {
      extra.push(h("button", {
        class: "btn grow", type: "button",
        onclick: async () => {
          if (await confirmDialog(t("exercises.deleteConfirm", { name: e.name }), { ok: t("common.delete"), danger: true })) {
            dirty = false;
            deleteExercise(e.id);
            sh.close();
          }
        }
      }, icon("trash", 16), t("common.delete")));
    }
  }

  const form = h("form", { class: "stack ex-form-wrap", onsubmit: ev => { ev.preventDefault(); save(); } },
    h("div", { class: "ex-form-section" },
      h("span", { class: "ex-form-sec-title" }, t("exercises.basicGroup")),
      h("div", { class: "ex-form-card" },
        h("label", { class: "ex-form-field" },
          h("span", { class: "ex-form-label" }, t("exercises.nameLabel")),
          name
        ),
        h("div", { class: "ex-form-field" },
          h("span", { class: "ex-form-label" }, t("exercises.muscleLabel")),
          chipsWrap,
          muscle
        )
      )
    ),

    h("div", { class: "ex-form-section" },
      h("span", { class: "ex-form-sec-title" }, t("exercises.defaultsGroup")),
      h("div", { class: "ex-form-card" },
        h("div", { class: "ex-form-grid-2" },
          h("div", { class: "ex-form-field" },
            h("span", { class: "ex-form-label" }, t("exercises.unitsLabel")),
            unitSeg
          ),
          h("div", { class: "ex-form-field" },
            h("span", { class: "ex-form-label" }, t("exercises.defaultSetsLabel")),
            setsStepper
          )
        ),
        h("div", { class: "ex-form-field", style: "margin-top: 4px;" },
          h("div", { class: "ex-form-row-header" },
            h("span", { class: "ex-form-label" }, t("exercises.defaultRestShort")),
            restBadge
          ),
          restPresetsWrap,
          restStepper
        )
      )
    ),

    h("div", { class: "ex-form-section" },
      h("span", { class: "ex-form-sec-title" }, t("exercises.optionsGroup")),
      h("div", { class: "ex-form-card" },
        h("label", { class: "ex-form-toggle-row" },
          h("div", { class: "ex-form-toggle-text" },
            h("span", { class: "ex-form-toggle-title" }, t("exercises.isBwLabel")),
            h("small", { class: "ex-form-toggle-sub" }, t("exercises.isBwSub"))
          ),
          isBw
        )
      )
    ),

    h("div", { class: "ex-form-section" },
      h("span", { class: "ex-form-sec-title" }, t("exercises.noteLabel")),
      h("div", { class: "ex-form-card" }, note)
    ),

    err,
    !isNew && isExerciseUsed(e.id) ? h("p", { class: "muted small", style: "margin:0 4px" }, t("exercises.cannotDelete")) : null,
    extra.length ? h("div", { class: "row gap" }, extra) : null,
    h("div", { class: "pg-foot" }, h("button", { class: "btn primary block", type: "submit", style: "height: 48px; font-weight: 600;" }, t("common.save")))
  );

  const sh = sheet(form, {
    title: isNew ? t("exercises.newTitle") : t("exercises.editTitle"),
    full: true, cls: "page-sheet", bodyClass: "pg-foot-body",
    beforeClose: () => (!dirty ? true : confirmDialog(t("common.unsavedConfirm"), { ok: t("common.close"), cancel: t("common.stay"), danger: true }))
  });
  if (isNew) name.focus();
}

/** Выбор упражнения из библиотеки. onPick(exercise). */
export function pickExercise(onPick, { exclude = [], inSessionIds = [], preferMuscle = "", title = t("exercises.pickTitle"), multi = false } = {}) {
  const list = h("div", { class: "stack ex-pick-groups" });
  const search = h("input", { type: "search", placeholder: t("common.search"), "aria-label": t("common.searchAria") });
  let curMuscle = "";

  const allMuscles = [...new Set(state.exercises.filter(x => !x.archived).map(e => e.muscleGroup).filter(Boolean))].sort((a, b) => {
    if (preferMuscle) {
      if (a === preferMuscle) return -1;
      if (b === preferMuscle) return 1;
    }
    return a.localeCompare(b);
  });

  const filterBar = h("div", { class: "ex-filter-pills" });
  const filterBtns = new Map();
  const addFilterPill = (val, label) => {
    const b = h("button", {
      type: "button",
      class: "btn small tag ex-filter-pill" + (curMuscle === val ? " on" : ""),
      onclick: () => {
        curMuscle = val;
        for (const [k, btn] of filterBtns) btn.classList.toggle("on", k === curMuscle);
        paint();
      }
    }, label);
    filterBtns.set(val, b);
    filterBar.append(b);
  };
  addFilterPill("", t("exercises.allMuscles"));
  for (const m of allMuscles) addFilterPill(m, m);

  const paint = () => {
    const q = search.value.trim().toLowerCase();
    const f = curMuscle;
    clear(list);
    const items = state.exercises
      .filter(x => !x.archived && !exclude.includes(x.id) && (!f || x.muscleGroup === f) && (!q || (x.name + " " + (x.muscleGroup || "")).toLowerCase().includes(q)))
      .sort((a, b) => {
        if (preferMuscle && !f) {
          const aPref = a.muscleGroup === preferMuscle ? 0 : 1;
          const bPref = b.muscleGroup === preferMuscle ? 0 : 1;
          if (aPref !== bPref) return aPref - bPref;
        }
        const aIn = inSessionIds.includes(a.id) ? 1 : 0;
        const bIn = inSessionIds.includes(b.id) ? 1 : 0;
        if (aIn !== bIn) return aIn - bIn;
        return (a.muscleGroup || "").localeCompare(b.muscleGroup || "") || a.name.localeCompare(b.name);
      });

    if (!items.length) {
      list.append(h("p", { class: "empty" }, t("exercises.nothingFoundCreate")));
      return;
    }

    const byGrp = new Map();
    for (const x of items) {
      const grp = preferMuscle && !f && x.muscleGroup === preferMuscle
        ? t("exercises.sameMuscleGroup", { muscle: x.muscleGroup })
        : (x.muscleGroup || t("common.uncategorized"));
      if (!byGrp.has(grp)) byGrp.set(grp, []);
      byGrp.get(grp).push(x);
    }

    for (const [grp, grpItems] of byGrp) {
      const grpBox = h("div", { class: "ex-pick-group" },
        h("div", { class: "ex-pick-group-head" },
          h("span", { class: "stg-sec-title" }, grp),
          h("span", { class: "ex-group-badge" }, String(grpItems.length)))
      );
      const grpList = h("div", { class: "ex-pick-list" });
      for (const x of grpItems) {
        const inCurrent = inSessionIds.includes(x.id);
        grpList.append(h("button", {
          class: "ex-pick-item" + (inCurrent ? " in-workout" : ""),
          type: "button",
          onclick: () => {
            onPick(x);
            if (!multi) sh.close();
            else toast(t("exercises.addedToast", { name: x.name }));
          }
        },
          h("span", { class: "ex-item-main" },
            h("span", { class: "ex-item-head" },
              h("strong", { class: "ex-item-name" }, x.name),
              x.isBodyweight ? h("span", { class: "muscle-tag" }, t("exercises.bwBadge")) : null),
            h("small", { class: "muted ex-item-sub" },
              `${x.defaultSets || 3} × · ${fmtRest(x.defaultRestSec ?? 210)} · ${unitLabel(x.unit)}` +
              (inCurrent ? t("exercises.alreadyInWorkout") : ""))),
          h("span", { class: "ex-pick-plus" }, icon("plus", 18))
        ));
      }
      grpBox.append(grpList);
      list.append(grpBox);
    }
  };

  search.addEventListener("input", paint);
  const sh = sheet(h("div", { class: "stack" },
    search,
    filterBar,
    h("button", {
      class: "btn block ex-create-custom-btn",
      type: "button",
      onclick: () => openExerciseForm(preferMuscle ? { muscleGroup: preferMuscle } : null, x => { onPick(x); sh.close(); })
    }, icon("plus", 18), t("exercises.createCustomBtn").replace(/^\+\s*/, "")),
    list), { title, full: true, cls: "page-sheet" });
  paint();
}

// Какие группы раскрыты: сохраняется при переходе на другую вкладку, по умолчанию все свёрнуты.
const openGroups = new Set();
const ARCHIVE = "\u0000archive";

export function mount(root) {
  const search = h("input", { type: "search", placeholder: t("common.search"), "aria-label": t("common.searchAria"), autocomplete: "off", enterkeyhint: "search" });
  const filter = h("select", { "aria-label": t("exercises.filterMuscleAria") });
  const filterBox = h("label", { class: "pg-filter" }, icon("filter", 19), filter);
  const list = h("div", { class: "stack pg-stack" });
  let optionsKey = "", records = new Map();

  function paintFilter() {
    const muscles = [...new Set(state.exercises.map(e => e.muscleGroup).filter(Boolean))].sort((a, b) => a.localeCompare(b));
    const cur = muscles.includes(filter.value) ? filter.value : "", key = muscles.join("\n");
    if (key !== optionsKey) {
      optionsKey = key;
      clear(filter).append(h("option", { value: "" }, t("exercises.allMuscles")), ...muscles.map(m => h("option", { value: m }, m)));
    }
    filter.value = cur;
    filterBox.classList.toggle("on", !!cur);
  }

  const row = (e, withMuscle) => {
    const pr = records.get(e.id), u = unitLabel(e.unit);
    const val = pr?.weightKg > 0 ? [formatNum(fromKg(pr.weightKg, e.unit), 1), t("exercises.record")]
      : e.startWeight ? [fmtNum(e.startWeight), t("exercises.startWeight")] : null;
    return h("div", { class: "pg-row ex-row" + (e.archived ? " is-archived" : "") },
      h("button", { class: "pg-main pg-tap", type: "button", onclick: () => openExerciseHistory(e.id, e.name, e.unit) },
        h("strong", {}, e.name),
        h("small", {}, [withMuscle ? e.muscleGroup : "", exerciseMeta(e)].filter(Boolean).join(" · "))),
      val ? h("span", { class: "pg-val" }, `${val[0]} ${u}`, h("small", {}, val[1])) : h("span", { class: "pg-val muted" }, "—"),
      iconBtn("pencil", `${t("common.edit")}: ${e.name}`, () => openExerciseForm(e), "pg-dots"));
  };

  /** Строка-папка: содержимое появляется под ней на той же странице. */
  function folder(key, name, items, { lead = null, withMuscle = false, add = false, cls = "" } = {}) {
    const box = h("div", { class: "ex-folder " + cls });
    const draw = () => {
      const on = openGroups.has(key);
      box.replaceChildren(h("button", {
        class: "pg-row pg-tap pg-one", type: "button", "aria-expanded": String(on),
        onclick: () => { if (on) openGroups.delete(key); else openGroups.add(key); draw(); box.firstChild.focus({ preventScroll: true }); }
      }, lead, h("span", { class: "pg-main" }, name), h("span", { class: "pg-count" }, String(items.length)), h("span", { class: "pg-chev" }, icon("down", 16))));
      if (on) box.append(h("div", { class: "ex-nest" }, items.map(e => row(e, withMuscle)),
        add ? h("button", { class: "pg-row pg-tap pg-one ex-nest-add", type: "button", onclick: () => openExerciseForm({ muscleGroup: key }) }, icon("plus", 18), h("span", { class: "pg-main" }, t("exercises.addHere"))) : null));
    };
    draw();
    return box;
  }

  function paint() {
    paintFilter();
    records = personalRecords(doneSessions());
    clear(list);
    const q = search.value.trim().toLowerCase(), f = filter.value;
    const found = state.exercises
      .filter(e => (!f || e.muscleGroup === f) && (!q || (e.name + " " + (e.muscleGroup || "")).toLowerCase().includes(q)))
      .sort((a, b) => (a.muscleGroup || "").localeCompare(b.muscleGroup || "") || a.name.localeCompare(b.name));
    const live = found.filter(e => !e.archived), archived = found.filter(e => e.archived);

    if (!found.length) {
      list.append(h("p", { class: "pg-empty" }, state.exercises.length ? t("exercises.nothingFound") : t("exercises.emptyHint")));
      if (state.exercises.length) return;
    }
    if (q || f) { // найденное — одним списком, архив отдельно
      if (live.length) list.append(h("div", { class: "pg-list" }, live.map(e => row(e, !f))));
      if (archived.length) list.append(h("div", { class: "training-heading" }, h("h3", {}, t("programs.archiveRow"))), h("div", { class: "pg-list" }, archived.map(e => row(e, !f))));
      return;
    }
    const groups = new Map();
    for (const e of live) {
      const g = e.muscleGroup || "";
      if (!groups.has(g)) groups.set(g, []);
      groups.get(g).push(e);
    }
    if (groups.size) list.append(h("div", { class: "pg-list" }, [...groups].map(([g, items]) => folder(g, g || t("common.uncategorized"), items, { add: true }))));
    list.append(h("div", { class: "pg-list" },
      h("button", { class: "pg-row pg-tap pg-one", type: "button", onclick: () => openExerciseForm(null) }, icon("plus", 19), h("span", { class: "pg-main" }, t("exercises.newTitle"))),
      archived.length ? folder(ARCHIVE, t("programs.archiveRow"), archived, { lead: icon("archive", 19), withMuscle: true, cls: "ex-archive" }) : null));
  }
  search.addEventListener("input", paint);
  search.addEventListener("keydown", e => { if (e.key === "Enter") search.blur(); });
  filter.addEventListener("change", paint);
  root.append(h("div", { class: "stack pg-stack" },
    h("div", { class: "pg-find" }, h("label", { class: "pg-search" }, icon("search", 18), search), filterBox), list));
  paint();
  return { update: paint, action: iconBtn("plus", t("exercises.newTitle"), () => openExerciseForm(null)) };
}
