import { h, sheet, toast, confirmDialog } from "../ui.js";
import { state, changeHistory, importData, readBackup } from "../store.js";
import { forgetCopies, loadCopies } from "../backups.js";
import { isEn, t } from "../i18n.js";

const tr = (ru, en) => isEn() ? en : ru;
const unavailable = () => tr("Не удалось записать копию на устройство. Проверьте свободное место.", "Could not save a local backup. Check available storage.");
window.addEventListener("fitness-backup-error", () => toast(unavailable()));

export async function editHistory(original, replacement = null) {
  try {
    if (navigator.onLine === false) { toast(t("app.offline")); return false; }
    if (await changeHistory(original, replacement)) return true;
    toast(tr("Запись изменилась или ещё не синхронизирована. Откройте её заново.", "Workout changed or sync is pending. Reopen it."));
  } catch (error) {
    toast(error.name === "QuotaExceededError" ? unavailable() :
      tr("Не удалось изменить историю. Проверьте соединение.", "History update failed. Check your connection."));
  }
  return false;
}

function download(json) {
  const url = URL.createObjectURL(new Blob([json], {type:"application/json"}));
  const link = h("a", { href:url, download:"fitness-" + Date.now() + ".json" });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const recoveryTitle = () => tr("Копии и корзина", "Backups and trash");
export const recoverySub = () => tr("Вернуть удалённое или старую версию", "Restore deleted workouts or an older copy");

export function recoveryButton(className) {
  return h("button", { type:"button", class:className, onclick:openRecovery }, recoveryTitle());
}

export function openRecovery() {
  const owner = state.user?.uid;
  if (!owner) return;
  const list = h("div", { class:"stack" });
  const file = h("input", { type:"file", accept:".json,application/json", hidden:true });
  const info = h("p", {class:"muted"}, tr(
    "На этом устройстве хранятся 7 дневных копий и 3 копии перед изменениями. Удалённые тренировки доступны 30 дней. Восстановление добавляет недостающие записи, сохраняя текущие данные и настройки.",
    "This device keeps 7 daily and 3 pre-change backups. Deleted workouts are available for 30 days. Restore adds missing records and preserves current data and settings."));
  const dialog = sheet(h("div", {class:"stack"}, info, file,
    h("button", {type:"button", class:"btn", onclick:()=>file.click()}, t("settings.importJsonBtn")), list),
    {title:recoveryTitle()});
  const valid = () => !dialog.closed && state.user?.uid === owner;
  let busy = false;
  async function restore(json, key) {
    if (!valid() || busy) return;
    busy = true;
    try {
      readBackup(json);
      if (!await confirmDialog(t("settings.importConfirm"), {ok:t("settings.importOk")}) || !valid()) return;
      const n = await importData(json, owner);
      if (key && n) await forgetCopies(owner, key);
      if (!valid()) return;
      toast(t("settings.importedToast", {n}));
      await paint();
    } catch (err) { toast(t("settings.importError", {msg:err.message})); }
    finally { busy = false; }
  }
  file.onchange = async () => {
    const input = file.files[0];
    file.value = "";
    if (!input) return;
    try { await restore(await input.text()); }
    catch (error) { toast(t("settings.importError", {msg:error.message})); }
  };
  async function paint() {
    const rows = await loadCopies(owner);
    if (!valid()) return;
    list.replaceChildren();
    for (const trash of [true,false]) {
      list.append(h("strong", {}, trash ? tr("Корзина","Trash") : tr("Копии","Backups")));
      const group = rows.filter(r => (r.kind === "trash") === trash);
      if (!group.length) list.append(h("small", {class:"muted"}, tr("Пока пусто","Empty")));
      for (const row of group) {
        const data = JSON.parse(row.json);
        const title = trash ? data.sessions[0].programName :
          (row.kind === "daily" ? tr("Дневная","Daily") : tr("До изменений","Before changes")) + " · " + data.sessions.length;
        list.append(h("div", {class:"stack"},
          h("span", {}, title + " · " + new Date(trash ? data.sessions[0].startedAt : row.time).toLocaleString()),
          h("div", {class:"row gap"},
            h("button", {type:"button",class:"btn",onclick:()=>restore(row.json, trash ? row.key : null)}, tr("Восстановить","Restore")),
            h("button", {type:"button",class:"btn",onclick:()=>valid() && download(row.json)}, tr("Скачать JSON","Download JSON")))));
      }
    }
  }
  paint().catch(()=>toast(unavailable()));
}
