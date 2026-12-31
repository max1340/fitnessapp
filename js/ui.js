// Мелкие UI-хелперы без зависимостей.
import { t, MONTHS, getLang, isEn } from "./i18n.js";
import { state } from "./store.js";

/* ---------- Тактильный отклик (Haptics: Web Vibration API + iOS Safari Switch Taptic) ---------- */
const HAPTIC_PATTERNS = {
  light: 12,
  medium: 25,
  heavy: 50,
  success: [18, 50, 32],
  pr: [32, 50, 42, 50, 70],
  warning: [25, 45, 25],
  error: [22, 40, 22, 40, 22],
  workoutStart: [50, 50, 85],       // Сильная приятная вибрация старта (2 ступени)
  workoutEnd: [60, 70, 70, 80, 125] // Сильная торжественная вибрация окончания (3 ступени)
};

let lastHapticTs = 0;
let iosHapticLabel = null;

function triggerIosTaptic() {
  try {
    if (!iosHapticLabel && document.body) {
      const inp = document.createElement("input");
      inp.type = "checkbox";
      inp.setAttribute("switch", "");
      const lbl = document.createElement("label");
      lbl.setAttribute("aria-hidden", "true");
      lbl.tabIndex = -1;
      lbl.style.cssText = "position:fixed;left:-9999px;top:-9999px;width:1px;height:1px;opacity:0;pointer-events:none;overflow:hidden";
      lbl.append(inp);
      document.body.append(lbl);
      iosHapticLabel = lbl;
    }
    if (iosHapticLabel) iosHapticLabel.click();
  } catch { /* ignore */ }
}

/**
 * Запускает тактильный отклик, если вибрация включена в настройках.
 * type: "light" | "medium" | "heavy" | "success" | "pr" | "warning" | "error" | "workoutStart" | "workoutEnd" | number | number[]
 */
export function haptic(type = "light") {
  if (state.settings && state.settings.vibration === false) return;
  lastHapticTs = performance.now();
  const pattern = typeof type === "string" ? (HAPTIC_PATTERNS[type] || HAPTIC_PATTERNS.light) : type;
  // Пока экрана не коснулись, браузер вибрацию запрещает и пишет ошибку в консоль.
  if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function" && navigator.userActivation?.hasBeenActive !== false) {
    try { navigator.vibrate(pattern); } catch { /* ignore */ }
  } else {
    triggerIosTaptic();
    if (type === "workoutStart") {
      setTimeout(triggerIosTaptic, 75);
    } else if (type === "workoutEnd") {
      setTimeout(triggerIosTaptic, 80);
      setTimeout(triggerIosTaptic, 180);
    }
  }
}

if (typeof document !== "undefined") {
  // Автоматический лёгкий тактильный отклик на все кнопки, вкладки, карточки и чекбоксы,
  // если обработчик события не вызвал свой специализированный паттерн (success/pr/medium/error).
  document.addEventListener("click", e => {
    if (!e.isTrusted) return;
    if (iosHapticLabel && iosHapticLabel.contains(e.target)) return;
    if (performance.now() - lastHapticTs < 55) return;
    const interactive = e.target.closest("button, #nav a, .auth-tab, .auth-mode-card, .auth-ex-item, .list-item, label.check");
    if (interactive && !interactive.disabled) haptic("light");
  });
  document.addEventListener("change", e => {
    if (!e.isTrusted) return;
    if (iosHapticLabel && iosHapticLabel.contains(e.target)) return;
    if (performance.now() - lastHapticTs < 55) return;
    if (e.target.matches && e.target.matches("select")) haptic("light");
  });
}

