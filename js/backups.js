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

export function keepCopy(owner, kind, json, time = Date.now()) {
  const key = kind === "daily" ? "daily-" + Math.floor(time / DAY) : (crypto.randomUUID?.() ?? time + "-" + Math.random());
  return change(owner, (store, rows) => {
    if (kind === "daily" && rows.some(r => r.key === key)) return;
    store.put({ owner, key, kind, time, json });
    if (kind !== "trash") {
      for (const row of rows.filter(r => r.kind === kind).slice(kind === "daily" ? 6 : 2))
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
