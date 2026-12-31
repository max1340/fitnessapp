// Сохранение файлов на устройство и меню «Поделиться».
// В APK (android-webview) браузер не умеет ни того, ни другого: скачивание он молча пропускает, а
// navigator.share там нет. Поэтому с версии 1.4.0 приложение даёт странице объект FitnessFiles (FileBridge.java).
import { exportCsv, exportData } from "./store.js";
import { haptic, toast } from "./ui.js";
import { t } from "./i18n.js";

const today = () => new Date().toISOString().slice(0, 10);

const pack = file => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve({ name: file.name, type: file.type.split(";")[0], data: reader.result.split(",")[1] || "" });
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(file);
});
const packAll = async files => JSON.stringify(await Promise.all(files.map(pack)));

/** Сохраняет файл и сообщает, что вышло на самом деле. done — текст при успехе. */
export async function saveFile(file, done) {
  const app = window.FitnessFiles;
  if (app) {
    try {
      const packed = await packAll([file]);
      if (app.save(packed)) { haptic("success"); toast(done); }
      else if (!app.share(packed, file.name)) toast(t("files.failed")); // до Android 10 место выбирают в меню
    } catch { toast(t("files.failed")); }
    return;
  }
  if (/; wv\)/.test(navigator.userAgent)) { toast(t("files.oldApp")); return; }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(file);
  a.download = file.name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1500);
  haptic("success");
  toast(done);
}

export const saveCsv = done =>
  saveFile(new File([exportCsv()], `fitness-history-${today()}.csv`, { type: "text/csv;charset=utf-8" }), done);

export const saveJson = (json = exportData(), name = `fitness-backup-${today()}.json`) =>
  saveFile(new File([json], name, { type: "application/json" }), t("files.backupSaved"));

export const canShareFiles = () => !!(window.FitnessFiles || (navigator.share && navigator.canShare));

/** false — меню «Поделиться» не открылось. Если человек сам его закрыл, это не ошибка. */
export async function shareFiles(files, title) {
  try {
    if (window.FitnessFiles) return window.FitnessFiles.share(await packAll(files), title);
    if (!canShareFiles() || !navigator.canShare({ files })) return false;
    await navigator.share({ files, title });
    haptic("success");
    return true;
  } catch (e) {
    return e?.name === "AbortError";
  }
}