/** Создание элемента: h("div", {class:"x", onclick}, child1, "text") */
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === "class") el.className = v;
    else if (k === "dataset") Object.assign(el.dataset, v);
    else if (k === "value") el.value = v;
    else if (k === "checked") el.checked = !!v;
    else if (/^on/i.test(k) || /^srcdoc$/i.test(k)) continue; // строковые inline-обработчики запрещены (защита от XSS)
    else if (/^(href|src|action|formaction|xlink:href)$/i.test(k) && /^\s*(javascript|data|vbscript):/i.test(String(v))) continue;
    else if (v === true) el.setAttribute(k, "");
    else el.setAttribute(k, v);
  }
  append(el, children);
  return el;
}
function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    if (typeof c === "string" && (c === "null" || c === "undefined")) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

export const $ = (sel, root = document) => root.querySelector(sel);
export function clear(el) {
  const isLayout = el && el.isConnected && el.tagName !== "SELECT" && !el.classList.contains("view");
  const sheetScroller = isLayout ? el.closest(".sheet-body") : null;
  const winY = isLayout ? window.scrollY : 0;
  const winX = isLayout ? window.scrollX : 0;
  const sheetY = sheetScroller ? sheetScroller.scrollTop : 0;
  if (isLayout) {
    const h = el.offsetHeight;
    if (h > 0) el.style.minHeight = h + "px";
  }
  while (el.firstChild) el.firstChild.remove();
  if (isLayout) {
    const restore = () => {
      el.style.minHeight = "";
      if (sheetScroller) {
        if (Math.abs(sheetScroller.scrollTop - sheetY) > 2) sheetScroller.scrollTop = sheetY;
      } else if (Math.abs(window.scrollY - winY) > 2) {
        window.scrollTo(winX, winY);
      }
    };
    queueMicrotask(restore);
    requestAnimationFrame(restore);
  }
  return el;
}

