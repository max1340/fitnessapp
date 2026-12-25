// Настройки ИИ: свой ключ на этом устройстве и общий ключ, который вводит владелец. Поля у обеих форм одни.
import { h, clear, sheet, toast, haptic, fmtNum, parseNum } from "./ui.js";
import { SERVICES, findService, serviceOfKey, checkKey } from "./foodAi.js";
import { access, askAccess, foodOpen, onAccess, saveShared, sharedReady } from "./foodServer.js";
import { ownKey, ownModel, ownService, removeOwnKey, saveOwn, useShared, usesShared } from "./foodKeys.js";
import { foodStrings } from "./foodStrings.js";

const SHARED = "shared";
const priceLabel = model => (model.price ? `: ${model.price.map(p => fmtNum(Number(p.toFixed(2)))).join(" / ")} $` : "");

/**
 * Поля «сервис, ключ, модель». tail(service) — конец сохранённого ключа или "", modelOf(service) — выбранная модель,
 * sharedText — добавляет вариант «Общий ключ» (service === null), onChange — сервис сменился.
 */
export function keyFields({ services, service, tail, modelOf, sharedText = "", onChange = () => {} }) {
  const S = foodStrings();
  const select = h("select", {}, sharedText ? h("option", { value: SHARED }, S.sharedKey) : null, services.map(s => h("option", { value: s.id }, s.name)));
  const keyLabel = h("span", {});
  const input = h("input", { type: "password", autocomplete: "off", autocapitalize: "off", spellcheck: "false" });
  const help = h("p", { class: "small muted" });
  const model = h("select", {});
  const message = h("p", { class: "fd-error", role: "alert", hidden: true });
  const shared = h("p", { class: "small muted" }, sharedText);
  const own = h("div", { class: "stack" }, h("label", { class: "field" }, keyLabel, input), help,
    h("label", { class: "field" }, h("span", {}, S.modelLabel), model), h("p", { class: "small muted" }, S.modelHint));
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
    select.value = service?.id || SHARED;
    own.hidden = !service;
    shared.hidden = !!service;
    message.hidden = true;
    onChange(service);
    if (!service) return;
    const saved = tail(service), mine = service;
    keyLabel.textContent = S.keyLabel(service.name);
    input.placeholder = saved ? S.keySaved(saved) : service.sample;
    clear(help).append(S.keyHelp[service.id], " ", h("a", { href: service.keysPage, target: "_blank", rel: "noopener noreferrer" }, S.keyLink));
    paintModels(modelOf(service));
    // Без сети остаётся короткий список: выбрать модель всё равно можно.
    service.loadModels?.().then(all => { if (service === mine && model.isConnected) paintModels(model.value, all); }).catch(() => {});
  }

  select.addEventListener("change", () => { service = select.value === SHARED ? null : findService(select.value); input.value = ""; paint(); });
  input.addEventListener("input", () => {
    message.hidden = true;
    const found = serviceOfKey(input.value.trim());
    if (found && found !== service && services.includes(found)) { service = found; paint(); } // вставили ключ другого сервиса
  });
  paint();

  return {
    el: h("div", { class: "stack" }, h("label", { class: "field" }, h("span", {}, S.serviceLabel), select), shared, own), message, fail,
    read: () => ({ service, key: input.value.trim(), modelId: model.value }),
    /** Блокирует форму, пока идёт проверка. false — ошибка уже показана. */
    async attempt(button, task) {
      const locked = [button, input, select, model], label = button.textContent;
      message.hidden = true;
      for (const el of locked) el.disabled = true;
      button.textContent = S.checking;
      try { await task(); return true; }
      catch (e) { fail(S.errors[e.code] || S.errors.request, e.detail); return false; }
      finally { for (const el of locked) el.disabled = false; button.textContent = label; }
    }
  };
}

/** onSaved — продолжить расчёт, из-за которого открыли настройки. */
export function openAiSettings(onSaved) {
  const S = foodStrings();
  const submit = h("button", { class: "btn primary", type: "submit" }, S.save);
  const privacy = h("p", { class: "small muted" });
  const removeBtn = h("button", { class: "btn danger-ghost", type: "button", onclick: () => {
    removeOwnKey(fields.read().service);
    toast(S.keyRemoved);
    sh.close();
    settingsChanged();
  } }, S.removeKey);
  const fields = keyFields({
    services: SERVICES, service: usesShared() ? null : ownService(), sharedText: sharedReady() ? S.sharedText : "",
    tail: s => ownKey(s).slice(-4), modelOf: ownModel,
    onChange: s => {
      privacy.textContent = s ? `${S.keyPrivacy} ${S.photoPrivacy[s.id]}` : "";
      removeBtn.hidden = !s || !ownKey(s);
    }
  });
  const sh = sheet(h("form", { class: "stack", onsubmit: async e => {
    e.preventDefault();
    const { service, key, modelId } = fields.read();
    if (service) {
      if (!key && !ownKey(service)) { fields.fail(S.keyEmpty); return; }
      if (key && !(await fields.attempt(submit, () => checkKey(service.id, key, modelId)))) return;
      if (sh.closed) return;
      if (!saveOwn(service, key, modelId)) { fields.fail(S.keyNotStored); return; }
    } else useShared();
    haptic("success");
    toast(key ? S.keyOk : S.saved);
    sh.close();
    settingsChanged();
    onSaved?.();
  } }, fields.el, fields.message, submit, removeBtn, privacy), { title: S.aiTitle });
}

const SERVER_SERVICES = SERVICES.filter(s => s.id !== "claude"); // SDK Claude рассчитан на браузер

/** Форма общего ключа: только для владельца. onSaved — продолжить расчёт, из-за которого её открыли. */
export function openSharedKey(onSaved) {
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
    if (key && key === ownKey(service)) { removeOwnKey(service); useShared(); } // тот же ключ раньше ввели как свой
    haptic("success");
    toast(S.sharedSaved);
    sh.close();
    settingsChanged();
    onSaved?.();
  } }, fields.el, h("label", { class: "field" }, h("span", {}, S.limitLabel), limit), h("p", { class: "small muted" }, S.limitHint),
    fields.message, submit, h("p", { class: "small muted" }, S.sharedPrivacy)), { title: S.sharedKey });
}

let settingsChanged = () => {};
export const onSettingsChange = cb => { settingsChanged = cb; };

/** Кнопки для того, кто пока не может считать: попросить доступ, а если «Еда» открыта — ввести общий ключ (владелец) или свой. */
export function keyActions(retry) {
  const S = foodStrings();
  const box = h("div", { class: "stack fd-key-actions" });
  const button = (label, primary, onclick) => h("button", { class: "btn" + (primary ? " primary" : ""), type: "button", onclick }, label);
  const paint = () => {
    if (!foodOpen()) {
      clear(box).append(access.requested ? h("p", { class: "small muted" }, S.accessAsked) : button(S.askAccess, true, async e => {
        e.target.disabled = true;
        try { await askAccess(); haptic("success"); }
        catch (err) { console.warn("food access:", err); toast(S.accessFail); e.target.disabled = false; }
      }));
      return;
    }
    clear(box);
    if (access.admin) box.append(button(S.sharedKeyBtn, true, () => openSharedKey(retry)));
    box.append(button(access.admin ? S.ownKeyBtn : S.connectBtn, !access.admin, () => openAiSettings(retry)));
  };
  const off = onAccess(() => (box.isConnected ? paint() : off()));
  paint();
  return box;
}
