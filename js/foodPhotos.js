// Фото еды: уменьшение перед отправкой, миниатюры для дневника и снимки незаконченных расчётов. Всё лежит только
// на этом устройстве (IndexedDB): в облаке и в localStorage фото быстро съели бы место тренировок.
const FULL = 1280, THUMB = 320; // длинная сторона, px

function toJpeg(img, maxSide, quality) {
  const k = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(img.naturalWidth * k));
  canvas.height = Math.max(1, Math.round(img.naturalHeight * k));
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff"; // прозрачный PNG в JPEG иначе станет чёрным
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) =>
    canvas.toBlob(b => (b ? resolve(b) : reject(new Error("toBlob"))), "image/jpeg", quality));
}

const toBase64 = blob => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result).split(",")[1]);
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(blob);
});

/** Файл с камеры → { base64 для ИИ, thumb для дневника }. <img> сам учитывает поворот из EXIF. */
export async function preparePhoto(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    await new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = () => reject(new Error("image"));
      img.src = url;
    });
    return { base64: await toBase64(await toJpeg(img, FULL, 0.85)), thumb: await toJpeg(img, THUMB, 0.75) };
  } finally {
    URL.revokeObjectURL(url);
  }
}

let opening;
const openDatabase = () => opening ??= new Promise((resolve, reject) => {
  const req = indexedDB.open("fitness-food", 2);
  req.onupgradeneeded = () => { // ключ в обоих хранилищах: [uid, id приёма пищи]
    for (const name of ["photos", "jobs"]) if (!req.result.objectStoreNames.contains(name)) req.result.createObjectStore(name);
  };
  req.onerror = () => reject(req.error);
  req.onsuccess = () => {
    req.result.onversionchange = () => { req.result.close(); opening = null; };
    resolve(req.result);
  };
}).catch(error => { opening = null; throw error; });

async function run(name, mode, operation) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(name, mode);
    const request = operation(tx.objectStore(name));
    tx.oncomplete = () => resolve(request?.result);
    tx.onabort = () => reject(tx.error || new Error("Photo store aborted"));
  });
}

const ofOwner = owner => IDBKeyRange.bound([owner, ""], [owner, "\uffff"]);

export const savePhoto = (owner, id, blob) => run("photos", "readwrite", store => store.put(blob, [owner, id]));
export const loadPhoto = (owner, id) => run("photos", "readonly", store => store.get([owner, id]));
export const forgetPhotos = owner => Promise.all(["photos", "jobs"].map(name => run(name, "readwrite", store => store.delete(ofOwner(owner)))));

/** Незаконченные расчёты (foodJobs.js). */
export const saveJob = (owner, job) => run("jobs", "readwrite", store => store.put(job, [owner, job.id]));
export const loadJobs = owner => run("jobs", "readonly", store => store.getAll(ofOwner(owner)));
export const forgetJob = (owner, id) => run("jobs", "readwrite", store => store.delete([owner, id]));

/** Удаляет миниатюры записей, которых больше нет (удалены здесь или на другом устройстве). */
export async function prunePhotos(owner, keepIds) {
  const keys = await run("photos", "readonly", store => store.getAllKeys(ofOwner(owner)));
  const gone = keys.filter(([, id]) => !keepIds.has(id));
  if (gone.length) await run("photos", "readwrite", store => { for (const key of gone) store.delete(key); });
}
