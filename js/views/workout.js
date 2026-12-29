import { h, clear, sheet, confirmDialog, toast, fmtDate, fmtNum, fmtRest, icon, debounce, enableDragSort, haptic, fmtRelativeDate, showUndoSnackbar } from "../ui.js";
import { state, getSession, getExercise, getProgram, saveProgram, saveSession, deleteSession, activeSession, doneSessions, lastValues, stepFor, uid, unitLabel, userUnit, fmtWeight, warmupSymbol } from "../store.js";
import { elapsedSec, finishInfo, trackedSets, sessionStats, loadIndex, pickBaseline, compareWithPrevious, personalRecords, formatNum, fromKg, byStart } from "../metrics.js";
import { entryCard, checkSetPR } from "./entryCard.js";
import { pickExercise } from "./exercises.js";
import { homeRecapCard } from "./recap.js";
import { startRest, stopRest, pauseRest, resumeRest } from "../timer.js";
import { renderBodyMap, ZONES, mapMuscleToZones } from "../bodyMap.js";
import { t, tMuscle, isEn, plural } from "../i18n.js";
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

/* ---------- Генератор карточки «Итог тренировки» (Share Card на Canvas) ---------- */
const BODY_OUTLINE_PATH = [
  "M -7,38 L -28,43 C -38,45 -43,55 -41,66",
  "C -45,76 -45,88 -42,95 C -47,105 -49,117 -46,127 L -38,127",
  "C -34,115 -32,101 -29,81 L -24,71 L -18,115",
  "C -27,131 -28,155 -23,175 C -24,193 -24,211 -19,227 L -11,227",
  "C -8,209 -7,191 -9,175 C -5,157 -3,139 -2,124",
  "L 2,124 C 3,139 5,157 9,175 C 7,191 8,209 11,227 L 19,227",
  "C 24,211 24,193 23,175 C 28,155 27,131 18,115",
  "L 24,71 L 29,81 C 32,101 34,115 38,127 L 46,127",
  "C 49,117 47,105 42,95 C 45,88 45,76 41,66",
  "C 43,55 38,45 28,43 L 7,38"
].join(" ");

function rrect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  if (ctx.roundRect) {
    ctx.roundRect(x, y, w, h, r);
  } else {
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }
}

function fitText(ctx, text, maxW) {
  let s = String(text || "");
  if (ctx.measureText(s).width <= maxW) return s;
  while (s.length > 1 && ctx.measureText(s + "…").width > maxW) s = s.slice(0, -1);
  return s + "…";
}

