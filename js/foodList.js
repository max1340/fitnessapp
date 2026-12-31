// Общие кирпичики страниц «Еда» и «Управление»: карточки со строками, как в настройках телефона.
import { h, icon, fmtNum, parseNum, sheet } from "./ui.js";
import { foodStrings } from "./foodStrings.js";

/** Лист в том же виде, что вложенные экраны тренировок. */
export const pageSheet = (content, { cls = "", ...options } = {}) => sheet(content, { ...options, cls: `page-sheet food-sheet ${cls}`.trim() });

/** Карточка со строками: title над ней, note под ней. */
export const group = (rows, { title = "", note = null, cls = "" } = {}) => h("section", { class: "fd-section " + cls },
  title ? h("h2", {}, title) : null, h("div", { class: "fd-group" }, rows), note ? h("p", { class: "fd-note" }, note) : null);

/** Строка-кнопка: lead — картинка слева, sub — вторая строка, value — справа, mark — значок в конце (null — без него). */
export const row = (label, onclick, { lead = null, sub = "", value = "", mark = "chevronRight", cls = "", aria = null } = {}) =>
  h("button", { class: "fd-row " + cls, type: "button", "aria-label": aria, onclick }, lead,
    h("span", { class: "grow" }, h("span", {}, label), sub ? h("small", {}, sub) : null),
    value ? h("span", { class: "fd-value" }, value) : null, mark ? icon(mark, 18) : null);

/** Строка с числом: название слева, само число и единица справа. */
export function numberRow(label, unit, value, onInput) {
  const input = h("input", { type: "text", inputmode: "decimal", autocomplete: "off", placeholder: "0", value: value ? fmtNum(value) : "" });
  // Как в подходах тренировки: выделяем сразу и ещё раз после касания, но набор отменяет второе выделение.
  let timer = null;
  input.addEventListener("focus", () => { input.select(); clearTimeout(timer); timer = setTimeout(() => input.select(), 0); });
  input.addEventListener("input", () => { clearTimeout(timer); onInput(Math.max(0, parseNum(input.value) ?? 0)); });
  return { input, set: v => { input.value = v ? fmtNum(v) : ""; },
    el: h("label", { class: "fd-row fd-number" }, h("span", { class: "grow" }, label), input, unit ? h("span", { class: "fd-unit" }, unit) : null) };
}

/** Белки, жиры и углеводы тремя столбцами. goals — цели на день, если они нужны рядом. */
export function macroGrid(sum, goals = {}) {
  const S = foodStrings();
  const cell = (key, label) => h("div", { class: "fd-macro" },
    h("strong", {}, String(Math.round(sum[key])), h("small", {}, goals[key] ? ` / ${fmtNum(goals[key])} ${S.g}` : ` ${S.g}`)),
    h("small", {}, label),
    goals[key] ? h("span", { class: "fd-meter", "aria-hidden": "true" }, h("span", { style: `width:${Math.min(100, Math.round(sum[key] / goals[key] * 100))}%` })) : null);
  return h("div", { class: "fd-macros" }, cell("p", S.protein), cell("f", S.fat), cell("c", S.carbs));
}