/** Иконки (монохромные, currentColor). */
const ICONS = {
  history: "M3 4v5h5M3 9a9 9 0 1 1 1 8M12 7v5l3 2",
  up: "M6 15l6-6 6 6", down: "M6 9l6 6 6-6", plus: "M12 5v14M5 12h14", minus: "M5 12h14",
  x: "M6 6l12 12M18 6L6 18", check: "M5 12.5l4.5 4.5L19 7.5", drag: "M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01",
  gear: "M12 15a3 3 0 100-6 3 3 0 000 6zM19.4 15a1.7 1.7 0 00.3 1.8l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.7 1.7 0 00-1.8-.3 1.7 1.7 0 00-1 1.5V21a2 2 0 11-4 0v-.1a1.7 1.7 0 00-1.1-1.5 1.7 1.7 0 00-1.8.3l-.1.1a2 2 0 11-2.8-2.8l.1-.1a1.7 1.7 0 00.3-1.8 1.7 1.7 0 00-1.5-1H3a2 2 0 110-4h.1a1.7 1.7 0 001.5-1.1 1.7 1.7 0 00-.3-1.8l-.1-.1a2 2 0 112.8-2.8l.1.1a1.7 1.7 0 001.8.3H9a1.7 1.7 0 001-1.5V3a2 2 0 114 0v.1a1.7 1.7 0 001 1.5 1.7 1.7 0 001.8-.3l.1-.1a2 2 0 112.8 2.8l-.1.1a1.7 1.7 0 00-.3 1.8V9a1.7 1.7 0 001.5 1H21a2 2 0 110 4h-.1a1.7 1.7 0 00-1.5 1z",
  play: "M7 5l12 7-12 7z", pause: "M7 5h3v14H7zM14 5h3v14h-3z", dumbbell: "M6 8v8M3 10v4M18 8v8M21 10v4M6 12h12", list: "M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01",
  chart: "M4 20V4M4 20h16M8 16l4-5 3 3 5-7", clock: "M12 21a9 9 0 100-18 9 9 0 000 18zM12 7v5l3 2", book: "M4 5a2 2 0 012-2h13v16H6a2 2 0 00-2 2zM4 21V5",
  help: "M12 21a9 9 0 100-18 9 9 0 000 18zM9.5 9.5a2.5 2.5 0 114 2c-.9.6-1.5 1-1.5 2M12 17h.01", copy: "M9 9h11v11H9zM5 15V5h10",
  archive: "M3 4h18v4H3zM5 8v12h14V8M10 12h4", edit: "M4 20h4L19 9l-4-4L4 16z", trash: "M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13", skip: "M5 5l9 7-9 7zM18 5v14",
  swap: "M7 16l-4-4 4-4M3 12h18M17 8l4 4-4 4", download: "M12 3v12m0 0l-4-4m4 4l4-4M4 17v2a2 2 0 002 2h12a2 2 0 002-2v-2",
  share: "M4 12v7a2 2 0 002 2h12a2 2 0 002-2v-7M16 6l-4-4-4 4M12 2v13",
  sun: "M16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.4 1.4m11.2 11.2L19 19M5 19l1.4-1.4M17.6 6.4 19 5",
  moon: "M21 14A9.3 9.3 0 0 1 10 3a9.2 9.2 0 1 0 11 11Z",
  search: "M11 18a7 7 0 100-14 7 7 0 000 14zM21 21l-5-5",
  more: "M12 6a1.5 1.5 0 100-3 1.5 1.5 0 000 3zM12 13.5a1.5 1.5 0 100-3 1.5 1.5 0 000 3zM12 21a1.5 1.5 0 100-3 1.5 1.5 0 000 3z",
  pencil: "M17 3a2.828 2.828 0 114 4L7.5 20.5 2 22l1.5-5.5L17 3z",
  smartphone: "M7 2h10a2 2 0 012 2v16a2 2 0 01-2 2H7a2 2 0 01-2-2V4a2 2 0 012-2zm5 16h.01",
  eye: "M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7zM12 15a3 3 0 100-6 3 3 0 000 6z",
  eyeOff: "M9.88 9.88a3 3 0 104.24 4.24M10.73 5.08A10.43 10.43 0 0112 5c7 0 10 7 10 7a13.16 13.16 0 01-1.67 2.68M6.61 6.61A13.526 13.526 0 002 12s3 7 10 7a9.74 9.74 0 005.39-1.61M2 2l20 20",
  lock: "M19 11H5a2 2 0 00-2 2v7a2 2 0 002 2h14a2 2 0 002-2v-7a2 2 0 00-2-2zM7 11V7a5 5 0 0110 0v4",
  undo: "M9 14L4 9l5-5M4 9h11a5 5 0 010 10h-4",
  arrowLeft: "M19 12H5M12 19l-7-7 7-7",
  chevronDown: "M6 9l6 6 6-6",
  chevronRight: "M9 18l6-6-6-6",
  chevronLeft: "M15 18l-6-6 6-6",
  refresh: "M21 2v6h-6M3 12a9 9 0 0115.36-6.36L21 8M3 22v-6h6M21 12a9 9 0 01-15.36 6.36L3 16",
  food: "M7 3v18M4 3v5a3 3 0 006 0V3M17 21v-7h-3V8c0-3 1.5-5 3-5z",
  people: "M9 11a4 4 0 100-8 4 4 0 000 8zM2 21v-2a4 4 0 014-4h6a4 4 0 014 4v2M16 3.1a4 4 0 010 7.8M22 21v-2a4 4 0 00-3-3.9",
  week: "M4 20h16M7 20v-6M12 20V6M17 20v-9",
  camera: "M4 8h3.5L9 5h6l1.5 3H20a1 1 0 011 1v10a1 1 0 01-1 1H4a1 1 0 01-1-1V9a1 1 0 011-1zM12 17a3.5 3.5 0 100-7 3.5 3.5 0 000 7z",
  image: "M5 4h14a1 1 0 011 1v14a1 1 0 01-1 1H5a1 1 0 01-1-1V5a1 1 0 011-1zM4 16l4.5-4.5 4 4L15 13l5 5M15.5 8.5h.01",
  keyboard: "M4 6h16a2 2 0 012 2v8a2 2 0 01-2 2H4a2 2 0 01-2-2V8a2 2 0 012-2zM6 10h.01M10 10h.01M14 10h.01M18 10h.01M8 14h8",
  filter: "M4 7h16M7 12h10M10 17h4",
  scale: "M7 4h10a3 3 0 013 3v10a3 3 0 01-3 3H7a3 3 0 01-3-3V7a3 3 0 013-3zM7.5 11a4.5 4.5 0 019 0zM12 11l1.5-2"
};
export function icon(name, size = 22) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24"); svg.setAttribute("width", size); svg.setAttribute("height", size);
  svg.setAttribute("fill", "none"); svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2"); svg.setAttribute("stroke-linecap", "round"); svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  const p = document.createElementNS("http://www.w3.org/2000/svg", "path");
  p.setAttribute("d", ICONS[name] || ""); svg.append(p);
  return svg;
}

