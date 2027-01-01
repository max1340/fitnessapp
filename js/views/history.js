import { h, clear, sheet, confirmDialog, toast, fmtDate, fmtGroup, toLocalInput, fromLocalInput, parseNum, icon, iconBtn, haptic } from "../ui.js";
import { state, getExercise, unitLabel, userUnit } from "../store.js";
import { saveCsv } from "../files.js";
import { editHistory } from "./recovery.js";
import { sessionStats, fromKg } from "../metrics.js";
import { entryCard } from "./entryCard.js";
import { pickExercise } from "./exercises.js";
import { buildEntry, showSummary, openSessionShare, watchFigures } from "./workout.js";
import { watchOf } from "../watchData.js";
import { availableRecapYears, recapCard } from "./recap.js";
import { recapSeason } from "../recap.js";
import { t, isEn } from "../i18n.js";

const two = n => String(n).padStart(2, "0");
function dayKey(ts) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}
const keyDate = key => { const [y, m, d = 1] = key.split("-").map(Number); return new Date(y, m - 1, d); };

const PAGE = 30;
// Состояние экрана живёт вне mount: переживает синхронизацию и переход на другую вкладку.
const EMPTY = { query: "", program: "", period: "", shown: PAGE, day: null, month: null, filtersOpen: false };
const view = { uid: null, ...EMPTY };

const norm = text => String(text || "").normalize("NFC").toLowerCase().replace(/ё/g, "е");
const intl = opts => new Intl.DateTimeFormat(isEn() ? "en-US" : "ru-RU", opts);
function monthTitle(ts) {
  const d = new Date(ts);
  const name = intl({ month: "long" }).format(d);
  return `${name[0].toUpperCase()}${name.slice(1)} ${d.getFullYear()}`;
}
/** «29 декабря, вторник»; у прошлых лет — с годом. */
function dayTitle(ts, year = new Date(ts).getFullYear() !== new Date().getFullYear()) {
  const d = new Date(ts);
  return `${intl({ day: "numeric", month: "long", ...(year ? { year: "numeric" } : {}) }).format(d).replace(/\s?г\.$/, "")}, ${intl({ weekday: "long" }).format(d)}`;
}
const doneSets = s => (s.entries || []).reduce((n, e) => n + (e.sets || []).filter(x => x.done && !x.isWarmup).length, 0);
const volume = s => fmtGroup(fromKg(sessionStats(s).volume || 0, userUnit()));

/** Что ищем и по чему фильтруем у одной тренировки. */
function indexSession(s) {
  const program = state.programs.find(p => p.id === s.programId)?.name || s.programName || "";
  const names = [program, s.programName];
  for (const e of s.entries || []) {
    if (e.skipped && !(e.sets || []).some(x => x.done)) continue;
    names.push(e.exerciseName, getExercise(e.exerciseId)?.name);
  }
  const day = dayKey(s.startedAt);
  return { s, program, day, month: day.slice(0, 7), text: norm(names.filter(Boolean).join("\n")) };
}

/**
 * Календарь месяца. Дни с тренировками — кружки; если включены фильтры, дни без совпадений приглушены.
 * matched — Set подходящих тренировок (null, если фильтров нет).
 */
function monthCalendar({ index, matched, month, selected, onMonth, onDay }) {
  const byDay = new Map();
  for (const x of index) if (x.month === month) byDay.set(x.day, [...(byDay.get(x.day) || []), x]);
  const first = keyDate(month), today = dayKey(Date.now());
  const shift = by => dayKey(new Date(first.getFullYear(), first.getMonth() + by, 1)).slice(0, 7);
  const oldest = index[index.length - 1]?.month || month;
  const newest = [today.slice(0, 7), index[0]?.month || ""].sort().pop();
  const arrow = (ico, label, target, off) => h("button", {
    class: "btn icon pg-ghost cal-" + ico, type: "button", "aria-label": label, disabled: off, onclick: () => onMonth(target)
  }, icon(ico === "prev" ? "chevronLeft" : "chevronRight", 19));

  const monday = new Date(2024, 0, 1); // понедельник
  const grid = h("div", { class: "cal-grid" },
    Array.from({ length: 7 }, (_, i) => h("small", {}, intl({ weekday: "short" }).format(new Date(2024, 0, monday.getDate() + i)))),
    Array.from({ length: (first.getDay() + 6) % 7 }, () => h("i", {})));
  const days = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  for (let d = 1; d <= days; d++) {
    const key = `${month}-${two(d)}`, list = byDay.get(key) || [];
    const off = list.length && matched && !list.some(x => matched.has(x.s));
    grid.append(h("button", {
      type: "button", dataset: { day: key },
      class: "cal-day" + (list.length ? " has" : "") + (off ? " off" : "") + (key === selected ? " sel" : "") + (key === today ? " today" : ""),
      disabled: key > today && !list.length,
      "aria-pressed": String(key === selected),
      "aria-label": t("history.cellAria", { date: fmtDate(keyDate(key).getTime()), count: list.length }),
      onclick: () => onDay(key)
    }, h("span", {}, String(d))));
  }
  return h("section", { class: "pg-card cal" },
    h("div", { class: "cal-head" },
      h("h3", { "aria-live": "polite" }, monthTitle(first.getTime())),
      arrow("prev", t("history.prevMonth"), shift(-1), month <= oldest),
      arrow("next", t("history.nextMonth"), shift(1), month >= newest)),
    grid);
}

