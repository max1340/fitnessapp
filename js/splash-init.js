if (window.__initEn) {
  var stEl = document.querySelector(".splash-title"); if (stEl) stEl.textContent = "WORKOUTS";
  var sbEl = document.getElementById("splash-text"); if (sbEl) sbEl.textContent = "Loading data…";
}

// Если файлы приложения не загрузились (пропала сеть, недоступен Firebase), заставка висела бы вечно.
// Показываем, что случилось, и кнопку. Обычный скрипт, а не модуль: он работает, даже когда модули не пришли.
(function () {
  var shown = false;
  window.fitnessBootFailed = function (message) {
    if (shown) return;
    shown = true;
    var lang = "";
    try { lang = JSON.parse(localStorage.getItem("fitness:device:prefs") || "{}").lang; } catch (e) {}
    var en = lang ? lang === "en" : !/^(ru|uk|be|kk)\b/i.test(navigator.language || "ru");
    var text = document.getElementById("splash-text");
    var box = text ? text.parentNode : document.getElementById("desktop-view-container");
    if (!box) return;
    if (!text) {
      box.textContent = "";
      box.style.cssText = "display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;padding:40px;text-align:center";
      text = document.createElement("p");
      box.appendChild(text);
    }
    var track = document.querySelector(".splash-track"); if (track) track.style.display = "none";
    text.textContent = message || (en ? "The app could not load. Check your connection and try again."
      : "Не удалось загрузить приложение. Проверьте интернет и попробуйте ещё раз.");
    var btn = document.createElement("button");
    btn.type = "button";
    btn.className = "btn primary btnP";
    btn.textContent = en ? "Try again" : "Попробовать снова";
    btn.onclick = function () { location.reload(); };
    box.appendChild(btn);
  };
  var notStarted = function () { if (!window.fitnessStarted) window.fitnessBootFailed(); };
  window.addEventListener("error", function (e) { if (e.target && e.target.tagName === "SCRIPT") notStarted(); }, true);
  setTimeout(notStarted, 25000);
})();