/** Кнопка-иконка с aria-label. */
export const iconBtn = (name, label, onclick, cls = "") =>
  h("button", { class: "btn icon " + cls, type: "button", "aria-label": label, title: label, onclick }, icon(name));

/* ---------- Тост и Снекбар ---------- */
let toastTimer;
let pinned = null; // снекбар без таймера: возвращается после других сообщений, пока его не нажмут

function hideToast(el) {
  clearTimeout(toastTimer);
  el.hidden = true;
  if (pinned) pinned();
}

/** Убирает «Отменить», когда отменять уже нечего (например, редактор закрыт). */
export function dismissUndo() {
  const el = document.getElementById("toast");
  if (el && !el.hidden && el.classList.contains("undo-toast")) hideToast(el);
}

export function toast(msg) {
  const el = document.getElementById("toast");
  if (!el) return;
  el.className = "toast";
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => hideToast(el), 2600);
}

/** timeoutMs = 0 — не скрывать, пока пользователь не нажмёт кнопку. */
export function showUndoSnackbar(msg, actionLabel, onAction, timeoutMs = 8000) {
  const el = document.getElementById("toast");
  if (!el) return;
  const show = () => {
    clearTimeout(toastTimer);
    el.className = "toast undo-toast";
    clear(el);
    const textEl = h("span", { class: "toast-text" }, msg);
    const actionBtn = h("button", {
      type: "button",
      class: "toast-btn",
      onclick: () => {
        if (pinned === show) pinned = null;
        hideToast(el);
        if (typeof onAction === "function") onAction();
      }
    }, actionLabel);
    el.append(textEl, actionBtn);
    el.hidden = false;
    if (timeoutMs > 0) toastTimer = setTimeout(() => hideToast(el), timeoutMs);
  };
  if (!(timeoutMs > 0)) pinned = show;
  show();
}

/* ---------- Оверлеи и кнопка «Назад» ---------- */
// Пока открыт лист или полноэкранный оверлей, поверх текущей записи истории лежит по «сторожевой»
// записи на каждый из них (тот же URL, поэтому hashchange не срабатывает). «Назад» снимает верхнюю
// запись и закрывает верхний оверлей; закрытие другим способом убирает лишнюю запись само.
const overlays = []; // снизу вверх: { close, sheet? }
let guardDepth = 0, guardUrl = "", traversing = false, syncTimer = null;

const historyDepth = () => window.history.state?.overlayDepth || 0;

function syncHistory() {
  syncTimer = null;
  if (traversing) return; // продолжим в popstate
  const depth = historyDepth();
  for (let i = depth + 1; i <= overlays.length; i++) window.history.pushState({ overlayDepth: i }, "");
  guardDepth = overlays.length;
  guardUrl = window.location.href;
  if (depth > overlays.length) {
    traversing = true;
    window.history.go(overlays.length - depth);
  }
}
// Отложенно: лист, который закрываясь открывает следующий, не должен гонять историю туда-сюда.
function scheduleSync() {
  if (syncTimer === null) syncTimer = setTimeout(syncHistory, 0);
}