function openEditor(original) {
  const s = JSON.parse(JSON.stringify(original));
  let dirty = false;
  const u = unitLabel(userUnit());
  const totals = h("section", { class: "pg-card" });
  const paintTotals = () => {
    const sets = doneSets(s), min = parseNum(dur.value);
    const figure = (value, label) => h("div", {}, h("strong", {}, value), h("small", {}, label));
    totals.replaceChildren(h("div", { class: "pg-tri pg-tri-flat" },
      figure(min > 0 ? String(Math.round(min)) : "—", t("history.figMinutes", { n: Math.round(min || 0) })),
      figure(String(sets), t("progress.figSets", { n: sets })),
      figure(volume(s), t("history.figVolume", { u }))), watchFigures(s) || "");
  };
  const changed = () => { dirty = true; paintTotals(); };
  const when = h("input", { type: "datetime-local", value: toLocalInput(s.startedAt), "aria-label": t("history.startAria") });
  const dur = h("input", { type: "text", inputmode: "numeric", value: s.durationMin ?? "", placeholder: "—", "aria-label": t("history.durAria") });
  when.addEventListener("input", changed);
  dur.addEventListener("input", changed);
  const box = h("div", { class: "stack pg-stack hist-entries" });
  const paint = () => {
    clear(box);
    s.entries.forEach((e, i) => box.append(entryCard(e, {
      index: i, count: s.entries.length, reorder: false, collapsible: false,
      onChange: changed, rerender: paint,
      onRemove: () => { s.entries.splice(i, 1); changed(); paint(); }
    })));
  };
  paint();
  paintTotals();
  const applyHeaderFields = () => {
    const tm = fromLocalInput(when.value);
    if (isFinite(tm)) s.startedAt = tm;
    const d = parseNum(dur.value);
    s.durationMin = d !== null && d > 0 ? Math.round(d) : null;
    s.finishedAt = s.durationMin ? s.startedAt + s.durationMin * 60000 : s.finishedAt;
    // Данные часов взяты за прежнее время. Поле даты без секунд, поэтому сдвиг меньше минуты — не правка.
    const moved = Math.abs(s.startedAt - original.startedAt) >= 60000 || s.durationMin !== (original.durationMin ?? null);
    if (moved) delete s.watch;
    else if (original.watch) s.watch = original.watch;
  };
  const save = async () => {
    applyHeaderFields();
    s.entries.forEach((e, i) => { e.order = i; delete e._key; delete e._expanded; });
    if (!await editHistory(original, s)) return;
    dirty = false;
    haptic("success"); sh.close(); toast(t("history.savedToast"));
  };
  const openMenu = () => {
    const menu = sheet(h("div", { class: "live-options" },
      h("button", {
        type: "button", class: "live-destructive", onclick: async () => {
          menu.close();
          if (await confirmDialog(t("history.deleteConfirm"), { ok: t("common.delete"), danger: true }) && await editHistory(original)) {
            dirty = false;
            sh.close();
          }
        }
      }, icon("trash", 20), t("history.deleteBtn"))), { title: s.programName });
  };
  const sh = sheet(h("div", { class: "stack pg-stack" },
    totals,
    h("div", { class: "pg-list" },
      h("label", { class: "pg-row pg-one pg-input-row" }, h("span", { class: "pg-main" }, t("history.startLabel")), when),
      h("label", { class: "pg-row pg-one pg-input-row" }, h("span", { class: "pg-main" }, t("history.durLabel")), dur),
      h("button", { class: "pg-row pg-tap pg-one", type: "button", onclick: () => { applyHeaderFields(); showSummary(s); } },
        h("span", { class: "pg-main" }, t("history.openSummaryBtn")), icon("chevronRight", 16))),
    box,
    h("button", {
      class: "pg-add", type: "button",
      onclick: () => pickExercise(ex => { s.entries.push({ ...buildEntry(ex, s.programId, s.entries.length), extra: true }); changed(); paint(); }, { multi: true })
    }, icon("plus", 18), t("builder.addExDashed")),
    h("div", { class: "pg-foot" }, h("button", { class: "btn primary", type: "button", onclick: save }, t("common.save")))), {
    title: s.programName, sub: dayTitle(s.startedAt, true), cls: "page-sheet", full: true, bodyClass: "pg-foot-body",
    actions: [iconBtn("share", t("workout.shareBtn"), () => { applyHeaderFields(); openSessionShare(s); }),
      iconBtn("more", t("common.actions"), openMenu, "pg-dots")],
    beforeClose: () => (!dirty ? true : confirmDialog(t("common.unsavedConfirm"), { ok: t("common.close"), cancel: t("common.stay"), danger: true }))
  });
}

