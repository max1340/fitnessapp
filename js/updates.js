// Новая версия приложения. Файлы берутся с устройства (sw.js), поэтому без этой проверки страница, которую
// не закрывают, осталась бы на старой версии.
import { showUndoSnackbar } from "./ui.js";
import { t } from "./i18n.js";

/** install: false — страница не ставит воркер сама, а только следит за уже установленным. */
export function watchUpdates({ install = true } = {}) {
  if (!("serviceWorker" in navigator)) return;
  const sw = navigator.serviceWorker;
  let controlled = !!sw.controller, requested = false, reloading = false;
  if (!install && !controlled) return;
  const reload = () => { if (!reloading) { reloading = true; location.reload(); } };
  const offerUpdate = apply => showUndoSnackbar(t("app.updateAvailable"), t("app.updateBtn"), apply, 0);

  // Страница перезагружается только после нажатия кнопки. Новая версия сама вступает в силу при
  // следующем холодном запуске, когда закрыты все вкладки.
  sw.addEventListener("controllerchange", () => {
    if (requested) reload();
    else if (controlled) offerUpdate(reload); // обновление применила другая вкладка
    controlled = true;
  });
  window.addEventListener("load", () => {
    sw.register("./sw.js").then(reg => {
      const offerWaiting = () => offerUpdate(() => {
        if (!reg.waiting) return reload();
        requested = true;
        reg.waiting.postMessage({ type: "SKIP_WAITING" });
        // Прежний воркер может держать незавершённое событие (таймер отдыха в v76). Если смена
        // затянулась, не перезагружаем внезапно позже, а предлагаем ещё раз.
        setTimeout(() => { if (!reloading) { requested = false; offerWaiting(); } }, 10000);
      });
      const watch = worker => worker?.addEventListener("statechange", () => {
        if (worker.state === "installed" && reg.active) offerWaiting();
      });

      if (reg.waiting && reg.active) offerWaiting();
      watch(reg.installing);
      reg.addEventListener("updatefound", () => watch(reg.installing));
    }).catch(e => console.warn("SW:", e));
  });
}