function addOverlay(entry) {
  overlays.push(entry);
  scheduleSync();
  return entry;
}
function removeOverlay(entry) {
  const i = overlays.indexOf(entry);
  if (i < 0) return;
  overlays.splice(i, 1);
  scheduleSync();
}

/**
 * Регистрирует полноэкранный оверлей: «Назад» вызовет close.
 * Возвращает release() — вызвать, когда оверлей закрыли другим способом.
 */
export function pushOverlay(close) {
  const entry = addOverlay({ close });
  return () => removeOverlay(entry);
}
export const hasOverlay = () => overlays.length > 0;

window.addEventListener("popstate", () => {
  const depth = historyDepth();
  // переход по #-ссылке тоже даёт popstate, но меняет URL — это не «Назад»
  const isBack = !traversing && depth < guardDepth && window.location.href === guardUrl;
  traversing = false;
  guardDepth = depth;
  if (isBack) {
    const top = overlays[overlays.length - 1];
    if (top) {
      if (!top.sheet) overlays.pop(); // лист уходит из стека сам, когда действительно закрылся
      top.close();
    }
  }
  scheduleSync();
});
// После перезагрузки метка в текущей записи ни к чему не относится.
if (window.history.state?.overlayDepth) window.history.replaceState(null, "");

/* ---------- Модальные листы ---------- */
const openSheets = [];
/**
 * Нижний лист. content — Node. opts: {title, sub, full, cls, onClose, beforeClose, actions}
 * sub — подпись под заголовком; cls "page-sheet" — вложенный экран раздела с круглыми кнопками в шапке.
 * Возвращает { close, requestClose, el, body, titleEl }.
 */
export function sheet(content, { title = "", full = false, onClose, beforeClose, actions, backBtn = false, bodyClass = "", sub = null, cls = "" } = {}) {
  const root = document.getElementById("sheets");
  const body = h("div", { class: "sheet-body" + (bodyClass ? " " + bodyClass : "") }, content);
  const closeAction = () => api.requestClose();
  const titleEl = h("span", {}, title);
  const closeBtn = backBtn ? null : iconBtn("x", t("common.close"), closeAction);
  const backBtnEl = backBtn ? iconBtn("arrowLeft", t("common.back") || "Назад", closeAction, "sheet-back-btn") : null;
  const head = h("header", { class: "sheet-head" + (backBtn ? " has-back" : "") },
    h("div", { class: "sheet-grab", "aria-hidden": "true" }),
    backBtnEl,
    h("h2", {}, titleEl, sub ? h("small", {}, sub) : null), actions || null, closeBtn);
  const box = h("section", { class: "sheet" + (full ? " full" : "") + (cls ? " " + cls : ""), role: "dialog", "aria-modal": "true", "aria-label": title }, head, body);
  const backdrop = h("div", {
    class: "sheet-backdrop",
    role: "button",
    "aria-label": t("common.close"),
    tabindex: -1,
    onclick: (e) => {
      e.stopPropagation();
      api.requestClose();
    }
  });
  const el = h("div", { class: "sheet-wrap" }, backdrop, box);

  // Свайп вниз по шапке модального листа для закрытия
  head.addEventListener("pointerdown", e => {
    if (e.target.closest("button, a, input")) return;
    const startY = e.clientY;
    let dy = 0, crossed = false;
    head.setPointerCapture(e.pointerId);
    box.style.transition = "none";
    const move = ev => {
      dy = Math.max(0, ev.clientY - startY);
      box.style.transform = `translateY(${dy}px)`;
      if (dy > 75 && !crossed) { crossed = true; haptic("light"); }
      else if (dy <= 75 && crossed) { crossed = false; }
    };
    const end = async () => {
      head.removeEventListener("pointermove", move);
      head.removeEventListener("pointerup", end);
      head.removeEventListener("pointercancel", end);
      box.style.transition = "transform .2s ease";
      if (dy > 75) {
        const ok = await api.requestClose();
        if (!ok) box.style.transform = "";
      } else {
        box.style.transform = "";
      }
    };
    head.addEventListener("pointermove", move);
    head.addEventListener("pointerup", end);
    head.addEventListener("pointercancel", end);
  });

  const api = Object.assign(function closeSheet(result) {
    return api.close(result);
  }, {
    el, body, titleEl,
    async requestClose(result) {
      if (api.closed || api.checking) return false;
      if (beforeClose) {
        api.checking = true;
        let allow = false;
        try { allow = await beforeClose(); } finally { api.checking = false; }
        if (!allow) return false;
      }
      api.close(result);
      return true;
    },
    close(result) {
      if (api.closed) return; api.closed = true;
      el.classList.add("closing"); setTimeout(() => el.remove(), 180);
      const idx = openSheets.indexOf(api);
      if (idx >= 0) openSheets.splice(idx, 1);
      document.body.classList.toggle("sheet-open", openSheets.length > 0);
      removeOverlay(entry);
      onClose && onClose(result);
    }
  });
  const entry = addOverlay({ sheet: api, close: () => api.requestClose() });
  root.append(el); openSheets.push(api);
  document.body.classList.add("sheet-open");
  return api;
}
export const closeTopSheet = () => { const s = openSheets[openSheets.length - 1]; if (s) { s.requestClose(); return true; } return false; };

