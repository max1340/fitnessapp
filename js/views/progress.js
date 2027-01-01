import { h, clear, sheet, toast, fmtDate, fmtShortDate, fmtGroup, parseNum, icon, haptic } from "../ui.js";
import { state, doneSessions, getExercise, getProgram, saveProgram, logBodyweight, unitLabel, userUnit, fmtWeight } from "../store.js";
import { lineChart } from "../chart.js";
import { renderBodyMap } from "../bodyMap.js";
import { openExerciseHistory } from "./exercises.js";
import { t, tMuscle } from "../i18n.js";
import { watchOf, watchTotals } from "../watchData.js";
import { spentPerDay } from "../watch.js";
import {
  liSeries, movingAverage, changeOverWeeks, personalRecords, pickBaseline, canBeBaseline, byStart, formatNum,
  entryTopWeight, entryE1rm, entryVolume, sessionStats, fromKg, bodyweightToKg, bodyweightLimits, LI_WEIGHTS
} from "../metrics.js";

const LS_KEY = "fitness.progress.program";
const LS_PERIOD_KEY = "fitness.progress.period";
let globalPeriod = Number(localStorage.getItem(LS_PERIOD_KEY) ?? 30);
const open = new Set(); // раскрытые части экрана: muscles, prs, byEx

const signed = (n, digits = 0) => (n > 0 ? "+" : n < 0 ? "−" : "") + formatNum(Math.abs(n), digits);
const heading = (title, side = null) => h("div", { class: "training-heading" }, h("h3", {}, title), side);
const figure = (value, label) => h("div", {}, h("strong", {}, value), h("small", {}, label));
const picker = (select, label) => {
  select.setAttribute("aria-label", label);
  return h("label", { class: "pg-pick" }, select, icon("down", 14));
};

function periodControl(onChange) {
  return h("div", { class: "pg-seg", role: "tablist", "aria-label": t("progress.overviewTitle") },
    [[7, "progress.period7d"], [30, "progress.period30d"], [0, "progress.periodAllShort"]].map(([days, key]) => h("button", {
      type: "button", role: "tab", "aria-selected": String(globalPeriod === days),
      onclick: () => {
        if (globalPeriod === days) return;
        globalPeriod = days;
        localStorage.setItem(LS_PERIOD_KEY, String(days));
        haptic("light");
        onChange();
      }
    }, t(key))));
}

/** Сколько поднято за период и шесть чисел под ним. */
function overviewCard(periodDays) {
  const allDone = doneSessions();
  const now = Date.now(), unit = state.settings.defaultUnit || "kg";
  const cutoff = periodDays > 0 ? now - periodDays * 864e5 : 0;
  const current = allDone.filter(s => s.startedAt >= cutoff);
  const previous = periodDays > 0 ? allDone.filter(s => s.startedAt >= now - 2 * periodDays * 864e5 && s.startedAt < cutoff) : [];

  let volKg = 0, sets = 0, reps = 0, minutes = 0, timed = 0;
  for (const s of current) {
    volKg += sessionStats(s).volume || 0;
    if (s.durationMin > 0) { minutes += s.durationMin; timed++; }
    for (const e of s.entries || []) for (const set of e.sets || []) {
      if (set.done && !set.isWarmup && (set.reps ?? 0) > 0) {
        sets++;
        reps += Number(set.reps) || 0;
      }
    }
  }
  const prs = [...personalRecords(allDone).values()].filter(pr => Math.max(pr.weightDate || 0, pr.e1rmDate || 0) >= cutoff).length;

  const vol = fromKg(volKg, unit), tons = volKg >= 10000 && userUnit() === "kg";
  let workouts = t("progress.figWorkouts", { n: current.length });
  if (periodDays === 0) workouts += `, ${t("progress.figLast30", { n: allDone.filter(s => s.startedAt >= now - 30 * 864e5).length })}`;
  else if (previous.length && current.length !== previous.length) workouts += `, ${signed(current.length - previous.length)}`;

  return h("section", { class: "pg-card prog-total" },
    h("div", {},
      h("small", { class: "pg-label" }, t(periodDays === 7 ? "progress.lifted7" : periodDays === 30 ? "progress.lifted30" : "progress.liftedAll")),
      h("strong", { class: "pg-huge" }, tons ? formatNum(volKg / 1000, 1) : fmtGroup(vol), h("em", {}, tons ? t("progress.tonUnit") : unitLabel(unit)))),
    h("div", { class: "pg-tri" },
      figure(String(current.length), workouts),
      figure(fmtGroup(sets), t("progress.figSets", { n: sets })),
      figure(String(prs), t("progress.figPrs", { n: prs })),
      figure(current.length ? fmtGroup(vol / current.length) : "—", t("progress.figPerWorkout", { u: unitLabel(unit) })),
      figure(fmtGroup(reps), t("progress.figReps", { n: reps })),
      figure(timed ? String(Math.round(minutes / timed)) : "—", t("progress.figMinutes"))));
}