function openSessionMenu(s) {
  const act = fn => () => { menu.close(); fn(); };
  const menu = sheet(h("div", { class: "live-options" },
    h("button", { type: "button", onclick: act(() => openSessionShare(s)) }, icon("share", 20), t("workout.shareBtn")),
    h("button", { type: "button", onclick: act(() => showSummary(s)) }, icon("chart", 20), t("history.openSummaryBtn")),
    h("button", {
      type: "button", class: "live-destructive", onclick: act(async () => {
        if (await confirmDialog(t("history.deleteItemConfirm", { name: s.programName, date: fmtDate(s.startedAt) }), { ok: t("common.delete"), danger: true })) {
          if (await editHistory(s)) toast(t("workout.deletedToast"));
        }
      })
    }, icon("trash", 20), t("history.deleteBtn"))), { title: s.programName, sub: dayTitle(s.startedAt) });
}

function sessionRow(s) {
  const d = new Date(s.startedAt);
  return h("div", { class: "pg-row hist-row" },
    h("button", { class: "pg-tap hist-open", type: "button", onclick: () => openEditor(s) },
      h("span", { class: "hist-date" }, h("strong", {}, String(d.getDate())), h("small", {}, intl({ weekday: "short" }).format(d))),
      h("span", { class: "pg-main" },
        h("strong", {}, s.programName),
        h("small", {}, [s.durationMin ? `${s.durationMin} ${t("workout.minUnit")}` : "", t("common.setsCount", { n: doneSets(s) }), watchOf(s).kcal ? `${watchOf(s).kcal} ${t("watch.kcal")}` : ""].filter(Boolean).join(" · "))),
      h("span", { class: "pg-val" }, volume(s), h("small", {}, unitLabel(userUnit())))),
    iconBtn("more", `${t("common.actions")}: ${s.programName}, ${fmtDate(s.startedAt)}`, () => openSessionMenu(s), "pg-dots"));
}

const heading = (title, side, cls = "") => h("div", { class: "training-heading " + cls }, h("h3", {}, title), side ? h("small", {}, side) : null);

