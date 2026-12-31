import { h, clear, sheet, confirmDialog, toast, fmtDate, fmtNum, fmtRest, icon, debounce, enableDragSort, haptic, fmtRelativeDate, showUndoSnackbar } from "../ui.js";
import { state, getSession, getExercise, getProgram, saveProgram, saveSession, deleteSession, activeSession, doneSessions, lastValues, stepFor, uid, unitLabel, userUnit, fmtWeight, warmupSymbol } from "../store.js";
import { elapsedSec, finishInfo, trackedSets, sessionStats, loadIndex, pickBaseline, compareWithPrevious, personalRecords, formatNum, fromKg, byStart } from "../metrics.js";
import { entryCard, checkSetPR } from "./entryCard.js";
import { pickExercise, openExerciseHistory } from "./exercises.js";
import { homeRecapCard } from "./recap.js";
import { startRest, stopRest, pauseRest, resumeRest } from "../timer.js";
import { renderBodyMap } from "../bodyMap.js";
import { renderShareCards } from "./workoutShare.js";
import { t, isEn } from "../i18n.js";
import { isStandalone, promptPwaInstall, renderSlimInstallBanner } from "../pwa.js";

/* ---------- Screen Wake Lock ---------- */
let wakeLock = null, wantLock = false;
async function acquireLock() {
  wantLock = true;
  if (!("wakeLock" in navigator) || wakeLock || document.visibilityState !== "visible") return;
  try {
    wakeLock = await navigator.wakeLock.request("screen");
    wakeLock.addEventListener("release", () => { wakeLock = null; });
  } catch (e) { console.info("Wake Lock:", e.name); wakeLock = null; } // отказ — не критично
}
function releaseLock() { wantLock = false; if (wakeLock) { wakeLock.release().catch(() => {}); wakeLock = null; } }
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && wantLock) acquireLock(); });

/* ---------- Сборка тренировки ---------- */
const fmtSet = (s, unit) => `${fmtNum(s.weight ?? 0)}\u00A0${unitLabel(unit)}\u00A0×\u00A0${s.reps ?? "?"}`;

function parseTargetRange(targetReps) {
  const s = String(targetReps || "").trim();
  const mRange = s.match(/(\d+)\s*[-–—]\s*(\d+)/);
  if (mRange) return { min: Number(mRange[1]), max: Number(mRange[2]) };
  const mSingle = s.match(/(\d+)/);
  if (mSingle) {
    const max = Number(mSingle[1]);
    return { min: Math.max(1, max - 2), max };
  }
  return { min: 8, max: 10 };
}

/** Создаёт запись упражнения с предзаполнением из прошлых тренировок и подсказкой прогрессии. */
export function buildEntry(ex, programId, order, item = {}) {
  const lv = lastValues(programId, ex);
  const n = Math.max(1, item.sets || ex.defaultSets || 3);
  const sets = Array.from({ length: n }, (_, k) => {
    const src = lv.sets[k] || lv.sets[lv.sets.length - 1];
    let hint = "", weight = null, reps = null, hintWeight = null, hintReps = null;
    if (src) {
      weight = src.weight ?? null;
      hintWeight = src.weight ?? null;
      hintReps = src.reps ?? null;
      const txt = fmtSet(src, ex.unit);
      if (lv.source === "program") { reps = src.reps ?? null; hint = t("workout.hintPrev", { txt }); }
      else if (lv.source === "other") { hint = t("workout.hintOther", { prog: lv.fromProgram, txt }); } // только вес — повторы по тапу на подсказку или вручную
      else { reps = src.reps ?? null; hint = t("workout.hintStart", { txt }); }
    }
    return { reps, weight, done: false, isWarmup: false, completedAt: null, hint, hintWeight, hintReps };
  });

  // Двойная прогрессия: если в прошлой тренировке этой программы все рабочие сеты закрыты по верхней границе
  let progression = null;
  const { min: minTarget, max: maxTarget } = parseTargetRange(item.targetReps);
  if (lv.source === "program" && lv.sets.length >= n && lv.sets.every(s => (s.weight ?? 0) > 0 && (s.reps ?? 0) >= maxTarget)) {
    const step = stepFor(ex.unit);
    const baseW = lv.sets[0].weight;
    progression = {
      nextWeight: Math.round((baseW + step) * 100) / 100,
      step,
      resetReps: minTarget,
      maxTarget
    };
  }

  return {
    _key: uid(),
    exerciseId: ex.id, exerciseName: ex.name, unit: ex.unit, isBodyweight: !!ex.isBodyweight,
    order, note: "",
    restSec: item.restSec ?? ex.defaultRestSec ?? state.settings.restSec,
    targetReps: item.targetReps || "", programNote: item.note || "",
    progression, skipped: false, sets
  };
}

export function startSession(program) {
  const entries = [];
  (program ? program.items : []).forEach(it => {
    const ex = getExercise(it.exerciseId);
    if (ex) entries.push(buildEntry(ex, program.id, entries.length, it));
  });
  return saveSession({
    id: uid(), programId: program ? program.id : null, programName: program ? program.name : t("workout.freeWorkout"),
    bodyweightKg: state.settings.bodyweightKg || null,
    startedAt: Date.now(), finishedAt: null, durationMin: null, status: "active", entries
  });
}

function hasProgramChanged(session, program) {
  if (!program || !session) return false;
  const activeEntries = (session.entries || []).filter(e => !e.skipped);
  if (activeEntries.length !== (program.items || []).length) return true;
  for (let i = 0; i < activeEntries.length; i++) {
    const e = activeEntries[i], it = program.items[i];
    if (e.exerciseId !== it.exerciseId) return true;
    const workSets = (e.sets || []).filter(s => !s.isWarmup).length || 1;
    if (workSets !== (it.sets || 3)) return true;
  }
  return false;
}

/* ---------- Отправка картинки: системный шаринг → буфер обмена → файл ---------- */
const canvasBlob = canvas => new Promise(res => canvas.toBlob(res, "image/png"));

export async function downloadImage(canvas, fileName) {
  const blob = await canvasBlob(canvas);
  if (!blob) return;
  const url = URL.createObjectURL(blob);
  const a = h("a", { href: url, download: fileName });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
  haptic("success");
  toast(t("workout.shareDownloaded"));
}

