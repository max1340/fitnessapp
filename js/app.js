import { h, clear, icon, sheet, toast } from "./ui.js";
// Новые экспорты берём через пространство имён: при смешанных версиях из кэша отсутствие имени не сломает загрузку.
import * as ui from "./ui.js";
import * as food from "./foodServer.js";
import { init, subscribe, state, activateUserSession, lastUser, clearSession, pendingCount, activeSession, flushOfflineQueue, onQueueChange } from "./store.js";
import { startRest } from "./timer.js";
import { waitForInitialAuth, onAuthChange } from "./auth.js";
import { isFirebaseConfigured } from "../firebase-config.js";
import { initTimerBar, refreshTimerI18n, stopRest } from "./timer.js";
import { t, getLang } from "./i18n.js";
import { applyTheme, openSettings } from "./views/settings.js";
import * as settingsView from "./views/settings.js";
import { openAuthScreen } from "./views/auth.js";
import { initPwa } from "./pwa.js";
import { watchUpdates } from "./updates.js";
import { syncWatch } from "./watch.js";
import * as workout from "./views/workout.js";
import * as programs from "./views/programs.js";
import * as exercises from "./views/exercises.js";
import * as progress from "./views/progress.js";
import * as history from "./views/history.js";
import { openPalette, initHotkeys } from "./palette.js";
import { openPage, pageId } from "./pages.js";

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
let current = null, currentId = null, headerAction = null, enterTimer, lastLang = getLang();
let authOpen = false;
/** Десктоп-страница отправила сюда только войти — после входа возвращаемся на неё. */
const backToDesktop = () => {
  if (location.search !== "?login=1" || !window.fitnessDesktop) return false;
  location.replace("desktop.html" + location.hash);
  return true;
};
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

/**
 * Быстрые действия иконки (manifest.webmanifest, в APK — res/xml/shortcuts.xml) открывают #/start или #/weight.
 * Действие ждёт данных: без прежних записей новый вес затёр бы журнал, а выбор программ был бы пуст.
 */