/** Силуэт и разбивка по мышцам с изменением доли к прошлому периоду. */
function muscleSection(periodDays) {
  const now = Date.now();
  const cutoff = periodDays > 0 ? now - periodDays * 864e5 : 0;
  const prevCutoff = periodDays > 0 ? now - 2 * periodDays * 864e5 : 0;
  const counts = new Map(), prevCounts = new Map(), exByMuscle = new Map();
  let total = 0, prevTotal = 0;

  for (const s of doneSessions()) {
    const isCur = s.startedAt >= cutoff;
    if (!isCur && !(periodDays > 0 && s.startedAt >= prevCutoff)) continue;
    for (const e of s.entries || []) {
      const workSets = (e.sets || []).filter(x => x.done && !x.isWarmup && x.reps > 0).length;
      if (!workSets) continue;
      const ex = getExercise(e.exerciseId);
      const mg = tMuscle((ex?.muscleGroup || e.muscleGroup || t("common.other")).trim());
      if (isCur) {
        counts.set(mg, (counts.get(mg) || 0) + workSets);
        if (!exByMuscle.has(mg)) exByMuscle.set(mg, new Set());
        exByMuscle.get(mg).add(e.exerciseName || ex?.name || "");
        total += workSets;
      } else {
        prevCounts.set(mg, (prevCounts.get(mg) || 0) + workSets);
        prevTotal += workSets;
      }
    }
  }

  const rows = [...counts].sort((a, b) => b[1] - a[1]);
  const max = rows[0]?.[1] || 1;
  const bars = h("div", { class: "muscle-bars", hidden: !open.has("muscles") }, rows.map(([mg, cnt]) => {
    const pct = Math.round((cnt / total) * 100);
    const diff = prevTotal > 0 ? pct - Math.round(((prevCounts.get(mg) || 0) / prevTotal) * 100) : 0;
    return h("div", { class: "muscle-row" },
      h("div", { class: "muscle-head" },
        h("strong", {}, mg),
        h("small", { class: "muted" }, t("progress.muscleRowSets", { cnt, pct }) + (diff ? ` · ${signed(diff)}%` : ""))),
      h("div", { class: "muscle-track" }, h("div", { class: "muscle-fill", style: `width:${Math.max(6, Math.round((cnt / max) * 100))}%` })));
  }));
  const more = rows.length ? h("button", {
    type: "button", class: "training-link prog-more", "aria-expanded": String(open.has("muscles")),
    onclick: () => {
      const on = !open.has("muscles");
      if (on) open.add("muscles"); else open.delete("muscles");
      bars.hidden = !on;
      more.setAttribute("aria-expanded", String(on));
    }
  }, t("progress.details"), h("span", { class: "pg-chev" }, icon("down", 15))) : null;

  return [heading(t("progress.muscles"), more), h("section", { class: "pg-card prog-muscles" },
    renderBodyMap(rows.map(([muscle, sets]) => ({ muscle, sets, exercises: [...exByMuscle.get(muscle)] }))),
    rows.length ? bars : h("p", { class: "pg-hint" }, t("progress.noSetsInPeriod")))];
}

