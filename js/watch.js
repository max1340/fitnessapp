// Калории и пульс с часов. Часы передают записи своему приложению (Zepp), оно — в Health Connect, а оттуда их читает
// APK с версии 1.6.0: объект FitnessHealth (HealthBridge.java). Приложение отдаёт записи как есть; к какой тренировке
// они относятся, решает страница. Итог хранится в самой тренировке: watch: { kcal, hr, max }, а расход за целые дни —
// в документе meta/watchDays. Читает и то и другое js/watchData.js.
import { state, addWatchData, addWatchDays } from "./store.js";
import { lsGetUser, lsSetUser } from "./db.js";
import { GOALS_ID, addDays } from "./food.js";
import { readGoals, restUse } from "./foodPlan.js";
import { averageDays, dayKey } from "./watchData.js";

const MIN = 60000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const AROUND = 2 * HOUR;  // часы могли включить раньше или выключить позже
const LONGEST = 8 * HOUR; // дольше — это забытая тренировка
const RECENT = 3 * DAY;   // столько ждём данных: Zepp передаёт их с задержкой и по частям
const HISTORY = 30 * DAY; // старше Health Connect не отдаёт

/* ---------- Что относится к тренировке ---------- */
const overlap = (a, b) => Math.max(0, Math.min(a.to, b.to) - Math.max(a.from, b.from));
const span = r => r.to - r.from;
const best = (list, score) => list.reduce((top, x) => (score(x) > (top ? score(top) : 0) ? x : top), null);

/** Калории за время win: запись о самой тренировке точнее всего, затем поминутные, затем доля более длинной. */
const wholeKcal = (list, win) => best(list.filter(r => overlap(r, win) >= 0.9 * Math.max(span(r), span(win))), r => r.kcal)?.kcal || 0;
function partKcal(list, win) {
  const share = r => r.kcal * overlap(r, win) / span(r);
  const short = list.filter(r => span(r) <= 15 * MIN).reduce((sum, r) => sum + share(r), 0);
  return short || Math.max(0, ...list.filter(r => span(r) > 15 * MIN && span(r) <= LONGEST).map(share));
}

const endOf = s => Number.isFinite(s.finishedAt) && s.finishedAt > s.startedAt ? s.finishedAt : s.startedAt + (Number(s.durationMin) || 0) * MIN;

/** Записи Health Connect → { kcal, hr, max }: только то, что нашлось; null — ничего. */
export function measure(data, session) {
  const own = { from: session.startedAt, to: endOf(session) };
  const list = name => (Array.isArray(data?.[name]) ? data[name] : []);
  const records = name => list(name).filter(r => span(r) > 0);
  const workout = best(records("sessions").filter(r => overlap(r, own) >= span(own) / 2), r => overlap(r, own));
  const beats = new Map(); // приложение → удары за время тренировки
  for (const { app, points = [] } of list("heart"))
    for (let i = 0; i + 1 < points.length; i += 2)
      if (points[i] >= own.from && points[i] <= own.to && points[i + 1] >= 30 && points[i + 1] <= 240) {
        if (!beats.has(app)) beats.set(app, []);
        beats.get(app).push(points[i + 1]);
      }
  // Шаги и калории может писать и сам телефон. Берём одно приложение, иначе одно и то же сложится дважды.
  const app = workout?.app ?? best([...beats.keys()], a => beats.get(a).length) ?? best([...records("active"), ...records("total")], r => overlap(r, own))?.app;
  const active = records("active").filter(r => r.app === app), total = records("total").filter(r => r.app === app);
  const win = workout && span(workout) <= 1.5 * span(own) ? workout : own;
  const kcal = Math.round(wholeKcal(active, win) || wholeKcal(total, win) || partKcal(active, win) || partKcal(total, win));
  const pulse = beats.get(app) || [];
  const found = {};
  if (kcal > 0 && kcal < 10000) found.kcal = kcal;
  if (pulse.length >= 3) {
    found.hr = Math.round(pulse.reduce((sum, x) => sum + x, 0) / pulse.length);
    found.max = pulse.reduce((top, x) => Math.max(top, x), 0);
  }
  return Object.keys(found).length ? found : null;
}

/* ---------- Целый день ---------- */
const SHORT = 15 * MIN;
const ZEPP = "com.huami.watch.hmwatchmanager";

