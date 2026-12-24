import { h, clear, icon, showUndoSnackbar, sheet, toast } from "./ui.js";
// Новые экспорты берём через пространство имён: при смешанных версиях из кэша отсутствие имени не сломает загрузку.
import * as ui from "./ui.js";
import { init, subscribe, state, activateUserSession, clearSession, pendingCount, activeSession, flushOfflineQueue, onQueueChange } from "./store.js";
import { startRest } from "./timer.js";
import { waitForInitialAuth, onAuthChange } from "./auth.js";
import { isFirebaseConfigured } from "../firebase-config.js";
import { initTimerBar, refreshTimerI18n, stopRest } from "./timer.js";
import { t, getLang } from "./i18n.js";
import { applyTheme, openSettings } from "./views/settings.js";
import { openAuthScreen } from "./views/auth.js";
import { initPwa } from "./pwa.js";
import * as workout from "./views/workout.js";
import * as programs from "./views/programs.js";
import * as exercises from "./views/exercises.js";
import * as progress from "./views/progress.js";
import * as history from "./views/history.js";
import { initShell, isDesktop, getDesktopViewContainer, updateRailActiveRoute, updateLiveStrip, updateRailUserInfo, updateRailSyncStatus, checkShellSwitch, getInterfaceMode } from "./shell.js";
import { openPalette, initHotkeys } from "./palette.js";
import {
  renderDesktopPrograms,
  renderDesktopExercises,
  renderDesktopProgress,
  renderDesktopHistory,
  renderDesktopSettings
} from "./views/desktopViews.js";

initPwa();

const ROUTES = [
  { id: "workout", titleKey: "nav.workout", icon: "dumbbell", view: workout },
  { id: "programs", titleKey: "nav.programs", icon: "list", view: programs },
  { id: "exercises", titleKey: "nav.exercises", icon: "book", view: exercises },
  { id: "progress", titleKey: "nav.progress", icon: "chart", view: progress },
  { id: "history", titleKey: "nav.history", icon: "clock", view: history }
];

const main = document.getElementById("view");
const titleEl = document.getElementById("title");
const syncEl = document.getElementById("sync");
let current = null, currentId = null, enterTimer, lastLang = getLang();
let authOpen = false;
// Запрет любого масштабирования приложения (iOS Safari pinch, multi-touch, dblclick, wheel zoom, hotkeys)
["gesturestart", "gesturechange", "gestureend"].forEach(ev => {
  document.addEventListener(ev, e => e.preventDefault(), { passive: false });
});
document.addEventListener("touchmove", e => {
  if (e.touches && e.touches.length > 1) e.preventDefault();
}, { passive: false });
document.addEventListener("touchstart", e => {
  if (e.touches && e.touches.length > 1) e.preventDefault();
}, { passive: false });
document.addEventListener("dblclick", e => e.preventDefault());
window.addEventListener("wheel", e => {
  if (e.ctrlKey) e.preventDefault();
}, { passive: false });
window.addEventListener("keydown", e => {
  if ((e.ctrlKey || e.metaKey) && (e.key === "+" || e.key === "-" || e.key === "=" || e.key === "0")) {
    e.preventDefault();
  }
});