// Единственный обработчик Escape для листов: одно нажатие — один лист. Фаза capture, чтобы
// решить, что сверху, раньше, чем это изменят обработчики палитры и оверлеев.
window.addEventListener("keydown", e => {
  if (e.key !== "Escape" || e.repeat) return;
  if (document.querySelector(".cmd-palette-backdrop, .hotkeys-modal-backdrop")) return;
  overlays[overlays.length - 1]?.sheet?.requestClose();
}, true);

/** Вопрос уходит в заголовок, пояснение — под него: «Удалить программу «Push»? | Тренировки в истории сохранятся.» */
export function confirmDialog(message, { ok = t("common.yes"), cancel = t("common.cancel"), danger = false } = {}) {
  const [, question, rest] = /^([^?]{1,110}\?)\s*([\s\S]*)$/.exec(message) || [null, t("common.confirmTitle"), message];
  return new Promise(resolve => {
    let res = false;
    const sh = sheet(h("div", { class: "stack" },
      rest ? h("p", { class: "confirm-note" }, rest) : null,
      h("div", { class: "row gap confirm-actions" },
        h("button", { class: "btn", type: "button", onclick: () => sh.close() }, cancel),
        h("button", { class: "btn primary" + (danger ? " danger" : ""), type: "button", onclick: () => { haptic(danger ? "warning" : "medium"); res = true; sh.close(); } }, ok))),
      { title: question, onClose: () => resolve(res) });
  });
}

/* ---------- Форматирование ---------- */
export function fmtRelativeDate(ts) {
  if (!ts) return "—";
  const now = Date.now();
  const diffMs = now - ts;
  const dNow = new Date(now);
  const dThen = new Date(ts);
  if (dNow.getFullYear() === dThen.getFullYear() && dNow.getMonth() === dThen.getMonth() && dNow.getDate() === dThen.getDate()) {
    return t("time.relativeToday");
  }
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  if (yesterday.getFullYear() === dThen.getFullYear() && yesterday.getMonth() === dThen.getMonth() && yesterday.getDate() === dThen.getDate()) {
    return t("time.relativeYesterday");
  }
  const days = Math.max(1, Math.floor(diffMs / 864e5));
  if (days < 7) {
    return t("time.relativeDaysAgo", { n: days });
  }
  if (days < 35) {
    const weeks = Math.max(1, Math.round(days / 7));
    return t("time.relativeWeeksAgo", { n: weeks });
  }
  const months = Math.max(1, Math.round(days / 30.5));
  return t("time.relativeMonthsAgo", { n: months });
}