/**
 * Записи Health Connect → расход за время win (день или его начало): { a | t, m, h }, см. readDays. null — по ним не понять.
 * Одни приложения пишут калории поминутно, другие одной записью за день, третьи только за тренировки: третьи дню не годятся.
 * Zepp пишет в «общие калории» отдельные отрезки движения, и покоя в них нет, хотя по правилам Health Connect должен быть.
 * В «активных» у него только тренировки, они же есть и среди отрезков.
 */
export function measureDay(data, win) {
  const list = name => (Array.isArray(data?.[name]) ? data[name] : []);
  const inside = name => list(name).filter(r => span(r) > 0 && overlap(r, win) > 0);
  const pulse = new Map(); // приложение → часы дня, в которые есть пульс
  for (const { app, points = [] } of list("heart"))
    for (let i = 0; i + 1 < points.length; i += 2)
      if (points[i] >= win.from && points[i] < win.to) pulse.set(app, (pulse.get(app) || new Set()).add(Math.floor((points[i] - win.from) / HOUR)));
  const records = [...inside("active"), ...inside("total")];
  const app = best([...pulse.keys()], a => pulse.get(a).size) ?? best(records, r => overlap(r, win))?.app;
  const workouts = inside("sessions");

  /** Часы дня, в которые есть такие записи. */
  const hoursOf = rows => {
    const hours = new Set();
    for (const r of rows) for (let t = Math.max(r.from, win.from); t < Math.min(r.to, win.to); t += HOUR / 2) hours.add(Math.floor((t - win.from) / HOUR));
    return hours;
  };
  const allDay = rows => rows.some(r => span(r) >= 3 * HOUR && overlap(r, win) >= span(win) / 2) ||
    hoursOf(rows.filter(r => r.kcal > 0 && span(r) < 3 * HOUR && !workouts.some(w => overlap(r, w) >= span(r) / 2))).size >= 4;

  /** Сумма по минутам. Длинная запись может включать короткие внутри неё: добавляем только то, чего в них нет. */
  const sumOf = rows => {
    const minutes = new Float64Array(Math.ceil(span(win) / MIN)), covered = new Uint8Array(minutes.length);
    const each = (r, fn) => {
      const from = Math.max(r.from, win.from), to = Math.min(r.to, win.to);
      for (let i = Math.floor((from - win.from) / MIN); i < minutes.length && win.from + i * MIN < to; i++)
        fn(i, Math.min(to, win.from + (i + 1) * MIN) - Math.max(from, win.from + i * MIN));
    };
    const put = (r, kcal) => each(r, (i, ms) => { minutes[i] += kcal * ms / span(r); covered[i] = 1; });
    for (const r of rows.filter(r => span(r) <= SHORT)) put(r, r.kcal);
    for (const r of rows.filter(r => span(r) > SHORT).sort((a, b) => span(a) - span(b))) {
      let known = 0;
      each(r, (i, ms) => { known += minutes[i] * ms / MIN; });
      put(r, Math.max(0, r.kcal * overlap(r, win) / span(r) - known) * span(r) / overlap(r, win));
    }
    return { kcal: Math.round(minutes.reduce((sum, x) => sum + x, 0)), m: covered.reduce((sum, x) => sum + x, 0) };
  };

  const pieces = app === ZEPP ? inside("total").filter(r => r.app === app) : [];
  if (pieces.length) {
    const { kcal, m } = sumOf([...pieces, ...inside("active").filter(r => r.app === app && span(r) > SHORT)]);
    if (m < 0.8 * span(win) / MIN && kcal > 0 && kcal <= 8000) return { a: kcal, m, h: (pulse.get(app) || hoursOf(pieces)).size };
  }
  for (const [name, key, most] of [["active", "a", 8000], ["total", "t", 14000]]) {
    const rows = inside(name).filter(r => r.app === app);
    if (!allDay(rows)) continue;
    const { kcal, m } = sumOf(rows), h = (pulse.get(app) || hoursOf(rows)).size;
    if (kcal > 0 && kcal <= most) return { [key]: kcal, m, h };
  }
  return null;
}

/** Средний расход за день по часам начиная с from: { count, use, move }. use — 0, если о человеке не знаем рост, возраст или вес. */
export function spentPerDay(from) {
  const now = Date.now(), kg = state.bodyweightLog.at(-1)?.weight || Number(state.settings.bodyweightKg) || 0;
  return averageDays(state.watchDays, restUse(readGoals(state.food.find(d => d.id === GOALS_ID)), kg, now), now, from);
}

/* ---------- Связь с приложением ---------- */
const call = (name, ...args) => { try { return window.FitnessHealth?.[name](...args); } catch (e) { console.warn("FitnessHealth:", e); return undefined; } };

