import { h, clear, sheet, confirmDialog, toast, fmtDate, fmtShortDate, toLocalInput, fromLocalInput, parseNum, icon, iconBtn, haptic } from "../ui.js";
import { state, downloadCsv, unitLabel, getExercise } from "../store.js";
import { editHistory } from "./recovery.js";
import { sessionStats, formatNum } from "../metrics.js";
import { entryCard } from "./entryCard.js";
import { pickExercise } from "./exercises.js";
import { buildEntry, showSummary, openSessionShare } from "./workout.js";
import { availableRecapYears, recapCard } from "./recap.js";
import { recapSeason } from "../recap.js";
import { t, isEn } from "../i18n.js";

function dayKey(ts) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

const PAGE = 30;
// Состояние экрана живёт вне mount: переживает синхронизацию и переход на другую вкладку.
const view = { uid: null, query: "", program: "", period: "", shown: PAGE, day: null };

const norm = text => String(text || "").normalize("NFC").toLowerCase().replace(/ё/g, "е");
const monthKey = ts => dayKey(ts).slice(0, 7);
function monthTitle(ts) {
  const d = new Date(ts);
  const name = new Intl.DateTimeFormat(isEn() ? "en-US" : "ru-RU", { month: "long" }).format(d);
  return `${name[0].toUpperCase()}${name.slice(1)} ${d.getFullYear()}`;
}

/** Что ищем и по чему фильтруем у одной тренировки. */
function indexSession(s) {
  const program = state.programs.find(p => p.id === s.programId)?.name || s.programName || "";
  const names = [program, s.programName];
  for (const e of s.entries || []) {
    if (e.skipped && !(e.sets || []).some(x => x.done)) continue;
    names.push(e.exerciseName, getExercise(e.exerciseId)?.name);
  }
  return { s, program, month: monthKey(s.startedAt), text: norm(names.filter(Boolean).join("\n")) };
}

/**
 * 12-недельная календарная сетка активности (Пн–Вс × 12 недель).
 * matchIds — тренировки, прошедшие фильтры (null, если фильтров нет): дни без них приглушаются.
 */
