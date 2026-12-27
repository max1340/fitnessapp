// Local recovery only. Keep snapshots out of the offline queue's localStorage quota.
const DAY = 86400000;
let opening;
function openDatabase() {
  return opening ??= new Promise((resolve, reject) => {
    const req = indexedDB.open("fitness-recovery", 1);
    req.onupgradeneeded = () => {
      const store = req.result.createObjectStore("copies", { keyPath: ["owner", "key"] });
      store.createIndex("owner", "owner");
    };
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      req.result.onversionchange = () => { req.result.close(); opening = null; };
      resolve(req.result);
    };
  }).catch(error => { opening = null; throw error; });
}

async function change(owner, operation) {
  if (!owner) throw new Error("No backup owner");
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("copies", "readwrite");
    const store = tx.objectStore("copies");
    let result;
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(tx.error || new Error("Backup aborted"));
    const request = store.index("owner").getAll(owner);
    request.onsuccess = () => {
      const rows = request.result.sort((a,b) => b.time - a.time);
      try { result = operation(store, rows); }
      catch (err) { tx.abort(); reject(err); }
    };
  });
}

/** Местные сутки пользователя. */
const localDay = time => {
  const d = new Date(time);
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(n => String(n).padStart(2, "0")).join("-");
};

const list = v => Object.values(v && typeof v === "object" ? v : {});

function parseBackup(json) {
  try {
    const data = JSON.parse(json);
    if (!data || !Array.isArray(data.sessions)) return null;
    const sessions = new Map(data.sessions.map(s => [s.id, {
      done: s.status === "done",
      sets: list(s.entries).reduce((n, e) => n + list(e?.sets).filter(x => x?.done).length, 0)
    }]));
    return { sessions, food: list(data.food).length, sizes: ["exercises", "programs", "bodyweightLog"].map(k => list(data[k]).length) };
  } catch { return null; }
}

/**
 * Можно ли заменить копию дня новым состоянием. Пустое или заметно урезанное состояние
 * (пропали тренировки, подходы или целые разделы) не должно вытеснять хорошую копию.
 */
function canReplace(oldJson, newJson) {
  const next = parseBackup(newJson);
  if (!next?.sessions.size && !next?.food) return false;
  const prev = parseBackup(oldJson);
  if (!prev) return true;
  let done = 0, missing = 0, sets = 0, keptSets = 0;
  for (const [id, old] of prev.sessions) {
    if (!old.done) continue;
    done++;
    const now = next.sessions.get(id);
    if (!now) { missing++; continue; }
    sets += old.sets;
    keptSets += Math.min(old.sets, now.sets);
  }
  // Удаление отдельной тренировки — обычное действие; потеря большей части — нет.
  const allowed = done < 4 ? 0 : Math.max(1, Math.floor(done * 0.1));
  return missing <= allowed && keptSets >= sets * 0.9 && (prev.food < 4 || next.food >= prev.food / 2) &&
    prev.sizes.every((size, i) => next.sizes[i] >= size / 2);
}

export function keepCopy(owner, kind, json, time = Date.now()) {
  const daily = kind === "daily";
  const key = daily ? "daily-" + localDay(time) : (crypto.randomUUID?.() ?? time + "-" + Math.random());
  return change(owner, (store, rows) => {
    // Старые записи имеют ключ по номеру суток UTC, поэтому ищем и по местной дате записи.
    const same = daily && (rows.find(r => r.key === key) ||
      rows.find(r => r.kind === "daily" && localDay(r.time) === localDay(time)));
    if (same) {
      if (time < same.time || !canReplace(same.json, json)) return;
      store.put({ owner, key: same.key, kind, time, json });
      return same.key;
    }
    store.put({ owner, key, kind, time, json });
    if (kind !== "trash") {
      for (const row of rows.filter(r => r.kind === kind).slice(daily ? 6 : 2))
        store.delete([owner, row.key]);
    }
    return key;
  });
}

export function loadCopies(owner) {
  return change(owner, (store, rows) => {
    const live = [];
    for (const row of rows) {
      if (row.kind === "trash" && Date.now() - row.time >= 30 * DAY) store.delete([owner, row.key]);
      else live.push(row);
    }
    return live;
  });
}

export function forgetCopies(owner, key) {
  return change(owner, (store, rows) => {
    for (const row of rows) if (key === undefined || row.key === key) store.delete([owner, row.key]);
  });
}
