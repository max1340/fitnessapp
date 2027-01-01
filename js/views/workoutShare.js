// Макет в логических пикселях. Размер PNG не зависит от ширины экрана и DPR.
import { getExercise, state, unitLabel, userUnit } from "../store.js";
import { fromKg, isCounted, formatNum } from "../metrics.js";
import { fmtDate, fmtNum } from "../ui.js";
import { BUILTIN_EXERCISES, isEn, localizeExerciseName, localizeProgramName, plural, t, tMuscle } from "../i18n.js";
import { LEG_ZONES, mapMuscleToZones, ZONES } from "../bodyMap.js";
import { watchOf } from "../watchData.js";

const WIDTH = 440;
const PNG_WIDTH = 1080;
const HEIGHTS = { "9:16": 1920, "4:5": 1350, "1:1": 1080 };
const COL = { name: 23, sets: 265, weight: 342, unit: 346, times: 378, reps: 405 };
const font = (size, weight) => `${weight} ${size}px "Golos Text", system-ui, -apple-system, "Segoe UI", sans-serif`;
const tr = (ru, en) => isEn() ? en : ru;

function workoutRows(session, records) {
  const groups = new Map();
  const bodyKg = session.bodyweightKg ?? state.settings.bodyweightKg ?? state.bodyweightLog?.at(-1)?.weight;
  for (const entry of session.entries || []) {
    const sets = (entry.sets || []).filter(isCounted);
    if (!sets.length) continue;
    const best = sets.reduce((a, b) => (b.weight || 0) > (a.weight || 0) ||
      ((b.weight || 0) === (a.weight || 0) && b.reps > a.reps) ? b : a);
    const ex = getExercise(entry.exerciseId);
    const muscle = tMuscle(ex?.muscleGroup || entry.muscleGroup || BUILTIN_EXERCISES[entry.exerciseId]?.muscleRu) || t("common.other");
    const key = muscle.toLowerCase();
    if (!groups.has(key)) groups.set(key, { muscle, rows: [] });
    const name = localizeExerciseName(entry.exerciseId, ex?.name || entry.exerciseName) || tr("Упражнение", "Exercise");
    const bw = entry.isBodyweight || ex?.isBodyweight;
    const own = bodyKg > 0 ? formatNum(fromKg(bodyKg, entry.unit), 1) : tr("СВ", "BW");
    const added = best.weight > 0 ? fmtNum(best.weight) : "";
    groups.get(key).rows.push({
      name, sets: sets.length, reps: best.reps,
      weight: bw ? own + (added ? "+" + added : "") : added,
      unit: added || (bw && bodyKg > 0) ? unitLabel(entry.unit) : "",
      record: records.some(p => p.exerciseId ? p.exerciseId === entry.exerciseId : p.name === entry.exerciseName)
    });
  }
  return [...groups.values()];
}

// Длинное слово тоже переносится. У обычных названий сохраняем границы слов.
function linesFor(ctx, name, width) {
  const lines = [];
  let line = "";
  for (const word of name.trim().split(/\s+/)) {
    if (line && ctx.measureText(line + " " + word).width > width) {
      lines.push(line);
      line = "";
    }
    if (line) line += " ";
    for (const ch of word) {
      if (ctx.measureText(line + ch).width > width) {
        lines.push(line);
        line = "";
      }
      line += ch;
    }
  }
  if (line) lines.push(line);
  return lines;
}

function measureGroups(ctx, groups, layout) {
  const blocks = [];
  const header = layout.square ? 25 : 30;
  const after = layout.square ? 4 : 6;
  ctx.font = font(layout.size, 500);
  for (const group of groups) {
    let block;
    for (const row of group.rows) {
      const lines = linesFor(ctx, row.name, row.record ? 194 : 216);
      // Даже одно произвольно длинное пользовательское название не должно вытеснять цифры.
      const maxLines = Math.floor((layout.space - header - after - 24) / 17) + 1;
      if (lines.length > maxLines) {
        lines.length = maxLines;
        lines[maxLines - 1] = lines.at(-1).slice(0, -2) + "…";
      }
      const height = (layout.square ? 22 : 24) + (lines.length - 1) * 17;
      // Только группа, которая сама больше одной страницы, делится по упражнениям.
      if (!block || block.height + height > layout.space) {
        block = { muscle: group.muscle, rows: [], header, after, height: header + after };
        blocks.push(block);
      }
      block.rows.push({ ...row, lines, height });
      block.height += height;
    }
  }
  return blocks;
}