export function mount(root) {
  const userId = state.user?.uid ?? null;
  if (view.uid !== userId) Object.assign(view, EMPTY, { uid: userId });

  let items = [];     // все завершённые, новые сверху
  let index = [];
  let matched = [];   // прошедшие фильтры
  let listed = [];    // то, что идёт списком под выбранным днём
  let group = null;
  let optionsKey = "";

  const calendar = h("div", {});
  const input = h("input", {
    type: "search", class: "hist-search", enterkeyhint: "search", autocomplete: "off",
    placeholder: t("history.searchPlaceholder"), "aria-label": t("history.searchPlaceholder"), value: view.query
  });
  const programSel = h("select", { class: "hist-program", "aria-label": t("history.programFilterAria") });
  const periodSel = h("select", { class: "hist-period", "aria-label": t("history.periodFilterAria") });
  const filterBtn = h("button", {
    class: "pg-filter", type: "button", "aria-label": t("history.filters"),
    onclick: () => { view.filtersOpen = !view.filtersOpen; paintFilters(); }
  }, icon("filter", 19));
  const find = h("div", { class: "pg-find" }, h("label", { class: "pg-search" }, icon("search", 18), input), filterBtn);
  const filters = h("div", { class: "hist-filters" }, programSel, periodSel);
  const summary = h("div", { class: "hist-summary" });
  const recap = h("div", { class: "hist-recap" });
  const day = h("div", { class: "stack pg-stack hist-day" });
  const list = h("div", { class: "stack pg-stack hist-list" });
  const moreBtn = h("button", { class: "btn block hist-more", type: "button", onclick: () => showMore() }, t("history.showMore"));
  const csvBtn = h("button", {
    class: "pg-add csv-export-btn", type: "button",
    onclick: () => saveCsv(t("history.csvDownloadedToast"))
  }, icon("download", 17), t("history.downloadCsvBtn"));
  root.append(h("div", { class: "stack pg-stack" }, find, filters, summary, calendar, recap, day, list, moreBtn, csvBtn));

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
            h("option", { value: "m:" + mo }, monthTitle(keyDate(mo).getTime()))))));
    }
    programSel.value = view.program;
    periodSel.value = view.period;
  }

  function paintFilters() {
    const active = !!(view.program || view.period);
    find.hidden = !items.length;
    filters.hidden = !items.length || !(view.filtersOpen || active);
    filterBtn.classList.toggle("on", active);
    filterBtn.setAttribute("aria-expanded", String(!filters.hidden));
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

  /** Дописывает строки listed[from, to) с заголовками месяцев. */
  function appendRows(from, to, dayMonth = null) {
    const perMonth = new Map();
    for (const x of listed) perMonth.set(x.month, (perMonth.get(x.month) || 0) + 1);
    for (let i = from; i < Math.min(to, listed.length); i++) {
      const { s, month } = listed[i];
      if (month !== listed[i - 1]?.month) {
        group = h("div", { class: "pg-list" });
        list.append(heading(month === dayMonth ? t("history.earlier") : monthTitle(s.startedAt), t("history.workoutCount", { n: perMonth.get(month) }), "hist-month"), group);
      }
      group.append(sessionRow(s));
    }
    moreBtn.hidden = listed.length <= view.shown;
  }

  function showMore() {
    if (view.shown >= listed.length) return;
    const from = view.shown;
    view.shown += PAGE;
    appendRows(from, view.shown);
  }

  function resetFilters() {
    Object.assign(view, { query: "", program: "", period: "", filtersOpen: false });
    input.value = programSel.value = periodSel.value = "";
    filtersChanged();
  }

  /** «Итоги» сами видны только в сезон, как на главной; прошлые годы — когда год выбран в фильтре. */
  function renderRecap() {
    const current = new Date().getFullYear(), season = recapSeason();
    const picked = Number(view.period.slice(2, 6)) || null;
    const year = availableRecapYears(state).find(y =>
      picked ? y === picked && (y < current || y === season) : y === season);
    const card = year && !view.query.trim() && !view.program ? recapCard(year) : null;
    clear(recap);
    if (card) recap.append(card);
    recap.hidden = !card;
  }

  function render() {
    match();
    paintFilters();
    renderRecap();
    const filtered = isFiltered();
    // Пока день не выбран, открыта последняя тренировка; при поиске главное — найденное.
    const selected = view.day || (filtered ? null : index[0]?.day) || null;
    const month = view.month || selected?.slice(0, 7) || matched[0]?.month || dayKey(Date.now()).slice(0, 7);

    clear(calendar).append(monthCalendar({
      index, matched: filtered ? new Set(matched.map(x => x.s)) : null, month, selected,
      onMonth: target => {
        const back = target < month;
        view.month = target;
        haptic("light");
        render();
        const arrows = [...calendar.querySelectorAll(back ? ".cal-prev, .cal-next" : ".cal-next, .cal-prev")];
        (arrows.find(b => b.classList.contains(back ? "cal-prev" : "cal-next") && !b.disabled) || arrows.find(b => !b.disabled))?.focus({ preventScroll: true });
      },
      onDay: key => {
        Object.assign(view, { day: key, month: key.slice(0, 7), shown: PAGE });
        haptic("light");
        render();
        calendar.querySelector(".cal-day.sel")?.focus({ preventScroll: true });
      }
    }));

    const resetBtn = () => h("button", { class: "training-link", type: "button", onclick: resetFilters }, t("history.resetFilters"));
    clear(summary);
    summary.hidden = !filtered || !matched.length;
    if (!summary.hidden) summary.append(h("small", {}, t("history.found", { n: matched.length })), resetBtn());

    clear(day);
    day.hidden = !selected;
    if (selected) {
      const rows = index.filter(x => x.day === selected); // в выбранном дне видны все его тренировки, даже вне фильтра
      day.append(heading(dayTitle(keyDate(selected).getTime()), "", "hist-day-title"),
        rows.length ? h("div", { class: "pg-list" }, rows.map(x => sessionRow(x.s))) : h("p", { class: "pg-empty" }, t("history.noneThatDay")));
    }

    clear(list);
    listed = filtered || !selected ? matched : matched.filter(x => x.day < selected);
    if (!items.length) list.append(h("p", { class: "pg-empty" }, t("history.empty")));
    else if (!matched.length) list.append(h("div", { class: "pg-empty hist-empty" }, h("p", {}, t("history.noMatches")), h("button", { class: "btn", type: "button", onclick: resetFilters }, t("history.resetFilters"))));
    appendRows(0, view.shown, filtered ? null : selected?.slice(0, 7));
    csvBtn.hidden = !items.length;
  }

  function filtersChanged() {
    Object.assign(view, { shown: PAGE, day: null, month: null });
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