function renderShareCanvas(canvas, session, meta, theme = "dark", ratio = "9:16") {
  const { stats, li, cmp, hasPrevious = false, prItems = [], mapItems = [] } = meta;
  const pal = theme === "light"
    ? {
        bg: "#FFFFFF",
        cardBg: "#FFFFFF",
        kpiBg: "#F4F4F6",
        s2: "#ECECEF",
        line: "#EAEAEA",
        rowLine: "#F2F2F6",
        fg: "#0A0A0B",
        mut: "#8E8E93",
        barTop: "#0A0A0B",
        barSub: "#A1A1A6",
        badgeBg: "#0A0A0B",
        badgeFg: "#FFFFFF",
        bodyOutline: "#DEDEE3",
        bodyInactive: "#ECECEF",
        bodyActive: "#0A0A0B"
      }
    : {
        bg: "#0E0E10",
        cardBg: "#161619",
        kpiBg: "#1C1C20",
        s2: "#26262B",
        line: "#2A2A2E",
        rowLine: "#202024",
        fg: "#F4F4F6",
        mut: "#8E8E93",
        barTop: "#F4F4F6",
        barSub: "#636366",
        badgeBg: "#F4F4F6",
        badgeFg: "#0A0A0B",
        bodyOutline: "#333338",
        bodyInactive: "#222226",
        bodyActive: "#F4F4F6"
      };

  const authorBwKg = Number(
    session.bodyweightKg ??
    state.settings.bodyweightKg ??
    (state.bodyweightLog && state.bodyweightLog.length ? state.bodyweightLog[state.bodyweightLog.length - 1].weight : null)
  ) || null;

  const prNames = new Set(prItems.map(p => p.name));
  const exRows = [];
  let totalWorkSets = 0;
  let totalPrCount = 0;
  for (const e of session.entries || []) {
    const work = (e.sets || []).filter(s => s.done && !s.isWarmup && s.reps > 0);
    if (!work.length) continue;
    totalWorkSets += work.length;
    let bestSet = work[0];
    for (const s of work) {
      if ((s.weight ?? 0) > (bestSet.weight ?? 0) || ((s.weight ?? 0) === (bestSet.weight ?? 0) && (s.reps ?? 0) > (bestSet.reps ?? 0))) {
        bestSet = s;
      }
    }
    const exObj = getExercise(e.exerciseId);
    const isBw = Boolean(e.isBodyweight || exObj?.isBodyweight);
    const u = unitLabel(e.unit);
    let bwDisplay = null;
    if (authorBwKg && authorBwKg > 0) {
      const conv = fromKg(authorBwKg, e.unit);
      bwDisplay = formatNum(conv, conv % 1 === 0 ? 0 : 1);
    }
    const hasPr = prNames.has(e.exerciseName) || prNames.has(exObj?.name);
    if (hasPr) totalPrCount++;
    exRows.push({
      name: exObj?.name || e.exerciseName,
      setsCount: work.length,
      weight: bestSet.weight,
      reps: bestSet.reps,
      unit: u,
      isBw,
      bwDisplay,
      hasPr
    });
  }
  const shownEx = exRows;

  const W = 760;
  const pad = 36;
  const innerW = W - pad * 2;

  // Рассчитываем высоту секции мышц
  const sortedMuscles = [...mapItems].sort((a, b) => b.sets - a.sets).slice(0, 5);
  const maxMuscleSets = sortedMuscles[0]?.sets || 1;
  const mapH = 44 + Math.max(160, sortedMuscles.length * 36) + 16;

  // Базовые параметры по пропорциям
  const isStories = ratio === "9:16";
  const statH = isStories ? 104 : 96;
  const rowH = isStories ? (shownEx.length <= 6 ? 54 : 48) : 48;
  const exHeaderH = 34;
  const exTotalH = shownEx.length ? (exHeaderH + shownEx.length * rowH + 8) : 0;

  // Отступы: для Stories (9:16) выделяем безопасную зону от интерфейса соцсетей сверху и снизу
  const padTop = isStories ? 76 : 36;
  const gapStats = isStories ? 22 : 18;
  const gapMap = isStories ? 24 : 20;
  const gapEx = isStories ? 28 : 24;
  const padBottom = isStories ? 84 : 34;

  const naturalH = padTop + 44 + gapStats + statH + gapMap + mapH + (shownEx.length ? (gapEx + exTotalH) : 0) + padBottom;

  let H = naturalH;
  if (ratio === "9:16") {
    H = Math.max(Math.round(W * (16 / 9)), naturalH);
  } else if (ratio === "4:5") {
    H = Math.max(Math.round(W * (5 / 4)), naturalH);
  } else if (ratio === "1:1") {
    H = Math.max(W, naturalH);
  }

  // Распределение свободного пространства при необходимости
  const extraH = H - naturalH;
  const extraTop = extraH > 0 ? (isStories ? Math.min(120, Math.round(extraH * 0.28)) : Math.min(36, Math.round(extraH * 0.15))) : 0;
  const extraGap = extraH > 0 ? (isStories ? Math.min(32, Math.round(extraH * 0.10)) : Math.min(14, Math.round(extraH * 0.08))) : 0;

  const headY = padTop + extraTop;
  const statY = headY + 44 + gapStats + extraGap;
  const mapY = statY + statH + gapMap + extraGap;
  const exY = mapY + mapH + gapEx + extraGap;

  const scale = 2;
  canvas.width = W * scale;
  canvas.height = H * scale;
  const ctx = canvas.getContext("2d");
  ctx.scale(scale, scale);

  const font = (weight, size) => `${weight} ${size}px "Golos Text", system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;

  // 1. Фон карточки
  ctx.fillStyle = pal.bg;
  if (ratio === "auto") {
    rrect(ctx, 0, 0, W, H, 28);
    ctx.fill();
  } else {
    ctx.fillRect(0, 0, W, H);
  }

  // 2. Шапка: эмблема, название, никнейм и дата
  ctx.fillStyle = pal.fg;
  rrect(ctx, pad, headY, 44, 44, 12);
  ctx.fill();

  ctx.strokeStyle = pal.bg;
  ctx.lineWidth = 2.4;
  ctx.lineCap = "round";
  ctx.save();
  ctx.translate(pad + 10, headY + 10);
  ctx.stroke(new Path2D("M6 8v8M3 10v4M18 8v8M21 10v4M6 12h12"));
  ctx.restore();

  // Название бренда и автор
  ctx.fillStyle = pal.fg;
  ctx.font = font(800, 13);
  ctx.textBaseline = "alphabetic";
  ctx.fillText(t("app.splashTitle").toUpperCase(), pad + 56, headY + 17);

  const authorName = state.user?.displayName || "";
  ctx.fillStyle = pal.mut;
  ctx.font = font(500, 12);
  ctx.fillText(authorName, pad + 56, headY + 35);

  // Дата и время (справа вверху)
  ctx.fillStyle = pal.mut;
  ctx.font = font(500, 13);
  ctx.textAlign = "right";
  ctx.fillText(fmtDate(session.startedAt, true), pad + innerW, headY + 23);
  ctx.textAlign = "left";

  // 3. Сетка из 4 карточек ключевых метрик
  const statGap = 12;
  const statW = (innerW - statGap * 3) / 4;
  const volUnit = userUnit();

  // Подготовка данных для 4 плашек
  // Карточка 1: Объём
  const volVal = formatNum(fromKg(stats.volume, volUnit), 0);
  const volSub = cmp !== null
    ? `${cmp > 0 ? "+" : ""}${formatNum(cmp, 0)}% ${isEn() ? "vs prev." : "к прошлой"}`
    : (hasPrevious ? "" : t("workout.sumBaselineFirst"));

  // Карточка 2: Время
  const durMin = session.durationMin || Math.max(1, Math.round(((session.finishedAt || Date.now()) - session.startedAt) / 60000)) || 0;
  let timeVal = "";
  if (durMin >= 60) {
    const h = Math.floor(durMin / 60);
    const m = durMin % 60;
    timeVal = isEn() ? `${h} h ${m} m` : `${h} ч ${m} мин`;
  } else {
    timeVal = isEn() ? `${durMin} min` : `${durMin} мин`;
  }
  const timeSub = isEn() ? "including rest" : "включая отдых";

  // Карточка 3: Рабочих сетов
  const setsVal = String(totalWorkSets);
  const exCount = exRows.length;
  const setsSub = isEn()
    ? `${exCount} ${exCount === 1 ? "exercise" : "exercises"}`
    : `${exCount} ${plural(exCount, "упражнение", "упражнения", "упражнений")}`;

  // Карточка 4: Индекс нагрузки
  const liVal = li ? formatNum(li.li, 0) : "—";
  const liSub = li ? (isEn() ? "100 = program base" : "100 — база") : t("workout.shareNoIndex");

  const statCards = [
    { label: t("workout.sumVolume"), val: volVal, unit: ` ${unitLabel(volUnit)}`, sub: volSub },
    { label: t("workout.sumTime"), val: timeVal, unit: "", sub: timeSub },
    { label: t("workout.shareWorkSets"), val: setsVal, unit: "", sub: setsSub },
    { label: t("workout.sumLoadIndex"), val: liVal, unit: "", sub: liSub }
  ];

  statCards.forEach((sc, i) => {
    const x = pad + i * (statW + statGap);
    ctx.fillStyle = pal.kpiBg;
    rrect(ctx, x, statY, statW, statH, 16);
    ctx.fill();

    // Заголовок карточки
    ctx.fillStyle = pal.mut;
    ctx.font = font(500, 12);
    ctx.fillText(fitText(ctx, sc.label, statW - 24), x + 16, statY + 26);

    // Главное число
    ctx.fillStyle = pal.fg;
    ctx.font = font(800, 24);
    ctx.fillText(sc.val, x + 16, statY + 58);

    if (sc.unit) {
      const numW = ctx.measureText(sc.val).width;
      ctx.font = font(700, 14);
      ctx.fillText(sc.unit, x + 16 + numW, statY + 58);
    }

    // Подподпись
    if (sc.sub) {
      ctx.fillStyle = pal.mut;
      ctx.font = font(500, 11);
      ctx.fillText(fitText(ctx, sc.sub, statW - 24), x + 16, statY + 80);
    }
  });

  // 4. Панель: Анатомический силуэт (Спереди + Сзади) и распределение по мышцам
  ctx.fillStyle = pal.cardBg;
  ctx.strokeStyle = pal.line;
  ctx.lineWidth = 1;
  rrect(ctx, pad, mapY, innerW, mapH, 20);
  ctx.fill();
  ctx.stroke();

  // Заголовок панели
  ctx.fillStyle = pal.mut;
  ctx.font = font(700, 11);
  ctx.fillText(t("workout.musclesWorked").toUpperCase(), pad + 20, mapY + 26);

  // Справа в заголовке панели: "5 мышечных групп"
  const mgCount = mapItems.length;
  const groupsText = isEn()
    ? `${mgCount} ${mgCount === 1 ? "muscle group" : "muscle groups"}`
    : `${mgCount} ${plural(mgCount, "мышечная группа", "мышечные группы", "мышечных групп")}`;
  ctx.font = font(500, 12);
  ctx.textAlign = "right";
  ctx.fillText(groupsText, pad + innerW - 20, mapY + 26);
  ctx.textAlign = "left";

  const zoneStats = new Map();
  let maxZoneSets = 0;
  for (const item of mapItems) {
    const sets = Number(item.sets) || 0;
    if (sets <= 0) continue;
    for (const zid of mapMuscleToZones(item.muscle)) {
      const prev = zoneStats.get(zid) || 0;
      const next = prev + sets;
      zoneStats.set(zid, next);
      if (next > maxZoneSets) maxZoneSets = next;
    }
  }

  const drawFigure = (side, cx, cy, sc) => {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(sc, sc);

    // Голова
    ctx.fillStyle = pal.bodyInactive;
    ctx.strokeStyle = pal.bodyOutline;
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.arc(0, 18, 11, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.stroke(new Path2D("M -6,28 L -7,38 M 6,28 L 7,38"));
    const bodyP = new Path2D(BODY_OUTLINE_PATH);
    ctx.save();
    ctx.fillStyle = pal.bodyInactive;
    ctx.fill(bodyP);
    ctx.restore();
    ctx.stroke(bodyP);

    for (const z of ZONES.filter(x => x.side === side)) {
      const sets = zoneStats.get(z.id) || 0;
      const ratio = maxZoneSets > 0 && sets > 0 ? sets / maxZoneSets : 0;
      ctx.save();
      if (sets === 0) {
        ctx.fillStyle = pal.bodyInactive;
        ctx.strokeStyle = pal.bodyOutline;
        ctx.lineWidth = 1;
      } else {
        ctx.fillStyle = pal.bodyActive;
        ctx.globalAlpha = Math.max(0.40, Math.min(1.0, 0.40 + ratio * 0.60));
        ctx.strokeStyle = pal.bodyActive;
        ctx.lineWidth = 1.2;
      }
      for (const d of z.paths) {
        const p = new Path2D(d);
        ctx.fill(p);
        ctx.globalAlpha = 1;
        ctx.stroke(p);
        if (sets > 0) ctx.globalAlpha = Math.max(0.40, Math.min(1.0, 0.40 + ratio * 0.60));
      }
      ctx.restore();
    }
    ctx.restore();
  };

  drawFigure("front", pad + 64, mapY + 44, 0.64);
  drawFigure("back", pad + 152, mapY + 44, 0.64);

  // Правая колонка внутри панели мышц — полоски мышечных групп
  const listX = pad + 242;
  const listW = innerW - 262;

  sortedMuscles.forEach((m, idx) => {
    const ry = mapY + 54 + idx * 36;
    const mName = tMuscle(m.muscle);
    const pct = Math.round((m.sets / (totalWorkSets || 1)) * 100);

    // Название мышцы
    ctx.fillStyle = pal.fg;
    ctx.font = font(700, 13);
    ctx.fillText(fitText(ctx, mName, listW - 130), listX, ry);

    // Сеты и процент
    const statText = isEn()
      ? `${m.sets} sets · ${pct}%`
      : `${m.sets} сет. · ${pct}%`;
    ctx.font = font(800, 13);
    ctx.fillStyle = pal.fg;
    ctx.textAlign = "right";
    ctx.fillText(statText, listX + listW, ry);
    ctx.textAlign = "left";

    // Полоска
    const barY = ry + 7;
    const barH = 6;
    ctx.fillStyle = pal.s2;
    rrect(ctx, listX, barY, listW, barH, 3);
    ctx.fill();

    const fillW = Math.max(10, (m.sets / maxMuscleSets) * listW);
    ctx.fillStyle = idx === 0 ? pal.barTop : pal.barSub;
    rrect(ctx, listX, barY, fillW, barH, 3);
    ctx.fill();
  });

  // 5. Список выполненных упражнений
  if (shownEx.length) {
    ctx.fillStyle = pal.mut;
    ctx.font = font(700, 11);
    ctx.fillText(t("workout.shareExercises").toUpperCase(), pad + 4, exY + 14);

    if (totalPrCount > 0) {
      ctx.font = font(700, 11);
      ctx.textAlign = "right";
      ctx.fillText(`PR: ${totalPrCount}`, pad + innerW, exY + 14);
      ctx.textAlign = "left";
    }

    const startY = exY + 28;

    shownEx.forEach((row, idx) => {
      const ry = startY + idx * rowH;
      const textY = ry + Math.round(rowH / 2) + 5;

      // 1. Номер
      ctx.fillStyle = pal.mut;
      ctx.font = font(700, 13);
      ctx.fillText(String(idx + 1), pad + 4, textY);

      // 2. PR бейдж (если есть в этой строке)
      if (row.hasPr) {
        const bx = pad + innerW - 30;
        ctx.fillStyle = pal.badgeBg;
        rrect(ctx, bx, ry + Math.round(rowH / 2) - 9, 30, 18, 9);
        ctx.fill();
        ctx.fillStyle = pal.badgeFg;
        ctx.font = font(800, 10);
        ctx.textAlign = "center";
        ctx.fillText("PR", bx + 15, textY);
        ctx.textAlign = "left";
      }

      // 3. Форматирование веса и повторов (свой вес + дополнительный для упражнений с собственным весом)
      let valText = "";
      if (row.isBw) {
        const bwStr = row.bwDisplay ? `${row.bwDisplay}` : (isEn() ? "BW" : "СВ");
        if ((row.weight ?? 0) > 0) {
          valText = `${bwStr} + ${fmtNum(row.weight)} ${row.unit} × ${row.reps}`;
        } else if (row.bwDisplay) {
          valText = `${row.bwDisplay} ${row.unit} × ${row.reps}`;
        } else {
          valText = `${bwStr} × ${row.reps}`;
        }
      } else {
        valText = (row.weight ?? 0) > 0
          ? `${fmtNum(row.weight)} ${row.unit} × ${row.reps}`
          : `${row.reps} ${isEn() ? "reps" : "повт."}`;
      }

      // Столбец Вес и повторы (фиксированный правый край для всех строк)
      ctx.fillStyle = pal.fg;
      ctx.font = font(800, 14);
      ctx.textAlign = "right";
      const valX = totalPrCount > 0 ? (pad + innerW - 40) : (pad + innerW);
      ctx.fillText(valText, valX, textY);
      ctx.textAlign = "left";

      // 4. Столбец подходов (отдельный фиксированный столбец, чтобы количество не прыгало туда-сюда)
      ctx.fillStyle = pal.mut;
      ctx.font = font(500, 12);
      ctx.textAlign = "right";
      const setsText = isEn()
        ? `${row.setsCount} ${row.setsCount === 1 ? "set" : "sets"}`
        : `${row.setsCount} ${plural(row.setsCount, "сет", "сета", "сетов")}`;
      const setsColRightX = valX - 146;
      ctx.fillText(setsText, setsColRightX, textY);
      ctx.textAlign = "left";

      // 5. Название упражнения (от pad + 32 до границы столбца подходов)
      ctx.fillStyle = pal.fg;
      ctx.font = font(800, 14);
      const maxNameW = setsColRightX - 60 - (pad + 32);
      ctx.fillText(fitText(ctx, row.name, maxNameW), pad + 32, textY);

      // Разделитель между строками упражнений
      if (idx < shownEx.length - 1) {
        ctx.strokeStyle = pal.rowLine;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(pad, ry + rowH - 1);
        ctx.lineTo(pad + innerW, ry + rowH - 1);
        ctx.stroke();
      }
    });
  }

  // 6. Подвал (аккуратный брендинг для формата Stories)
  if (isStories) {
    ctx.save();
    ctx.fillStyle = pal.mut;
    ctx.font = font(700, 11);
    ctx.textAlign = "center";
    const brandFooter = isEn() ? "WORKOUTS · PROGRESS TRACKER" : "ТРЕНИРОВКИ · ТВОЙ ПРОГРЕСС";
    ctx.fillText(brandFooter, W / 2, H - 36);
    ctx.restore();
  }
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

  const canvas = h("canvas", { class: "share-canvas" });

  const darkBtn = h("button", {
    type: "button",
    class: "btn small tag" + (cardTheme === "dark" ? " on" : ""),
    onclick: () => { cardTheme = "dark"; syncControls(); redraw(); }
  }, t("workout.shareThemeDark"));
  const lightBtn = h("button", {
    type: "button",
    class: "btn small tag" + (cardTheme === "light" ? " on" : ""),
    onclick: () => { cardTheme = "light"; syncControls(); redraw(); }
  }, t("workout.shareThemeLight"));

  const RATIOS = [
    { id: "9:16", labelKey: "workout.shareRatioStories" },
    { id: "4:5", labelKey: "workout.shareRatioPost" },
    { id: "1:1", labelKey: "workout.shareRatioSquare" },
    { id: "auto", labelKey: "workout.shareRatioAuto" }
  ];

  const ratioBtns = RATIOS.map(r => {
    const btn = h("button", {
      type: "button",
      class: "btn small tag" + (cardRatio === r.id ? " on" : ""),
      onclick: () => {
        cardRatio = r.id;
        try { localStorage.setItem("fitness.shareRatio", cardRatio); } catch {}
        syncControls();
        redraw();
      }
    }, t(r.labelKey));
    return { id: r.id, btn };
  });

  const syncControls = () => {
    darkBtn.classList.toggle("on", cardTheme === "dark");
    lightBtn.classList.toggle("on", cardTheme === "light");
    ratioBtns.forEach(({ id, btn }) => btn.classList.toggle("on", cardRatio === id));
  };

  const redraw = () => {
    renderShareCanvas(canvas, session, meta, cardTheme, cardRatio);
  };

  redraw();

  const fileName = () => {
    const d = new Date(session.startedAt).toISOString().slice(0, 10);
    const r = cardRatio.replace(":", "x");
    return `workout-${d}-${r}.png`;
  };

  const downloadPng = () => downloadImage(canvas, fileName());
  const sharePng = () => shareImage(canvas, fileName(), session.programName || t("app.name"));

  sheet(h("div", { class: "stack", style: "gap:12px" },
    h("div", { class: "share-controls" },
      h("div", { class: "share-controls-row" }, darkBtn, lightBtn),
      h("div", { class: "share-controls-row" }, ...ratioBtns.map(x => x.btn))
    ),
    h("div", { class: "share-canvas-wrap" }, canvas),
    h("div", { class: "row gap" },
      h("button", { class: "btn grow", type: "button", onclick: downloadPng }, icon("download", 18), t("workout.shareDownload")),
      h("button", { class: "btn primary grow", type: "button", onclick: sharePng }, icon("share", 18), t("workout.shareAction"))
    )
  ), { title: t("workout.shareTitle"), full: true });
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
      prItems.push({ name: e.exerciseName, text: parts.join(" · ") });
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
        onclick: () => openShareCard(session, { stats, li, cmp, hasPrevious, prItems, mapItems })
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
  const idx = session.entries.indexOf(curEntry);
  for (let j = idx + 1; j < session.entries.length; j++) {
    const next = session.entries[j];
    if (!next.skipped && next.sets.some(s => !s.done)) {
      return t("workout.nextEx", { name: next.exerciseName });
    }
  }
  return t("workout.allSetsDone");
}

/* ---------- Вид ---------- */
export function mount(root) {
  let mode = "home";
  let session = null;
  let clockTimer = null, entriesBox, clockEl, segBarEl, progTextEl, priorPrs = new Map();
  const view = h("div", { class: "stack" });
  root.append(view);

  const updateProgress = () => {
    if (!session || !segBarEl || !progTextEl) return;
    let total = 0, done = 0;
    const allSets = [];
    for (const e of session.entries || []) {
      for (const s of trackedSets(e)) {
        total++;
        if (s.done) done++;
        allSets.push(s);
      }
    }
    const pct = total > 0 ? Math.round((done / total) * 100) : 0;
    progTextEl.textContent = t("workout.progressSets", { done, total, pct });

    segBarEl.replaceChildren();
    let currentMarked = false;
    allSets.forEach(s => {
      const isDone = !!s.done;
      let cls = "workout-seg-item" + (isDone ? " filled" : "");
      if (!isDone && !currentMarked) {
        cls += " current";
        currentMarked = true;
      }
      segBarEl.append(h("span", { class: cls }));
    });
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
    const previewTitleEl = h("h3", { class: "group", style: "margin:0" });
    const previewCountEl = h("small", { class: "muted" });
    const previewBody = h("div", { class: "home-preview-body" });
    const previewBox = h("section", { class: "panel home-preview" },
      h("div", { class: "panel-head" }, previewTitleEl, previewCountEl),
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
      setTimeout(() => {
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
        const baseMeta = t("workout.progMeta", { exCount: prog.items.length, setsCount: totalSets });
        const lastRel = last ? fmtRelativeDate(last.startedAt) : "";
        selSubEl.textContent = baseMeta + (last ? t("workout.progMetaLast", { date: lastRel }) : t("workout.progMetaNever"));
        if (last) selSubEl.title = fmtDate(last.startedAt, true);
      } else {
        selTitleEl.textContent = t("workout.freeWorkout");
        selSubEl.textContent = t("workout.freeMetaSub");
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
          exChips.push(h("div", { class: "home-ex-chip", style: `--i:${idx}`, title: ex.name },
            h("span", { class: "home-ex-num" }, String(idx + 1)),
            h("span", { class: "grow home-ex-name", title: ex.name }, ex.name),
            h("small", { class: "muted home-ex-sets" }, `${setsCnt}×${it.targetReps || "8-10"}`)));
        });
      }

      previewTitleEl.textContent = prog ? t("workout.previewTitleProg") : t("workout.previewTitleFree");
      previewCountEl.textContent = prog ? t("workout.previewMuscleCount", { n: byMuscle.size }) : "";

      previewBody.append(
        renderBodyMap([...byMuscle.values()], { compact: true }),
        prog && exChips.length
          ? h("div", { class: "home-ex-list" }, ...exChips)
          : h("p", { class: "muted small home-free-note" }, t("workout.freePreviewNote"))
      );
    }

    const selectProg = id => {
      if (id === selectedId) return;
      selectedId = id;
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
    view.append(
      h("section", { class: "panel home-selector-card" },
        h("div", { class: "row gap", style: "justify-content:space-between" },
          h("span", { class: "stg-sec-title", style: "padding:0" }, t("workout.selectWorkout")),
          h("span", { class: "ex-group-badge" }, t("workout.programsCountBadge", { n: programs.length }))),
        ddWrap),
      heroBox,
      previewBox
    );
  }


  function open(s) {
    mode = "active"; session = s;
    if (!session.pausedAt) acquireLock();
    session.entries.forEach(e => (e._key = e._key || uid()));
    priorPrs = personalRecords(doneSessions().filter(x => x.id !== session.id && x.startedAt < session.startedAt));
    clear(view);
    view.classList.remove("enter", "home-stack");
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
    entriesBox = h("div", { class: "stack" });
    enableDragSort(entriesBox, keys => {
      session.entries = keys.map(k => session.entries.find(e => e._key === k)).filter(Boolean);
      reindex(); persistNow(); paintEntries();
    });

    const pauseBtn = h("button", { class: "btn small pause-btn", type: "button", onclick: togglePause });
    function syncPauseUI() {
      const isP = !!session.pausedAt;
      pausedBadge.hidden = !isP;
      clockEl.classList.toggle("is-paused", isP);
      pauseBtn.classList.toggle("is-paused", isP);
      pauseBtn.replaceChildren(icon(isP ? "play" : "pause", 14), isP ? t("workout.resumeBtn") : t("workout.pauseBtn"));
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

    view.append(
      h("div", { class: "active-top" },
        h("div", { class: "active-row1" },
          h("h2", { class: "section grow" }, session.programName),
          h("button", { class: "btn small text-btn cancel-workout-btn", type: "button", title: t("workout.deleteWorkoutTitle"), onclick: cancel }, t("common.cancel"))),
        h("div", { class: "active-row2" },
          h("div", { class: "active-meta" }, clockEl, pausedBadge, h("span", { class: "muted" }, "·"), progTextEl),
          h("div", { class: "row gap" },
            pauseBtn,
            h("button", { class: "btn small danger-ghost finish-btn-top", type: "button", onclick: requestFinish }, t("workout.finishShort")))),
        segBarEl),
      entriesBox,
      h("button", { class: "btn block", type: "button", onclick: () => pickExercise(ex => {
        session.entries.push({ ...buildEntry(ex, session.programId, session.entries.length), extra: true }); persistNow(); paintEntries();
      }, { multi: true }) }, t("workout.addExerciseBtn")),
      h("button", { class: "btn danger-ghost block finish-btn-bottom", type: "button", onclick: requestFinish }, t("workout.finishFull")));
    paintEntries();
    updateProgress();
  }

  const reindex = () => session.entries.forEach((e, i) => (e.order = i));

  function paintEntries() {
    clear(entriesBox);
    session.entries.forEach((entry, i) => {
      entry._key = entry._key || uid();
      entriesBox.append(entryCard(entry, {
        index: i, count: session.entries.length, key: entry._key, reorder: session.entries.length > 1,
        bodyweightKg: session.bodyweightKg,
        prBaseline: priorPrs.get(entry.exerciseId) || null,
        onChange: () => { persist(); updateProgress(); },
        rerender: () => { paintEntries(); updateProgress(); },
        onSetDone: (e, set, pr) => {
          if (session.pausedAt) {
            session.pausedTotalMs = (Number(session.pausedTotalMs) || 0) + Math.max(0, Date.now() - session.pausedAt);
            session.pausedAt = null;
            acquireLock();
            const pBadge = view.querySelector(".paused-badge");
            if (pBadge) pBadge.hidden = true;
            const pBtn = view.querySelector(".pause-btn");
            if (pBtn) {
              pBtn.classList.remove("is-paused");
              pBtn.replaceChildren(icon("pause", 14), t("workout.pauseBtn"));
            }
            if (clockEl) clockEl.classList.remove("is-paused");
          }
          updateProgress();
          if (pr) toast(t("workout.newPrToast", { name: e.exerciseName }));
          if (!set.isWarmup && state.settings.autoStartRest !== false) startRest(e.restSec ?? state.settings.restSec, buildNextLabel(session, e));
          setTimeout(() => {
            const nextPending = entriesBox.querySelector(".set:not(.done)");
            if (nextPending) {
              nextPending.classList.add("set-next-highlight");
              nextPending.scrollIntoView({ behavior: "smooth", block: "nearest" });
              setTimeout(() => nextPending.classList.remove("set-next-highlight"), 1200);
            }
          }, 100);
        },
        onMove: d => { const j = i + d; if (j < 0 || j >= session.entries.length) return; [session.entries[i], session.entries[j]] = [session.entries[j], session.entries[i]]; reindex(); persistNow(); paintEntries(); },
        onSwap: () => pickExercise(ex => {
          const workCount = Math.max(1, (entry.sets || []).filter(s => !s.isWarmup).length);
          const replaced = buildEntry(ex, session.programId, i, { sets: workCount, targetReps: entry.targetReps });
          session.entries[i] = replaced;
          reindex(); persistNow(); paintEntries();
          toast(t("workout.swappedToast", { name: ex.name }));
        }, {
          exclude: [entry.exerciseId],
          inSessionIds: session.entries.map(x => x.exerciseId),
          preferMuscle: getExercise(entry.exerciseId)?.muscleGroup || "",
          title: t("workout.swapTitle")
        }),
        onSkip: () => { entry.skipped = true; persistNow(); paintEntries(); },
        onRemove: entry.extra ? () => { session.entries.splice(i, 1); reindex(); persistNow(); paintEntries(); } : null
      }));
    });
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
    update() { if (mode === "home") home(); }, // во время тренировки не перерисовываем (не сбиваем ввод)
    destroy(opts = {}) {
      clearInterval(clockTimer); releaseLock();
      if (mode === "active") {
        persistNow();
      }
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", persistNow);
    }
  };
}
