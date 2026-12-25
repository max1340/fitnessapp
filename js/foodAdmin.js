// Панель управления общим ключом: ключ, запросы доступа и люди. Открывается только владельцу (admins/{uid}),
// но защищает не она: права проверяют правила базы и сервер.
import { h, clear, icon, sheet, toast, confirmDialog, haptic, parseNum, fmtShortDate } from "./ui.js";
import { SERVICES, findService } from "./foodAi.js";
import { access, allow, loadStatus, onAccess, refuse, removeShared, revoke, saveShared } from "./foodServer.js";
import { keyFields } from "./foodSettings.js";
import { foodStrings } from "./foodStrings.js";

const SERVER_SERVICES = SERVICES.filter(s => s.id !== "claude"); // SDK Claude рассчитан на браузер

function openSharedKey() {
  const S = foodStrings(), now = access.server?.ready ? access.server : null;
  const mine = service => now?.service === service.id;
  const limit = h("input", { type: "text", inputmode: "numeric", autocomplete: "off", value: String(now?.limit || 30) });
  const submit = h("button", { class: "btn primary", type: "submit" }, S.save);
  const fields = keyFields({
    services: SERVER_SERVICES, service: now ? findService(now.service) : SERVER_SERVICES[0],
    tail: s => (mine(s) ? now.tail : ""), modelOf: s => (mine(s) ? now.model : s.models[0].id)
  });
  const sh = sheet(h("form", { class: "stack", onsubmit: async e => {
    e.preventDefault();
    const { service, key, modelId } = fields.read();
    if (!key && !mine(service)) { fields.fail(S.keyEmpty); return; }
    if (!(await fields.attempt(submit, () => saveShared({ service: service.id, key, model: modelId, limit: Math.round(parseNum(limit.value) || 0) })))) return;
    haptic("success");
    toast(S.sharedSaved);
    sh.close();
  } }, fields.el, h("label", { class: "field" }, h("span", {}, S.limitLabel), limit), h("p", { class: "small muted" }, S.limitHint),
    fields.message, submit, h("p", { class: "small muted" }, S.sharedPrivacy)), { title: S.sharedKey });
}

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

  const personRow = (person, ...buttons) => h("li", { class: "fd-person" },
    h("span", { class: "grow" }, h("strong", {}, person.name || person.email), h("small", { class: "muted" }, [person.name ? person.email : "", fmtShortDate(person.t)].filter(Boolean).join(" · "))),
    h("span", { class: "row gap" }, buttons));
  const section = (title, ...content) => h("section", { class: "panel" }, h("h3", {}, title), content);

  function keySection() {
    const { server } = access;
    if (trouble) return section(S.sharedKey, h("p", { class: "fd-error" }, S.errors[trouble] || S.errors.request), h("button", { class: "btn", type: "button", onclick: refresh }, S.retry));
    if (!server) return section(S.sharedKey, h("p", { class: "muted" }, S.loading));
    if (!server.ready) return section(S.sharedKey, h("p", { class: "small muted" }, S.sharedNone), h("button", { class: "btn primary", type: "button", onclick: openSharedKey }, S.connectBtn));
    return section(S.sharedKey,
      h("p", {}, h("strong", {}, `${findService(server.service).name} …${server.tail}`), h("br"), h("small", { class: "muted" }, `${server.model}. ${S.limitNow(server.limit)}`)),
      h("div", { class: "row gap" }, h("button", { class: "btn small", type: "button", onclick: openSharedKey }, S.change),
        act(S.remove, "danger-ghost", "", async () => (await confirmDialog(S.sharedRemoveAsk, { ok: S.remove, danger: true })) && removeShared())));
  }

  function paint() {
    clear(box).append(keySection(),
      section(S.requests, access.requests.length
        ? h("ul", { class: "fd-people" }, access.requests.map(p => personRow(p, act(S.allow, "primary", p.email, () => allow(p)), act(S.refuse, "", p.email, () => refuse(p)))))
        : h("p", { class: "small muted" }, S.requestsNone)),
      section(S.people, access.people.length
        ? h("ul", { class: "fd-people" }, access.people.map(p => personRow(p, act(S.revoke, "danger-ghost", p.email,
          async () => (await confirmDialog(S.revokeAsk(p.name || p.email), { ok: S.revoke, danger: true })) && revoke(p)))))
        : h("p", { class: "small muted" }, S.peopleNone)),
      h("p", { class: "small muted fd-admin-note" }, icon("lock", 16), S.adminNote));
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
