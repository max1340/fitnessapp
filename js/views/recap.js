// «Итоги года»: полноэкранные истории, карточка входа и картинка для шаринга.
import * as ui from "../ui.js";
import { state } from "../store.js";
import { MONTHS } from "../i18n.js";
import { fromKg } from "../metrics.js";
import { renderBodyMap } from "../bodyMap.js";
import { computeRecap, availableRecapYears, recapSeason, workoutCount, MIN_WORKOUTS } from "../recap.js";
import { recapStrings, fmtInt } from "../recapStrings.js";
import { shareImage, downloadImage } from "./workout.js";

export { availableRecapYears };

const { h, icon, haptic } = ui;
const NS = "http://www.w3.org/2000/svg";
const s = (tag, attrs = {}, ...children) => {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  el.append(...children);
  return el;
};

/* ---------- Карточка входа ---------- */
/** Карточка «Итоги года» или null, если за год меньше трёх тренировок. */
export function recapCard(year, { onDismiss } = {}) {
  const total = workoutCount(state, year);
  if (total < MIN_WORKOUTS) return null;
  const L = recapStrings();
  const card = h("div", { class: "rc-card" },
    h("button", { class: "rc-card-open", type: "button", onclick: () => openRecap(year) },
      h("span", { class: "rc-card-year", "aria-hidden": "true" }, String(year)),
      h("span", { class: "rc-card-text" },
        h("strong", {}, L.cardTitle(year)),
        h("small", {}, L.cardSub(total)))),
    onDismiss ? h("button", {
      class: "rc-card-dismiss", type: "button", "aria-label": L.dismiss, title: L.dismiss,
      onclick: () => { card.remove(); onDismiss(); }
    }, icon("x", 18)) : null);
  return card;
}

/** Карточка для главного экрана: только в сезон и пока её не скрыли. */
export function homeRecapCard(now = new Date()) {
  const year = recapSeason(now);
  if (year === null || !state.user?.uid) return null;
  const key = `fitness.recap.dismissed.${state.user.uid}.${year}`;
  try { if (localStorage.getItem(key)) return null; } catch { /* хранилище недоступно */ }
  return recapCard(year, { onDismiss: () => { try { localStorage.setItem(key, "1"); } catch { /* ignore */ } } });
}

/* ---------- Экраны ---------- */
const dec = (v, L, digits = 1) => new Intl.NumberFormat(L.lang === "en" ? "en-US" : "ru-RU", { maximumFractionDigits: digits }).format(v);
const monthName = (m, L) => new Intl.DateTimeFormat(L.lang, { month: "long" }).format(new Date(2026, m, 1));
const dayMonth = (t, L) => new Intl.DateTimeFormat(L.lang, { day: "numeric", month: "short" }).format(t);

/** Огромное число: кегль подбирается по числу знаков, чтобы четырёхзначные помещались. */
const big = (value, word) => h("div", { class: "rc-big" },
  h("strong", { style: `--n:${Math.max(2, String(value).length)}` }, String(value)),
  word ? h("span", {}, word) : null);
const title = text => h("h2", { class: "rc-title" }, text);
const note = text => h("p", { class: "rc-note" }, text);
const name = text => h("p", { class: "rc-name" }, text);
const fig = (cls, ...children) => h("div", { class: "rc-fig " + cls, "aria-hidden": "true" }, ...children);

function monthsScreen(r, L) {
  const max = Math.max(...r.months);
  const best = monthName(r.bestMonth, L);
  return {
    id: "months",
    text: [L.yearTitle(r.year), `${r.total} ${L.workoutsWord(r.total)}`, L.bestMonth(best, max),
      r.months.map((n, m) => `${monthName(m, L)}: ${n}`).join(", ")],
    nodes: () => [
      title(L.yearTitle(r.year)),
      big(fmtInt(r.total), L.workoutsWord(r.total)),
      fig("rc-months", ...r.months.map((n, m) => h("div", { class: "rc-month" + (m === r.bestMonth ? " best" : "") },
        h("span", { class: "rc-month-plot" },
          m === r.bestMonth ? h("b", {}, String(n)) : null,
          h("i", { style: `--v:${n / max}; --i:${m}` })),
        h("small", {}, MONTHS[L.lang][m])))),
      note(L.bestMonth(best, max))
    ]
  };
}

