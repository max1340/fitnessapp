// Тексты «Итогов года» (RU / EN). Обращение на «вы», без оценок и упрёков.
import { getLang } from "./i18n.js";

const plural = (lang, n, forms) => {
  const rule = new Intl.PluralRules(lang).select(n);
  return rule === "one" ? forms[0] : rule === "few" ? forms[1] : forms[forms.length - 1];
};
const ru = (n, ...forms) => plural("ru", n, forms);
const en = (n, one, many) => (n === 1 ? one : many);
export const fmtInt = (n, lang = getLang()) => new Intl.NumberFormat(lang === "en" ? "en-US" : "ru-RU", { maximumFractionDigits: 0 }).format(n);

const RU = {
  dialog: y => `Итоги ${y} года`,
  close: "Закрыть", back: "Назад", next: "Далее", done: "Готово",
  of: (i, n) => `Экран ${i} из ${n}`,

  cardTitle: y => `Итоги ${y} года`,
  cardSub: n => `${fmtInt(n, "ru")} ${ru(n, "тренировка", "тренировки", "тренировок")}. Посмотрите, каким был ваш год`,
  dismiss: "Скрыть карточку",

  yearTitle: y => `Ваш ${y} год`,
  workoutsWord: n => ru(n, "тренировка", "тренировки", "тренировок"),
  bestMonth: (m, n) => `Самый насыщенный месяц: ${m}, ${n} ${ru(n, "тренировка", "тренировки", "тренировок")}`,

  timeTitle: "Время в зале",
  hoursWord: n => ru(n, "час", "часа", "часов"),
  minutesWord: n => ru(n, "минута", "минуты", "минут"),
  avgTime: m => `В среднем ${m} мин на тренировку`,
  tick: m => (m >= 60 ? `Одно деление — ${m / 60} ${ru(m / 60, "час", "часа", "часов")}` : `Одно деление — ${m} минут`),

  caloriesTitle: "Сожжено на тренировках",
  kcalWord: "ккал",
  avgCalories: n => `В среднем ${fmtInt(n, "ru")}\u00a0ккал за тренировку`,
  caloriesFrom: (n, all) => (n === all ? "По данным часов" : `По данным часов: ${n} из ${all} тренировок`),

  weightTitle: "Вы подняли",
  tonsWord: n => (Number.isInteger(n) ? ru(n, "тонна", "тонны", "тонн") : "тонны"),
  kgWord: "кг",
  compare: (n, name) => `Это примерно ${n === 1 ? "" : fmtInt(n, "ru") + " "}${name}`,
  oneBlock: name => `Один квадрат — ${name}`,
  refs: {
    cat: ["домашний кот", "домашних кота", "домашних котов"],
    panda: ["взрослая панда", "взрослые панды", "взрослых панд"],
    cow: ["корова", "коровы", "коров"],
    car: ["легковой автомобиль", "легковых автомобиля", "легковых автомобилей"],
    elephant: ["африканский слон", "африканских слона", "африканских слонов"],
    bus: ["городской автобус", "городских автобуса", "городских автобусов"],
    truck: ["гружёная фура", "гружёные фуры", "гружёных фур"],
    whale: ["синий кит", "синих кита", "синих китов"]
  },

  mainTitle: "Главное упражнение",
  outOf: (c, n) => `из ${fmtInt(n, "ru")} ${ru(n, "тренировки", "тренировок", "тренировок")}`,
  mainNote: (name, c, n) => `${name}: ${c} из ${n} тренировок`,

  growthTitle: "Рост силы",
  growthSub: "Расчётный максимум на один повтор",
  recordTitle: "Рекорд года",
  recordSet: (w, u, r) => `${w} ${u} × ${r}`,

  musclesTitle: "Мышцы года",
  setsWord: n => ru(n, "рабочий подход", "рабочих подхода", "рабочих подходов"),
  sets: n => `${fmtInt(n, "ru")} ${ru(n, "подход", "подхода", "подходов")}`,

  clockTitle: "Ваше время",
  weekdays: ["Понедельник", "Вторник", "Среда", "Четверг", "Пятница", "Суббота", "Воскресенье"],
  weekdaysShort: ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"],
  parts: ["Утро", "День", "Вечер", "Ночь"],
  clockSub: h => `Чаще всего начинаете с ${h}:00 до ${(h + 1) % 24}:00`,
  heatNote: "Чем ярче клетка, тем больше тренировок",

  streakTitle: "Самая длинная серия",
  weeksWord: n => `${ru(n, "неделя", "недели", "недель")} подряд`,
  streakSub: "Хотя бы одна тренировка в каждую неделю",
  streakLegend: ["серия", "была тренировка"],

  titles: {
    iron: ["Железная дисциплина", n => `${n} ${ru(n, "неделя", "недели", "недель")} подряд с тренировками`],
    records: ["Охотник за рекордами", n => `${n} ${ru(n, "новый рекорд", "новых рекорда", "новых рекордов")} за год`],
    heavy: ["Тяжеловес", n => `${fmtInt(n, "ru")} ${ru(n, "тонна", "тонны", "тонн")} за год`],
    night: ["Ночной атлет", n => `${n}% тренировок начаты после 21:00`],
    early: ["Ранняя пташка", n => `${n}% тренировок начаты до 10 утра`],
    default: ["Год в деле", n => `${n} ${ru(n, "тренировка", "тренировки", "тренировок")} в вашем дневнике`]
  },

  shareTitle: "Ваш титул",
  figures: { workouts: n => ru(n, "тренировка", "тренировки", "тренировок"), hours: n => ru(n, "час", "часа", "часов"), tons: "тонн поднято", streak: n => `${ru(n, "неделя", "недели", "недель")} подряд`, main: "Главное упражнение" },
  share: "Поделиться", download: "Скачать",
  brand: "Тренировки"
};

