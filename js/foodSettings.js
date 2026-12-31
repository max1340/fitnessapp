// Чем считать калории: общим ключом или своим на этом устройстве. Здесь же форма общего ключа для владельца.
import { h, clear, toast, haptic, confirmDialog, fmtNum } from "./ui.js";
import { SERVICES, findService, serviceOfKey, checkKey } from "./foodAi.js";
import { access, askAccess, foodOpen, onAccess, removeShared, saveShared, sharedReady } from "./foodServer.js";
import { ownKey, ownModel, ownService, removeOwnKey, saveOwn, useShared, usesShared } from "./foodKeys.js";
import { group, numberRow, row, pageSheet } from "./foodList.js";
import { foodStrings } from "./foodStrings.js";

const priceLabel = model => (model.price ? `: ${model.price.map(p => fmtNum(Number(p.toFixed(2)))).join(" / ")} $` : "");
const button = (label, cls, onclick) => h("button", { class: "btn " + cls, type: onclick ? "button" : "submit", onclick }, label);

/**
 * Поле ключа. Сервис определяется по самому ключу, поэтому он и модель спрятаны в «Дополнительно».
 * tail(service) — конец сохранённого ключа или "", modelOf(service) — выбранная модель, onChange — сервис сменился.
 */
function keyFields({ services, service, tail, modelOf, onChange = () => {} }) {
  const S = foodStrings();
  const select = h("select", {}, services.map(s => h("option", { value: s.id }, s.name)));
  const model = h("select", {});
  const input = h("input", { type: "password", autocomplete: "off", autocapitalize: "off", spellcheck: "false" });
  const help = h("span", {});
  const message = h("p", { class: "fd-error", role: "alert", hidden: true });
  const choice = (label, el) => h("label", { class: "fd-row" }, h("span", {}, label), el);
  const more = h("details", { class: "fd-more" }, h("summary", {}, S.more), group([choice(S.serviceLabel, select), choice(S.modelLabel, model)], { note: S.modelHint }));
  const fail = (text, detail) => { message.textContent = [text, detail].filter(Boolean).join(" "); message.hidden = false; haptic("error"); };

  function paintModels(chosen, all = []) {
    const top = service.models.map(m => all.find(a => a.id === m.id) || m); // в живом списке цены свежее
    const rest = all.filter(a => !top.some(m => m.id === a.id));
    if (![...top, ...rest].some(m => m.id === chosen)) top.push({ id: chosen, name: chosen });
    const options = list => list.map(m => h("option", { value: m.id }, m.name + priceLabel(m)));
    clear(model).append(...(rest.length
      ? [h("optgroup", { label: S.modelsTop }, options(top)), h("optgroup", { label: S.modelsAll }, options(rest))] : options(top)));
    model.value = chosen;
  }

  function paint() {
    const saved = tail(service), mine = service;
    select.value = service.id;
    message.hidden = true;
    onChange(service);
    input.setAttribute("aria-label", S.keyLabel(service.name));
    input.placeholder = saved ? S.keySaved(saved) : S.keyLabel(service.name);
    clear(help).append(S.keyHelp[service.id], " ", h("a", { href: service.keysPage, target: "_blank", rel: "noopener noreferrer" }, S.keyLink));
    paintModels(modelOf(service));
    // Без сети остаётся короткий список: выбрать модель всё равно можно.
    service.loadModels?.().then(all => { if (service === mine && model.isConnected) paintModels(model.value, all); }).catch(() => {});
  }

  select.addEventListener("change", () => { service = findService(select.value); input.value = ""; paint(); });
  input.addEventListener("input", () => {
    message.hidden = true;
    const found = serviceOfKey(input.value.trim());
    if (found && found !== service && services.includes(found)) { service = found; paint(); } // вставили ключ другого сервиса
  });
  paint();

  return {
    key: group(h("div", { class: "fd-row" }, input), { note: help }), more, message, fail,
    read: () => ({ service, key: input.value.trim(), modelId: model.value }),
    /** Блокирует форму, пока идёт проверка. false — ошибка уже показана. */
    async attempt(submit, task) {
      const locked = [submit, input, select, model], label = submit.textContent;
      message.hidden = true;
      for (const el of locked) el.disabled = true;
      submit.textContent = S.checking;
      try { await task(); return true; }
      catch (e) { fail(S.errors[e.code] || S.errors.request, e.detail); if (["key", "model"].includes(e.code)) more.open = true; return false; }
      finally { for (const el of locked) el.disabled = false; submit.textContent = label; }
    }
  };
}