function timeScreen(r, L) {
  const minutes = r.time.totalMin;
  const inHours = minutes >= 120;
  const value = inHours ? Math.round(minutes / 60) : minutes;
  const word = inHours ? L.hoursWord(value) : L.minutesWord(value);
  const unit = [5, 10, 15, 30, 60, 120, 300, 600].find(u => minutes / u <= 120) || 1200;
  const ticks = Math.max(1, Math.round(minutes / unit));
  return {
    id: "time",
    text: [L.timeTitle, `${value} ${word}`, L.avgTime(r.time.avgMin)],
    nodes: () => [
      title(L.timeTitle),
      fig("rc-dial",
        s("svg", { viewBox: "0 0 300 300" }, ...Array.from({ length: ticks }, (_, i) =>
          s("line", { x1: 150, y1: 6, x2: 150, y2: 34, transform: `rotate(${(i * 360) / ticks} 150 150)`, style: `--i:${i / ticks}` }))),
        h("div", { class: "rc-dial-center" }, big(fmtInt(value), word))),
      note(L.avgTime(r.time.avgMin)),
      h("p", { class: "rc-hint", "aria-hidden": "true" }, L.tick(unit))
    ]
  };
}

function caloriesScreen(r, L) {
  const { kcal, mean, sessions } = r.calories;
  return {
    id: "calories",
    text: [L.caloriesTitle, `${fmtInt(kcal)} ${L.kcalWord}`, L.avgCalories(mean), L.caloriesFrom(sessions, r.total)],
    nodes: () => [title(L.caloriesTitle), big(fmtInt(kcal), L.kcalWord), h("p", { class: "rc-lead" }, L.avgCalories(mean)), note(L.caloriesFrom(sessions, r.total))]
  };
}

function weightScreen(r, L) {
  const { kg, comparison } = r.tonnage;
  const tons = kg >= 1000;
  const value = tons ? Number((kg / 1000).toFixed(kg < 100000 ? 1 : 0)) : Math.round(kg);
  const word = tons ? L.tonsWord(value) : L.kgWord;
  const phrase = comparison ? L.compare(comparison.count, L.refName(comparison.id, comparison.count)) : null;
  return {
    id: "weight",
    text: [L.weightTitle, `${dec(value, L)} ${word}`, phrase],
    nodes: () => [
      title(L.weightTitle),
      big(dec(value, L), word),
      phrase ? h("p", { class: "rc-lead" }, phrase) : null,
      comparison && comparison.count > 1 && comparison.count <= 60 ? fig("rc-blocks", ...Array.from({ length: comparison.count }, (_, i) => h("i", { style: `--i:${i}` }))) : null,
      comparison && comparison.count > 1 && comparison.count <= 60 ? h("p", { class: "rc-hint", "aria-hidden": "true" }, L.oneBlock(L.refName(comparison.id, 1))) : null
    ]
  };
}

function mainScreen(r, L) {
  const { name: exercise, count, total } = r.main;
  const length = 2 * Math.PI * 128;
  return {
    id: "main",
    text: [L.mainTitle, L.mainNote(exercise, count, total)],
    nodes: () => [
      title(L.mainTitle),
      name(exercise),
      fig("rc-ring",
        s("svg", { viewBox: "0 0 300 300" },
          s("circle", { class: "rc-ring-track", cx: 150, cy: 150, r: 128 }),
          s("circle", { class: "rc-ring-value", cx: 150, cy: 150, r: 128, "stroke-dasharray": `${(length * count) / total} ${length}`, transform: "rotate(-90 150 150)" })),
        h("div", { class: "rc-dial-center" }, big(fmtInt(count), L.outOf(count, total))))
    ]
  };
}