/** Память этого телефона и этого аккаунта: включено ли чтение и у каких старых тренировок данных не нашлось. */
function memory() {
  try { return JSON.parse(lsGetUser(state.user?.uid, "watch")) || {}; } catch { return {}; }
}
const remember = patch => lsSetUser(state.user?.uid, "watch", JSON.stringify({ ...memory(), ...patch }));

export const watchAvailable = () => !!call("available");
export const watchOn = () => !!memory().on && !!call("granted");

/** Ждёт ответа приложения; null — не дождались. */
const answer = (fits, start, wait) => new Promise(resolve => {
  const finish = value => { clearTimeout(timer); window.removeEventListener("fitness-health", hear); resolve(value); };
  const hear = e => { if (fits(e.detail || {})) finish(e.detail); };
  const timer = setTimeout(() => finish(null), wait);
  window.addEventListener("fitness-health", hear);
  start();
});

/** Включает чтение; если Android ещё не разрешил, спрашивает. → получилось ли. */
export async function turnWatchOn() {
  const owner = state.user?.uid;
  if (!call("granted")) await answer(d => "granted" in d, () => call("ask"), 5 * MIN);
  if (!owner || state.user?.uid !== owner || !call("granted")) return false;
  remember({ on: true, tried: [], readDays: [] });
  syncWatch({ now: true });
  return true;
}
export const turnWatchOff = () => remember({ on: false });

let lastId = 0, running = false, lastSync = 0;
const mark = s => `${s.id}:${s.startedAt}:${s.finishedAt}`; // исправили время — стоит поискать ещё раз

/** Записи между from и to; null — приложение свернули, сменился аккаунт или Health Connect занят: попробуем в следующий раз. */
async function read(owner, from, to) {
  const id = ++lastId, data = await answer(d => d.id === id, () => call("read", id, from, to), 60000);
  return data?.ok && state.user?.uid === owner && watchOn() ? data : null;
}

/** Расход по дням: сегодня и три прошлых дня каждый раз, более ранние один раз. */
async function syncDays(owner) {
  const today = new Date().setHours(0, 0, 0, 0), found = {}, settled = [];
  for (let ago = 0; ago * DAY < HISTORY - DAY; ago++) {
    const from = addDays(today, -ago), key = dayKey(from), old = ago * DAY > RECENT;
    if (old && memory().readDays?.includes(key)) continue;
    const win = { from, to: Math.min(addDays(from, 1), from + DAY, Date.now()) }; // больше суток приложение не отдаёт, а осенью день длиннее
    if (win.to - win.from < HOUR) continue;
    const data = await read(owner, win.from, win.to);
    if (!data) break;
    const day = measureDay(data, win);
    if (day) found[key] = day;
    if (old) settled.push(key);
  }
  if (state.user?.uid !== owner) return;
  if (await addWatchDays(found) && settled.length) remember({ readDays: [...(memory().readDays || []), ...settled].slice(-60), days: undefined }); // days — список v98, те дни посчитаны неверно
}

/** Ищет данные для недавних тренировок и дней. Вызывается при открытии приложения и возвращении в него. */
export async function syncWatch({ now = false } = {}) {
  const owner = state.user?.uid;
  if (running || !owner || document.hidden || navigator.onLine === false || !watchOn() || (!now && Date.now() - lastSync < MIN)) return;
  running = true;
  lastSync = Date.now();
  try {
    const age = s => Date.now() - s.startedAt;
    const tried = memory().tried || [];
    const wanted = state.sessions.filter(s => s.status === "done" && age(s) > 0 && age(s) < HISTORY && endOf(s) > s.startedAt && endOf(s) - s.startedAt <= LONGEST &&
      (age(s) < RECENT || (!s.watch && !tried.includes(mark(s))))).sort((a, b) => b.startedAt - a.startedAt);
    for (const s of wanted) {
      const data = await read(owner, s.startedAt - AROUND, endOf(s) + AROUND);
      if (!data) return;
      const found = measure(data, s);
      if (!found) {
        if (age(s) >= RECENT) remember({ tried: [...(memory().tried || []), mark(s)].slice(-100) });
      } else if (["kcal", "hr", "max"].some(k => k in found && found[k] !== s.watch?.[k])) await addWatchData(s, { ...s.watch, ...found });
    }
    await syncDays(owner);
  } catch (e) {
    console.warn("watch:", e);
  } finally {
    running = false;
  }
}

document.addEventListener("visibilitychange", () => { if (!document.hidden) syncWatch(); });
