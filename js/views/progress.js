import { h, clear, sheet, toast, fmtDate, parseNum, icon, haptic } from "../ui.js";
import { state, doneSessions, getExercise, getProgram, saveProgram, logBodyweight, unitLabel, userUnit, fmtWeight } from "../store.js";
import { lineChart } from "../chart.js";
import { renderBodyMap } from "../bodyMap.js";
import { openExerciseHistory } from "./exercises.js";
import { t, tMuscle } from "../i18n.js";
import {
  liSeries, movingAverage, changeOverWeeks, personalRecords, pickBaseline, canBeBaseline, byStart, formatNum,
  entryTopWeight, entryE1rm, entryVolume, sessionStats, fromKg, bodyweightToKg, bodyweightLimits, LI_WEIGHTS
} from "../metrics.js";

const LS_KEY = "fitness.progress.program";
const LS_PERIOD_KEY = "fitness.progress.period";
let globalPeriod = Number(localStorage.getItem(LS_PERIOD_KEY) ?? 30);
let muscleBarsOpen = false;
const openFolds = new Set();

function makeFoldCard(id, title, badgeText, subText, bodyContent, defaultOpen = false) {
  if (defaultOpen && !openFolds.has(id + ":init")) {
    openFolds.add(id + ":init");
    openFolds.add(id);
  }
  const isCol = !openFolds.has(id);
  const card = h("section", { class: "ex-group-card fold-card" + (isCol ? " collapsed" : "") },
    h("button", {
      type: "button",
      class: "ex-group-head",
      onclick: () => {
        const nowCollapsed = !card.classList.contains("collapsed");
        card.classList.toggle("collapsed", nowCollapsed);
        if (nowCollapsed) openFolds.delete(id);
        else openFolds.add(id);
      }
    },
      h("div", { class: "grow ex-group-title-box" },
        h("div", { class: "row gap" },
          h("strong", { class: "ex-group-title" }, title),
          badgeText ? h("span", { class: "ex-group-badge" }, badgeText) : null),
        subText ? h("small", { class: "muted ex-group-preview" }, subText) : null),
      h("span", { class: "fold-chevron" }, icon("down", 18))
    ),
    h("div", { class: "fold-body" },
      h("div", { class: "fold-inner" }, h("div", { class: "fold-pad" }, bodyContent)))
  );
  return card;
}

function buildGlobalPeriodControl(onChange) {
  const seg = h("div", { class: "seg-control prog-global-seg", role: "tablist", "aria-label": t("progress.overviewTitle") });
  const periods = [
    { days: 7, label: t("progress.period7d") },
    { days: 30, label: t("progress.period30d") },
    { days: 0, label: t("progress.periodAll") }
  ];
  periods.forEach(p => {
    const on = globalPeriod === p.days;
    const btn = h("button", {
      type: "button",
      role: "tab",
      class: "seg-btn" + (on ? " on" : ""),
      "aria-selected": String(on),
      onclick: () => {
        if (globalPeriod === p.days) return;
        globalPeriod = p.days;
        localStorage.setItem(LS_PERIOD_KEY, String(p.days));
        haptic("light");
        onChange();
      }
    }, p.label);
    seg.append(btn);
  });
  return seg;
}

