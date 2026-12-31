// Слой доступа к Firebase Realtime Database с локальным офлайн-кэшем и очередью досинхронизации.
// Все данные пользователя лежат строго в fitnessApp/users/{uid}/..., доступ ограничен правилами БД (database.rules.json).
// Локальные ключи имеют префикс fitness:{uid}: — данные одного аккаунта никогда не попадают другому на том же устройстве.
import { getDatabase, ref, set, remove, update, onValue, runTransaction, query, orderByChild, limitToLast } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";
import { firebaseConfig, ROOT_COLLECTION } from "../firebase-config.js";
import { app, auth } from "./auth.js";

const db = getDatabase(app, firebaseConfig.databaseURL);

let currentUserId = null;

/** Допустимый uid Firebase Auth: только латиница/цифры/_/- (защита от подстановки в путь). */
const isValidUid = v => typeof v === "string" && /^[A-Za-z0-9_-]{6,128}$/.test(v);

export function setSpaceUser(uid) {
  currentUserId = isValidUid(uid) ? uid : null;
  notifyQueueChange();
}

export function getSpaceUser() {
  return currentUserId;
}

const getBasePath = () => {
  if (!currentUserId) throw new Error("No authenticated user");
  return `${ROOT_COLLECTION}/users/${currentUserId}`;
};

/** Префикс всех локальных ключей пользователя: fitness:{uid}: */
export const lsPrefix = (uid = currentUserId) => `fitness:${uid}:`;
const cacheKey = name => `${lsPrefix()}cache:${name}`;
const queueKey = () => `${lsPrefix()}queue`;

// Keep failed writes available for retry within the current tab, scoped by account.
const volatileQueues = new Map();
const failedCaches = new Set();
export function storageWarning() {
  return !!currentUserId && (volatileQueues.has(currentUserId) ||
    [...failedCaches].some(key => key.startsWith(lsPrefix())));
}

export let persistence = "persistent";
try {
  const testKey = "__fitness_test__";
  localStorage.setItem(testKey, "1");
  localStorage.removeItem(testKey);
} catch {
  persistence = "memory";
}

/** Обычное хранилище на пользователя (настройки, вес тела): fitness:{uid}:{name}. */
export function lsGetUser(uid, name) {
  if (persistence !== "persistent" || !isValidUid(uid)) return null;
  try { return localStorage.getItem(`${lsPrefix(uid)}${name}`); } catch { return null; }
}
export function lsSetUser(uid, name, value) {
  if (persistence !== "persistent" || !isValidUid(uid)) return;
  try { localStorage.setItem(`${lsPrefix(uid)}${name}`, value); } catch { /* ignore */ }
}

/** Удаление всех локальных данных пользователя (при удалении аккаунта). */
export function clearLocalUserData(uid) {
  volatileQueues.delete(uid);
  for (const key of failedCaches) if (key.startsWith(lsPrefix(uid))) failedCaches.delete(key);
  if (persistence !== "persistent" || !isValidUid(uid)) return;
  try {
    const p = lsPrefix(uid);
    for (const k of Object.keys(localStorage)) if (k.startsWith(p)) localStorage.removeItem(k);
  } catch { /* ignore */ }
}

/** Данные старой версии (учётные данные, общий кэш) без привязки к uid удаляются при старте. */
(function purgeLegacyStorage() {
  if (persistence !== "persistent") return;
  try {
    for (const k of Object.keys(localStorage)) {
      if (k.startsWith("fitness.rtdb.") || k.startsWith("fitness.settings.v1") || k.startsWith("fitness.bodyweight.v1") ||
          k === "fitness.auth.v1" || k === "fitness.savedProfiles.v1") localStorage.removeItem(k);
    }
  } catch { /* ignore */ }
})();

function readCache(name) {
  if (persistence !== "persistent" || !currentUserId) return null;
  try {
    const raw = localStorage.getItem(cacheKey(name));
    return raw ? JSON.parse(raw) : null;
  } catch { return null; }
}

function writeCache(name, map) {
  if (persistence !== "persistent" || !currentUserId) return;
  const key = cacheKey(name);
  try {
    localStorage.setItem(key, JSON.stringify(map || {}));
    if (failedCaches.delete(key)) notifyQueueChange();
  } catch {
    failedCaches.add(key);
    notifyQueueChange();
  }
}

function readQueue() {
  if (volatileQueues.has(currentUserId)) return { ...volatileQueues.get(currentUserId) };
  if (persistence !== "persistent" || !currentUserId) return {};
  try { return JSON.parse(localStorage.getItem(queueKey()) || "{}"); }
  catch { return {}; }
}

const queueListeners = new Set();
export function onQueueChange(cb) {
  if (typeof cb === "function") queueListeners.add(cb);
  return () => queueListeners.delete(cb);
}

