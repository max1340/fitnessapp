// «Еда» (#/food) и «Управление» (#/admin) — полноэкранные страницы того же приложения. Здесь только переходы:
// показывает и прячет их app.js, поэтому ничего не загружается и не запускается заново.
const PAGE_IDS = ["food", "admin"];

export function pageId() {
  const id = location.hash.replace(/^#\/?/, "");
  return PAGE_IDS.includes(id) ? id : null;
}

/**
 * from — откуда открыли: "app", "settings" или "food". Лежит в записи истории, поэтому «Назад» работает и после
 * перезагрузки. Открытый лист занимает в истории свою запись (ui.js): страница встаёт на её место, лист закрывает вызывающий.
 */
export function openPage(id, from = "app") {
  history[history.state?.overlayDepth ? "replaceState" : "pushState"]({ from }, "", "#/" + id);
  window.dispatchEvent(new Event("hashchange"));
}

let leaving = false;
window.addEventListener("popstate", () => { leaving = false; });

/** home — куда идти, если страницу открыли сразу, минуя приложение (ярлык, ссылка). */
export function leavePage(home = "#/workout") {
  if (history.state?.from) {
    if (!leaving) { leaving = true; history.back(); } // второе нажатие подряд увело бы на шаг дальше
  } else location.replace(window.fitnessDesktop ? "desktop.html" + home : home);
}