// Сначала минимизируем число картинок, затем выравниваем заполнение страниц.
function paginate(blocks, space) {
  const n = blocks.length;
  const plan = Array(n + 1);
  plan[n] = { count: 0, cost: 0 };
  for (let i = n - 1; i >= 0; i--) {
    let used = 0;
    for (let j = i; j < n; j++) {
      used += blocks[j].height;
      if (used > space && j > i) break;
      const tail = plan[j + 1];
      const count = 1 + tail.count;
      const cost = (space - used) ** 2 + tail.cost;
      if (!plan[i] || count < plan[i].count || (count === plan[i].count && cost < plan[i].cost)) {
        plan[i] = { count, cost, end: j + 1 };
      }
    }
  }
  const pages = [];
  for (let i = 0; i < n; i = plan[i].end) pages.push(blocks.slice(i, plan[i].end));
  return pages;
}

function muscleIcon(ctx, muscle, x, y, colors, height) {
  const ids = mapMuscleToZones(muscle);
  const legs = ids.some(id => LEG_ZONES.includes(id));
  const side = ZONES.find(z => z.id === ids[0])?.side || "front";
  ctx.save();
  ctx.translate(x, y);
  const scale = legs ? Math.min(.22, height / 114) : Math.min(.31, height / 90);
  ctx.scale(scale, scale);
  ctx.translate(0, legs ? -168 : -80);
  for (const zone of ZONES) {
    if (zone.side !== side || LEG_ZONES.includes(zone.id) !== legs) continue;
    ctx.fillStyle = ids.includes(zone.id) ? colors.fg : colors.dim;
    for (const path of zone.paths) ctx.fill(new Path2D(path));
  }
  ctx.restore();
}