function buildOverviewDashboard(periodDays = 30) {
  const allDone = doneSessions();
  const now = Date.now();
  const cutoff = periodDays > 0 ? now - periodDays * 864e5 : 0;
  const prevCutoff = periodDays > 0 ? now - 2 * periodDays * 864e5 : 0;

  const currentSessions = allDone.filter(s => s.startedAt >= cutoff);
  const prevSessions = periodDays > 0 ? allDone.filter(s => s.startedAt >= prevCutoff && s.startedAt < cutoff) : [];

  let totalVolKg = 0, totalSets = 0, totalReps = 0, totalMin = 0, durCount = 0;

  for (const s of currentSessions) {
    const st = sessionStats(s);
    totalVolKg += st.volume || 0;
    if (s.durationMin && s.durationMin > 0) { totalMin += s.durationMin; durCount++; }
    for (const e of s.entries || []) {
      for (const set of e.sets || []) {
        if (set.done && !set.isWarmup && (set.reps ?? 0) > 0) {
          totalSets++;
          totalReps += Number(set.reps) || 0;
        }
      }
    }
  }

  const u = unitLabel(state.settings.defaultUnit || "kg");
  const totalVolConv = fromKg(totalVolKg, state.settings.defaultUnit || "kg");
  const avgVolConv = currentSessions.length > 0 && totalVolConv > 0 ? Math.round(totalVolConv / currentSessions.length) : 0;
  const avgMin = durCount > 0 ? Math.round(totalMin / durCount) : 0;

  const allPrs = personalRecords(allDone);
  let periodPrCount = 0;
  for (const pr of allPrs.values()) {
    const prTime = Math.max(pr.weightDate || 0, pr.e1rmDate || 0);
    if (prTime >= cutoff) periodPrCount++;
  }

  const volStr = totalVolKg >= 10000 && userUnit() === "kg"
    ? `${formatNum(totalVolKg / 1000, 1)} ${t("progress.tonUnit")}`
    : (totalVolConv > 0 ? `${formatNum(totalVolConv, 0)} ${u}` : "—");

  let workoutsSub = "—";
  if (currentSessions.length > 0) {
    if (periodDays === 0) {
      const count30 = allDone.filter(s => s.startedAt >= now - 30 * 864e5).length;
      workoutsSub = count30 > 0 ? t("progress.ovLast30d", { n: count30 }) : "—";
    } else if (prevSessions.length > 0) {
      const diff = currentSessions.length - prevSessions.length;
      workoutsSub = t("progress.ovVsPrev", { diff: `${diff > 0 ? "+" : ""}${diff}` });
    } else {
      workoutsSub = t("progress.ovInPeriod", { n: currentSessions.length });
    }
  }

  const avgVolSub = avgVolConv > 0 ? t("progress.ovAvgVol", { avg: formatNum(avgVolConv, 0), u }) : "—";
  const repsSub = totalReps > 0 ? t("progress.ovTotalReps", { reps: totalReps }) : "—";
  const durSub = avgMin > 0 ? t("progress.ovAvgDur", { min: avgMin }) : "—";

  const periodLabel = periodDays === 7 ? t("progress.period7d") : (periodDays === 30 ? t("progress.period30d") : t("progress.periodAll"));

  const kpi = (label, val, sub) => h("div", { class: "stat prog-kpi" },
    h("small", { class: "muted" }, label),
    h("strong", {}, val || "—"),
    h("small", { class: "muted" }, sub || "—")
  );

  return h("section", { class: "panel prog-overview-card" },
    h("div", { class: "panel-head" },
      h("h2", { class: "section" }, t("progress.overviewTitle"))),
    h("div", { class: "stats prog-kpi-grid" },
      kpi(t("progress.ovWorkouts"), currentSessions.length > 0 ? String(currentSessions.length) : "0", workoutsSub),
      kpi(t("progress.ovTotalVol"), volStr, avgVolSub),
      kpi(t("progress.ovWorkSets"), totalSets > 0 ? String(totalSets) : "0", repsSub),
      kpi(t("progress.ovRecords"), periodDays === 0 ? String(allPrs.size) : String(periodPrCount), durSub)
    )
  );
}