function notifyQueueChange() {
  const count = pendingCount();
  for (const cb of queueListeners) {
    try { cb(count); } catch (e) { console.error("queueListener error:", e); }
  }
}

function writeQueue(q) {
  if (!currentUserId) return;
  try {
    if (persistence === "memory") throw new Error("Storage unavailable");
    localStorage.setItem(queueKey(), JSON.stringify(q));
    volatileQueues.delete(currentUserId);
  } catch {
    volatileQueues.set(currentUserId, q);
  }
  notifyQueueChange();
}

function applyQueueToMap(name, baseMap) {
  const out = { ...(baseMap || {}) };
  const q = readQueue();
  for (const item of Object.values(q)) {
    if (item.name !== name) continue;
    if (item.op === "set" && item.data) out[item.id] = item.data;
    else if (item.op === "remove") delete out[item.id];
  }
  return out;
}

function hasPendingFor(name) {
  const q = readQueue();
  return Object.values(q).some(item => !name || item.name === name);
}

/** Количество неотправленных локальных записей текущего пользователя. */
export function pendingCount() {
  return Object.keys(readQueue()).length;
}

let opSeq = 0;
function enqueueOp(name, id, op, data = null) {
  const opId = globalThis.crypto?.randomUUID?.() ?? `${Date.now()}_${++opSeq}`;
  const q = readQueue();
  q[`${name}/${id}`] = { opId, name, id, op, data };
  writeQueue(q);

  const cached = readCache(name) || {};
  if (op === "set" && data) cached[id] = data;
  else if (op === "remove") delete cached[id];
  writeCache(name, cached);
  return opId;
}

function dequeueOp(name, id, opId) {
  const q = readQueue();
  const key = `${name}/${id}`;
  if (q[key] && (!opId || q[key].opId === opId)) {
    delete q[key];
    writeQueue(q);
  }
}

const colPath = name => `${getBasePath()}/${name}`;
const docPath = (name, id) => `${getBasePath()}/${name}/${id}`;

/** Общая база упражнений (только чтение): fitnessApp/sharedExercises */
export function watchSharedExercises(cb) {
  if (!currentUserId) return () => {};
  const key = `${lsPrefix()}cache:shared`;
  if (persistence === "persistent") {
    try {
      const raw = localStorage.getItem(key);
      if (raw) cb(Object.values(JSON.parse(raw)));
    } catch { /* ignore */ }
  }
  const r = ref(db, `${ROOT_COLLECTION}/sharedExercises`);
  return onValue(r, snap => {
    const map = snap.val() || {};
    if (persistence === "persistent") {
      try { localStorage.setItem(key, JSON.stringify(map)); } catch { /* ignore */ }
    }
    cb(Object.entries(map).map(([id, val]) => ({ ...val, id: val.id || id })));
  }, () => {});
}

/** Узлы вне ветки пользователя (доступ к общему ключу ИИ, тренировки людей для владельца): без кэша и очереди. */
export const watchRoot = (path, cb, onError = () => {}) => onValue(ref(db, `${ROOT_COLLECTION}/${path}`), snap => cb(snap.val()), onError);
/** Последние n записей по полю field: ради одной строки не скачиваем всю историю. */
export const watchLast = (path, field, n, cb) => onValue(query(ref(db, `${ROOT_COLLECTION}/${path}`), orderByChild(field), limitToLast(n)), snap => cb(snap.val()), () => {});
export const updateRoot = updates => update(ref(db, ROOT_COLLECTION), updates);

/** Подписка на коллекцию в Realtime Database с мгновенной отдачей локального кэша. */
export function watchCollection(name, cb, onError) {
  const owner = currentUserId;
  const cached = readCache(name);
  if (cached || hasPendingFor(name)) {
    const merged = applyQueueToMap(name, cached);
    cb(Object.values(merged).map(d => ({ ...d })), true, hasPendingFor(name));
  }
  const r = ref(db, colPath(name));
  return onValue(r, snap => {
    if (currentUserId !== owner) return;
    const serverMap = snap.val() || {};
    const merged = applyQueueToMap(name, serverMap);
    writeCache(name, merged);
    const docs = Object.entries(merged).map(([id, val]) => ({ ...val, id: val.id || id }));
    cb(docs, false, hasPendingFor(name));
  }, err => onError && onError(err));
}

/** Запись документа в ветку текущего пользователя. */
export function saveDoc(name, obj) {
  const owner = currentUserId;
  const clean = JSON.parse(JSON.stringify(obj));
  const { id } = clean;
  const opId = enqueueOp(name, id, "set", clean);
  return set(ref(db, docPath(name, id)), clean).then(() => {
    if (owner === currentUserId) dequeueOp(name, id, opId);
  });
}

