// Расчёты, которые ещё не стали записями. Снимок сразу ложится в IndexedDB, поэтому расчёт переживает закрытый
// лист, убранный телефон и пропавшую сеть: он продолжится при следующем открытии и сам станет записью.
import { uid } from "./store.js";
import { getLang } from "./i18n.js";
import { saveJob, loadJobs, forgetJob } from "./foodPhotos.js";
import { calculate, canCount } from "./foodKeys.js";

const RETRY = new Set(["network", "timeout", "busy", "limit"]); // пройдёт само
const MAX_TRIES = 4; // кроме обрывов связи: каждая попытка может стоить денег

/**
 * Расчёт: { id, t, base64, hint, items, title, run, answer, error, tries }. id — будущая запись дневника.
 * view — { update(), touched() } открытого листа; пока он есть, готовый ответ ждёт решения человека.
 */
const jobs = new Map();
const running = new Map(); // id → AbortController
let owner = null, finished = () => {}, changed = () => {};

export const pendingJobs = () => [...jobs.values()];
export const isRunning = job => !!job && running.has(job.id);

const persist = ({ view, ...job }) => saveJob(owner, job).catch(e => console.warn("food job:", e));

export function addJob(job) {
  jobs.set(job.id, { hint: "", items: [], title: "", run: "", answer: null, error: null, tries: 0, view: null, ...job });
  return jobs.get(job.id);
}

export function dropJob(id) {
  running.get(id)?.abort();
  running.delete(id);
  if (!jobs.delete(id)) return;
  forgetJob(owner, id).catch(() => {});
  changed();
}

/** Лист закрыт, ответ есть — записываем в дневник. */
function settle(job) {
  if (jobs.get(job.id) === job && !job.view && !isRunning(job) && job.answer?.isFood) { finished(job); dropJob(job.id); }
}

export function closeView(job) {
  job.view = null;
  settle(job);
  changed();
}

/** Новый вопрос к ИИ. Если ответ на прежний (run) у сервера уже готов, повтор ничего не стоит. */
export function ask(job, { hint, items, title }) {
  Object.assign(job, { hint, items, title, run: uid(), answer: null, tries: 0 });
  return run(job);
}

export async function run(job) {
  if (isRunning(job) || !jobs.has(job.id)) return;
  const controller = new AbortController();
  running.set(job.id, controller);
  job.error = null;
  persist(job);
  job.view?.update();
  changed();
  try {
    job.answer = await calculate({ ...job, lang: getLang(), signal: controller.signal });
  } catch (e) {
    if (!e.code) console.error("food job:", e);
    job.error = { code: e.code || "request", detail: String(e.code ? e.detail || "" : e.message) };
    if (e.code !== "network" && e.code !== "nokey") job.tries++;
  }
  if (jobs.get(job.id) !== job || running.get(job.id) !== controller) return; // удалили во время расчёта
  running.delete(job.id);
  persist(job);
  job.view?.update();
  settle(job);
  changed();
}

export function resumeJobs() {
  if (!navigator.onLine) return;
  for (const job of jobs.values()) {
    if (isRunning(job) || job.view?.touched()) continue;
    if (job.answer) { settle(job); continue; }
    const code = job.error?.code;
    if (!code || (RETRY.has(code) && job.tries < MAX_TRIES) || (code === "nokey" && canCount())) run(job);
  }
}

/** done(job) превращает готовый расчёт в запись, change() перерисовывает экран. */
export async function startJobs(user, { done, change }) {
  owner = user; finished = done; changed = change;
  const saved = await loadJobs(user).catch(() => []);
  if (owner !== user) return;
  for (const job of saved) if (!jobs.has(job.id)) addJob(job);
  changed();
  resumeJobs();
}

/** Выход из аккаунта: незаконченное лежит в IndexedDB и продолжится после входа. */
export function stopJobs() {
  owner = null; finished = changed = () => {};
  for (const controller of running.values()) controller.abort();
  running.clear();
  jobs.clear();
}

window.addEventListener("online", resumeJobs);
document.addEventListener("visibilitychange", () => { if (!document.hidden) resumeJobs(); });