export async function shareImage(canvas, fileName, title) {
  const blob = await canvasBlob(canvas);
  if (!blob) return;
  const file = new File([blob], fileName, { type: "image/png" });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title });
      haptic("success");
      return;
    } catch (e) {
      if (e && e.name === "AbortError") return;
    }
  }
  if (navigator.clipboard && window.ClipboardItem) {
    try {
      await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
      haptic("success");
      toast(t("workout.shareCopied"));
      return;
    } catch { /* fallback to download */ }
  }
  await downloadImage(canvas, fileName);
}

export function openShareCard(session, meta) {
  let cardTheme = document.documentElement.dataset.theme === "light" ? "light" : "dark";
  let cardRatio = "9:16";
  try {
    const saved = localStorage.getItem("fitness.shareRatio");
    if (saved && ["9:16", "4:5", "1:1", "auto"].includes(saved)) cardRatio = saved;
  } catch { /* ignore */ }

  const preview = h("div", { class: "share-pages" });
  const title = session.programName || t("app.name");
  const options = (items, selected, change) => {
    const buttons = items.map(([value, key, label]) => h("button", {
      type: "button", class: "btn small tag", "aria-label": t(key), title: t(key),
      onclick: () => {
        if (selected === value) return;
        selected = value;
        change(value);
        sync();
        redraw();
      }
    }, label || t(key)));
    function sync() {
      buttons.forEach((btn, i) => {
        btn.classList.toggle("on", selected === items[i][0]);
        btn.setAttribute("aria-pressed", String(selected === items[i][0]));
      });
    }
    sync();
    return h("div", { class: "share-options" }, buttons);
  };
  const controls = h("div", { class: "share-controls" },
    options([["light", "workout.shareThemeLight", icon("sun", 18)], ["dark", "workout.shareThemeDark", icon("moon", 18)]],
      cardTheme, v => { cardTheme = v; }),
    options([["9:16", "workout.shareRatioStories", "9:16"], ["4:5", "workout.shareRatioPost", "4:5"],
      ["1:1", "workout.shareRatioSquare", "1:1"], ["auto", "workout.shareRatioAuto"]], cardRatio, v => {
      cardRatio = v;
      try { localStorage.setItem("fitness.shareRatio", v); } catch {}
    })
  );

  function releaseCanvases() {
    for (const el of preview.querySelectorAll("canvas")) el.width = el.height = 0;
    preview.replaceChildren();
  }

  function redraw() {
    releaseCanvases();
    const cards = renderShareCards(session, meta, cardTheme, cardRatio);
    if (!cards.length) {
      preview.append(h("p", { class: "muted" }, isEn() ? "No completed working sets." : "Нет выполненных рабочих сетов."));
      return;
    }
    const date = new Date(session.startedAt).toISOString().slice(0, 10);
    const stem = `workout-${date}-${cardRatio.replace(":", "x")}`;
    const multi = cards.length > 1;
    const names = cards.map((_, i) => stem + (multi ? `-${i + 1}` : "") + ".png");
    if (multi) {
      const note = isEn() ? `Cards: ${cards.length}. Scroll to see all parts.` : `Карточек: ${cards.length}. Все части показаны ниже.`;
      preview.append(h("small", { class: "share-note", role: "status" }, note));
      if (navigator.share && navigator.canShare) {
        const send = h("button", {
          class: "btn primary", type: "button",
          onclick: async () => {
            send.disabled = true;
            try {
              const blobs = await Promise.all(cards.map(canvasBlob));
              if (blobs.some(b => !b)) throw new Error("PNG encoding failed");
              const files = blobs.map((blob, i) => new File([blob], names[i], { type: "image/png" }));
              if (!navigator.canShare({ files })) throw new Error("Multi-file sharing unavailable");
              await navigator.share({ files, title });
              haptic("success");
            } catch (e) {
              if (e.name !== "AbortError") toast(isEn() ? "Share each card separately." : "Отправьте каждую карточку отдельно.");
            } finally { send.disabled = false; }
          }
        }, icon("share", 18), isEn() ? "Share all" : "Поделиться всеми");
        preview.append(send);
      }
    }
    cards.forEach((canvas, i) => {
      preview.append(h("div", { class: "share-page" }, canvas,
        h("div", { class: "share-actions" },
          h("button", { class: "btn", type: "button", onclick: () => downloadImage(canvas, names[i]) },
            icon("download", 18), t("workout.shareDownload")),
          h("button", { class: "btn primary", type: "button", onclick: () => shareImage(canvas, names[i], title) },
            icon("share", 18), t("workout.shareAction"))
        )
      ));
    });
  }

  const dialog = sheet(h("div", { class: "share-editor" }, controls, preview), {
    title: t("workout.shareTitle"), full: true, onClose: releaseCanvases, bodyClass: "share-body"
  });
  redraw();
  if (document.fonts?.status === "loading") {
    document.fonts.ready.then(() => { if (!dialog.closed) redraw(); });
  }
}

/* ---------- Итоговая сводка и прямой шаринг ---------- */
export function computeSummaryMeta(session) {
  const stats = sessionStats(session);
  const done = doneSessions(session.programId).sort(byStart);
  // У свободной тренировки нет программы, а значит, и базы для индекса; сравниваем её с последней,
  // где были те же упражнения.
  const base = session.programId ? pickBaseline(done, getProgram(session.programId)?.baselineSessionId) : null;
  const li = base ? loadIndex(session, base) : null;
  const earlier = done.filter(s => s.id !== session.id && s.startedAt < session.startedAt).reverse();
  const hasPrevious = earlier.length > 0;
  const cmp = session.programId
    ? compareWithPrevious(session, earlier[0])
    : earlier.reduce((found, s) => found ?? compareWithPrevious(session, s), null);

  // Проверяем рекорды относительно всех тренировок до этой
  const priorDone = doneSessions().filter(s => s.id !== session.id && s.startedAt < session.startedAt);
  const priorPrs = personalRecords(priorDone);
  const prItems = [];
  for (const e of session.entries || []) {
    const basePr = priorPrs.get(e.exerciseId);
    if (!basePr) continue;
    let bestW = null, bestE1 = null;
    for (const s of e.sets || []) {
      const pr = checkSetPR(s, e.unit, basePr, e, session.bodyweightKg);
      if (pr) {
        if (pr.beatW && (bestW === null || pr.wKg > bestW)) bestW = pr.wKg;
        if (pr.beatE1 && (bestE1 === null || pr.e1 > bestE1)) bestE1 = pr.e1;
      }
    }
    if (bestW !== null || bestE1 !== null) {
      const u = unitLabel(e.unit);
      const parts = [];
      if (bestW !== null) parts.push(t("workout.prWeight", { val: formatNum(fromKg(bestW, e.unit), 1), u }));
      if (bestE1 !== null) parts.push(`e1RM ${formatNum(fromKg(bestE1, e.unit), 1)} ${u}`);
      prItems.push({ exerciseId: e.exerciseId, name: e.exerciseName, text: parts.join(" · ") });
    }
  }

  const sMuscles = new Map();
  for (const e of session.entries || []) {
    const workSets = (e.sets || []).filter(s => s.done && !s.isWarmup && s.reps > 0).length;
    if (!workSets) continue;
    const ex = getExercise(e.exerciseId);
    const mg = (ex?.muscleGroup || t("common.other")).trim();
    if (!sMuscles.has(mg)) sMuscles.set(mg, { muscle: mg, sets: 0, exercises: new Set() });
    const rec = sMuscles.get(mg);
    rec.sets += workSets;
    rec.exercises.add(e.exerciseName || ex?.name || "");
  }
  const mapItems = [...sMuscles.values()].map(x => ({ ...x, exercises: [...x.exercises] }));

  return { stats, base, li, cmp, hasPrevious, prItems, mapItems };
}

