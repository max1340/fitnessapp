// Калории и пульс с часов. Часы передают записи своему приложению (Zepp), оно — в Health Connect, а оттуда их читает
// APK с версии 1.6.0: объект FitnessHealth (HealthBridge.java). Приложение отдаёт записи как есть; к какой тренировке
// они относятся, решает страница. Итог хранится в самой тренировке: watch: { kcal, hr, max }; читает его js/watchData.js.
import { state, addWatchData } from "./store.js";
import { lsGetUser, lsSetUser } from "./db.js";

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
  remember({ on: true, tried: [] });
  syncWatch({ now: true });
  return true;
}
export const turnWatchOff = () => remember({ on: false });

let lastId = 0, running = false, lastSync = 0;
const mark = s => `${s.id}:${s.startedAt}:${s.finishedAt}`; // исправили время — стоит поискать ещё раз

/** Ищет данные для недавних тренировок. Вызывается при открытии приложения и возвращении в него. */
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
      const id = ++lastId;
      const data = await answer(d => d.id === id, () => call("read", id, s.startedAt - AROUND, endOf(s) + AROUND), 60000);
      if (state.user?.uid !== owner || !watchOn()) return;
      if (!data?.ok) return; // приложение свернули или Health Connect занят: попробуем в следующий раз
      const found = measure(data, s);
      if (!found) {
        if (age(s) >= RECENT) remember({ tried: [...(memory().tried || []), mark(s)].slice(-100) });
      } else if (["kcal", "hr", "max"].some(k => k in found && found[k] !== s.watch?.[k])) await addWatchData(s, { ...s.watch, ...found });
    }
  } catch (e) {
    console.warn("watch:", e);
  } finally {
    running = false;
  }
}

document.addEventListener("visibilitychange", () => { if (!document.hidden) syncWatch(); });