function drawPage(blocks, layout, info, part, first) {
  const { square, story, size, top, head, statsH, columnsH, space, pixels } = layout;
  const { colors, count, pages, title, author, date, volume, minutes, sets, kcal } = info;
  const { bg, fg, mut, line, tile } = colors;
  const canvas = document.createElement("canvas");
  canvas.className = "share-canvas";
  canvas.width = PNG_WIDTH;
  canvas.height = pixels;
  const ctx = canvas.getContext("2d");
  ctx.scale(PNG_WIDTH / WIDTH, PNG_WIDTH / WIDTH);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, WIDTH, pixels * WIDTH / PNG_WIDTH);
  ctx.lineJoin = ctx.lineCap = "round";
  const text = (value, x, y, px, weight, color = fg, align = "left", width = WIDTH) => {
    ctx.font = font(px, weight);
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.fillText(value, x, y, width);
  };
  const rect = (x, y, w, h, r, color) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(x, y, w, h, r);
    else ctx.rect(x, y, w, h);
    ctx.fill();
  };
  const stroke = (path, x, y, color, thickness) => {
    ctx.save();
    ctx.translate(x, y);
    ctx.strokeStyle = color;
    ctx.lineWidth = thickness;
    ctx.stroke(new Path2D(path));
    ctx.restore();
  };
  const metaY = top + (layout.compact ? 25 : square ? 21 : story ? 30 : 25);
  rect(22, metaY - 13, 26, 26, 8, fg);
  stroke("M-6 -4v8M-9 -2v4M6 -4v8M9 -2v4M-6 0H6", 35, metaY, bg, 2);
  if (layout.compact) {
    text(title, 58, metaY + 8, 23, 700, fg, "left", 215);
    if (author) text(author, 418, metaY - 2, 12, 600, fg, "right", 134);
    text(date, 418, metaY + (author ? 12 : 4), 12, 500, mut, "right", 134);
  } else {
    if ("letterSpacing" in ctx) ctx.letterSpacing = "1.2px";
    text(t("app.splashTitle").toUpperCase(), 57, metaY + 4, 11.5, 800);
    if ("letterSpacing" in ctx) ctx.letterSpacing = "0px";
    text([author, date].filter(Boolean).join(" · "), 418, metaY + 4, 13, 500, mut, "right", 238);
    const titleY = top + head - (square ? 11 : story ? 22 : 16);
    const partLabel = tr(`Часть ${part} из ${pages}`, `Part ${part} of ${pages}`);
    text(title, 20, titleY, square ? 28 : story ? 37 : 33, 700, fg, "left", pages > 1 ? 283 : 396);
    if (pages > 1) text(partLabel, 418, titleY - 2, 14, 500, mut, "right", 105);
  }

  let y = top + head;
  rect(20, y, 400, statsH, square ? 13 : 17, tile);
  const setsLabel = tr("Сеты", "Sets");
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;
  const time = minutes ? (hours ? hours + tr(" ч", " h") : "") +
    (mins ? (hours ? " " : "") + mins + tr(" мин", " min") : "") : "—";
  const metrics = kcal ? [
    [36, t("workout.sumVolume"), volume, 103],
    [168, t("workout.sumTime"), time, 90],
    [287, setsLabel, String(sets), 32],
    [342, t("workout.sumKcal"), `${kcal} ${t("watch.kcal")}`, 70]
  ] : [
    [36, t("workout.sumVolume"), volume, 123],
    [188, t("workout.sumTime"), time, 123],
    [337, setsLabel, String(sets), 70]
  ];
  for (const [x, label, value, maxW] of metrics) {
    text(label, x, y + statsH / 2 - (square ? 3 : 6), square ? 12 : 13, 500, mut);
    const tokens = value.split(/(\d[\d\u00a0\u202f]*|—)/).filter(Boolean);
    const sizes = tokens.map(token => /\d|—/.test(token) ? (square ? 20 : 23) : 14);
    const widths = tokens.map((token, i) => {
      ctx.font = font(sizes[i], sizes[i] === 14 ? 500 : 700);
      return ctx.measureText(token).width;
    });
    const factor = Math.min(1, maxW / widths.reduce((a, b) => a + b, 0));
    let left = x;
    tokens.forEach((token, i) => {
      text(token, left, y + statsH / 2 + (square ? 17 : 20), sizes[i] * factor, sizes[i] === 14 ? 500 : 700);
      left += widths[i] * factor;
    });
    if (x !== 36) rect(x - (kcal ? 14 : 19), y + statsH * .24, 1, statsH * .52, 0, line);
  }
  y += statsH;
  const n = blocks.reduce((sum, b) => sum + b.rows.length, 0);
  const headerY = y + columnsH * .59 + 4;
  const range = pages === 1
    ? count + " " + tr(plural(count, "упражнение", "упражнения", "упражнений"), count === 1 ? "exercise" : "exercises")
    : tr(`Упражнения ${first}–${first + n - 1} из ${count}`, `Exercises ${first}–${first + n - 1} of ${count}`);
  text(range, COL.name, headerY, square ? 13 : 14, 600, mut, "left", 214);
  text(setsLabel, COL.sets, headerY, 13, 500, mut, "center");
  text(tr("Лучший сет", "Best set"), 364, headerY, 13, 500, mut, "center");
  y += columnsH;
  const used = blocks.reduce((sum, b) => sum + b.height, 0);
  const extra = Math.min(story ? 23 : 17, (space - used) / (n + blocks.length));
  const description = [title, kcal ? `${kcal} ${t("watch.kcal")}` : "", range].filter(Boolean);
  for (const block of blocks) {
    description.push(block.muscle);
    rect(22, y, 396, 1, 0, line);
    const cy = y + (block.header + extra) * .54;
    muscleIcon(ctx, block.muscle, 37, cy, colors, block.header + extra - 6);
    text(block.muscle, 61, cy + 5, square ? 16 : 17.5, 700, fg, "left", 355);
    y += block.header + extra;
    for (const row of block.rows) {
      const baseline = y + (row.height + extra) / 2 + size * .33;
      row.lines.forEach((label, i) => {
        const by = baseline + 17 * (i - (row.lines.length - 1) / 2);
        text(label, COL.name, by, size, 500);
        if (row.record && !i) stroke("M-4-6H4V-2A4 4 0 0 1-4-2ZM-4-4H-8Q-8 1-4 1M4-4H8Q8 1 4 1M0 2V6M-3 7H3",
          COL.name + ctx.measureText(label).width + 13, by - 5, mut, 1.5);
      });
      text(row.sets, COL.sets, baseline, size, 500, mut, "center", 28);
      if (row.weight) {
        text(row.weight, COL.weight, baseline, size, 700, fg, "right", 59);
        text(row.unit, COL.unit, baseline, size - 1, 500, mut, "left", 20);
        text("×", COL.times, baseline, size, 500, mut, "center");
      }
      text(row.reps, COL.reps, baseline, size, 700, fg, "center", 32);
      description.push(`${row.name}, ${setsLabel} ${row.sets}, ${row.weight ? row.weight + " " + row.unit + " × " : ""}${row.reps}`);
      y += row.height + extra;
    }
    y += block.after;
  }
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", description.join(". "));
  return canvas;
}