export function openSessionShare(session) {
  const meta = computeSummaryMeta(session);
  openShareCard(session, meta);
}

export function showSummary(session, { onUndo } = {}) {
  const { stats, base, li, cmp, hasPrevious, prItems, mapItems } = computeSummaryMeta(session);

  const program = getProgram(session.programId);
  const canSyncProgram = hasProgramChanged(session, program);
  const syncProgramBlock = canSyncProgram ? (() => {
    const btn = h("button", {
      class: "btn block", type: "button",
      onclick: () => {
        const newItems = (session.entries || []).filter(e => !e.skipped).map(e => {
          const prevIt = (program.items || []).find(x => x.exerciseId === e.exerciseId) || {};
          const workSets = Math.max(1, (e.sets || []).filter(s => !s.isWarmup).length);
          return {
            exerciseId: e.exerciseId,
            sets: workSets,
            targetReps: e.targetReps || prevIt.targetReps || "8-10",
            restSec: e.restSec ?? prevIt.restSec ?? null,
            note: e.programNote || prevIt.note || ""
          };
        });
        saveProgram({ ...program, items: newItems });
        haptic("success");
        btn.disabled = true;
        btn.textContent = t("workout.templateUpdatedBtn");
        toast(t("workout.templateUpdatedToast"));
      }
    }, t("workout.updateTemplateBtn"));
    return h("div", { class: "panel" },
      h("small", { class: "muted" }, t("workout.templateDiffNote", { name: program.name })),
      btn);
  })() : null;

  const sign = n => (n > 0 ? "+" : "") + formatNum(n, 1);

  // 1. Четыре сбалансированные карточки 2x2
  const kpiCard = (label, val, sub = "") => h("div", { class: "summary-kpi-card" },
    h("span", { class: "summary-kpi-label" }, label),
    h("strong", { class: "summary-kpi-val" }, val),
    sub ? h("span", { class: "summary-kpi-sub" }, sub) : null
  );

  let vsPrevText = "—";
  let vsPrevSub = t("workout.sumVsPrevSub");
  if (cmp !== null) {
    vsPrevText = sign(cmp) + "%";
    if (cmp === 0) vsPrevSub = t("workout.sumNoChange");
  } else if (hasPrevious) {
    vsPrevSub = t("workout.sumNothingToCompare");
  } else {
    vsPrevText = t("workout.sumBaselineTitle");
    vsPrevSub = t("workout.sumBaselineFirst");
  }

  const completedSets = (session.entries || []).reduce((sum, e) => sum + (e.sets || []).filter(s => s.done).length, 0);

  let sh;
  const sheetContent = h("div", { class: "stack" },
    h("div", { class: "summary-kpi-grid" },
      kpiCard(t("workout.sumVolume"), fmtWeight(stats.volume, 0)),
      kpiCard(t("workout.sumBestE1rm"), stats.bestE1rm ? fmtWeight(stats.bestE1rm) : "—"),
      kpiCard(t("workout.sumLoadIndex"), li ? formatNum(li.li, 1) : "—", base && base.id === session.id ? t("workout.sumBaselineSub") : ""),
      kpiCard(t("workout.sumVsPrev"), vsPrevText, vsPrevSub)
    ),
    h("div", { class: "summary-meta-bar" },
      h("div", { class: "summary-meta-item" },
        h("small", {}, t("workout.sumTime")),
        h("strong", {}, `${session.durationMin ?? "—"} ${t("workout.minUnit")}`)
      ),
      h("div", { class: "summary-meta-divider" }),
      h("div", { class: "summary-meta-item" },
        h("small", {}, t("workout.sumSetsCompleted")),
        h("strong", {}, String(completedSets))
      )
    ),
    mapItems.length ? h("div", { class: "panel" },
      h("div", { class: "row gap", style: "justify-content:space-between; align-items:baseline" },
        h("h3", { class: "group", style: "margin:0" }, t("workout.musclesWorked")),
        h("small", { class: "muted" }, t("workout.muscleIntensityLegend"))
      ),
      renderBodyMap(mapItems, { compact: true })
    ) : null,
    prItems.length ? h("div", { class: "panel" },
      h("h3", { class: "group" }, t("workout.newPRs")),
      ...prItems.map(p => h("div", { class: "row gap" }, h("span", { class: "pr-badge" }, "PR"), h("strong", { class: "grow" }, p.name), h("small", { class: "muted" }, p.text)))
    ) : null,
    syncProgramBlock,
    h("div", { class: "row gap" },
      h("button", {
        class: "btn grow", type: "button",
        onclick: () => openShareCard(session, { stats, prItems })
      }, icon("share", 18), t("workout.shareBtn")),
      h("button", { class: "btn primary grow", type: "button", onclick: () => sh.close() }, t("common.done"))
    ),
    onUndo ? h("div", { class: "row center", style: "margin-top:2px" },
      h("button", {
        class: "undo-workout-btn", type: "button",
        onclick: () => { sh.close(); onUndo(); }
      }, icon("undo", 14), " " + t("workout.undoFinishBtn"))
    ) : null
  );

  sh = sheet(sheetContent, { title: t("workout.finishedTitle") });
}

