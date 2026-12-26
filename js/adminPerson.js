// Управление: экран одного человека — доступ к «Еде», тренировки и расходы на общий ключ.
import { h, clear, sheet, toast, haptic, fmtDate, fmtNum, fmtRelativeDate, fmtShortDate } from "./ui.js";
import { watchRoot } from "./db.js";
import { fmtWeight, unitLabel } from "./store.js";
import { getLang } from "./i18n.js";
import { sessionStats, usableDuration } from "./metrics.js";
import { access, allow, onAccess, revoke } from "./foodServer.js";
import { countedSince, readWorkouts, setGroups, spending, workoutStats } from "./adminStats.js";
import { group, row } from "./foodList.js";
import { foodStrings } from "./foodStrings.js";

const PAGE = 5, PLOT = 72; // высота столбцов, px
const CENT = 0.01;

export const failed = err => { console.warn("admin:", err); haptic("error"); toast(foodStrings().adminFail); };
/** Имя, а без него — почта до «@»: длинный адрес в заголовок не помещается. */
export const called = p => p.name || p.email.split("@")[0];
/** Почта целиком. Если не помещается в строку, переносится перед «@», а не по буквам. */
export const mail = p => { const at = p.email.lastIndexOf("@"); return at < 1 ? [p.email] : [p.email.slice(0, at), h("wbr"), p.email.slice(at)]; };
export const avatar = (p, cls = "") => h("span", { class: "ad-ava " + cls, "aria-hidden": "true" }, called(p).replace(/[^\p{L}\p{N}]/gu, "").slice(0, 2).toUpperCase() || "?");
export const line = (label, value = "", sub = "") => h("div", { class: "fd-row" }, h("span", { class: "grow" }, h("span", {}, label), sub ? h("small", {}, sub) : null), h("span", { class: "fd-value" }, value));

export function money(usd) {
  const text = n => n.toLocaleString(getLang(), { style: "currency", currency: "USD", minimumFractionDigits: n ? 2 : 0, maximumFractionDigits: 2 });
  return usd > 0 && usd < CENT ? "< " + text(CENT) : text(usd);
}
/** "2026-12" → «Декабрь», прошлые годы — с годом. */
export function monthName(key) {
  const [year, month] = key.split("-").map(Number), name = new Date(year, month - 1, 1).toLocaleDateString(getLang(), { month: "long" });
  return name[0].toUpperCase() + name.slice(1) + (year === new Date().getFullYear() ? "" : " " + year);
}

const lifted = kg => fmtWeight(kg, 0).replace(/\d+/, n => Number(n).toLocaleString(getLang()));
const fact = (label, value) => h("div", { class: "fd-fact" }, h("small", {}, label), h("strong", {}, value));

/** Тренировка целиком: сколько длилась и что человек сделал. */
function openWorkout(s) {
  const S = foodStrings(), minutes = usableDuration(s);
  const sets = e => setGroups(e).map(g => (g.weight ? `${fmtNum(g.weight)} ${unitLabel(e.unit)} × ${g.reps.join(", ")}` : S.reps(g.reps.join(", ")))).join("; ");
  const done = s.entries.map(e => [e.exerciseName, sets(e)]).filter(([, text]) => text);
  sheet(h("div", { class: "stack fd-form" },
    h("section", { class: "panel fd-facts" }, fact(S.workoutDate, fmtShortDate(s.startedAt)), fact(S.workoutTime, minutes ? S.minutes(Math.round(minutes)) : "–"), fact(S.workoutVolume, lifted(sessionStats(s).volume)), fact(S.workoutExercises, String(done.length))),
    done.length ? group(done.map(([name, text]) => h("div", { class: "fd-row" }, h("span", { class: "grow" }, h("span", {}, name), h("small", {}, text))))) : null),
  { title: s.programName || S.workout, full: true });
}

/** Столбцы по неделям. Пустая неделя — тонкая черта, чтобы пропуск было видно. */
function weeksChart(weeks) {
  const S = foodStrings(), top = Math.max(3, ...weeks.map(w => w.count));
  return h("div", { class: "ad-chart", role: "img", "aria-label": S.weeksLabel(weeks.map(w => `${fmtShortDate(w.t)}: ${w.count}`).join(", ")) },
    h("div", { class: "ad-weeks" }, weeks.map(w => h("div", { class: "ad-week" + (w.count ? "" : " none") }, w.count ? h("small", {}, String(w.count)) : null,
      h("span", { style: `height:${w.count ? Math.round(w.count / top * PLOT) : 3}px` })))),
    h("div", { class: "ad-ends" }, h("small", {}, fmtShortDate(weeks[0].t)), h("small", {}, S.thisWeek)));
}