export function fmtDate(ts, withTime = false) {
  const d = new Date(ts);
  const m = (MONTHS[getLang()] || MONTHS.ru)[d.getMonth()];
  let s = `${d.getDate()} ${m} ${d.getFullYear()}`;
  if (withTime) s += `, ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  return s;
}
export const fmtShortDate = ts => {
  const d = new Date(ts);
  const m = (MONTHS[getLang()] || MONTHS.ru)[d.getMonth()];
  return `${d.getDate()} ${m}`;
};
export function fmtRest(sec) {
  sec = Math.max(0, Math.round(sec));
  const two = n => String(n).padStart(2, "0"), min = Math.floor(sec / 60);
  return min < 60 ? `${min}:${two(sec % 60)}` : `${Math.floor(min / 60)}:${two(min % 60)}:${two(sec % 60)}`;
}
/** Целое с разделителями тысяч: 10 750 */
export const fmtGroup = v => Math.round(v || 0).toLocaleString(isEn() ? "en-US" : "ru-RU");
export const fmtNum = v => (v === null || v === undefined || v === "" ? "" : (isEn() ? String(v).replace(",", ".") : String(v).replace(".", ",")));
export function parseNum(str) {
  if (str === null || str === undefined) return null;
  const s = String(str).trim().replace(",", ".");
  if (s === "") return null;
  const n = Number(s);
  return isFinite(n) ? n : null;
}
/** Локальная дата-время для input[type=datetime-local]. */
export function toLocalInput(ts) {
  const d = new Date(ts); d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
}
export const fromLocalInput = str => new Date(str).getTime();

export function debounce(fn, ms) {
  let t; const w = (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; w.flush = () => { clearTimeout(t); }; return w;
}

/** Drag-and-drop сортировка pointer events (touch + мышь). Элементы — прямые дети list с data-key. */
export function enableDragSort(list, onReorder) {
  function updateIndices() {
    let i = 1;
    for (const c of list.children) {
      if (c.hasAttribute("data-key")) {
        const idxEl = c.querySelector(".builder-ex-idx");
        if (idxEl) idxEl.textContent = String(i);
        i++;
      }
    }
  }

  list.addEventListener("pointerdown", e => {
    if (e.button && e.button !== 0) return;
    const handle = e.target.closest(".drag-handle");
    if (!handle || !list.contains(handle)) return;
    const item = handle.closest("[data-key]");
    if (!item || item.parentNode !== list) return;

    const pointerId = e.pointerId;
    try {
      handle.setPointerCapture(pointerId);
    } catch (_) {}

    e.preventDefault();
    e.stopPropagation();

    const startX = e.clientX;
    const startY = e.clientY;
    let isDragging = false;
    let ghost = null;
    const scroller = list.closest(".sheet-body") || list.closest(".workout-scroll") || document.scrollingElement;

    const prevUserSelect = document.body.style.userSelect;
    const prevTouchAction = document.body.style.touchAction;

    const move = ev => {
      if (ev.pointerId !== pointerId) return;
      ev.preventDefault();

      const dist = Math.hypot(ev.clientX - startX, ev.clientY - startY);
      if (!isDragging) {
        if (dist < 4) return;
        isDragging = true;
        haptic("medium");

        document.body.style.userSelect = "none";
        document.body.style.touchAction = "none";

        const rect = item.getBoundingClientRect();
        ghost = item.cloneNode(true);
        ghost.classList.remove("drag-placeholder");
        ghost.classList.add("drag-ghost");
        ghost.style.position = "fixed";
        ghost.style.top = rect.top + "px";
        ghost.style.left = rect.left + "px";
        ghost.style.width = rect.width + "px";
        ghost.style.height = rect.height + "px";
        ghost.style.margin = "0";
        ghost.style.zIndex = "99999";
        ghost.style.pointerEvents = "none";
        ghost.style.boxSizing = "border-box";
        ghost.style.transform = "scale(1.02)";
        ghost.style.boxShadow = "0 14px 34px rgba(0, 0, 0, 0.32)";
        document.body.appendChild(ghost);

        item.classList.add("drag-placeholder");
      }

      // Move ghost
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      if (ghost) {
        ghost.style.transform = `translate(${dx}px, ${dy}px) scale(1.02)`;
      }

      // Auto-scrolling
      if (scroller && scroller.getBoundingClientRect) {
        const sr = scroller.getBoundingClientRect();
        if (ev.clientY < sr.top + 60) {
          scroller.scrollTop -= Math.min(14, Math.max(2, (sr.top + 60 - ev.clientY) * 0.35));
        } else if (ev.clientY > sr.bottom - 60) {
          scroller.scrollTop += Math.min(14, Math.max(2, (ev.clientY - (sr.bottom - 60)) * 0.35));
        }
      }

      // Check swaps with siblings
      let swapped = true;
      let safety = 0;
      while (swapped && safety < 8) {
        safety++;
        swapped = false;
        const prev = item.previousElementSibling;
        const next = item.nextElementSibling;

        if (prev && prev.hasAttribute("data-key")) {
          const pr = prev.getBoundingClientRect();
          if (ev.clientY < pr.top + pr.height / 2) {
            list.insertBefore(item, prev);
            swapped = true;
            haptic("light");
            updateIndices();
            continue;
          }
        }
        if (next && next.hasAttribute("data-key")) {
          const nr = next.getBoundingClientRect();
          if (ev.clientY > nr.top + nr.height / 2) {
            list.insertBefore(item, next.nextElementSibling);
            swapped = true;
            haptic("light");
            updateIndices();
            continue;
          }
        }
      }
    };

    const end = ev => {
      if (ev && ev.pointerId !== pointerId) return;

      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);

      if (handle.hasPointerCapture && handle.hasPointerCapture(pointerId)) {
        try { handle.releasePointerCapture(pointerId); } catch (_) {}
      }

      document.body.style.userSelect = prevUserSelect;
      document.body.style.touchAction = prevTouchAction;

      if (ghost) {
        ghost.remove();
        ghost = null;
      }
      item.classList.remove("drag-placeholder");

      if (isDragging) {
        haptic("light");
        updateIndices();
        const newKeys = [...list.children].filter(c => c.hasAttribute("data-key")).map(c => c.dataset.key);
        if (onReorder) onReorder(newKeys);
      }
    };

    window.addEventListener("pointermove", move, { passive: false });
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  });
}

window.addEventListener("fitness-storage", e => {
  document.getElementById("storage-warning")?.remove();
  if (!e.detail) return;
  document.body.append(h("div", {
    id: "storage-warning", role: "alert",
    // Над нижней навигацией; стили здесь, потому что сообщение есть и в компьютерной версии.
    // Нажатия проходят насквозь, кроме крестика: под сообщением бывает кнопка «Сохранить».
    style: "position:fixed;bottom:calc(var(--nav-h, 0px) + var(--safe-b, 0px) + 8px);left:12px;right:12px;max-width:560px;margin:0 auto;z-index:10000;display:flex;align-items:center;gap:8px;background:var(--accent, #8b2020);color:white;padding:6px 6px 6px 16px;border-radius:14px;font-size:14px;line-height:1.35;pointer-events:none"
  }, h("span", { style: "flex:1" }, isEn() ? "Local storage unavailable. Keep this tab open until sync completes."
    : "Ошибка записи на устройстве. Не закрывайте вкладку до завершения синхронизации."),
  h("button", {
    type: "button", "aria-label": isEn() ? "Dismiss message" : "Скрыть сообщение", onclick: e => e.currentTarget.parentElement.remove(),
    style: "flex:none;display:grid;place-items:center;width:44px;height:44px;border:0;background:none;color:inherit;cursor:pointer;pointer-events:auto"
  }, icon("x", 18))));
});
