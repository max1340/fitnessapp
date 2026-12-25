// Панель управления: общий ключ, запросы доступа и все пользователи. Открывается только владельцу (admins/{uid}),
// но защищает не она: права проверяют правила базы и сервер.
import { h, clear, icon, sheet, toast, confirmDialog, haptic, fmtShortDate } from "./ui.js";
import { findService } from "./foodAi.js";
import { access, allow, loadStatus, onAccess, refuse, removeShared, revoke } from "./foodServer.js";
import { openSharedKey } from "./foodSettings.js";
import { foodStrings } from "./foodStrings.js";

export function openAdmin() {
  const S = foodStrings();
  const box = h("div", { class: "stack fd-admin" });
  let trouble = null;

  /** Действие с кнопкой: пока идёт, кнопка не нажимается второй раз. */
  const act = (label, cls, name, task) => h("button", { class: "btn small " + cls, type: "button", "aria-label": name ? `${label}: ${name}` : null, onclick: async e => {
    const btn = e.currentTarget;
    btn.disabled = true;
    try { if ((await task()) !== false) haptic("success"); }
    catch (err) { console.warn("food admin:", err); haptic("error"); toast(S.adminFail); }
    btn.disabled = false;
  } }, label);

  const about = p => h("span", { class: "grow" }, h("strong", {}, p.name || p.email),
    p.name ? h("small", { class: "muted" }, p.email) : null,
    p.me || p.seen ? h("small", { class: "muted" }, p.me ? S.you : S.seen(fmtShortDate(p.seen))) : null);
  const requestRow = p => h("li", { class: "fd-person" }, about(p),
    h("span", { class: "row gap" }, act(S.allow, "primary", p.email, () => allow(p)), act(S.refuse, "", p.email, () => refuse(p))));

  function userRow(p) {
    if (p.me) return h("li", { class: "fd-person" }, about(p));
    const input = h("input", { type: "checkbox", class: "ios-switch", checked: !!p.open, dataset: { uid: p.uid }, "aria-label": S.accessFor(p.email || p.name), onchange: async () => {
      input.disabled = true;
      try { await (input.checked ? allow(p) : revoke(p)); haptic("success"); }
      catch (err) { console.warn("food admin:", err); haptic("error"); toast(S.adminFail); input.checked = !input.checked; }
      input.disabled = false;
    } });
    return h("li", {}, h("label", { class: "fd-person fd-user" }, about(p), input));
  }
  const section = (title, ...content) => h("section", { class: "panel" }, h("h3", {}, title), content);

  function keySection() {
    const { server } = access;
    if (trouble) return section(S.sharedKey, h("p", { class: "fd-error" }, S.errors[trouble] || S.errors.request), h("button", { class: "btn", type: "button", onclick: refresh }, S.retry));
    if (!server) return section(S.sharedKey, h("p", { class: "muted" }, S.loading));
    if (!server.ready) return section(S.sharedKey, h("p", { class: "small muted" }, S.sharedNone), h("button", { class: "btn primary", type: "button", onclick: () => openSharedKey() }, S.sharedKeyBtn));
    return section(S.sharedKey,
      h("p", {}, h("strong", {}, `${findService(server.service).name} …${server.tail}`), h("br"), h("small", { class: "muted" }, `${server.model}. ${S.limitNow(server.limit)}`)),
      h("div", { class: "row gap" }, h("button", { class: "btn small", type: "button", onclick: () => openSharedKey() }, S.change),
        act(S.remove, "danger-ghost", "", async () => (await confirmDialog(S.sharedRemoveAsk, { ok: S.remove, danger: true })) && removeShared())));
  }

  function paint() {
    const asked = access.users.filter(p => p.asked), users = access.users.filter(p => !p.asked);
    const focused = document.activeElement?.dataset?.uid;
    clear(box).append(...[keySection(),
      asked.length ? section(S.requests, h("ul", { class: "fd-people" }, asked.map(requestRow))) : null,
      section(S.users, h("p", { class: "small muted" }, access.users.length ? S.usersOpen(users.filter(p => p.open).length, access.users.length) : S.loading),
        h("ul", { class: "fd-people" }, users.map(userRow)), h("p", { class: "small muted" }, S.usersHint)),
      h("p", { class: "small muted fd-admin-note" }, icon("lock", 16), S.adminNote)].filter(Boolean));
    if (focused) [...box.querySelectorAll("[data-uid]")].find(el => el.dataset.uid === focused)?.focus();
  }

  async function refresh() {
    trouble = null;
    paint();
    try { await loadStatus(); } catch (e) { trouble = e.code || "request"; paint(); }
  }

  const off = onAccess(paint);
  sheet(box, { title: S.adminTitle, full: true, onClose: off });
  refresh();
}