/** Калории и пульс с часов за период. Данных нет — раздела тоже нет. */
function watchSection(periodDays) {
  const cutoff = periodDays > 0 ? Date.now() - periodDays * 864e5 : 0;
  const list = doneSessions().filter(s => s.startedAt >= cutoff).sort(byStart), sum = watchTotals(list);
  const perDay = Math.round(spentPerDay(cutoff).use / 10) * 10;
  if (!sum.count && !sum.hr && !perDay) return [];
  const main = sum.count ? [fmtGroup(sum.kcal), h("em", {}, t("watch.kcal"))] : sum.hr ? [String(sum.hr), h("em", {}, t("watch.hr"))] : [fmtGroup(perDay), h("em", {}, t("progress.watchPerDay"))];
  const notes = [sum.count > 1 ? t("progress.watchMean", { n: fmtGroup(sum.mean) }) : "", sum.count && sum.hr ? t("progress.watchPulse", { n: sum.hr }) : ""].filter(Boolean).join(" · ");
  const points = list.filter(s => watchOf(s).kcal).map(s => ({ t: s.startedAt, y: watchOf(s).kcal, label: `${watchOf(s).kcal} ${t("watch.kcal")}` }));
  return [heading(t("progress.watch")), h("section", { class: "pg-card prog-watch" },
    h("div", { class: "pg-figure" }, h("strong", {}, main), notes ? h("small", {}, notes) : null,
      sum.count && sum.count < list.length ? h("small", {}, t("progress.watchPart", { n: sum.count, all: list.length })) : null,
      perDay && (sum.count || sum.hr) ? h("small", {}, t("progress.watchDay", { n: fmtGroup(perDay) })) : null),
    points.length > 1 ? lineChart(points, { height: 140, fmt: v => formatNum(v, 0), label: t("progress.watchPerWorkout") }) : null)];
}

export function showFormula() {
  const pct = n => Math.round(n * 100) + "%";
  sheet(h("div", { class: "stack formula" },
    h("p", {}, t("progress.formulaP1")),
    h("ul", {},
      h("li", {}, h("strong", {}, t("progress.formulaRvTitle", { pct: pct(LI_WEIGHTS.volume) })), t("progress.formulaRv")),
      h("li", {}, h("strong", {}, t("progress.formulaReTitle", { pct: pct(LI_WEIGHTS.e1rm) })), t("progress.formulaRe")),
      h("li", {}, h("strong", {}, t("progress.formulaRdTitle", { pct: pct(LI_WEIGHTS.density) })), t("progress.formulaRd"))),
    h("p", { class: "muted" }, t("progress.formulaP2")),
    h("p", { class: "muted" }, t("progress.formulaP3"))), { title: t("progress.formulaTitle") });
}