function workoutsBlock(workouts) {
  const S = foodStrings(), stats = workoutStats(workouts, Date.now());
  if (!stats.total) return [group(h("p", { class: "fd-row muted" }, S.noWorkouts), { title: S.workouts })];
  const rows = s => row(s.programName || S.workout, () => openWorkout(s), { sub: [fmtShortDate(s.startedAt), usableDuration(s) ? S.minutes(Math.round(usableDuration(s))) : ""].filter(Boolean).join(", ") });
  let shown = PAGE;
  const recent = h("div", {}), more = h("button", { class: "btn fd-quiet ad-more", type: "button", onclick: () => { shown += PAGE * 4; paint(); } }, S.showMore);
  const paint = () => { clear(recent).append(group(workouts.slice(0, shown).map(rows), { title: S.recentWorkouts })); more.hidden = shown >= workouts.length; };
  paint();
  return [
    h("section", { class: "fd-section" }, h("h2", {}, S.workouts), h("div", { class: "panel ad-train" },
      h("p", { class: "fd-total" }, h("strong", {}, String(stats.month)), h("span", { class: "muted" }, S.perMonth(stats.month))),
      weeksChart(stats.weeks),
      h("div", { class: "fd-facts" }, fact(S.factLast, fmtRelativeDate(stats.last)), fact(S.factTotal, String(stats.total)),
        fact(S.factTime, stats.minutes ? S.minutes(stats.minutes) : "–"), fact(S.factVolume, lifted(stats.volume))))),
    h("div", { class: "stack" }, recent, more)
  ];
}

function spendBlock(p) {
  const S = foodStrings(), { usage } = access, sum = spending(usage?.[p.uid]);
  if (!sum.count && !p.open) return null;
  if (!usage) return group(line(S.spentAll, "–"), { title: S.spend });
  if (!sum.count) return group(h("p", { class: "fd-row muted" }, S.spentNone), { title: S.spend });
  const since = new Date(countedSince(usage) + "T12:00").getTime(), date = new Date(since).getFullYear() === new Date().getFullYear() ? fmtShortDate : fmtDate;
  return group([...sum.months.slice(0, 6).map(m => line(monthName(m.month), money(m.cost), S.counts(m.count))), sum.months.length > 1 ? line(S.spentAll, money(sum.cost), S.counts(sum.count)) : null],
    { title: S.spend, note: S.spentNote(date(since)) });
}

function accessBlock(p) {
  const S = foodStrings();
  if (p.me) return null;
  const input = h("input", { type: "checkbox", class: "ios-switch", checked: !!p.open, "aria-label": S.accessFor(p.email || p.name), onchange: async () => {
    input.disabled = true;
    try { await (input.checked ? allow(p) : revoke(p)); haptic("success"); }
    catch (err) { input.checked = !input.checked; failed(err); }
    input.disabled = false;
  } });
  return group(h("div", { class: "fd-row" }, h("span", { class: "grow" }, S.foodAccess), h("label", { class: "ad-switch" }, input)), { note: p.open ? null : S.checkEmail });
}

export function openPerson(uid) {
  const S = foodStrings(), find = () => access.users.find(p => p.uid === uid);
  const p = find();
  const door = h("div", {}), train = h("div", { class: "stack" }, h("p", { class: "muted ad-wait", role: "status" }, S.loading)), spend = h("div", {});
  const box = h("div", { class: "stack fd-form ad-person" },
    h("div", { class: "ad-who" }, avatar(p, "big"), h("h3", {}, called(p)), h("p", { class: "muted" }, mail(p)),
      p.seen ? h("small", { class: "muted" }, S.lastSeen(fmtRelativeDate(p.seen))) : null),
    door, train, spend);

  let was = null;
  const paint = () => {
    const now = find();
    if (!now) { sh.close(); return; } // аккаунт удалили
    if (was !== !!now.open) { was = !!now.open; clear(door).append(accessBlock(now) || ""); }
    clear(spend).append(spendBlock(now) || "");
  };
  let known = ""; // идущая тренировка меняет базу на каждом подходе, а список готовых от этого не перерисовываем
  const showWorkouts = map => {
    clearTimeout(timer);
    const workouts = readWorkouts(map), next = JSON.stringify(workouts);
    if (next !== known) { known = next; clear(train).append(...workoutsBlock(workouts)); }
  };
  const noAnswer = () => clear(train).append(group(h("p", { class: "fd-row muted", role: "status" }, S.workoutsFail), { title: S.workouts }));
  const timer = setTimeout(noAnswer, 10000);
  const offs = [
    watchRoot(`users/${uid}/sessions`, showWorkouts, e => { clearTimeout(timer); console.warn("workouts:", e?.code || e); noAnswer(); }),
    onAccess(paint)
  ];
  const sh = sheet(box, { title: called(p), full: true, onClose: () => { clearTimeout(timer); for (const off of offs) off(); } });
  sh.el.classList.add("ad-sheet");
  paint();
}