let quick = null, quickSheet = null;
function takeQuick() {
  const id = location.hash.replace(/^#\/?/, "");
  if (id !== "start" && id !== "weight") return;
  window.history.replaceState(null, "", "#/workout");
  quick = id;
}
function runQuick() {
  if (!quick || !current || !Object.values(state.loaded).every(Boolean)) return;
  const id = quick;
  quick = null;
  quickSheet?.close(); // ярлык нажали ещё раз, а прежний лист не закрыли
  quickSheet = id === "start" ? current.begin?.() : settingsView.openBodyweightSheet?.();
}

/* ---------- «Еда» и «Управление» ---------- */
// Полноэкранные страницы поверх разделов: пока открыта одна из них, #app спрятан, но остаётся живым,
// поэтому возвращаемся ровно туда, откуда ушли. Код страниц догружаем после запуска или по нажатию.
const appEl = document.getElementById("app");
function lazyPage(elId, load) {
  let wait = null;
  const page = { el: document.getElementById(elId), api: null, scroll: 0,
    load: () => wait ||= load().then(api => page.api = api, e => { wait = null; throw e; }) };
  return page;
}
const PAGES = { food: lazyPage("page-food", () => import("./foodApp.js")), admin: lazyPage("page-admin", () => import("./adminApp.js")) };
let shownPage = null, appScroll = 0; // shownPage: { id, from }

async function showPage(id, force) {
  const before = shownPage?.id;
  if (before === id && !force) return;
  if (!before) appScroll = window.scrollY;
  else if (before !== id) { PAGES[before].scroll = window.scrollY; PAGES[before].api?.hide(); }
  shownPage = { id, from: window.history.state?.from || "" };
  appEl.hidden = true;
  for (const [name, page] of Object.entries(PAGES)) page.el.hidden = name !== id;
  try {
    const api = await PAGES[id].load();
    if (shownPage?.id !== id || !state.user) return;
    const back = before === "admin"; // вернулись в «Еду» из «Управления»
    api.show(state.user, { fresh: !back && !force });
    if (before !== id) window.scrollTo(0, back ? PAGES[id].scroll : 0);
  } catch (e) {
    console.error(e);
    toast(t("app.bootError", { msg: e.message }));
    if (shownPage?.id === id) window.location.replace("#/workout");
  }
}

/** Прячет страницу и говорит, откуда её открывали; null — ничего не было открыто. */
function hidePage() {
  if (!shownPage) return null;
  const { id, from } = shownPage;
  shownPage = null;
  PAGES[id].api?.hide();
  PAGES[id].el.hidden = true;
  appEl.hidden = false;
  return from;
}

function refreshScreen() {
  const data = dataSignature();
  if (data === shownData || !current.update) return;
  // экран может пропустить обновление, пока в нём фокус, — тогда не считаем данные показанными
  shownData = main.contains(document.activeElement) ? "" : data;
  main.classList.remove("enter"); // новые узлы не должны заново проигрывать появление
  // не перерисовываем под руками, пока пользователь вводит текст в поле этого экрана
  current.update();
}

function route({ force = false } = {}) {
  if (!state.user) return;
  followFood();
  takeQuick();
  const page = pageId();
  if (page) {
    if (force) currentId = null; // раздел под страницей соберём заново, когда вернёмся
    return showPage(page, force);
  }
  const from = hidePage();
  const rawId = (location.hash.replace(/^#\/?/, "") || "workout");

  if (rawId === "settings") window.history.replaceState(null, "", "#/workout");
  if (rawId === "settings" || from === "settings") setTimeout(() => openSettings(), 50);
  const id = (rawId === "settings" ? "workout" : rawId);
  const r = ROUTES.find(x => x.id === id) || ROUTES[0];
  if (!force && r.id === currentId) {
    if (from !== null) {
      document.title = t(r.titleKey) + " · " + t("app.name");
      refreshScreen();
      window.scrollTo(0, appScroll);
    }
    runQuick();
    return;
  }
  const preserveScroll = force && r.id === currentId;
  const prevWinY = preserveScroll ? window.scrollY : 0;
  if (current && current.destroy) current.destroy({ preserveMode: preserveScroll });
  currentId = r.id;
  document.getElementById("app").classList.toggle("section-page", r.id !== "workout");
  const rTitle = t(r.titleKey);
  titleEl.textContent = rTitle;
  document.title = rTitle + " · " + t("app.name");
  clear(main);
  if (!preserveScroll) {
    main.classList.remove("enter"); void main.offsetWidth; main.classList.add("enter");
    clearTimeout(enterTimer); enterTimer = setTimeout(() => main.classList.remove("enter"), 700);
  }
  current = r.view.mount(main) || {};
  headerAction?.remove(); // кнопка раздела в шапке («+» в программах и упражнениях)
  headerAction = current.action || null;
  if (headerAction) document.getElementById("settings-btn").before(headerAction);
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
  runQuick();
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
  const statusDescP = h("p", { class: "small", style: "margin:0; line-height:1.4" }, info.statusDesc);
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
    h("div", { class: "pg-card" },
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
  const foodBtn = document.getElementById("food-btn");
  if (foodBtn) {
    foodBtn.setAttribute("aria-label", t("app.foodAria"));
    foodBtn.setAttribute("title", t("app.foodAria"));
  }
}

/** «Еда» видна только тем, кому её открыл владелец. */
let foodUser = null;
function paintFood() {
  const foodBtn = document.getElementById("food-btn");
  if (foodBtn) foodBtn.hidden = !state.user || food.foodOpen?.() === false;
}
function followFood() {
  const next = state.user?.uid ?? null;
  if (next === foodUser) return;
  foodUser = next;
  if (next) food.watchAccess?.(state.user); else food.stopAccess?.();
}

export function openCommandPalette() {
  openPalette();
}

function showAuthFlow() {
  if (authOpen) return;
  authOpen = true;
  takeQuick(); quick = null; // после входа — обычный экран
  stopRest();
  const splash = document.getElementById("splash");
  if (splash) {
    splash.classList.add("hide");
    setTimeout(() => { if (splash && splash.parentNode) splash.remove(); }, 150);
  }
  if (current && current.destroy) current.destroy();
  current = null;
  currentId = null;
  headerAction?.remove();
  clear(main);
  hidePage();
  for (const page of Object.values(PAGES)) page.api?.stop();
  openAuthScreen(async () => {
    if (backToDesktop()) return;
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
  initHotkeys();
  document.getElementById("settings-btn").addEventListener("click", openSettings);
  const foodBtn = document.getElementById("food-btn");
  foodBtn.addEventListener("pointerdown", () => { PAGES.food.load().catch(() => {}); });
  foodBtn.addEventListener("click", e => { e.preventDefault(); openPage("food"); });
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
    if (!isTyping && !blocked && !onControl && currentId === "workout" && !shownPage) {
      const activeWork = activeSession();
      if (activeWork) {
        if (e.key.toLowerCase() === "j") {
          e.preventDefault();
          current.jumpToSet?.(false);
        } else if (e.key.toLowerCase() === "k") {
          e.preventDefault();
          current.jumpToSet?.(true);
        } else if (e.key === "Enter") {
          e.preventDefault();
          if (!main.querySelector(".set:not(.done)")) current.jumpToSet?.(false);
          const nextBtn = main.querySelector(".set.is-current:not(.done) .done-btn") || main.querySelector(".set:not(.done) .done-btn");
          nextBtn?.click();
        } else if (e.key.toLowerCase() === "r") {
          e.preventDefault();
          startRest(state.settings.restSec || 90);
        }
      }
    }
  });
  window.addEventListener("hashchange", () => route());
  window.addEventListener("online", paintSync); window.addEventListener("offline", paintSync);
  if (typeof onQueueChange === "function") onQueueChange(paintSync);

  food.onAccess?.(paintFood);
  let first = true;
  subscribe(() => {
    applyTheme(); paintSync(); followFood();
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
    if (!first) runQuick();
    if (!first && state.user && current && !shownPage) refreshScreen(); // под открытой страницей обновим при возврате
  });

  if (!isFirebaseConfigured) throw new Error(t("auth.errNoConfig"));

  // Дальнейшие изменения сессии: выход (в т.ч. из другой вкладки), удаление аккаунта, вход вне экрана входа.
  const followAuth = () => onAuthChange(async u => {
    if (authOpen) return; // экран входа/регистрации сам завершает активацию
    if (!u && state.user) { first = false; clearSession(); return; } // экран входа откроет подписчик выше
    if (u && state.user) {
      // Вход подтверждён: отправляем то, что записали до ответа. Другой аккаунт — начинаем с чистого листа.
      if (u.uid === state.user.uid) flushOfflineQueue();
      else { activateUserSession(u); location.reload(); }
      return;
    }
    if (u) {
      activateUserSession(u);
      lastLang = getLang();
      buildNav(); refreshTimerI18n();
      await init();
      route({ force: true }); paintSync();
    }
  });

  // Сервер входа отвечает не сразу, поэтому известного человека не ждём: показываем его данные с устройства, а вход
  // подтверждается следом. До подтверждения Firebase ничего не отправит: записи ждут в очереди этого аккаунта.
  // Без сессии (или по таймауту) показываем экран входа.
  const known = location.search === "?login=1" ? null : lastUser();
  const user = known || await waitForInitialAuth();
  if (user) {
    if (backToDesktop()) return;
    activateUserSession(user);
    if (known) followAuth();
    await init((ratio, text) => setSplash(20 + ratio * 75, text));
    if (getLang() !== lastLang) {
      lastLang = getLang();
      buildNav();
      refreshTimerI18n();
    }
    setSplash(100, t("app.ready"));
    if (first) { // иначе вход уже отклонён, и открыт экран входа
      first = false;
      await route(); paintSync();
    }
  } else {
    setSplash(100, t("app.ready"));
    first = false;
    showAuthFlow();
  }

  if (!known) followAuth();
  // Страницы, которые скорее всего откроют, готовим заранее: тогда они появляются в то же касание.
  setTimeout(() => {
    syncWatch();
    if (state.user && food.foodOpen()) PAGES.food.load().catch(() => {});
    if (food.access.admin) PAGES.admin.load().catch(() => {});
  }, 1200);
  // Заставка не должна мелькнуть, но и держать готовый экран незачем.
  const waitMs = shownPage ? 0 : Math.max(0, 420 - performance.now());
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

window.fitnessStarted = true;
boot().catch(e => {
  console.error(e);
  window.fitnessBootFailed?.(t("app.bootError", { msg: e.message }));
});

watchUpdates();