function lineChart(points) {
  const W = 320, H = 170, pad = 8;
  const t0 = points[0].t, dt = points.at(-1).t - t0 || 1;
  const values = points.map(p => p.kg), lo = Math.min(...values), dv = Math.max(...values) - lo || 1;
  const xy = points.map(p => [pad + ((p.t - t0) / dt) * (W - 2 * pad), H - pad - ((p.kg - lo) / dv) * (H - 2 * pad)]);
  const ends = [xy[0], xy.at(-1)];
  return s("svg", { viewBox: `0 0 ${W} ${H}` },
    s("line", { class: "rc-base", x1: 0, x2: W, y1: H - 1, y2: H - 1 }),
    s("polyline", { class: "rc-line", points: xy.map(p => p.map(v => v.toFixed(1)).join(",")).join(" "), pathLength: 1 }),
    ...ends.map(([x, y]) => s("circle", { class: "rc-dot", cx: x, cy: y, r: 5.5 })));
}

function growthScreen(r, L) {
  const g = r.growth;
  const u = g.unit === "lb" ? "lb" : L.kgWord;
  const conv = kg => dec(fromKg(kg, g.unit), L, 0);
  const gain = `+${dec(fromKg(g.toKg - g.fromKg, g.unit), L)}`;
  const end = (value, t) => h("div", {}, h("strong", {}, `${value} ${u}`), h("small", {}, dayMonth(t, L)));
  return {
    id: "growth",
    text: [L.growthTitle, g.name, `${gain} ${u}`, `${L.growthSub}: ${conv(g.fromKg)} → ${conv(g.toKg)} ${u}`],
    nodes: () => [
      title(L.growthTitle),
      name(g.name),
      big(gain, u),
      fig("rc-chart", lineChart(g.points)),
      h("div", { class: "rc-ends", "aria-hidden": "true" }, end(conv(g.fromKg), g.points[0].t), end(conv(g.toKg), g.points.at(-1).t)),
      h("p", { class: "rc-hint" }, L.growthSub)
    ]
  };
}

function recordScreen(r, L) {
  const x = r.record;
  const u = x.unit === "lb" ? "lb" : L.kgWord;
  const weight = dec(fromKg(x.weightKg, x.unit), L);
  return {
    id: "record",
    text: [L.recordTitle, x.name, L.recordSet(weight, u, x.reps), dayMonth(x.t, L)],
    nodes: () => [title(L.recordTitle), name(x.name), big(weight, u), h("p", { class: "rc-lead" }, L.recordSet(weight, u, x.reps)), note(dayMonth(x.t, L))]
  };
}

function musclesScreen(r, L) {
  const groups = r.muscles.groups.slice(0, 4);
  const top = groups[0];
  return {
    id: "muscles",
    text: [L.musclesTitle, top.muscle, groups.map(g => `${g.muscle}: ${L.sets(g.sets)}`).join(", ")],
    nodes: () => {
      const map = renderBodyMap(r.muscles.groups, { compact: true, hideCaption: true });
      map.querySelectorAll("[tabindex]").forEach(z => { z.removeAttribute("tabindex"); z.removeAttribute("role"); });
      // Карта не рисует свои группы пользователя — тогда остаётся только список.
      const drawn = map.querySelector(".bm-zone.active");
      return [
        title(L.musclesTitle),
        name(top.muscle),
        note(`${fmtInt(top.sets)} ${L.setsWord(top.sets)}`),
        drawn ? fig("rc-map", map) : null,
        h("ul", { class: "rc-rank", "aria-hidden": "true" }, ...groups.map(g => h("li", {},
          h("span", {}, g.muscle), h("b", {}, fmtInt(g.sets)), h("i", { style: `--v:${g.sets / top.sets}` }))))
      ];
    }
  };
}