function buildHeatmap(doneItems, onOpenSession, matchIds) {
  const WEEKS = 12;
  const byDay = new Map();
  for (const s of doneItems) {
    const k = dayKey(s.startedAt);
    if (!byDay.has(k)) byDay.set(k, []);
    byDay.get(k).push(s);
  }

  const now = new Date();
  now.setHours(0, 0, 0, 0);
  const todayKey = dayKey(now.getTime());
  // Понедельник текущей недели (Пн = 0 ... Вс = 6)
  const dow = (now.getDay() + 6) % 7;
  const curMon = new Date(now);
  curMon.setDate(now.getDate() - dow);
  const startMon = new Date(curMon);
  startMon.setDate(curMon.getDate() - (WEEKS - 1) * 7);

  const caption = h("div", { class: "heat-caption muted small" }, t("history.tapDay"));
  const grid = h("div", { class: "heat-grid" });
  const daysLabels = h("div", { class: "heat-days" },
    h("span", {}, t("history.mon")), h("span", {}, ""), h("span", {}, t("history.wed")), h("span", {}, ""), h("span", {}, t("history.fri")), h("span", {}, ""), h("span", {}, t("history.sun")));

  // Месяцы над колонками
  const monthsRow = h("div", { class: "heat-months" });
  let lastMonth = -1;
  const monthNamesRu = ["Янв", "Фев", "Мар", "Апр", "Май", "Июн", "Июл", "Авг", "Сен", "Окт", "Ноя", "Дек"];
  const monthNamesEn = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const monthNames = isEn() ? monthNamesEn : monthNamesRu;

  let count12w = 0;
  let match12w = 0;
  let selectedCell = null;
  const kg = unitLabel("kg");

  for (let w = 0; w < WEEKS; w++) {
    const colMon = new Date(startMon);
    colMon.setDate(startMon.getDate() + w * 7);
    const m = colMon.getMonth();
    const showMonth = (w === 0 || m !== lastMonth);
    lastMonth = m;
    monthsRow.append(h("span", { class: "heat-month" }, showMonth ? monthNames[m] : ""));

    const col = h("div", { class: "heat-col" });
    for (let d = 0; d < 7; d++) {
      const cellDate = new Date(startMon);
      cellDate.setDate(startMon.getDate() + w * 7 + d);
      const ts = cellDate.getTime();
      const k = dayKey(ts);
      const isFuture = ts > now.getTime();
      const sessions = byDay.get(k) || [];
      if (!isFuture && sessions.length) count12w += sessions.length;
      const matched = matchIds ? sessions.filter(s => matchIds.has(s.id)).length : sessions.length;
      if (!isFuture) match12w += matched;

      let cellVol = 0;
      for (const s of sessions) cellVol += (sessionStats(s).volume || 0);
      let lvlCls = "";
      if (sessions.length) {
        if (cellVol >= 8000) lvlCls = " lvl-3";
        else if (cellVol >= 3000) lvlCls = " lvl-2";
        else lvlCls = " lvl-1";
      }

      const select = () => {
          view.day = k;
          if (selectedCell) selectedCell.classList.remove("sel");
          selectedCell = cell;
          cell.classList.add("sel");
          clear(caption);
          if (!sessions.length) {
            caption.append(h("div", { class: "heat-selected-box" },
              h("strong", {}, fmtDate(ts, true)),
              h("span", { class: "muted small", style: "display:block; margin-top:2px" }, t("history.noWorkoutsOnDate", { date: "" }).replace(/^[\s·—]+/, ""))
            ));
          } else {
            const dayCards = sessions.map(s => {
              const st = sessionStats(s);
              return h("button", {
                class: "heat-session-pill",
                type: "button",
                onclick: () => onOpenSession(s)
              },
                h("span", { class: "heat-sess-name" }, s.programName),
                h("span", { class: "heat-sess-meta" }, `${formatNum(st.volume, 0)} ${kg}`),
                icon("chevron-right", 14)
              );
            });
            caption.append(h("div", { class: "heat-selected-box" },
              h("strong", {}, fmtDate(ts, true)),
              h("div", { class: "heat-sessions-list", style: "margin-top:6px" }, ...dayCards)
            ));
          }
      };

      const cell = h("button", {
        type: "button",
        class: "heat-cell" + (sessions.length ? ` active${lvlCls}` : "") + (sessions.length && !matched ? " off" : "") + (k === todayKey ? " today" : "") + (isFuture ? " future" : ""),
        disabled: isFuture,
        title: `${fmtDate(ts)}: ${sessions.length} ${isEn() ? (sessions.length === 1 ? "workout" : "workouts") : "трен."}`,
        "aria-label": t("history.cellAria", { date: fmtDate(ts), count: sessions.length }),
        onclick: select
      });
      if (view.day === k && !isFuture) select();
      col.append(cell);
    }
    grid.append(col);
  }

  const legend = h("div", { class: "heat-legend" },
    h("small", { class: "muted" }, t("history.less")),
    h("span", { class: "heat-cell lvl-1", style: "width:10px; height:10px; display:inline-block" }),
    h("span", { class: "heat-cell lvl-2", style: "width:10px; height:10px; display:inline-block" }),
    h("span", { class: "heat-cell lvl-3", style: "width:10px; height:10px; display:inline-block" }),
    h("small", { class: "muted" }, t("history.more"))
  );

  return h("section", { class: "panel heat-panel" },
    h("div", { class: "panel-head" },
      h("h2", { class: "section" }, t("history.activity12w")),
      h("small", { class: "muted" }, matchIds
        ? t("history.count12wFiltered", { match: match12w, count: count12w })
        : t("history.count12w", { count: count12w }))),
    h("div", { class: "heat-outer" },
      h("div", { class: "heat-wrap-top" }, h("div", { class: "heat-days-spacer" }), monthsRow),
      h("div", { class: "heat-wrap" }, daysLabels, grid)
    ),
    h("div", { class: "row gap", style: "justify-content:space-between; align-items:center; margin-top:4px" },
      caption,
      legend
    )
  );
}