/** Удаление документа из ветки текущего пользователя. */
export function removeDoc(name, id) {
  const owner = currentUserId;
  const opId = enqueueOp(name, id, "remove", null);
  return remove(ref(db, docPath(name, id))).then(() => {
    if (owner === currentUserId) dequeueOp(name, id, opId);
  });
}

/** Массовая запись одним атомарным update внутри ветки пользователя. items: [[collection, obj], ...] */
export function bulkSave(items) {
  if (!items.length) return Promise.resolve();
  const owner = currentUserId;
  const basePath = getBasePath();
  const updates = {};
  const ops = [];
  for (const [name, obj] of items) {
    const clean = JSON.parse(JSON.stringify(obj));
    const opId = enqueueOp(name, clean.id, "set", clean);
    updates[`${name}/${clean.id}`] = clean;
    ops.push([name, clean.id, opId]);
  }
  return update(ref(db, basePath), updates).then(() => {
    if (owner !== currentUserId) return;
    for (const [name, id, opId] of ops) dequeueOp(name, id, opId);
  });
}

/** Массовое удаление одним атомарным update внутри ветки пользователя. items: [[collection, id], ...] */
export function bulkRemove(items) {
  if (!items.length) return Promise.resolve();
  const owner = currentUserId;
  const basePath = getBasePath();
  const updates = {};
  const ops = [];
  for (const [name, id] of items) {
    const opId = enqueueOp(name, id, "remove", null);
    updates[`${name}/${id}`] = null;
    ops.push([name, id, opId]);
  }
  return update(ref(db, basePath), updates).then(() => {
    if (owner !== currentUserId) return;
    for (const [name, id, opId] of ops) dequeueOp(name, id, opId);
  });
}

/**
 * Досинхронизация накопленных офлайн-изменений. Выполняется только когда auth готов
 * и текущий пользователь Firebase совпадает с владельцем очереди; пишет только в ветку этого uid.
 */
const flushing = new Map();
export function flushOfflineQueue() {
  const uid = currentUserId;
  if (!uid || auth.currentUser?.uid !== uid) return Promise.resolve(false);
  const q = readQueue();
  const entries = Object.values(q);
  if (!entries.length) return Promise.resolve(true);
  if (flushing.has(uid)) return flushing.get(uid);
  const updates = {};
  for (const item of entries) {
    updates[`${item.name}/${item.id}`] = item.op === "set" ? item.data : null;
  }
  const request = update(ref(db, `${ROOT_COLLECTION}/users/${uid}`), updates).then(() => {
    if (currentUserId === uid) for (const item of entries) dequeueOp(item.name, item.id, item.opId);
    return true;
  }).catch(e => {
    console.warn("Офлайн-очередь будет отправлена позже:", e);
    return false;
  }).finally(() => flushing.delete(uid));
  flushing.set(uid, request);
  return request;
}

/** Ожидание синхронизации очереди до timeoutMs. Возвращает true, если очередь пуста. */
export async function waitForSync(timeoutMs = 8000) {
  const t0 = Date.now();
  while (pendingCount() > 0 && Date.now() - t0 < timeoutMs) {
    await Promise.race([flushOfflineQueue(), new Promise(r => setTimeout(r, timeoutMs))]);
    if (pendingCount() > 0) await new Promise(r => setTimeout(r, 500));
  }
  return pendingCount() === 0;
}

/** Удаление всей ветки пользователя fitnessApp/users/{uid} (нужна сеть: иначе ошибка сети). */
export function deleteUserBranch() {
  const uid = currentUserId;
  if (!uid || auth.currentUser?.uid !== uid) return Promise.reject(new Error("No authenticated user"));
  // A local timeout cannot cancel a queued Firebase deletion. Wait for acknowledgement.
  return remove(ref(db, `${ROOT_COLLECTION}/users/${uid}`));
}

if (typeof window !== "undefined") {
  window.addEventListener("online", () => {
    flushOfflineQueue();
    notifyQueueChange();
  });
  window.addEventListener("offline", () => notifyQueueChange());
  window.addEventListener("storage", e => {
    if (e.key && e.key === queueKey()) notifyQueueChange();
  });
}

// Do not let a stale history editor or a restore replace a newer remote document.
export async function guardedWrite(owner, name, id, value, accept) {
  await auth.authStateReady?.(); // экран открывается раньше, чем подтверждён вход
  if (!owner || currentUserId !== owner || auth.currentUser?.uid !== owner)
    throw new Error("Account changed");
  const path = ref(db, docPath(name, id));
  const clean = JSON.parse(JSON.stringify(value));
  const result = await runTransaction(path, current => {
    if (currentUserId !== owner || auth.currentUser?.uid !== owner ||
        readQueue()[name + "/" + id] || !accept(current)) return;
    return clean;
  }, { applyLocally: false });
  return result.committed && currentUserId === owner;
}