function clockScreen(r, L) {
  const { weekday, hour, heat } = r.clock;
  const max = Math.max(...heat.flat());
  return {
    id: "clock",
    text: [L.clockTitle, L.weekdays[weekday], L.clockSub(hour),
      heat.map((row, d) => row.some(Boolean) ? `${L.weekdays[d]}: ${row.map((n, p) => n ? `${L.parts[p]} ${n}` : "").filter(Boolean).join(", ")}` : "").filter(Boolean).join("; ")],
    nodes: () => [
      title(L.clockTitle),
      h("p", { class: "rc-name" }, L.weekdays[weekday]),
      note(L.clockSub(hour)),
      fig("rc-heat",
        h("span"), ...L.parts.map(p => h("small", {}, p)),
        ...heat.flatMap((row, d) => [h("small", {}, L.weekdaysShort[d]),
          ...row.map(n => h("i", { class: n ? "" : "none", style: `--v:${n / max}` }))])),
      h("p", { class: "rc-hint", "aria-hidden": "true" }, L.heatNote)
    ]
  };
}

function streakScreen(r, L) {
  const { length, weeks } = r.streak;
  return {
    id: "streak",
    text: [L.streakTitle, `${length} ${L.weeksWord(length)}`, L.streakSub],
    nodes: () => [
      title(L.streakTitle),
      big(length, L.weeksWord(length)),
      fig("rc-weeks", ...weeks.map((w, i) => h("i", { class: w.inStreak ? "streak" : w.active ? "active" : "", style: `--i:${i}` }))),
      h("p", { class: "rc-legend", "aria-hidden": "true" },
        h("span", {}, h("i", { class: "streak" }), L.streakLegend[0]), h("span", {}, h("i", { class: "active" }), L.streakLegend[1])),
      note(L.streakSub)
    ]
  };
}

/* ---------- Картинка 9:16 ---------- */
function figures(r, L) {
  const out = [[fmtInt(r.total), L.figures.workouts(r.total)]];
  if (r.time && r.time.totalMin >= 60) { const v = Math.round(r.time.totalMin / 60); out.push([fmtInt(v), L.figures.hours(v)]); }
  if (r.tonnage && r.tonnage.kg >= 1000) out.push([dec(r.tonnage.kg / 1000, L, r.tonnage.kg < 100000 ? 1 : 0), L.figures.tons]);
  if (r.streak) out.push([String(r.streak.length), L.figures.streak(r.streak.length)]);
  return out;
}

/** Перенос по словам; слишком длинное слово режется по буквам, лишние строки — многоточие. */
export function wrapText(ctx, text, maxWidth, maxLines) {
  const lines = [""];
  for (const word of String(text).split(/\s+/).filter(Boolean)) {
    const line = lines.at(-1), joined = line ? line + " " + word : word;
    if (ctx.measureText(joined).width <= maxWidth) { lines[lines.length - 1] = joined; continue; }
    if (line) lines.push("");
    for (const ch of word) {
      if (lines.at(-1) && ctx.measureText(lines.at(-1) + ch).width > maxWidth) lines.push("");
      lines[lines.length - 1] += ch;
    }
  }
  if (lines.length <= maxLines) return lines;
  const cut = lines.slice(0, maxLines);
  let last = cut[maxLines - 1];
  while (last && ctx.measureText(last + "…").width > maxWidth) last = last.slice(0, -1);
  cut[maxLines - 1] = last + "…";
  return cut;
}