function openEditor(original) {
  const s = JSON.parse(JSON.stringify(original));
  let dirty = false;
  const when = h("input", { type: "datetime-local", value: toLocalInput(s.startedAt), "aria-label": t("history.startAria") });
  const dur = h("input", { type: "text", inputmode: "numeric", value: s.durationMin ?? "", placeholder: t("history.durPlaceholder"), "aria-label": t("history.durAria") });
  when.addEventListener("input", () => (dirty = true));
  dur.addEventListener("input", () => (dirty = true));
  const box = h("div", { class: "stack" });
  const paint = () => {
    clear(box);
    s.entries.forEach((e, i) => box.append(entryCard(e, {
      index: i, count: s.entries.length, reorder: false, collapsible: false,
      onChange: () => (dirty = true), rerender: paint,
      onRemove: () => { s.entries.splice(i, 1); dirty = true; paint(); }
    })));
  };
  paint();
  const applyHeaderFields = () => {
    const tm = fromLocalInput(when.value);
    if (isFinite(tm)) s.startedAt = tm;
    const d = parseNum(dur.value);
    s.durationMin = d !== null && d > 0 ? Math.round(d) : null;
    s.finishedAt = s.durationMin ? s.startedAt + s.durationMin * 60000 : s.finishedAt;
  };
  const save = async () => {
    applyHeaderFields();
    s.entries.forEach((e, i) => { e.order = i; delete e._key; delete e._expanded; });
    if (!await editHistory(original, s)) return;
    dirty = false;
    haptic("success"); sh.close(); toast(t("history.savedToast"));
  };
  const sh = sheet(h("div", { class: "stack" },
    h("div", { class: "hist-open-head" },
      h("div", { class: "hist-open-title-row" },
        h("strong", { class: "hist-open-prog" }, s.programName),
        h("span", { class: "ex-group-badge" }, `${formatNum(sessionStats(s).volume, 0)} ${unitLabel("kg")}`)),
      h("div", { class: "row gap hist-open-actions" },
        h("button", {
          class: "btn primary small grow",
          type: "button",
          onclick: () => { applyHeaderFields(); openSessionShare(s); }
        }, icon("share", 16), t("workout.shareBtn")),
        h("button", {
          class: "btn small grow",
          type: "button",
          onclick: () => { applyHeaderFields(); showSummary(s); }
        }, t("history.openSummaryBtn"))
      )
    ),
    h("div", { class: "row gap" },
      h("label", { class: "field grow" }, h("span", {}, t("history.startLabel")), when),
      h("label", { class: "field", style: "width: 80px; flex: none;" }, h("span", {}, t("history.minutesLabel")), dur)),
    box,
    h("button", { class: "btn block", type: "button", onclick: () => pickExercise(ex => { s.entries.push({ ...buildEntry(ex, s.programId, s.entries.length), extra: true }); dirty = true; paint(); }, { multi: true }) }, t("workout.addExerciseBtn")),
    h("button", { class: "btn primary block", type: "button", onclick: save }, t("common.save")),
    h("button", { class: "btn block", type: "button", onclick: async () => { if (await confirmDialog(t("history.deleteConfirm"), { ok: t("common.delete"), danger: true })) { if (await editHistory(original)) { dirty = false; sh.close(); } } } }, t("history.deleteBtn"))),
    {
      title: fmtDate(s.startedAt), full: true,
      beforeClose: () => (!dirty ? true : confirmDialog(t("common.unsavedConfirm"), { ok: t("common.close"), cancel: t("common.stay"), danger: true }))
    });
}

