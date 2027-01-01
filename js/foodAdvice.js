// Лист «Сверка с ИИ»: человек рассказывает о своём обычном дне, ИИ смотрит записи, уточняет расход и говорит, что попробовать.
import { h, clear, icon, toast, haptic } from "./ui.js";
import { uid } from "./store.js";
import { getSpaceUser, lsGetUser, lsSetUser } from "./db.js";
import { getLang } from "./i18n.js";
import { checkRecords } from "./foodKeys.js";
import { group, pageSheet } from "./foodList.js";
import { factorOf } from "./foodPlan.js";
import { foodStrings } from "./foodStrings.js";

const SLOT = "food:advice", FRESH = 7 * 864e5; // неделю показываем прежний ответ: за него уже заплачено
let work = null; // вопрос, на который ещё нет ответа: { run, note, promise }. Переживает закрытый лист
let sh = null;

function lastAnswer() {
  try {
    const saved = JSON.parse(lsGetUser(getSpaceUser(), SLOT));
    return saved && Date.now() - saved.at < FRESH ? saved : null;
  } catch { return null; }
}

/** plan — нынешний расчёт расхода, facts(note) — записи для ИИ, apply(factor) — пересчитать цель по его оценке. */
export function openAdvice({ plan, facts, apply }) {
  const S = foodStrings(), box = h("div", { class: "stack fd-form" });
  const guess = plan.rough && plan.rough !== "watch"; // измеренное записями или часами оценка ИИ не заменяет
  const button = (label, cls, onclick) => h("button", { class: "btn " + cls, type: "button", onclick }, label);
  const input = h("textarea", { rows: 3, maxlength: 300, autocomplete: "off", value: work?.note ?? lastAnswer()?.note ?? "", placeholder: S.advicePlaceholder, "aria-label": S.adviceLabel });

  function paintAsk(error = null) {
    clear(box).append(group([h("div", { class: "fd-row" }, input)], { title: S.adviceLabel, note: S.adviceHint }),
      ...(error ? [h("p", { class: "fd-error", role: "alert" }, [S.adviceErrors[error.code] || S.errors[error.code] || S.errors.request, error.detail].filter(Boolean).join(" "))] : []),
      button(S.adviceAsk, "primary", ask));
  }

  function paintAnswer({ use, summary, tips, factor }) {
    const differs = guess && factor && Math.abs(use - plan.use) >= 50;
    clear(box).append(h("div", { class: "fd-plan" }, ...(guess && factor ? [h("strong", {}, String(use)), h("span", {}, S.usePerDay)] : []), h("p", {}, summary)),
      ...(tips.length ? [group(tips.map(tip => h("p", { class: "fd-row" }, tip)), { title: S.adviceTips })] : []),
      ...(differs ? [button(S.adviceApply, "primary", () => { sh.close(); apply(factor); })] : []),
      button(S.adviceAgain, "fd-quiet", () => { paintAsk(); input.focus({ preventScroll: true }); }));
  }

  /** Ответ запоминаем, даже если лист закрыли. */
  async function wait() {
    clear(box).append(h("div", { class: "fd-plan" }, h("p", { class: "fd-busy", role: "status" }, icon("refresh", 18), S.adviceBusy)));
    const mine = sh;
    try {
      const answer = await work.promise;
      if (!mine.closed) { haptic("success"); paintAnswer(answer); }
    } catch (e) {
      console.warn("food advice:", e.code || e);
      if (!mine.closed) { haptic("error"); paintAsk(e); }
    }
  }

  function ask() {
    const note = input.value.trim(), run = work?.failed && work.note === note ? work.run : uid(); // повтор того же вопроса сервер второй раз не оплатит
    const mine = work = { run, note };
    input.blur();
    mine.promise = checkRecords({ run, facts: facts(note), lang: getLang() }).then(({ use, summary, tips }) => {
      const rounded = Math.round(use / 50) * 50, answer = { at: Date.now(), note, use: rounded, factor: factorOf(rounded, plan), summary, tips };
      lsSetUser(getSpaceUser(), SLOT, JSON.stringify(answer));
      if (work === mine) work = null;
      if (sh.closed) toast(S.adviceReady);
      return answer;
    }, e => { mine.failed = true; throw e; });
    wait();
  }

  sh = pageSheet(box, { title: S.adviceTitle });
  const saved = lastAnswer();
  if (work && !work.failed) wait(); else if (saved) paintAnswer(saved); else paintAsk();
}