export function mount(root) {
  const programs = () => state.programs.filter(p => !p.archived || doneSessions(p.id).length).sort((a, b) => a.name.localeCompare(b.name));
  let programId = localStorage.getItem(LS_KEY);
  let exId = null;
  const select = h("select", {});
  select.addEventListener("change", () => { programId = select.value; localStorage.setItem(LS_KEY, programId); exId = null; paint(); });
  const programPick = picker(select, t("progress.programAria"));
  const content = h("div", { class: "stack pg-stack" });

  // Поле веса живёт дольше перерисовки: синхронизация не должна стирать набранное.
  const bwInput = h("input", { type: "text", inputmode: "decimal", placeholder: t("progress.bwPlaceholder") });
  let bwTyped = false;
  bwInput.addEventListener("input", () => (bwTyped = true));
  root.append(content);

  function paint() {
    const progs = programs(), all = doneSessions().sort(byStart);
    if (!progs.find(p => p.id === programId)) { // ещё не выбирали — показываем программу последней тренировки
      programId = [...all].reverse().find(s => progs.some(p => p.id === s.programId))?.programId || progs[0]?.id || null;
    }
    clear(select);
    progs.forEach(p => select.append(h("option", { value: p.id, selected: p.id === programId }, p.name)));

    const typing = document.activeElement === bwInput;
    clear(content).append(periodControl(paint), overviewCard(globalPeriod), ...watchSection(globalPeriod), ...muscleSection(globalPeriod));

    const done = programId ? doneSessions(programId).sort(byStart) : [];
    content.append(heading(t("progress.loadIndex"), programId ? programPick : null),
      done.length ? loadIndexCard(getProgram(programId), done)
        : h("p", { class: "pg-empty" }, t(programId ? "progress.noDoneSessions" : "progress.noPrograms")));

    const rows = all.length ? [recordsRow(all), exerciseRow(done.length ? done : all)].filter(Boolean) : [];
    if (rows.length) content.append(heading(t("progress.moreTitle")), h("div", { class: "pg-list" }, rows));
    content.append(...bodyweightSection());
    if (typing) bwInput.focus({ preventScroll: true });
  }

  function loadIndexCard(program, done) {
    const series = liSeries(done, program.baselineSessionId);
    const base = pickBaseline(done, program.baselineSessionId);
    const smooth = movingAverage(series.map(p => p.li), 4);
    const detail = h("small", { class: "muted" });
    const chart = lineChart(series.map(p => ({ t: p.session.startedAt, y: p.li, label: `LI ${formatNum(p.li, 1)}` })), {
      smooth, refY: 100, label: t("progress.loadIndex"), fmt: v => formatNum(v, 0), height: 200,
      onSelect: i => {
        if (series[i]) detail.textContent = t("progress.liDetail", { vol: fmtWeight(series[i].stats.volume, 0), sm: formatNum(smooth[i], 1) });
      }
    });
    const change = weeks => {
      const d = changeOverWeeks(series, weeks);
      return t("progress.overWeeks", { d: d === null ? "—" : signed(d, 1), n: weeks });
    };
    return h("section", { class: "pg-card prog-li" },
      h("div", { class: "prog-li-head" },
        h("div", { class: "pg-figure" },
          h("strong", {}, series.length ? formatNum(series[series.length - 1].li, 0) : "—", h("em", {}, change(4))),
          h("small", {}, `${change(12)} · ${t("history.workoutCount", { n: done.length })}`)),
        h("button", { class: "btn icon pg-ghost", type: "button", "aria-label": t("progress.formulaTitle"), title: t("progress.formulaTitle"), onclick: showFormula }, icon("help", 20))),
      chart, detail,
      h("p", { class: "legend muted small" }, h("span", { class: "key solid" }), t("progress.legendIndex"), h("span", { class: "key dashed" }), t("progress.legendSmooth"), h("span", { class: "key dotted" }), t("progress.legendRef")),
      h("div", { class: "prog-base" },
        h("small", { class: "muted" }, t("progress.baseShort", { date: base ? fmtDate(base.startedAt) : "—" })),
        h("button", { class: "training-link", type: "button", onclick: () => resetBaseline(program, done) }, t("common.change"))));
  }

  /** Строка, под которой на той же странице раскрывается содержимое. */
  function unfold(id, title, count, body) {
    const box = h("div", {});
    const draw = () => {
      const on = open.has(id);
      box.replaceChildren(h("button", {
        class: "pg-row pg-tap pg-one", type: "button", "aria-expanded": String(on),
        onclick: () => { if (on) open.delete(id); else open.add(id); draw(); box.firstChild.focus({ preventScroll: true }); }
      }, h("span", { class: "pg-main" }, title), h("span", { class: "pg-count" }, String(count)), h("span", { class: "pg-chev" }, icon("down", 16))));
      if (on) box.append(body());
    };
    draw();
    return box;
  }

  function recordsRow(all) {
    const prs = [...personalRecords(all)];
    if (!prs.length) return null;
    return unfold("prs", t("progress.personalRecords"), prs.length, () => h("div", { class: "ex-nest" }, prs.map(([id, pr]) => {
      const val = kg => `${formatNum(fromKg(kg, pr.unit), 1)} ${unitLabel(pr.unit)}`;
      const e1 = pr.e1rmKg !== null ? `${t("progress.e1rmShort", { val: val(pr.e1rmKg) })}${pr.e1rmDate ? " · " + fmtShortDate(pr.e1rmDate) : ""}` : "";
      return h("button", { type: "button", class: "pg-row pg-tap prog-record", onclick: () => openExerciseHistory(id, pr.name, pr.unit) },
        h("span", { class: "pg-main" }, h("strong", {}, pr.name), e1 ? h("small", {}, e1) : null),
        h("span", { class: "pg-val" }, pr.weightKg !== null ? val(pr.weightKg) : "—", pr.weightDate ? h("small", {}, fmtShortDate(pr.weightDate)) : null));
    })));
  }

  /** Графики веса, расчётного максимума и объёма по одному упражнению. */
  function exerciseRow(done) {
    const exMap = new Map();
    done.forEach(s => (s.entries || []).forEach(e => exMap.set(e.exerciseId, { name: getExercise(e.exerciseId)?.name || e.exerciseName, unit: e.unit })));
    if (!exMap.has(exId)) exId = exMap.keys().next().value ?? null;
    if (exId === null) return null;
    return unfold("byEx", t("progress.byExercise"), exMap.size, () => {
      const units = personalRecords(doneSessions());
      const charts = h("div", { class: "prog-charts" });
      const exSel = h("select", {}, [...exMap].map(([id, v]) => h("option", { value: id, selected: id === exId }, v.name)));
      const draw = () => {
        clear(charts);
        const unit = units.get(exId)?.unit ?? exMap.get(exId).unit, u = unitLabel(unit); // те же единицы, что и в рекордах
        const rows = [];
        done.forEach(s => {
          const entries = (s.entries || []).filter(e => e.exerciseId === exId);
          if (!entries.length) return;
          const bw = s.bodyweightKg ?? 0; // как в personalRecords
          const w = Math.max(...entries.map(e => entryTopWeight(e, bw) ?? -1)), e1 = Math.max(...entries.map(e => entryE1rm(e, bw) ?? -1));
          const v = entries.reduce((a, e) => a + entryVolume(e, bw), 0);
          if (w < 0 && v <= 0) return;
          rows.push({ t: s.startedAt, w: w >= 0 ? fromKg(w, unit) : null, e1: e1 >= 0 ? fromKg(e1, unit) : null, v: fromKg(v, unit) });
        });
        const mk = (title, key) => h("div", {}, h("h4", {}, title),
          lineChart(rows.filter(r => r[key] !== null).map(r => ({ t: r.t, y: r[key], label: `${formatNum(r[key], 1)} ${u}` })), { height: 150, fmt: v => formatNum(v, key === "v" ? 0 : 1), label: title }));
        charts.append(mk(t("progress.workingWeight"), "w"), mk(t("exercises.e1rmLong"), "e1"), mk(t("progress.volume"), "v"));
      };
      exSel.addEventListener("change", () => { exId = exSel.value; draw(); });
      draw();
      return h("div", { class: "prog-byex" }, picker(exSel, t("progress.exerciseAria")), charts);
    });
  }

  function bodyweightSection() {
    const log = state.bodyweightLog || [];
    const cur = state.settings.bodyweightKg ?? (log[log.length - 1]?.weight ?? null);
    const unit = userUnit(), u = unitLabel(unit);
    if (!bwTyped) bwInput.value = cur ? formatNum(fromKg(cur, unit), 1) : "";
    bwInput.setAttribute("aria-label", t("progress.bwAria", { u }));
    const save = () => {
      const kg = bodyweightToKg(parseNum(bwInput.value), unit);
      if (kg === null) {
        const [min, max] = bodyweightLimits(unit);
        haptic("error"); toast(t("progress.bwInvalidToast", { min, max, u })); return;
      }
      bwTyped = false;
      bwInput.blur();
      logBodyweight(kg);
      haptic("success");
      toast(t("progress.bwSavedToast", { w: fmtWeight(kg) }));
    };
    const pts = log.map(x => ({ t: x.t, y: fromKg(x.weight, unit), label: fmtWeight(x.weight) }));
    const diff = pts.length > 1 ? t("progress.bwSince", { d: signed(pts[pts.length - 1].y - pts[0].y, 1), u, date: fmtShortDate(pts[0].t) }) : "";
    return [heading(t("settings.bodyweight")), h("section", { class: "pg-card prog-bw" },
      h("div", { class: "pg-figure" },
        h("strong", {}, cur ? [formatNum(fromKg(cur, unit), 1), h("em", {}, u)] : t("progress.bwNotSet")),
        diff ? h("small", {}, diff) : null),
      pts.length >= 2 ? lineChart(pts, { height: 140, fmt: v => formatNum(v, 1), label: t("progress.bwChartLabel", { u }) }) : null,
      h("div", { class: "prog-bw-form" }, bwInput, h("button", { class: "btn primary", type: "button", onclick: save }, t("progress.bwSaveBtn"))))];
  }

  function resetBaseline(program, done) {
    const list = h("div", { class: "list" });
    const cur = pickBaseline(done, program.baselineSessionId);
    const choose = id => { haptic("success"); saveProgram({ ...program, baselineSessionId: id }); sh.close(); toast(t("progress.baselineUpdatedToast")); paint(); };
    list.append(h("button", { class: "list-item", type: "button", onclick: () => choose(null) }, h("span", { class: "grow" }, h("strong", {}, t("progress.baselineAuto")))));
    done.filter(canBeBaseline).reverse().forEach(s => list.append(h("button", { class: "list-item" + (cur && cur.id === s.id ? " current" : ""), type: "button", onclick: () => choose(s.id) },
      h("span", { class: "grow" }, h("strong", {}, fmtDate(s.startedAt, true)), h("small", { class: "muted" }, `${s.durationMin ?? "?"} ${t("workout.minUnit")}`)), cur && cur.id === s.id ? icon("check", 18) : null)));
    const sh = sheet(h("div", { class: "stack" }, h("p", { class: "muted" }, t("progress.baselineDesc")), list), { title: t("progress.baselineTitle"), full: true });
  }

  paint();
  return { update: paint };
}