function sessionCard(s) {
  const st = sessionStats(s);
  const sets = (s.entries || []).reduce((n, e) => n + e.sets.filter(x => x.done && !x.isWarmup).length, 0);
  return h("div", { class: "list-item" },
    h("button", { class: "card-main grow", type: "button", onclick: () => openEditor(s) },
      h("strong", {}, s.programName),
      h("small", { class: "muted" }, `${fmtDate(s.startedAt, true)} · ${s.durationMin ?? "?"} ${t("workout.minUnit")}`),
      h("small", { class: "muted" }, t("history.cardSetsVol", { sets, vol: formatNum(st.volume, 0) }))),
    iconBtn("share", t("history.summaryBtnAria"), () => showSummary(s)),
    iconBtn("trash", t("history.deleteBtn"), async () => {
      if (await confirmDialog(t("history.deleteItemConfirm", { name: s.programName, date: fmtDate(s.startedAt) }), { ok: t("common.delete"), danger: true })) {
        if (await editHistory(s)) toast(t("workout.deletedToast"));
      }
    }));
}

export function mount(root) {
  const userId = state.user?.uid ?? null;
  if (view.uid !== userId) Object.assign(view, { uid: userId, query: "", program: "", period: "", shown: PAGE, day: null });

  let items = [];     // все завершённые, новые сверху
  let index = [];
  let matched = [];
  let optionsKey = "";

  const heat = h("div", {});
  const input = h("input", {
    type: "search", class: "hist-search", enterkeyhint: "search", autocomplete: "off",
    placeholder: t("history.searchPlaceholder"), "aria-label": t("history.searchPlaceholder"), value: view.query
  });
  const programSel = h("select", { class: "hist-program", "aria-label": t("history.programFilterAria") });
  const periodSel = h("select", { class: "hist-period", "aria-label": t("history.periodFilterAria") });
  const filters = h("div", { class: "hist-filters" }, input, programSel, periodSel);
  const summary = h("div", { class: "hist-summary" });
  const recap = h("div", { class: "hist-recap" });
  const list = h("div", { class: "list hist-list" });
  const moreBtn = h("button", { class: "btn block hist-more", type: "button", onclick: () => showMore() }, t("history.showMore"));
  const csvBtn = h("button", {
    class: "btn secondary block csv-export-btn", type: "button",
    onclick: () => { downloadCsv(); toast(t("history.csvDownloadedToast")); }
  }, icon("download", 16), t("history.downloadCsvBtn"));
  root.append(h("div", { class: "stack" }, heat, filters, recap, summary, list, moreBtn, csvBtn));

  const isFiltered = () => !!(view.query.trim() || view.program || view.period);

  function fillOptions() {
    const programs = [...new Set(index.map(x => x.program))].sort((a, b) => a.localeCompare(b));
    const months = [...new Set(index.map(x => x.month))]; // уже от новых к старым
    if (index.length) {
      if (view.program && !programs.includes(view.program)) view.program = "";
      const [kind, value] = view.period.split(":");
      if (value && !months.some(mo => kind === "y" ? mo.startsWith(value) : mo === value)) view.period = "";
    }
    const key = JSON.stringify([programs, months]);
    if (key !== optionsKey) {
      optionsKey = key;
      clear(programSel).append(h("option", { value: "" }, t("history.allPrograms")),
        ...programs.map(p => h("option", { value: p }, p)));
      const years = [...new Set(months.map(mo => mo.slice(0, 4)))];
      clear(periodSel).append(h("option", { value: "" }, t("history.allTime")),
        ...years.map(year => h("optgroup", { label: year },
          h("option", { value: "y:" + year }, t("history.yearOption", { year })),
          months.filter(mo => mo.startsWith(year)).map(mo =>
            h("option", { value: "m:" + mo }, monthTitle(new Date(+year, +mo.slice(5) - 1, 1).getTime()))))));
    }
    programSel.value = view.program;
    periodSel.value = view.period;
  }

  function match() {
    const words = norm(view.query).split(/\s+/).filter(Boolean);
    const [kind, value] = view.period.split(":");
    matched = index.filter(x =>
      (!view.program || x.program === view.program) &&
      (!value || (kind === "y" ? x.month.startsWith(value) : x.month === value)) &&
      words.every(w => x.text.includes(w))
    );
  }

  /** Дописывает карточки matched[from, to) с заголовками месяцев. */
  function appendCards(from, to) {
    const perMonth = new Map();
    for (const x of matched) perMonth.set(x.month, (perMonth.get(x.month) || 0) + 1);
    for (let i = from; i < Math.min(to, matched.length); i++) {
      const { s, month } = matched[i];
      if (month !== matched[i - 1]?.month) {
        list.append(h("h3", { class: "hist-month" },
          h("span", {}, monthTitle(s.startedAt)),
          h("small", {}, t("history.workoutCount", { n: perMonth.get(month) }))));
      }
      list.append(sessionCard(s));
    }
    moreBtn.hidden = matched.length <= view.shown;
  }

  function showMore() {
    if (view.shown >= matched.length) return;
    const from = view.shown;
    view.shown += PAGE;
    appendCards(from, view.shown);
  }

  function resetFilters() {
    Object.assign(view, { query: "", program: "", period: "" });
    input.value = programSel.value = periodSel.value = "";
    filtersChanged();
  }

  /** «Итоги» выбранного в фильтре года, иначе последнего; текущий год — только когда он заканчивается. */
  function renderRecap() {
    const current = new Date().getFullYear();
    const picked = Number(view.period.slice(2, 6)) || null;
    const year = availableRecapYears(state).find(y =>
      (y < current || y === recapSeason()) && (!picked || y === picked));
    const card = year && !view.query.trim() && !view.program ? recapCard(year) : null;
    clear(recap);
    if (card) recap.append(card);
    recap.hidden = !card;
  }

  function render() {
    match();
    renderRecap();
    const filtered = isFiltered();
    clear(heat).append(buildHeatmap(items, openEditor, filtered ? new Set(matched.map(x => x.s.id)) : null));

    const resetBtn = () => h("button", { class: "btn small", type: "button", onclick: resetFilters }, t("history.resetFilters"));
    clear(summary);
    summary.hidden = !filtered || !matched.length;
    if (!summary.hidden) summary.append(h("small", { class: "muted" }, t("history.workoutCount", { n: matched.length })), resetBtn());

    clear(list);
    if (!items.length) list.append(h("p", { class: "empty" }, t("history.empty")));
    else if (!matched.length) list.append(h("div", { class: "empty hist-empty" }, h("p", {}, t("history.noMatches")), resetBtn()));
    appendCards(0, view.shown);
    filters.hidden = csvBtn.hidden = !items.length;
  }

  function filtersChanged() {
    view.shown = PAGE;
    render();
  }

  input.addEventListener("input", () => { view.query = input.value; filtersChanged(); });
  input.addEventListener("keydown", e => { if (e.key === "Enter") input.blur(); });
  programSel.addEventListener("change", () => { view.program = programSel.value; filtersChanged(); });
  periodSel.addEventListener("change", () => { view.period = periodSel.value; filtersChanged(); });

  // Следующая порция подгружается заранее, кнопка остаётся запасным путём.
  const observer = typeof IntersectionObserver === "function"
    ? new IntersectionObserver(entries => { if (entries.some(e => e.isIntersecting)) showMore(); }, { rootMargin: "600px" })
    : null;

  const paint = () => {
    items = state.sessions.filter(s => s.status === "done").sort((a, b) => b.startedAt - a.startedAt);
    index = items.map(indexSession);
    fillOptions();
    render();
  };
  paint();
  observer?.observe(moreBtn);
  return { update: paint, destroy: () => observer?.disconnect() };
}