/** На картинке нет ни почты, ни имени, ни веса тела. */
function drawCard(canvas, r, L) {
  const W = 1080, H = 1920, P = 80;
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const display = size => `800 ${size}px "Unbounded", "Golos Text", system-ui, sans-serif`;
  const text = (size, weight = 500) => `${weight} ${size}px "Golos Text", system-ui, sans-serif`;
  const fit = (value, size, max) => {
    ctx.font = display(size);
    while (size > 24 && ctx.measureText(value).width > max) ctx.font = display(size -= 4);
    return size;
  };
  const [reasonOf, titleName] = [L.titles[r.title.id][1], L.titles[r.title.id][0]];

  ctx.fillStyle = "#0b0b0c"; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = "#c62828"; ctx.fillRect(0, 0, W, 900);
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = "#ffffff";
  ctx.font = text(40, 700);
  ctx.fillText(L.dialog(r.year), P, 170);

  fit(String(r.year), 250, W - 2 * P);
  ctx.fillText(String(r.year), P - 8, 440);

  const words = titleName.split(" ");
  const size = Math.min(...words.map(w => fit(w, 100, W - 2 * P)));
  ctx.font = display(size);
  const lines = wrapText(ctx, titleName, W - 2 * P, 3);
  let y = 780 - (lines.length - 1) * size * 1.18;
  for (const line of lines) { ctx.fillText(line, P, y); y += size * 1.18; }
  ctx.font = text(38);
  wrapText(ctx, reasonOf(r.title.value), W - 2 * P, 2).forEach((line, i) => ctx.fillText(line, P, 848 + i * 46));

  const list = figures(r, L);
  list.forEach(([value, label], i) => {
    const x = P + (i % 2) * 480, top = 1080 + Math.floor(i / 2) * 230;
    ctx.fillStyle = "#f4f4f5"; fit(value, 104, 430); ctx.fillText(value, x, top);
    ctx.fillStyle = "#a1a1a6"; ctx.font = text(36); ctx.fillText(label, x, top + 60);
  });

  if (r.main) {
    ctx.fillStyle = "#a1a1a6"; ctx.font = text(36); ctx.fillText(L.figures.main, P, 1560);
    ctx.fillStyle = "#f4f4f5"; ctx.font = text(56, 800);
    wrapText(ctx, r.main.name, W - 2 * P, 2).forEach((line, i) => ctx.fillText(line, P, 1636 + i * 68));
  }
  ctx.fillStyle = "#e53935"; ctx.fillRect(P, 1800, 96, 10);
  ctx.fillStyle = "#a1a1a6"; ctx.font = text(32, 700); ctx.fillText(L.brand, P + 124, 1815);
}

function shareScreen(r, L) {
  const [label, reason] = L.titles[r.title.id];
  return {
    id: "share",
    text: [L.shareTitle, label, reason(r.title.value), figures(r, L).map(f => f.join(" ")).join(", "), r.main ? `${L.figures.main}: ${r.main.name}` : null],
    nodes: () => {
      const canvas = h("canvas", { class: "rc-canvas", role: "img", "aria-label": `${label}. ${reason(r.title.value)}` });
      const draw = () => drawCard(canvas, r, L);
      draw();
      document.fonts?.load('800 100px "Unbounded"', label).then(draw, () => {});
      const file = `recap-${r.year}.jpg`;
      return [
        title(label),
        note(reason(r.title.value)),
        canvas,
        h("div", { class: "rc-actions" },
          h("button", { class: "rc-btn solid", type: "button", onclick: () => shareImage(canvas, file, L.dialog(r.year)) }, icon("share", 18), L.share),
          h("button", { class: "rc-btn", type: "button", onclick: () => downloadImage(canvas, file) }, icon("download", 18), L.download))
      ];
    }
  };
}

function buildScreens(r, L) {
  return [
    monthsScreen(r, L),
    r.time && timeScreen(r, L),
    r.calories && caloriesScreen(r, L),
    r.tonnage && weightScreen(r, L),
    r.main && mainScreen(r, L),
    r.growth ? growthScreen(r, L) : r.record && recordScreen(r, L),
    r.muscles && musclesScreen(r, L),
    clockScreen(r, L),
    r.streak && streakScreen(r, L),
    shareScreen(r, L)
  ].filter(Boolean);
}

/* ---------- Полноэкранный показ ---------- */
const TONES = ["dark", "light", "red"];
let current = null;