/* ---------- Подсказка следующего подхода для таймера ---------- */
function buildNextLabel(session, curEntry) {
  let workIdx = 0;
  const wSym = warmupSymbol();
  for (const s of curEntry.sets || []) {
    if (!s.isWarmup) workIdx++;
    if (!s.done) {
      const w = s.weight != null ? `${fmtNum(s.weight)} ${unitLabel(curEntry.unit)}` : "";
      const r = s.reps != null ? `× ${s.reps}` : "";
      const detail = [w, r].filter(Boolean).join(" ");
      return t("workout.nextSet", { idx: s.isWarmup ? wSym : workIdx, detail: detail ? ` · ${detail}` : "" });
    }
  }
  const next = nextEntry(session, curEntry);
  return next ? t("workout.nextEx", { name: next.exerciseName }) : t("workout.allSetsDone");
}

const tr = (ru, en) => isEn() ? en : ru;
const pending = e => !e.skipped && e.sets.some(s => !s.done);
function remainingEntries(entries, current) {
  const pos = entries.indexOf(current);
  return [...entries.slice(pos + 1), ...entries.slice(0, Math.max(0, pos))].filter(pending);
}
const nextEntry = (session, entry) => remainingEntries(session.entries, entry)[0];
// При возврате из соседнего раздела продолжаем выбранное упражнение. В базу выбор не пишется.
let recentExercise;