function route({ force = false } = {}) {
  if (!state.user) return;
  const rawId = (location.hash.replace(/^#\/?/, "") || "workout");

  if (isDesktop()) {
    if (rawId === "workout" || !rawId) {
      window.history.replaceState(null, "", "#/programs");
    }
    const deskId = (rawId === "workout" || !rawId) ? "programs" : rawId;
    const validIds = ["programs", "exercises", "progress", "history", "settings"];
    const targetId = validIds.includes(deskId) ? deskId : "programs";

    if (current && current.destroy) {
      current.destroy({ preserveMode: true });
      current = null;
    }
    currentId = targetId;

    const titleMap = {
      programs: "nav.programs",
      exercises: "nav.exercises",
      progress: "nav.progress",
      history: "nav.history",
      settings: "settings.title"
    };
    const rTitle = t(titleMap[targetId] || "nav.programs");
    document.title = rTitle + " · " + t("app.name");

    updateRailActiveRoute(targetId);
    updateLiveStrip();
    updateRailUserInfo();
    updateRailSyncStatus();

    const deskContainer = getDesktopViewContainer();
    if (deskContainer) {
      clear(deskContainer);
      let node = null;
      if (targetId === "programs") node = renderDesktopPrograms();
      else if (targetId === "exercises") node = renderDesktopExercises();
      else if (targetId === "progress") node = renderDesktopProgress();
      else if (targetId === "history") node = renderDesktopHistory();
      else if (targetId === "settings") node = renderDesktopSettings();
      if (node) deskContainer.append(node);
    }
    return;
  }

  if (rawId === "settings") {
    window.history.replaceState(null, "", "#/workout");
    setTimeout(() => openSettings(), 50);
  }
  const id = (rawId === "settings" ? "workout" : rawId);
  const r = ROUTES.find(x => x.id === id) || ROUTES[0];
  if (!force && r.id === currentId) return;
  const preserveScroll = force && r.id === currentId;
  const prevWinY = preserveScroll ? window.scrollY : 0;
  if (current && current.destroy) current.destroy({ preserveMode: preserveScroll });
  currentId = r.id;
  const rTitle = t(r.titleKey);
  titleEl.textContent = rTitle;
  document.title = rTitle + " · " + t("app.name");
  clear(main);
  if (!preserveScroll) {
    main.classList.remove("enter"); void main.offsetWidth; main.classList.add("enter");
    clearTimeout(enterTimer); enterTimer = setTimeout(() => main.classList.remove("enter"), 700);
  }
  current = r.view.mount(main) || {};
  shownData = dataSignature();
  if (preserveScroll) {
    window.scrollTo(0, prevWinY);
  } else {
    main.scrollTop = 0; window.scrollTo(0, 0);
  }
  const activeIdx = Math.max(0, ROUTES.findIndex(x => x.id === r.id));
  const navEl = document.getElementById("nav");
  if (navEl) navEl.style.setProperty("--active-idx", String(activeIdx));
  document.querySelectorAll("#nav a").forEach(a => {
    const on = a.dataset.route === r.id;
    a.classList.toggle("active", on);
    if (on) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
  });
}

// Отпечаток данных, по которым нарисован экран. Ответ сервера, совпадающий с кэшем, не должен
// перерисовывать всё заново (после открытия это выглядело как вспышка).
let shownData = "";
const canonical = v => {
  if (Array.isArray(v)) return v.map(canonical);
  if (!v || typeof v !== "object") return v;
  // RTDB не хранит null и пустые коллекции и не сохраняет порядок ключей
  return Object.fromEntries(Object.keys(v).sort().map(k => [k, canonical(v[k])])
    .filter(([, x]) => x != null && !(typeof x === "object" && !Object.keys(x).length)));
};
const byId = list => [...list].sort((a, b) => String(a.id).localeCompare(String(b.id)));
function dataSignature() {
  const { user, loaded, settings, bodyweightLog, exercises, programs, sessions } = state;
  return JSON.stringify(canonical({
    user, loaded, settings, bodyweightLog,
    exercises: byId(exercises), programs: byId(programs), sessions: byId(sessions)
  }));
}

let prevQueueCount = 0;
let syncedFlashTimer = null;
let pendingDebounceTimer = null;
let isPendingVisible = false;
let wasOffline = !navigator.onLine;

function openSyncDetailsModal() {
  paintSync();
  const getInfo = () => {
    const isOnline = navigator.onLine;
    const qCount = typeof pendingCount === "function" ? pendingCount() : 0;
    const s = state.sync;

    const statusTitle = s.error
      ? t("app.syncStatusError")
      : (!isOnline ? t("app.syncStatusOffline") : (qCount > 0 ? t("app.syncStatusPending") : t("app.syncStatusOk")));

    const statusDesc = s.error
      ? t("app.syncErrorTitle", { err: s.error })
      : (!isOnline
          ? t("app.syncOfflineDesc")
          : (qCount > 0
              ? t("app.syncPendingDesc", { n: qCount })
              : t("app.syncOkDesc")));
    return { isOnline, qCount, s, statusTitle, statusDesc };
  };

  let info = getInfo();
  const statusIndicator = h("span", { class: "sync-status-indicator " + (info.s.error ? "err" : (info.qCount > 0 ? "warn" : (info.isOnline ? "ok" : "warn"))) });
  const statusH3 = h("h3", { style: "margin:0" }, info.statusTitle);
  const statusNetSmall = h("small", { class: "muted" }, info.isOnline ? t("app.networkOnline") : t("app.networkOffline"));
  const statusDescP = h("p", { class: "small", style: "margin:0 0 10px; line-height:1.4" }, info.statusDesc);
  const queueCountStrong = h("strong", { style: "font-variant-numeric:tabular-nums" }, `${info.qCount} ` + t("app.recordsUnit"));

  let sh;
  const syncNowBtn = h("button", {
    class: "btn primary block",
    type: "button",
    style: info.isOnline && info.qCount > 0 ? "" : "display:none",
    onclick: async () => {
      if (typeof flushOfflineQueue === "function") flushOfflineQueue();
      toast(t("app.syncTriggeredToast"));
      updateModal();
    }
  }, t("app.syncNowBtn"));

  function updateModal() {
    info = getInfo();
    statusIndicator.className = "sync-status-indicator " + (info.s.error ? "err" : (info.qCount > 0 ? "warn" : (info.isOnline ? "ok" : "warn")));
    statusH3.textContent = info.statusTitle;
    statusNetSmall.textContent = info.isOnline ? t("app.networkOnline") : t("app.networkOffline");
    statusDescP.textContent = info.statusDesc;
    queueCountStrong.textContent = `${info.qCount} ` + t("app.recordsUnit");
    syncNowBtn.style.display = (info.isOnline && info.qCount > 0) ? "" : "none";
    paintSync();
  }

  const unsub = typeof onQueueChange === "function" ? onQueueChange(updateModal) : null;

  const sheetContent = h("div", { class: "stack", style: "gap:16px" },
    h("div", { class: "row gap", style: "align-items:center" },
      statusIndicator,
      h("div", { class: "grow" },
        statusH3,
        statusNetSmall
      )
    ),
    h("div", { class: "panel", style: "padding:14px; margin:0; background:var(--card); border:1px solid var(--line); border-radius:var(--r-card)" },
      statusDescP,
      h("div", { class: "row gap", style: "justify-content:space-between; align-items:center" },
        h("small", { class: "muted" }, t("app.syncQueueLabel")),
        queueCountStrong
      )
    ),
    h("div", { class: "stack", style: "gap:8px" },
      syncNowBtn,
      h("button", { class: "btn block", type: "button", onclick: () => sh.close() }, t("common.close"))
    )
  );

  sh = sheet(sheetContent, {
    title: t("app.syncTitle"),
    onClose: () => {
      if (unsub) unsub();
    }
  });
}

function paintSync() {
  const s = state.sync;
  const qCount = typeof pendingCount === "function" ? pendingCount() : 0;
  const isOnline = navigator.onLine;
  let text = "", label = "", cls = "sync-pill";

  syncEl.setAttribute("role", "status");
  syncEl.onclick = openSyncDetailsModal;

  if (s.error) {
    if (pendingDebounceTimer) { clearTimeout(pendingDebounceTimer); pendingDebounceTimer = null; }
    if (syncedFlashTimer) { clearTimeout(syncedFlashTimer); syncedFlashTimer = null; }
    isPendingVisible = false;
    text = t("app.syncError");
    label = t("app.syncErrorTitle", { err: s.error });
    cls += " sync-error";
  } else if (!isOnline) {
    if (pendingDebounceTimer) { clearTimeout(pendingDebounceTimer); pendingDebounceTimer = null; }
    if (syncedFlashTimer) { clearTimeout(syncedFlashTimer); syncedFlashTimer = null; }
    wasOffline = true;
    isPendingVisible = false;
    text = qCount > 0 ? t("app.offlineQueued", { n: qCount }) : t("app.offline");
    label = t("app.offlineTitle");
    cls += " sync-offline";
  } else if (qCount > 0) {
    if (syncedFlashTimer) { clearTimeout(syncedFlashTimer); syncedFlashTimer = null; }
    if (!isPendingVisible) {
      if (!pendingDebounceTimer) {
        pendingDebounceTimer = setTimeout(() => {
          pendingDebounceTimer = null;
          isPendingVisible = true;
          paintSync();
        }, 350);
      }
      text = "";
    } else {
      text = t("app.syncQueueBadge", { n: qCount });
      label = t("app.syncPendingDesc", { n: qCount });
      cls += " sync-pending";
    }
  } else {
    // qCount === 0 and online and no error
    if (pendingDebounceTimer) { clearTimeout(pendingDebounceTimer); pendingDebounceTimer = null; }
    if (isPendingVisible || wasOffline) {
      isPendingVisible = false;
      wasOffline = false;
      text = t("app.synced");
      label = t("app.syncedTitle");
      cls += " sync-synced";
      clearTimeout(syncedFlashTimer);
      syncedFlashTimer = setTimeout(() => {
        syncedFlashTimer = null;
        paintSync();
      }, 2500);
    } else if (syncedFlashTimer) {
      text = t("app.synced");
      label = t("app.syncedTitle");
      cls += " sync-synced";
    }
  }

  prevQueueCount = qCount;
  syncEl.className = cls;
  syncEl.textContent = text;
  syncEl.title = label;
  syncEl.hidden = !text;
}

function buildNav() {
  const nav = document.getElementById("nav");
  clear(nav);
  nav.setAttribute("aria-label", t("app.navAria"));
  const curRouteId = currentId || (location.hash.replace(/^#\/?/, "") || "workout");
  const activeIdx = Math.max(0, ROUTES.findIndex(x => x.id === curRouteId));
  nav.style.setProperty("--active-idx", String(activeIdx));

  const navPill = h("span", { class: "nav-pill", "aria-hidden": "true" });
  nav.append(navPill);

  ROUTES.forEach((r, i) => {
    const on = i === activeIdx;
    const a = h("a", { href: "#/" + r.id, class: on ? "active" : "", dataset: { route: r.id } }, icon(r.icon, 24), h("span", {}, t(r.titleKey)));
    if (on) a.setAttribute("aria-current", "page");
    nav.append(a);
  });
  const settingsBtn = document.getElementById("settings-btn");
  if (settingsBtn) {
    settingsBtn.setAttribute("aria-label", t("app.settingsAria"));
    settingsBtn.setAttribute("title", t("app.settingsAria"));
  }
}

export function openCommandPalette() {
  openPalette();
}

function showAuthFlow() {
  if (authOpen) return;
  authOpen = true;
  stopRest();
  const splash = document.getElementById("splash");
  if (splash) {
    splash.classList.add("hide");
    setTimeout(() => { if (splash && splash.parentNode) splash.remove(); }, 150);
  }
  if (current && current.destroy) current.destroy();
  current = null;
  currentId = null;
  clear(main);
  openAuthScreen(async () => {
    if (location.search === "?login=1" && isDesktop()) { location.replace("desktop.html" + location.hash); return; }
    authOpen = false;
    lastLang = getLang();
    buildNav();
    refreshTimerI18n();
    await init();
    route({ force: true });
    paintSync();
  });
}

async function boot() {
  const splash = document.getElementById("splash");
  const splashBar = document.getElementById("splash-bar");
  const splashText = document.getElementById("splash-text");
  const splashTitle = splash && splash.querySelector(".splash-title");
  if (splashTitle) splashTitle.textContent = t("app.splashTitle");
  const setSplash = (pct, text) => {
    if (splashBar) splashBar.style.width = `${Math.max(12, Math.min(100, Math.round(pct)))}%`;
    if (splashText && text) splashText.textContent = text;
  };
  setSplash(18, t("app.connectingCloud"));

  applyTheme();
  buildNav();
  initTimerBar(document.getElementById("timer-bar"));
  initShell(() => {
    route({ force: true });
  });
  initHotkeys();
  document.getElementById("settings-btn").addEventListener("click", openSettings);
  document.addEventListener("keydown", e => {
    if (e.key === "Escape") { // листы закрывает ui.js
      const cp = document.querySelector(".cmd-palette-backdrop");
      if (cp) cp.remove();
      return;
    }

    // Ctrl+K / Cmd+K -> Command Palette
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      openCommandPalette();
      return;
    }

    // Горячие клавиши активной тренировки (J/K навигация, Enter закрыть сет, R таймер)
    const isTyping = document.activeElement && (
      document.activeElement.tagName === "INPUT" ||
      document.activeElement.tagName === "TEXTAREA" ||
      document.activeElement.isContentEditable
    );
    // Под открытым листом или палитрой горячие клавиши молчат; Ctrl+R и т.п. — дело браузера.
    const blocked = e.ctrlKey || e.metaKey || e.altKey || ui.hasOverlay?.() ||
      document.querySelector(".cmd-palette-backdrop, .hotkeys-modal-backdrop");
    // Enter на кнопке, ссылке и т.п. нажимает именно её.
    const onControl = e.key === "Enter" && (e.repeat ||
      e.target.closest?.("button, a[href], select, summary, label, [role=button], [tabindex]"));
    if (!isTyping && !blocked && !onControl && currentId === "workout") {
      const activeWork = activeSession();
      if (activeWork) {
        if (e.key.toLowerCase() === "j") {
          e.preventDefault();
          const undone = main.querySelectorAll(".set:not(.done)");
          if (undone.length > 0) undone[0].scrollIntoView({ behavior: "smooth", block: "center" });
        } else if (e.key.toLowerCase() === "k") {
          e.preventDefault();
          const doneSets = main.querySelectorAll(".set.done");
          if (doneSets.length > 0) doneSets[doneSets.length - 1].scrollIntoView({ behavior: "smooth", block: "center" });
        } else if (e.key === "Enter") {
          e.preventDefault();
          const nextBtn = main.querySelector(".set:not(.done) .done-btn");
          if (nextBtn) nextBtn.click();
        } else if (e.key.toLowerCase() === "r") {
          e.preventDefault();
          startRest(state.settings.restSec || 90);
        }
      }
    }
  });
  window.addEventListener("hashchange", () => route());
  window.addEventListener("online", paintSync); window.addEventListener("offline", paintSync);
  if (typeof onQueueChange === "function") onQueueChange(() => { paintSync(); if (isDesktop()) updateRailSyncStatus(); });

  let first = true;
  let prevIface = getInterfaceMode();
  subscribe(() => {
    applyTheme(); paintSync();
    const curIface = getInterfaceMode();
    if (curIface !== prevIface) {
      prevIface = curIface;
      checkShellSwitch(); // перестраиваем экран, только если оболочка действительно сменилась
    }
    if (isDesktop()) {
      updateLiveStrip();
      updateRailUserInfo();
      updateRailSyncStatus();
    }
    if (!first && !state.user && !authOpen) {
      showAuthFlow();
      return;
    }
    const curLang = getLang();
    if (curLang !== lastLang) {
      lastLang = curLang;
      buildNav();
      refreshTimerI18n();
      if (!first && state.user) route({ force: true });
      return;
    }
    if (!first && state.user && !isDesktop() && current && current.update) {
      const data = dataSignature();
      if (data === shownData) return;
      // экран может пропустить обновление, пока в нём фокус, — тогда не считаем данные показанными
      shownData = main.contains(document.activeElement) ? "" : data;
      main.classList.remove("enter"); // новые узлы не должны заново проигрывать появление
      // не перерисовываем под руками, пока пользователь вводит текст в поле этого экрана
      current.update();
    }
  });

  const t0 = performance.now();
  if (!isFirebaseConfigured) throw new Error(t("auth.errNoConfig"));

  // Состояние входа берётся из IndexedDB без сети; без сессии (или по таймауту) показываем экран входа.
  const user = await waitForInitialAuth();
  if (user) {
    if (location.search === "?login=1" && isDesktop()) { location.replace("desktop.html" + location.hash); return; }
    activateUserSession(user);
    await init((ratio, text) => setSplash(20 + ratio * 75, text));
    if (getLang() !== lastLang) {
      lastLang = getLang();
      buildNav();
      refreshTimerI18n();
    }
    setSplash(100, t("app.ready"));
    first = false;
    route(); paintSync();
  } else {
    setSplash(100, t("app.ready"));
    first = false;
    showAuthFlow();
  }

  // Дальнейшие изменения сессии: выход (в т.ч. из другой вкладки), удаление аккаунта, вход вне экрана входа.
  onAuthChange(async u => {
    if (authOpen) return; // экран входа/регистрации сам завершает активацию
    if (!u && state.user) { clearSession(); return; }
    if (u && !state.user) {
      activateUserSession(u);
      lastLang = getLang();
      buildNav(); refreshTimerI18n();
      await init();
      route({ force: true }); paintSync();
    }
  });
  const waitMs = Math.max(180, 420 - (performance.now() - t0));
  setTimeout(() => {
    if (!splash) return;
    splash.classList.add("hide");
    setTimeout(() => { if (splash && splash.parentNode) splash.remove(); }, 280);
  }, waitMs);

  // Safety watchdog: гарантирует, что сплеш никогда не зависнет на экране
  setTimeout(() => {
    const sp = document.getElementById("splash");
    if (sp) {
      console.warn("Splash watchdog: removing stuck splash screen");
      sp.classList.add("hide");
      setTimeout(() => { if (sp && sp.parentNode) sp.remove(); }, 200);
      if (!state.user && !authOpen) showAuthFlow();
    }
  }, 4500);
}

boot().catch(e => {
  console.error(e);
  const s = document.getElementById("splash-text") || document.getElementById("splash");
  if (s) s.textContent = t("app.bootError", { msg: e.message });
});

if ("serviceWorker" in navigator) {
  const sw = navigator.serviceWorker;
  let controlled = !!sw.controller, requested = false, reloading = false;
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