function buildMuscleBalance(periodDays = 30) {
  const bodyBox = h("div", { class: "stack" });

  function renderBody() {
    clear(bodyBox);
    const allDone = doneSessions();
    const now = Date.now();
    const cutoff = periodDays > 0 ? now - periodDays * 864e5 : 0;
    const prevCutoff = periodDays > 0 ? now - 2 * periodDays * 864e5 : 0;

    const counts = new Map();
    const prevCounts = new Map();
    const exByMuscle = new Map();
    let totalSets = 0;
    let prevTotalSets = 0;

    for (const s of allDone) {
      const isCur = s.startedAt >= cutoff;
      const isPrev = periodDays > 0 && s.startedAt >= prevCutoff && s.startedAt < cutoff;
      if (!isCur && !isPrev) continue;

      for (const e of s.entries || []) {
        const workSets = (e.sets || []).filter(x => x.done && !x.isWarmup && x.reps > 0).length;
        if (!workSets) continue;
        const ex = getExercise(e.exerciseId);
        const mg = tMuscle((ex?.muscleGroup || e.muscleGroup || t("common.other")).trim());

        if (isCur) {
          counts.set(mg, (counts.get(mg) || 0) + workSets);
          if (!exByMuscle.has(mg)) exByMuscle.set(mg, new Set());
          exByMuscle.get(mg).add(e.exerciseName || ex?.name || "");
          totalSets += workSets;
        } else if (isPrev) {
          prevCounts.set(mg, (prevCounts.get(mg) || 0) + workSets);
          prevTotalSets += workSets;
        }
      }
    }

    const rows = [...counts.entries()].sort((a, b) => b[1] - a[1]);
    const maxVal = rows[0]?.[1] || 1;
    const mapData = rows.map(([mg, cnt]) => ({
      muscle: mg,
      sets: cnt,
      exercises: [...(exByMuscle.get(mg) || [])]
    }));

    const barsContent = rows.length
      ? h("div", { class: "muscle-bars" }, ...rows.map(([mg, cnt]) => {
          const pct = Math.round((cnt / (totalSets || 1)) * 100);
          const wPct = Math.max(6, Math.round((cnt / maxVal) * 100));

          let deltaStr = "";
          if (periodDays > 0 && prevTotalSets > 0) {
            const prevCnt = prevCounts.get(mg) || 0;
            const prevPct = Math.round((prevCnt / prevTotalSets) * 100);
            const diff = pct - prevPct;
            if (diff !== 0) deltaStr = ` · ${diff > 0 ? "+" : ""}${diff}%`;
          }

          return h("div", { class: "muscle-row" },
            h("div", { class: "muscle-head" },
              h("strong", {}, mg),
              h("small", { class: "muted" }, t("progress.muscleRowSets", { cnt, pct }) + deltaStr)),
            h("div", { class: "muscle-track" },
              h("div", { class: "muscle-fill", style: `width:${wPct}%` })));
        }))
      : null;

    const barsFold = barsContent ? (() => {
      const wrap = h("div", { class: "prog-subfold" + (muscleBarsOpen ? "" : " collapsed") });
      const toggleBtn = h("button", {
        type: "button",
        class: "prog-subfold-btn",
        onclick: () => {
          muscleBarsOpen = !muscleBarsOpen;
          wrap.classList.toggle("collapsed", !muscleBarsOpen);
        }
      },
        h("span", {}, t("progress.muscleBreakdownBtn", { n: rows.length, sets: totalSets })),
        h("span", { class: "fold-chevron" }, icon("down", 16))
      );
      wrap.append(toggleBtn, h("div", { class: "fold-body" }, h("div", { class: "fold-inner" }, h("div", { class: "fold-pad" }, barsContent))));
      return wrap;
    })() : h("p", { class: "muted small" }, t("progress.noSetsInPeriod"));

    bodyBox.append(renderBodyMap(mapData), barsFold);
  }

  renderBody();

  const periodBadge = periodDays === 7 ? t("progress.period7d") : (periodDays === 30 ? t("progress.period30d") : t("progress.periodAll"));

  return h("section", { class: "panel" },
    h("div", { class: "panel-head" },
      h("h2", { class: "section" }, t("progress.muscleBalance"))),
    bodyBox);
}