export function openRecap(year) {
  const r = computeRecap(state, year);
  if (!r) return null;
  current?.close();

  const L = recapStrings();
  const screens = buildScreens(r, L);
  const opener = document.activeElement;
  const app = document.getElementById("app");
  const wasInert = app?.hasAttribute("inert");
  let index = 0, closed = false, press = null, release;

  const segments = screens.map(() => h("i", {}, h("b", {})));
  const stage = h("div", { class: "rc-stage" });
  const live = h("div", { class: "rc-sr", "aria-live": "polite" });
  const closeBtn = h("button", { class: "rc-close", type: "button", "aria-label": L.close, title: L.close, onclick: () => close() }, icon("x", 22));
  const backBtn = h("button", { class: "rc-btn", type: "button", onclick: () => go(index - 1) }, L.back);
  const nextBtn = h("button", { class: "rc-btn solid", type: "button", onclick: () => (index === screens.length - 1 ? close() : go(index + 1)) });
  const root = h("div", { class: "rc", role: "dialog", "aria-modal": "true", "aria-label": L.dialog(year), tabindex: "-1" },
    h("div", { class: "rc-frame" },
      h("header", { class: "rc-head" }, h("div", { class: "rc-progress", "aria-hidden": "true" }, ...segments), closeBtn),
      stage,
      h("footer", { class: "rc-foot" }, backBtn, nextBtn),
      live));

  function go(to) {
    if (to < 0 || to >= screens.length) return;
    index = to;
    const screen = screens[index];
    const last = index === screens.length - 1;
    root.dataset.tone = screen.id === "share" ? "dark" : TONES[index % TONES.length];
    root.dataset.screen = screen.id;
    root.classList.remove("is-paused");
    stage.replaceChildren(...screen.nodes().filter(Boolean));
    stage.scrollTop = 0;
    segments.forEach((el, i) => { el.className = i < index ? "done" : i === index ? "now" : ""; });
    backBtn.setAttribute("aria-disabled", String(index === 0));
    nextBtn.textContent = last ? L.done : L.next;
    live.textContent = [L.of(index + 1, screens.length), ...screen.text].filter(Boolean).join(". ");
  }

  function close() {
    if (closed) return;
    closed = true;
    current = null;
    window.removeEventListener("keydown", onKey, true);
    window.removeEventListener("hashchange", close);
    root.remove();
    if (app && !wasInert) app.removeAttribute("inert");
    document.body.classList.remove("rc-open");
    release?.();
    if (opener?.isConnected) opener.focus?.();
  }

  function onKey(e) {
    if (document.querySelector("#sheets .sheet-wrap:not(.closing)")) return; // поверх открыт лист
    if (e.key === "Escape") { e.preventDefault(); e.stopImmediatePropagation(); close(); return; }
    root.classList.add("is-manual"); // с клавиатуры экраны сами не листаются
    if (e.key === "ArrowRight") { e.preventDefault(); go(index + 1); }
    else if (e.key === "ArrowLeft") { e.preventDefault(); go(index - 1); }
    else if (e.key === "Tab") {
      const items = [...root.querySelectorAll("button")];
      const at = items.indexOf(document.activeElement);
      e.preventDefault();
      items[e.shiftKey ? (at <= 0 ? items.length - 1 : at - 1) : (at + 1) % items.length].focus();
    }
  }

  // Тап — вперёд или назад, смахивание — тоже, удержание ставит на паузу.
  const unpause = () => { press = null; root.classList.remove("is-paused"); };
  stage.addEventListener("pointerdown", e => {
    if (e.target.closest("button, a")) return;
    press = { x: e.clientX, y: e.clientY, at: performance.now() };
    root.classList.add("is-paused");
  });
  stage.addEventListener("pointerup", e => {
    if (!press) return;
    const dx = e.clientX - press.x, dy = e.clientY - press.y, held = performance.now() - press.at;
    unpause();
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) { haptic("light"); go(index + (dx < 0 ? 1 : -1)); }
    else if (held < 350 && Math.abs(dx) < 10 && Math.abs(dy) < 10) {
      const box = root.getBoundingClientRect();
      go(index + (e.clientX - box.left < box.width / 3 ? -1 : 1));
    }
  });
  stage.addEventListener("pointercancel", unpause);
  stage.addEventListener("pointerleave", unpause);
  root.addEventListener("contextmenu", e => e.preventDefault());
  root.addEventListener("animationend", e => { if (e.animationName === "rc-timer") go(index + 1); });

  document.body.append(root);
  document.body.classList.add("rc-open");
  app?.setAttribute("inert", "");
  window.addEventListener("keydown", onKey, true);
  window.addEventListener("hashchange", close);
  release = ui.pushOverlay?.(close); // кнопка «Назад» на Android
  go(0);
  root.focus();
  current = { close };
  return current;
}