const EN = {
  dialog: y => `Your ${y} recap`,
  close: "Close", back: "Back", next: "Next", done: "Done",
  of: (i, n) => `Screen ${i} of ${n}`,

  cardTitle: y => `Your ${y} recap`,
  cardSub: n => `${fmtInt(n, "en")} ${en(n, "workout", "workouts")}. See how your year went`,
  dismiss: "Hide card",

  yearTitle: y => `Your ${y}`,
  workoutsWord: n => en(n, "workout", "workouts"),
  bestMonth: (m, n) => `Busiest month: ${m}, ${n} ${en(n, "workout", "workouts")}`,

  timeTitle: "Time in the gym",
  hoursWord: n => en(n, "hour", "hours"),
  minutesWord: n => en(n, "minute", "minutes"),
  avgTime: m => `${m} min per workout on average`,
  tick: m => (m >= 60 ? `One tick is ${m / 60} ${en(m / 60, "hour", "hours")}` : `One tick is ${m} minutes`),

  caloriesTitle: "Burned in workouts",
  kcalWord: "kcal",
  avgCalories: n => `${fmtInt(n, "en")} kcal per workout on average`,
  caloriesFrom: (n, all) => (n === all ? "Measured by your watch" : `Measured by your watch: ${n} of ${all} workouts`),

  weightTitle: "You lifted",
  tonsWord: n => (n === 1 ? "tonne" : "tonnes"),
  kgWord: "kg",
  compare: (n, name) => `That is about ${n === 1 ? "one" : fmtInt(n, "en")} ${name}`,
  oneBlock: name => `Each square is one ${name}`,
  refs: {
    cat: ["house cat", "house cats"], panda: ["adult panda", "adult pandas"], cow: ["cow", "cows"], car: ["family car", "family cars"],
    elephant: ["African elephant", "African elephants"], bus: ["city bus", "city buses"], truck: ["loaded semi-truck", "loaded semi-trucks"], whale: ["blue whale", "blue whales"]
  },

  mainTitle: "Your main exercise",
  outOf: (c, n) => `of ${fmtInt(n, "en")} ${en(n, "workout", "workouts")}`,
  mainNote: (name, c, n) => `${name}: ${c} of ${n} workouts`,

  growthTitle: "Strength gained",
  growthSub: "Estimated one-rep maximum",
  recordTitle: "Record of the year",
  recordSet: (w, u, r) => `${w} ${u} × ${r}`,

  musclesTitle: "Muscles of the year",
  setsWord: n => en(n, "working set", "working sets"),
  sets: n => `${fmtInt(n, "en")} ${en(n, "set", "sets")}`,

  clockTitle: "Your time",
  weekdays: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"],
  weekdaysShort: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"],
  parts: ["Morning", "Day", "Evening", "Night"],
  clockSub: h => `You usually start between ${h}:00 and ${(h + 1) % 24}:00`,
  heatNote: "Brighter cells mean more workouts",

  streakTitle: "Longest streak",
  weeksWord: n => `${en(n, "week", "weeks")} in a row`,
  streakSub: "At least one workout every week",
  streakLegend: ["streak", "trained"],

  titles: {
    iron: ["Iron Discipline", n => `${n} weeks in a row with a workout`],
    records: ["Record Hunter", n => `${n} new records this year`],
    heavy: ["Heavyweight", n => `${fmtInt(n, "en")} tonnes lifted this year`],
    night: ["Night Athlete", n => `${n}% of workouts started after 21:00`],
    early: ["Early Bird", n => `${n}% of workouts started before 10 a.m.`],
    default: ["A Year of Work", n => `${n} ${en(n, "workout", "workouts")} in your log`]
  },

  shareTitle: "Your title",
  figures: { workouts: n => en(n, "workout", "workouts"), hours: n => en(n, "hour", "hours"), tons: "tonnes lifted", streak: n => `${en(n, "week", "weeks")} in a row`, main: "Main exercise" },
  share: "Share", download: "Download",
  brand: "Workouts"
};

export function recapStrings() {
  const lang = getLang() === "en" ? "en" : "ru";
  const s = lang === "en" ? EN : RU;
  return { ...s, lang, refName: (id, n) => plural(lang, n, s.refs[id]) };
}