/* ---------- Вид ---------- */
export function mount(root) {
  let mode = "home";
  let session = null;
  let clockTimer = null, entriesBox, clockEl, segBarEl, progTextEl, priorPrs = new Map();
  const view = h("div", { class: "stack" });
  root.append(view);
  const shell = root.closest("#app");
  const topbar = shell?.querySelector(".topbar");
  let liveHeader, selected, allOpen, queue, pauseBtn, advanceTimer, launchTimer;
  function resetHeader() {
    clearTimeout(advanceTimer);
    clearTimeout(launchTimer);
    liveHeader?.remove();
    shell?.classList.remove("training-live", "training-home");
    view.classList.remove("live-workout");
  }

  const updateProgress = () => {
    if (!session || !segBarEl || !progTextEl) return;
    let total = 0, done = 0;
    const bars = [];
    for (const e of session.entries || []) {
      const sets = trackedSets(e);
      if (!sets.length) continue;
      const completed = sets.filter(s => s.done).length;
      total += sets.length;
      done += completed;
      bars.push(h("span", {}, h("i", { style: `width:${100 * completed / sets.length}%` })));
    }
    const pct = total > 0 ? Math.round((done / total) * 100) : 0;
    progTextEl.textContent = tr(`${done} из ${total} сетов`, `${done} of ${total} sets`);
    segBarEl.title = t("workout.progressSets", { done, total, pct });
    segBarEl.setAttribute("aria-label", segBarEl.title);
    segBarEl.setAttribute("aria-valuenow", String(pct));
    segBarEl.replaceChildren(...bars);
  };

  const workoutOwner = state.user?.uid;
  function canSaveWorkout() {
    return session && state.user?.uid === workoutOwner && getSession(session.id)?.status === "active";
  }
  const persist = debounce(() => {
    if (canSaveWorkout()) { saveSession(session, { silent: true }); updateProgress(); }
  }, 350);
  const persistNow = () => {
    persist.flush();
    if (canSaveWorkout()) { saveSession(session, { silent: true }); updateProgress(); }
  };
  const onVisibility = () => {
    if (document.visibilityState === "hidden") {
      if (mode === "active") persistNow();
    } else if (document.visibilityState === "visible") {
      if (mode === "active" && clockEl && session) {
        clockEl.textContent = fmtRest(elapsedSec(session));
      }
    }
  };
  document.addEventListener("visibilitychange", onVisibility);
  window.addEventListener("pagehide", persistNow);

  const LS_HOME_PROG = "fitness.home.programId";
  const FREE_ID = "__free__";

  const programList = () => state.programs.filter(p => !p.archived).sort((a, b) => a.name.localeCompare(b.name));

  /** Строка выбора тренировки; без программы — «Свободная тренировка». */
  function programButton(p, onclick) {
    let title = "", sub = t("workout.freeMetaSub");
    if (p) {
      const items = p.items || [], last = doneSessions(p.id).sort(byStart).pop();
      title = last ? fmtDate(last.startedAt, true) : "";
      sub = t("workout.progMeta", { exCount: items.length, setsCount: items.reduce((n, it) => n + (Number(it.sets) || 3), 0) }) +
        (last ? t("workout.progMetaLast", { date: fmtRelativeDate(last.startedAt) }) : t("workout.progMetaNever"));
    }
    return h("button", { type: "button", class: "home-dd-item", title, onclick },
      h("span", { class: "home-dd-item-main" },
        h("strong", { class: "home-dd-item-title" }, p ? p.name : t("workout.freeWorkout")),
        h("small", { class: "muted home-dd-item-sub" }, sub)));
  }

  /** «Начать тренировку» с иконки приложения: выбрали программу — тренировка пошла. */
  function begin() {
    if (mode !== "home") return null;
    const act = activeSession();
    if (act) { open(act); return null; }
    const start = p => () => {
      sh.close();
      if (mode !== "home") return;
      haptic("workoutStart");
      localStorage.setItem(LS_HOME_PROG, p ? p.id : FREE_ID);
      open(activeSession() || startSession(p && (getProgram(p.id) || p)));
    };
    const sh = sheet(h("div", { class: "home-dd-list" }, ...[...programList(), null].map(p => programButton(p, start(p)))),
      { title: t("workout.beginTitle") });
    return sh;
  }

  function shortProgTitle(name = "") {
    const clean = String(name).split(/[—–]/)[0].trim();
    return clean.length > 26 ? clean.slice(0, 25) + "…" : (clean || name);
  }

  function home() {
    mode = "home"; session = null; releaseLock(); clearInterval(clockTimer);
    resetHeader();
    shell?.classList.add("training-home");
    clear(view);
    const act = activeSession();
    const programs = programList();

    let selectedId = localStorage.getItem(LS_HOME_PROG);
    if (selectedId !== FREE_ID && !programs.some(p => p.id === selectedId)) {
      selectedId = programs[0]?.id || FREE_ID;
    }

    const getSelectedProg = () => (selectedId === FREE_ID ? null : programs.find(p => p.id === selectedId) || null);

    // 1. Современное выпадающее меню (Dropdown) выбора тренировки
    const selTitleEl = h("strong", { class: "home-sel-title" });
    const selSubEl = h("small", { class: "muted home-sel-sub" });
    const ddWrap = h("div", { class: "home-dd collapsed" });

    const toggleDd = forceState => {
      const nextCollapsed = typeof forceState === "boolean" ? !forceState : !ddWrap.classList.contains("collapsed");
      ddWrap.classList.toggle("collapsed", nextCollapsed);
      ddTrigger.setAttribute("aria-expanded", String(!nextCollapsed));
    };

    const ddTrigger = h("button", {
      type: "button",
      class: "home-dd-trigger",
      "aria-expanded": "false",
      onclick: () => toggleDd()
    },
      h("span", { class: "home-dd-ico" }, icon("dumbbell", 20)),
      h("span", { class: "home-dd-text" }, selTitleEl, selSubEl),
      h("span", { class: "fold-chevron home-dd-chev" }, icon("down", 18))
    );

    const ddItemsMap = new Map();
    const ddList = h("div", { class: "home-dd-list" });

    const addItem = (id, p) => { // отметку «on» ставит updateHomeContent
      const itemBtn = programButton(p, () => { toggleDd(false); selectProg(id); });
      itemBtn.append(h("span", { class: "home-dd-check" }, icon("check", 16)));
      ddItemsMap.set(id, itemBtn);
      ddList.append(itemBtn);
    };
    for (const p of programs) addItem(p.id, p);
    if (programs.length) ddList.append(h("div", { class: "home-dd-divider" }));
    addItem(FREE_ID, null);

    ddWrap.append(
      ddTrigger,
      h("div", { class: "fold-body home-dd-body" },
        h("div", { class: "fold-inner" }, ddList))
    );

    // 4. Нижняя карточка превью мышц и упражнений (объявляем заранее для плавной анимации перехода)
    let showMap = false, showAll = false;
    const previewTitleEl = h("h3");
    const switchPreview = h("button", {
      type: "button", class: "training-link",
      onclick: () => { showMap = !showMap; updateHomeContent(); }
    });
    const previewBody = h("div", { class: "home-preview-body" });
    const previewBox = h("section", { class: "training-plan" },
      h("div", { class: "training-heading" }, previewTitleEl, switchPreview),
      previewBody);

    // 3. Центральная круглая кнопка-шайба с гало-эффектом
    const orbSubEl = h("small", { class: "home-orb-sub home-orb-btn-sub" });
    let orbBtnEl, orbRingEl;
    const heroBox = h("div", { class: "home-hero" });

    function attachPressEffects(btn, wrap) {
      function spawnRipple() {
        const rip = h("span", { class: "ripple" });
        rip.addEventListener("animationend", () => rip.remove(), { once: true });
        wrap.append(rip);
      }
      btn.addEventListener("pointerdown", () => {
        btn.classList.add("is-pressed");
        spawnRipple();
      });
      const unpress = () => btn.classList.remove("is-pressed");
      btn.addEventListener("pointerup", unpress);
      btn.addEventListener("pointerleave", unpress);
      btn.addEventListener("pointercancel", unpress);
    }

    let isLaunching = false;
    function launchWorkout(fn) {
      if (isLaunching) return;
      isLaunching = true;
      haptic("workoutStart");
      if (orbRingEl) orbRingEl.classList.add("is-launching");
      if (orbBtnEl) orbBtnEl.classList.add("is-launching");
      if (heroBox) heroBox.classList.add("is-launching");
      if (previewBox) previewBox.classList.add("is-launching");
      launchTimer = setTimeout(() => {
        isLaunching = false;
        fn();
      }, 340);
    }

    if (act) {
      let actTotal = 0, actDone = 0;
      for (const e of act.entries || []) {
        for (const s of trackedSets(e)) { actTotal++; if (s.done) actDone++; }
      }
      orbSubEl.textContent = t("workout.activeOrbSub", { done: actDone, total: actTotal, date: fmtDate(act.startedAt) });
      orbBtnEl = h("button", {
        class: "home-orb home-orb-btn", type: "button",
        onclick: () => launchWorkout(() => open(act))
      },
        icon("play", 28),
        h("span", { class: "home-orb-label home-orb-btn-label" }, t("workout.resumeCaps")),
        h("small", { class: "home-orb-sub home-orb-btn-sub" }, shortProgTitle(act.programName)),
        orbSubEl);
      const haloEl = h("div", { class: "halo" });
      const ring1El = h("div", { class: "ring ring-1" });
      const ring2El = h("div", { class: "ring ring-2" });
      orbRingEl = h("div", { class: "home-orb-ring start-wrap active-ring" }, haloEl, ring1El, ring2El, orbBtnEl);
      attachPressEffects(orbBtnEl, orbRingEl);
      heroBox.append(
        orbRingEl,
        h("button", {
          class: "btn small", type: "button",
          onclick: async () => {
            if (await confirmDialog(t("workout.deleteActiveConfirm"), { ok: t("common.delete"), danger: true })) {
              stopRest(); deleteSession(act.id); toast(t("workout.deletedToast")); home();
            }
          }
        }, icon("trash", 15), t("workout.deleteActiveBtn"))
      );
    } else {
      orbBtnEl = h("button", {
        class: "home-orb home-orb-btn", type: "button",
        onclick: () => launchWorkout(() => open(startSession(getSelectedProg())))
      },
        icon("play", 30),
        h("span", { class: "home-orb-label home-orb-btn-label" }, t("workout.startCaps")),
        orbSubEl);
      const haloEl = h("div", { class: "halo" });
      const ring1El = h("div", { class: "ring ring-1" });
      const ring2El = h("div", { class: "ring ring-2" });
      orbRingEl = h("div", { class: "home-orb-ring start-wrap" }, haloEl, ring1El, ring2El, orbBtnEl);
      attachPressEffects(orbBtnEl, orbRingEl);
      heroBox.append(orbRingEl);
    }

    function updateHomeContent(animateSwitch = false) {
      for (const [id, b] of ddItemsMap) b.classList.toggle("on", id === selectedId);

      const prog = getSelectedProg();
      const totalSets = prog ? (prog.items || []).reduce((n, it) => n + (Number(it.sets) || 3), 0) : 0;
      const last = prog ? doneSessions(prog.id).sort(byStart).pop() : null;

      if (prog) {
        selTitleEl.textContent = prog.name;
        selSubEl.textContent = last ? tr("Последняя · ", "Last · ") + fmtRelativeDate(last.startedAt)
          : tr("Первая тренировка по программе", "First workout in this program");
        selSubEl.title = last ? fmtDate(last.startedAt, true) : "";
      } else {
        selTitleEl.textContent = t("workout.freeWorkout");
        selSubEl.textContent = t("workout.freeMetaSub");
        selSubEl.title = "";
      }

      if (!act) {
        orbSubEl.textContent = prog ? t("workout.progMeta", { exCount: prog.items.length, setsCount: totalSets }) : t("workout.noTemplate");
      }

      if (animateSwitch) {
        ddTrigger.classList.remove("swap-anim");
        orbBtnEl.classList.remove("orb-switch");
        previewBody.classList.remove("swap-anim");
        void orbBtnEl.offsetWidth;
        ddTrigger.classList.add("swap-anim");
        orbBtnEl.classList.add("orb-switch");
        previewBody.classList.add("swap-anim");
      }

      clear(previewBody);
      const byMuscle = new Map();
      const exChips = [];
      if (prog) {
        (prog.items || []).forEach((it, idx) => {
          const ex = getExercise(it.exerciseId);
          if (!ex) return;
          const setsCnt = Number(it.sets) || 3;
          const mg = (ex.muscleGroup || t("common.other")).trim();
          if (!byMuscle.has(mg)) byMuscle.set(mg, { muscle: mg, sets: 0, exercises: [] });
          const rec = byMuscle.get(mg);
          rec.sets += setsCnt;
          rec.exercises.push(ex.name);
          exChips.push(h("button", { type: "button", class: "training-line",
            onclick: () => openExerciseHistory(ex.id, ex.name, ex.unit) },
            h("span", { class: "training-number" }, idx + 1),
            h("span", { class: "training-name" }, ex.name, h("small", {}, mg)),
            h("span", { class: "training-count" }, `${setsCnt} × ${it.targetReps || "8–10"}`),
            icon("chevronRight", 15)));
        });
      }

      const plan = tr("План тренировки", "Workout plan");
      previewTitleEl.textContent = showMap ? tr("Группы мышц", "Muscle groups") : plan;
      switchPreview.replaceChildren(showMap ? (exChips.length ? t("nav.exercises") : t("common.back")) : t("workout.previewTitleFree"), icon("chevronRight", 14));
      if (showMap) {
        previewBody.append(h("div", { class: "training-map" },
          byMuscle.size ? h("small", { class: "muted" }, t("workout.previewMuscleCount", { n: byMuscle.size })) : null,
          renderBodyMap([...byMuscle.values()], { compact: true })));
      } else if (!exChips.length) {
        previewBody.append(h("p", { class: "muted small home-free-note" }, t("workout.freePreviewNote")));
      } else {
        previewBody.append(h("div", { class: "training-list" }, ...(showAll ? exChips : exChips.slice(0, 4))));
        if (exChips.length > 4) previewBody.append(h("button", {
          class: "training-link", type: "button", "aria-expanded": String(showAll),
          onclick: () => { showAll = !showAll; updateHomeContent(); }
        }, showAll ? t("entry.collapse") : tr("Все упражнения", "All exercises") + ` (${exChips.length})`, icon(showAll ? "up" : "down", 16)));
      }
    }

    const selectProg = id => {
      if (id === selectedId) return;
      selectedId = id;
      showMap = showAll = false;
      localStorage.setItem(LS_HOME_PROG, id);
      updateHomeContent(true);
    };

    updateHomeContent(false);

    if (act) {
      let actTotal = 0, actDone = 0;
      for (const e of act.entries || []) {
        for (const s of trackedSets(e)) { actTotal++; if (s.done) actDone++; }
      }
      const resumeBanner = h("div", {
        class: "resume-banner",
        onclick: () => { haptic("medium"); open(act); }
      },
        h("div", { class: "resume-banner-icon" }, icon("play", 16)),
        h("div", { class: "resume-banner-text" },
          h("strong", {}, t("workout.resumeBanner")),
          h("small", {}, `${shortProgTitle(act.programName)} · ${actDone}/${actTotal} (${fmtRelativeDate(act.startedAt)})`)
        ),
        h("button", {
          class: "resume-banner-btn",
          type: "button",
          onclick: (e) => { e.stopPropagation(); haptic("medium"); open(act); }
        },
          t("workout.resumeBtn"),
          icon("chevronRight", 13)
        )
      );
      view.append(resumeBanner);
    }

    const slimBanner = renderSlimInstallBanner();
    if (slimBanner) {
      view.append(slimBanner);
    }

    const recap = act ? null : homeRecapCard();
    if (recap) view.append(recap);

    view.classList.add("home-stack");
    ddWrap.setAttribute("aria-label", t("workout.selectWorkout"));
    view.append(ddWrap, heroBox, previewBox);
  }


  function open(s) {
    resetHeader();
    shell?.classList.add("training-live");
    mode = "active"; session = s;
    if (!session.pausedAt) acquireLock();
    session.entries.forEach(e => (e._key = e._key || uid()));
    priorPrs = personalRecords(doneSessions().filter(x => x.id !== session.id && x.startedAt < session.startedAt));
    clear(view);
    view.classList.remove("enter", "home-stack");
    view.classList.add("live-workout");
    view.classList.remove("workout-active-enter");
    void view.offsetWidth;
    view.classList.add("workout-active-enter");
    setTimeout(() => view.classList.remove("workout-active-enter"), 700);
    clockEl = h("span", { class: "active-clock" });
    const pausedBadge = h("span", { class: "paused-badge", hidden: !session.pausedAt }, t("workout.pausedBadge"));
    progTextEl = h("span", { class: "muted" });
    segBarEl = h("div", { class: "workout-segmented-bar", role: "progressbar" });
    const tick = () => (clockEl.textContent = fmtRest(elapsedSec(session)));
    tick(); clockTimer = setInterval(tick, 1000);
    entriesBox = h("div", { class: "live-editor" });
    queue = h("section", { class: "training-plan" });
    allOpen = false;
    selected = recentExercise?.id === session.id
      ? session.entries.find(e => e._key === recentExercise.key && !e.skipped) : null;
    pauseBtn = h("button", { class: "btn icon pause-btn", type: "button", onclick: togglePause });
    function syncPauseUI() {
      const paused = !!session.pausedAt;
      pausedBadge.hidden = !paused;
      clockEl.classList.toggle("is-paused", paused);
      pauseBtn.classList.toggle("is-paused", paused);
      pauseBtn.title = t(paused ? "workout.resumeBtn" : "workout.pauseBtn");
      pauseBtn.setAttribute("aria-label", pauseBtn.title);
      pauseBtn.replaceChildren(icon(paused ? "play" : "pause", 17));
    }
    function togglePause() {
      haptic("medium");
      if (session.pausedAt) {
        session.pausedTotalMs = (Number(session.pausedTotalMs) || 0) + Math.max(0, Date.now() - session.pausedAt);
        session.pausedAt = null;
        resumeRest();
        acquireLock();
      } else {
        session.pausedAt = Date.now();
        pauseRest();
        releaseLock();
      }
      tick(); syncPauseUI(); persistNow();
    }
    syncPauseUI();

    liveHeader = h("div", { class: "live-heading" },
      h("div", { class: "grow" },
        h("h2", { title: session.programName }, session.programName),
        h("div", { class: "live-meta" }, clockEl, pausedBadge, "·", progTextEl)),
      pauseBtn,
      h("button", { class: "btn small finish-btn-top", type: "button", onclick: requestFinish }, t("workout.finishShort")));
    // Оставляем системные кнопки шапки, синхронизацию и навигацию приложения на месте.
    (topbar || view).prepend(liveHeader);
    view.append(segBarEl, entriesBox, queue,
      h("button", { class: "btn block live-add", type: "button", onclick: () => pickExercise(ex => {
        const extra = { ...buildEntry(ex, session.programId, session.entries.length), extra: true };
        session.entries.push(extra);
        if (!selected || !pending(selected)) selected = extra;
        persistNow(); paintEntries();
      }, { multi: true }) }, t("workout.addExerciseBtn")),
      h("button", { class: "btn block finish-btn-bottom", type: "button", onclick: requestFinish }, t("workout.finishFull")),
      h("button", { class: "training-link live-cancel", type: "button", onclick: cancel }, t("workout.deleteWorkoutTitle")));
    paintEntries();
  }

  function choose(entry) {
    selected = entry;
    allOpen = false;
    paintEntries();
    window.scrollTo(0, 0);
  }

  function reordered(entries) {
    session.entries = entries;
    entries.forEach((e, i) => { e.order = i; });
    persistNow();
    paintEntries();
  }

  function paintQueue() {
    const entries = session.entries;
    const remaining = remainingEntries(entries, selected);
    const showAll = allOpen || !remaining.length;
    queue.classList.toggle("show-all", showAll);
    queue.hidden = entries.length < 2 && !entries.some(e => e.skipped);
    const list = h("div", { class: "training-list" });
    const heading = h("div", { class: "training-heading" },
      h("h3", {}, showAll ? t("nav.exercises") : tr("Дальше", "Up next")),
      remaining.length ? h("button", {
        class: "training-link", type: "button", "aria-expanded": String(showAll),
        onclick: () => { allOpen = !allOpen; paintQueue(); }
      }, showAll ? t("entry.collapse") : tr("Все", "All") + ` (${entries.length})`, icon(showAll ? "up" : "down", 16)) : null);
    for (const e of showAll ? entries : remaining.slice(0, 2)) {
      const done = e.sets.filter(s => s.done).length;
      const complete = done === e.sets.length && !e.skipped;
      const item = h("div", { class: "training-item", dataset: { key: e._key } },
        showAll && entries.length > 1 ? h("button", { class: "btn icon drag-handle", type: "button",
          "aria-label": t("entry.dragExAria"), title: t("entry.dragExTitle") }, icon("drag", 18)) : null,
        h("button", {
          type: "button", class: "training-line", "aria-current": e === selected ? "true" : null,
          onclick: () => {
            if (e.skipped) { e.skipped = false; persistNow(); }
            choose(e);
          }
        }, h("span", { class: "training-number" }, complete ? icon("check", 16) : entries.indexOf(e) + 1),
        h("span", { class: "training-name" }, e.exerciseName,
          h("small", {}, e.skipped ? t("entry.skipped") : getExercise(e.exerciseId)?.muscleGroup || "",
            e.note ? icon("pencil", 12) : null)),
        h("span", { class: "training-count" }, e.skipped ? t("entry.restore") : `${done} / ${e.sets.length}`),
        icon("chevronRight", 15)));
      list.append(item);
    }
    if (showAll) enableDragSort(list, keys => {
      if (!list.isConnected || keys.length !== entries.length) return;
      reordered(keys.map(key => entries.find(e => e._key === key)));
    });
    queue.replaceChildren(heading, list);
  }

  function paintEntries() {
    clearTimeout(advanceTimer);
    const entries = session.entries;
    if (!entries.includes(selected) || selected.skipped) {
      selected = entries.find(pending) || entries.find(e => !e.skipped);
    }
    const entry = selected;
    entriesBox.replaceChildren();
    entriesBox.hidden = !entry;
    updateProgress();
    paintQueue();
    if (!entry) return;
    recentExercise = { id: session.id, key: entry._key };
    const i = entries.indexOf(entry);
    entriesBox.append(entryCard(entry, {
      live: true, index: i, count: entries.length, key: entry._key, collapsible: false,
      bodyweightKg: session.bodyweightKg,
      prBaseline: priorPrs.get(entry.exerciseId) || null,
      onChange: () => {
        clearTimeout(advanceTimer);
        persist(); updateProgress();
        if (queue.classList.contains("show-all")) paintQueue();
      },
      rerender: paintEntries,
      onSetDone: (e, set, pr) => {
        if (session.pausedAt) pauseBtn.click();
        if (pr) toast(t("workout.newPrToast", { name: e.exerciseName }));
        if (!set.isWarmup && state.settings.autoStartRest !== false) startRest(e.restSec ?? state.settings.restSec, buildNextLabel(session, e));
        const next = nextEntry(session, e);
        if (!pending(e) && next) {
          advanceTimer = setTimeout(() => {
            if (mode === "active" && selected === e && !pending(e) && !document.body.classList.contains("sheet-open")) choose(next);
          }, 320);
        } else {
          entriesBox.querySelector(".set.is-current")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
        }
      },
      onMove: d => {
        const j = i + d;
        if (j < 0 || j >= entries.length) return;
        [entries[i], entries[j]] = [entries[j], entries[i]];
        reordered(entries);
      },
      onSwap: () => pickExercise(ex => {
        const workCount = Math.max(1, entry.sets.filter(s => !s.isWarmup).length);
        selected = buildEntry(ex, session.programId, i, { sets: workCount, targetReps: entry.targetReps });
        if (entry.extra) selected.extra = true;
        entries[i] = selected;
        persistNow(); paintEntries();
        toast(t("workout.swappedToast", { name: ex.name }));
      }, {
        exclude: [entry.exerciseId],
        inSessionIds: entries.map(x => x.exerciseId),
        preferMuscle: getExercise(entry.exerciseId)?.muscleGroup || "",
        title: t("workout.swapTitle")
      }),
      onSkip: () => { entry.skipped = true; persistNow(); paintEntries(); },
      onRemove: entry.extra ? () => { entries.splice(i, 1); reordered(entries); } : null
    }));
  }

  async function cancel() {
    if (!(await confirmDialog(t("workout.cancelConfirm"), { ok: t("workout.deleteWorkoutTitle"), cancel: t("common.back"), danger: true }))) return;
    const id = session.id; stopRest(); persist.flush();
    session = null; deleteSession(id); home();
  }

  async function requestFinish() {
    const doneCount = session.entries.reduce((n, e) => n + e.sets.filter(s => s.done).length, 0);
    const totalSets = session.entries.reduce((n, e) => n + trackedSets(e).length, 0);
    const undone = totalSets - doneCount;

    if (!doneCount) {
      if (!(await confirmDialog(t("workout.finishEmptyConfirm"), { ok: t("workout.finishShort") }))) return;
      doFinish();
      return;
    }

    const { forgotten, finishedAt, durationMin: durMin } = finishInfo(session);
    const st = sessionStats(session);
    const volStr = userUnit() === "kg" && st.volume >= 10000
      ? `${formatNum(st.volume / 1000, 1)} ${t("progress.tonUnit")}`
      : fmtWeight(st.volume || 0, 0);

    let prCount = 0;
    for (const e of session.entries || []) {
      const basePr = priorPrs.get(e.exerciseId);
      for (const s of e.sets || []) {
        if (checkSetPR(s, e.unit, basePr, e, session.bodyweightKg)) prCount++;
      }
    }

    let sh;
    const sheetContent = h("div", { class: "stack finish-confirm-sheet" },
      h("p", { class: "muted small", style: "margin:0" }, t("workout.confirmFinishPrompt")),
      h("div", { class: "stats" },
        h("div", { class: "stat" }, h("small", { class: "muted" }, t("workout.sumSets")), h("strong", {}, `${doneCount}/${totalSets}`)),
        h("div", { class: "stat" }, h("small", { class: "muted" }, t("workout.sumTime")), h("strong", {}, `${durMin} ${t("workout.minUnit")}`)),
        h("div", { class: "stat" }, h("small", { class: "muted" }, t("workout.sumVolume")), h("strong", {}, volStr)),
        prCount > 0 ? h("div", { class: "stat" }, h("small", { class: "muted" }, "PR"), h("strong", {}, String(prCount))) : null
      ),
      forgotten ? h("p", { class: "small finish-forgotten", style: "margin:0" }, t("workout.finishForgotten", { ago: agoText(finishedAt) })) : null,
      undone > 0 ? h("div", { class: "finish-warning", style: "color:var(--accent); font-weight:600; font-size:13px" }, t("workout.confirmFinishIncomplete", { n: undone })) : null,
      h("div", { class: "stack", style: "margin-top:14px; gap:8px" },
        h("button", { class: "btn primary block", type: "button", onclick: () => { sh.close(); doFinish(); } }, t("workout.confirmFinishBtn")),
        h("button", { class: "btn block", type: "button", onclick: () => sh.close() }, t("workout.continueBtn"))
      )
    );
    sh = sheet(sheetContent, { title: t("workout.confirmFinishTitle") });
  }

  /** «3 ч назад», а если прошло больше суток — «2 дн. назад». */
  function agoText(ts) {
    const hours = Math.max(1, Math.round((Date.now() - ts) / 3600000));
    return hours < 24 ? (isEn() ? `${hours} h ago` : `${hours} ч назад`) : fmtRelativeDate(ts).toLowerCase();
  }

  function doFinish() {
    persist.flush();
    if (!canSaveWorkout()) { home(); toast(isEn() ? "Workout changed on another device" : "Тренировка изменена на другом устройстве"); return; }
    const { finishedAt, durationMin } = finishInfo(session);
    const beforeFinish = session;
    session = { ...session };
    delete session.pausedAt;
    delete session.pausedTotalMs;
    session.entries = session.entries
      .filter(e => !e.skipped || e.sets.some(s => s.done))
      .map(({ _key, _expanded, progression, ...entry }) => ({
        ...entry, skipped: false, sets: trackedSets(entry)
      }));
    session.bodyweightKg = session.bodyweightKg ?? state.settings.bodyweightKg ?? null;
    session.finishedAt = finishedAt;
    session.status = "done";
    session.durationMin = durationMin;
    const saved = saveSession(session);
    haptic("workoutEnd");
    stopRest();
    home();
    showSummary(saved, {
      onUndo: () => {
        open(saveSession(beforeFinish));
        toast(t("workout.undoRestoredToast"));
      }
    });
  }

  // Если есть активная тренировка — всегда открываем её напрямую, без пауз и экрана «Продолжить»
  const actOnMount = activeSession();
  if (actOnMount) {
    open(actOnMount);
  } else {
    home();
  }

  return {
    begin,
    jumpToSet(done) {
      if (!session) return;
      const candidates = session.entries.filter(e => !e.skipped && e.sets.some(s => !!s.done === done));
      const entry = done ? candidates.at(-1) : candidates[0];
      if (!entry) return;
      if (selected !== entry) choose(entry);
      const rows = entriesBox.querySelectorAll(done ? ".set.done" : ".set:not(.done)");
      rows[done ? rows.length - 1 : 0]?.scrollIntoView({ behavior: "smooth", block: "center" });
    },
    update() { if (mode === "home") home(); }, // во время тренировки не перерисовываем (не сбиваем ввод)
    destroy(opts = {}) {
      resetHeader();
      clearInterval(clockTimer); releaseLock();
      if (mode === "active") {
        persistNow();
      }
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", persistNow);
    }
  };
}