function buildBodyweightFold() {
  const log = state.bodyweightLog || [];
  const cur = state.settings.bodyweightKg ?? (log[log.length - 1]?.weight ?? null);
  const unit = userUnit(), u = unitLabel(unit);
  const inp = h("input", {
    type: "text", inputmode: "decimal", class: "bw-inline-input grow",
    placeholder: t("progress.bwPlaceholder"), value: cur ? formatNum(fromKg(cur, unit), 1) : "",
    "aria-label": t("progress.bwAria", { u })
  });
  const save = () => {
    const kg = bodyweightToKg(parseNum(inp.value), unit);
    if (kg === null) {
      const [min, max] = bodyweightLimits(unit);
      haptic("error"); toast(t("progress.bwInvalidToast", { min, max, u })); return;
    }
    logBodyweight(kg);
    haptic("success");
    toast(t("progress.bwSavedToast", { w: fmtWeight(kg) }));
  };

  let deltaText = "";
  if (log.length >= 2) {
    const first = log[0].weight, last = log[log.length - 1].weight;
    const diff = last - first;
    deltaText = t("progress.bwChange", { diff: (diff > 0 ? "+" : "") + fmtWeight(diff) });
  }

  const pts = log.map(x => ({ t: x.t, y: fromKg(x.weight, unit), label: fmtWeight(x.weight) }));
  const badgeTxt = cur ? fmtWeight(cur) : t("progress.bwNotSet");
  const subTxt = (cur ? t("progress.bwCurrent", { w: fmtWeight(cur) }) : t("progress.bwNotSet")) + deltaText;

  const inner = h("div", { class: "stack" },
    h("div", { class: "row gap" },
      inp,
      h("button", { class: "btn small primary", type: "button", onclick: save }, t("progress.bwSaveBtn"))),
    pts.length >= 2 ? lineChart(pts, { height: 140, fmt: v => formatNum(v, 1), label: t("progress.bwChartLabel", { u }) }) : null
  );

  return makeFoldCard("bw", t("progress.bwTitle"), badgeTxt, subTxt, inner, false);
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
  const select = h("select", { "aria-label": t("progress.programAria") });
  const content = h("div", { class: "stack" });
  select.addEventListener("change", () => { programId = select.value; localStorage.setItem(LS_KEY, programId); exId = null; paint(); });
  root.append(content);

  function paint() {
    const progs = programs();
    if (!progs.find(p => p.id === programId)) programId = progs[0]?.id || null;
    clear(select);
    progs.forEach(p => select.append(h("option", { value: p.id, selected: p.id === programId }, p.name)));
    clear(content);

    // 1. Глобальный селектор периода + Красивая общая сводка (Overview Dashboard) и баланс по мышцам
    content.append(
      buildGlobalPeriodControl(() => paint()),
      buildOverviewDashboard(globalPeriod),
      buildMuscleBalance(globalPeriod)
    );

    if (!programId) {
      content.append(h("p", { class: "empty" }, t("progress.noPrograms")));
      paintDetails(doneSessions().sort(byStart));
      return;
    }
    const program = getProgram(programId);
    const done = doneSessions(programId).sort(byStart);
    if (!done.length) {
      content.append(
        h("section", { class: "panel" },
          h("h2", { class: "section" }, t("progress.loadIndex")),
          select,
          h("p", { class: "empty" }, t("progress.noDoneSessions")))
      );
      paintDetails(doneSessions().sort(byStart));
      return;
    }

    const series = liSeries(done, program.baselineSessionId);
    const base = pickBaseline(done, program.baselineSessionId);

    /* 2. Главный график Индекса нагрузки + сводка по программе */
    const detail = h("div", { class: "muted small" });
    const pts = series.map(p => ({ t: p.session.startedAt, y: p.li, label: `LI ${formatNum(p.li, 1)}` }));
    const smooth = movingAverage(series.map(p => p.li), 4);
    const chart = lineChart(pts, {
      smooth, refY: 100, label: t("progress.loadIndex"), fmt: v => formatNum(v, 0), height: 210,
      onSelect: i => {
        const p = series[i]; if (!p) return;
        detail.textContent = t("progress.liDetail", {
          vol: fmtWeight(p.stats.volume, 0),
          sm: formatNum(smooth[i], 1)
        });
      }
    });
    const d4 = changeOverWeeks(series, 4), d12 = changeOverWeeks(series, 12);
    const sign = n => (n === null ? "—" : (n > 0 ? "+" : "") + formatNum(n, 1));

    content.append(h("section", { class: "panel" },
      h("div", { class: "panel-head" },
        h("h2", { class: "section" }, t("progress.loadIndex")),
        h("button", { class: "btn icon", type: "button", "aria-label": t("progress.formulaTitle"), title: t("progress.formulaTitle"), onclick: showFormula }, icon("help"))),
      select,
      chart, detail,
      h("p", { class: "legend muted small" }, h("span", { class: "key solid" }), t("progress.legendIndex"), h("span", { class: "key dashed" }), t("progress.legendSmooth"), h("span", { class: "key dotted" }), t("progress.legendRef")),
      h("div", { class: "stats stats-3" },
        h("div", { class: "stat" }, h("small", { class: "muted" }, t("progress.stat4w")), h("strong", {}, sign(d4))),
        h("div", { class: "stat" }, h("small", { class: "muted" }, t("progress.stat12w")), h("strong", {}, sign(d12))),
        h("div", { class: "stat" }, h("small", { class: "muted" }, t("progress.statWorkouts")), h("strong", {}, String(done.length)))),
      h("div", { class: "row gap", style: "justify-content:space-between;padding-top:4px;border-top:1px solid var(--line)" },
        h("small", { class: "muted" }, t("progress.baselineDate", { date: base ? fmtDate(base.startedAt) : "—" })),
        h("button", { class: "btn small", type: "button", onclick: () => resetBaseline(program, done) }, t("progress.changeBaselineShort")))
    ));

    paintDetails(done);
  }

  /** Раздел «Подробная статистика» (сворачиваемые карточки). done — тренировки для графиков по упражнению. */
  function paintDetails(done) {
    if (!done.length) { content.append(buildBodyweightFold()); return; }
    content.append(h("h3", { class: "group" }, t("progress.detailedGroup")));

    /* 3а. Личные рекорды (сворачиваемая карточка) */
    const allPrs = personalRecords(doneSessions().sort(byStart));
    const prEntries = [...allPrs.entries()];
    const prPreview = prEntries.slice(0, 3).map(([, p]) => p.name).join(", ") + (prEntries.length > 3 ? "…" : "");
    const prListEl = h("div", { class: "pr-grid" });
    if (!prEntries.length) {
      prListEl.append(h("p", { class: "muted small" }, t("exercises.noPRs")));
    } else {
      for (const [exerciseId, pr] of prEntries) {
        const u = unitLabel(pr.unit);
        const wVal = pr.weightKg !== null ? `${formatNum(fromKg(pr.weightKg, pr.unit), 1)} ${u}` : "—";
        const e1Val = pr.e1rmKg !== null ? `${formatNum(fromKg(pr.e1rmKg, pr.unit), 1)} ${u}` : "—";
        prListEl.append(h("button", {
          type: "button",
          class: "pr-card",
          onclick: () => openExerciseHistory(exerciseId, pr.name, pr.unit)
        },
          h("div", { class: "pr-card-top" },
            h("strong", { class: "pr-card-title" }, pr.name),
            h("span", { class: "pr-badge" }, "PR")),
          h("div", { class: "pr-card-metrics" },
            h("div", { class: "pr-metric-box" },
              h("small", { class: "muted" }, t("exercises.weightPR")),
              h("strong", {}, wVal),
              pr.weightDate ? h("small", { class: "muted" }, fmtDate(pr.weightDate)) : null),
            h("div", { class: "pr-metric-box" },
              h("small", { class: "muted" }, t("exercises.bestE1rm")),
              h("strong", {}, e1Val),
              pr.e1rmDate ? h("small", { class: "muted" }, fmtDate(pr.e1rmDate)) : null))
        ));
      }
    }
    content.append(makeFoldCard(
      "prs",
      t("progress.personalRecords"),
      String(prEntries.length),
      prPreview || t("exercises.noPRs"),
      prListEl,
      false
    ));

    /* 3б. Графики по упражнению (сворачиваемая карточка) */
    const exMap = new Map();
    done.forEach(s => (s.entries || []).forEach(e => exMap.set(e.exerciseId, { name: getExercise(e.exerciseId)?.name || e.exerciseName, unit: e.unit })));
    const exList = [...exMap.entries()];
    const exPreview = exList.slice(0, 3).map(([, v]) => v.name).join(", ") + (exList.length > 3 ? "…" : "");
    if (!exList.find(([id]) => id === exId)) exId = exList[0]?.[0] || null;
    if (exId) {
      const exSel = h("select", { "aria-label": t("progress.exerciseAria") }, exList.map(([id, v]) => h("option", { value: id, selected: id === exId }, v.name)));
      const exChartsBox = h("div", { class: "stack" });
      const renderExCharts = () => {
        clear(exChartsBox);
        const info = exMap.get(exId);
        if (!info) return;
        const unit = allPrs.get(exId)?.unit ?? info.unit; // те же единицы, что и в рекордах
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
        const u = unitLabel(unit);
        const mk = (title, key, unitText) => {
          const p = rows.filter(r => r[key] !== null).map(r => ({ t: r.t, y: r[key], label: `${formatNum(r[key], 1)} ${unitText}` }));
          return h("div", {}, h("h3", { class: "group" }, title), lineChart(p, { height: 150, fmt: v => formatNum(v, key === "v" ? 0 : 1), label: title }));
        };
        exChartsBox.append(mk(t("progress.workingWeight"), "w", u), mk("e1RM", "e1", u), mk(t("progress.volume"), "v", u));
      };
      exSel.addEventListener("change", () => { exId = exSel.value; renderExCharts(); });
      renderExCharts();
      content.append(makeFoldCard(
        "byEx",
        t("progress.byExercise"),
        String(exList.length),
        exPreview || t("progress.byExerciseSub", { n: exList.length }),
        h("div", { class: "stack" }, exSel, exChartsBox),
        false
      ));
    }

    /* 3в. Собственный вес тела (сворачиваемая карточка) */
    content.append(buildBodyweightFold());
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