/** onSaved — продолжить расчёт, из-за которого открыли настройки. */
export function openAiSettings(onSaved) {
  const S = foodStrings(), canShare = sharedReady();
  let shared = usesShared();
  const submit = button(S.save, "primary");
  const privacy = h("p", { class: "fd-note" });
  const removeBtn = button(S.removeKey, "fd-quiet fd-danger", () => { removeOwnKey(fields.read().service); done(S.keyRemoved); });
  const fields = keyFields({
    services: SERVICES, service: ownService(), tail: s => ownKey(s).slice(-4), modelOf: ownModel,
    onChange: s => { privacy.textContent = `${S.keyPrivacy} ${S.photoPrivacy[s.id]}`; removeBtn.hidden = !ownKey(s); }
  });
  const done = text => { toast(text); sh.close(); settingsChanged(); };
  const saved = text => { haptic("success"); done(text); onSaved?.(); };

  const form = h("form", { class: "stack", onsubmit: async e => {
    e.preventDefault();
    const { service, key, modelId } = fields.read();
    if (!key && !ownKey(service)) { fields.fail(S.keyEmpty); return; }
    if (key && !(await fields.attempt(submit, () => checkKey(service.id, key, modelId)))) return;
    if (sh.closed) return;
    if (!saveOwn(service, key, modelId)) { fields.fail(S.keyNotStored); return; }
    saved(key ? S.keyOk : S.saved);
  } }, fields.key, fields.more, fields.message, submit, removeBtn, privacy);

  const choice = h("div", {});
  const option = (label, sub, on, pick) => {
    const el = row(label, pick, { sub, mark: on ? "check" : null });
    el.setAttribute("aria-pressed", String(on));
    return el;
  };
  function paint() {
    form.hidden = shared;
    if (!canShare) return;
    clear(choice).append(group([
      option(S.sharedKey, S.sharedText, shared, () => {
        if (!usesShared()) { useShared(); saved(S.saved); return; }
        shared = true;
        paint();
      }),
      option(S.ownKey, S.ownText, !shared, () => { shared = false; paint(); })]));
  }
  paint();
  const sh = pageSheet(h("div", { class: "stack fd-form" }, choice, form), { title: S.aiTitle });
}

const SERVER_SERVICES = SERVICES.filter(s => s.id !== "claude"); // SDK Claude рассчитан на браузер

/** Форма общего ключа: только для владельца. onSaved — продолжить расчёт, из-за которого её открыли. */
export function openSharedKey(onSaved) {
  const S = foodStrings(), now = access.server?.ready ? access.server : null;
  const mine = service => now?.service === service.id;
  let limit = now?.limit || 30;
  const submit = button(S.save, "primary");
  const fields = keyFields({
    services: SERVER_SERVICES, service: now ? findService(now.service) : SERVER_SERVICES[0],
    tail: s => (mine(s) ? now.tail : ""), modelOf: s => (mine(s) ? now.model : s.models[0].id)
  });
  const removeBtn = now ? button(S.sharedRemove, "fd-quiet fd-danger", async () => {
    if (!(await confirmDialog(S.sharedRemoveAsk, { ok: S.remove, danger: true }))) return;
    if (await fields.attempt(removeBtn, removeShared)) sh.close();
  }) : null;
  const sh = pageSheet(h("form", { class: "stack fd-form", onsubmit: async e => {
    e.preventDefault();
    const { service, key, modelId } = fields.read();
    if (!key && !mine(service)) { fields.fail(S.keyEmpty); return; }
    if (!(await fields.attempt(submit, () => saveShared({ service: service.id, key, model: modelId, limit: Math.round(limit) })))) return;
    if (key && key === ownKey(service)) { removeOwnKey(service); useShared(); } // тот же ключ раньше ввели как свой
    haptic("success");
    toast(S.sharedSaved);
    sh.close();
    settingsChanged();
    onSaved?.();
  } }, fields.key, group(numberRow(S.limitLabel, "", limit, v => { limit = v; }).el, { note: S.limitHint }),
    fields.more, fields.message, submit, removeBtn, h("p", { class: "fd-note" }, S.sharedPrivacy)), { title: S.sharedKey });
}

let settingsChanged = () => {};
export const onSettingsChange = cb => { settingsChanged = cb; };

/** Кнопки для того, кто пока не может считать: попросить доступ, а если «Еда» открыта — ввести общий ключ (владелец) или свой. */
export function keyActions(retry) {
  const S = foodStrings();
  const box = h("div", { class: "stack fd-key-actions" });
  const paint = () => {
    if (!foodOpen()) {
      clear(box).append(access.requested ? h("p", { class: "small muted" }, S.accessAsked) : button(S.askAccess, "primary", async e => {
        const btn = e.currentTarget;
        btn.disabled = true;
        try { await askAccess(); haptic("success"); }
        catch (err) { console.warn("food access:", err); toast(S.accessFail); btn.disabled = false; }
      }));
      return;
    }
    clear(box);
    if (access.admin) box.append(button(S.sharedKeyBtn, "primary", () => openSharedKey(retry)));
    box.append(button(access.admin ? S.ownKeyBtn : S.connectBtn, access.admin ? "" : "primary", () => openAiSettings(retry)));
  };
  const off = onAccess(() => (box.isConnected ? paint() : off()));
  paint();
  return box;
}