export function renderShareCards(session, { stats, prItems = [] }, theme, ratio) {
  const groups = workoutRows(session, prItems);
  if (!groups.length) return [];
  const story = ratio === "9:16", square = ratio === "1:1";
  const top = story ? 48 : 0, bottom = story ? 61 : square ? 13 : 18;
  const head = story ? 109 : square ? 73 : 88;
  const statsH = square ? 51 : story ? 74 : 62;
  const columnsH = story ? 44 : square ? 32 : 38;
  const fixed = top + head + statsH + columnsH + bottom;
  // Ограничиваем площадь длинного PNG на телефонах, при необходимости продолжаем на следующем.
  const pixels = HEIGHTS[ratio] || 12000;
  const space = pixels * WIDTH / PNG_WIDTH - fixed;
  const layout = { square, story, top, head, statsH, columnsH, space, pixels, size: square ? 14 : story ? 15.4 : 14.8 };
  const blocks = measureGroups(document.createElement("canvas").getContext("2d"), groups, layout);
  // Если мешают лишь несколько строк, совмещаем шапку и название на одном квадрате.
  const used = blocks.reduce((sum, block) => sum + block.height, 0);
  if (square && used > space && used <= space + head - 50) {
    layout.compact = true;
    layout.head = 50;
    layout.space += head - layout.head;
  }
  const pages = paginate(blocks, layout.space);
  const rows = groups.flatMap(g => g.rows);
  const unit = userUnit();
  const volume = Math.round(fromKg(stats.volume, unit)).toLocaleString(isEn() ? "en-US" : "ru-RU");
  const info = {
    colors: theme === "light"
      ? { bg: "#FFFFFF", fg: "#0A0A0B", mut: "#5C5C61", line: "#E2E2E6", tile: "#F2F2F5", dim: "#C7C7CC" }
      : { bg: "#111113", fg: "#F4F4F6", mut: "#A1A1A6", line: "#2A2A2E", tile: "#202023", dim: "#535357" },
    count: rows.length, pages: pages.length, author: state.user?.displayName, date: fmtDate(session.startedAt),
    title: localizeProgramName(session.programName, session.programId) || t("workout.freeWorkout"),
    volume: volume + " " + unitLabel(unit), sets: rows.reduce((sum, r) => sum + r.sets, 0), kcal: watchOf(session).kcal,
    minutes: Math.round(session.durationMin || Math.max(0, (session.finishedAt - session.startedAt) / 60000)) || 0
  };
  let first = 1;
  return pages.map((page, i) => {
    if (ratio === "auto") {
      layout.space = Math.min(space, page.reduce((sum, b) => sum + b.height + 8 * (b.rows.length + 1), 0));
      layout.pixels = Math.ceil((fixed + layout.space) * PNG_WIDTH / WIDTH);
    }
    const canvas = drawPage(page, layout, info, i + 1, first);
    first += page.reduce((sum, b) => sum + b.rows.length, 0);
    return canvas;
  });
}
