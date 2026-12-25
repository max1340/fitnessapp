// Тексты страницы «Еда» (RU / EN). Обращение на «вы», без оценок и упрёков.
import { isEn } from "./i18n.js";

const RU = {
  page: "Еда", beta: "тест", back: "К тренировкам",
  menuTitle: "Еда по фото (тест)", menuSub: "Калории и БЖУ с фотографии",
  loading: "Загрузка…", loadError: "Не удалось открыть дневник. Проверьте интернет и попробуйте ещё раз.",
  login: "Войдите в аккаунт, чтобы вести дневник питания.", loginBtn: "Войти", reload: "Попробовать снова",

  today: "Сегодня", yesterday: "Вчера", prevDay: "Предыдущий день", nextDay: "Следующий день",
  kcal: "ккал", g: "г", protein: "Белки", fat: "Жиры", carbs: "Углеводы", P: "Б", F: "Ж", C: "У",
  ofGoal: n => `из ${n} ккал`, left: n => `Осталось ${n} ккал`, over: n => `Больше цели на ${n} ккал`, exact: "Цель выполнена",
  setGoal: "Задать цель на день", editGoal: "Изменить цель",

  connectTitle: "Подключите ИИ", connectText: "Чтобы считать калории по фото или описанию, нужен ключ OpenRouter, Google или Claude. Вписывать еду вручную можно и без него.",
  connectAdmin: "Введите общий ключ в панели управления (значок с людьми вверху) или свой, только для этого устройства.",
  connectBtn: "Ввести ключ",
  askAccess: "Попросить доступ", accessAsked: "Запрос отправлен. Когда вам откроют доступ, всё заработает само.",
  accessFail: "Запрос не отправился. Проверьте интернет и попробуйте ещё раз.",
  empty: "За этот день записей нет", emptyHint: "Сфотографируйте еду, и здесь появятся калории.",
  frequent: "Частые блюда", repeatLabel: (title, kcal) => `Записать ещё раз: ${title}, ${kcal} ккал`, repeated: (title, kcal) => `Записано: ${title}, ${kcal} ккал`,
  jobRunning: "считается", jobNoKey: "нужен ключ ИИ", jobWaits: "посчитаю, когда появится связь", jobFailed: "не посчитано, нажмите для подробностей", jobNotFood: "не видно еды",
  background: "Посчитаю и запишу сам", counted: (title, kcal) => `Записано: ${title}, ${kcal} ккал`,
  takePhoto: "Снять еду", gallery: "Галерея", manual: "Вручную", manualLong: "Вписать вручную",
  pickerTitle: "Фото не открылось",
  pickerApp: "Эта версия приложения не умеет открывать камеру и галерею. Установите новую версию приложения или откройте эту страницу в Chrome.",
  pickerBrowser: "Браузер не открыл камеру или галерею. Проверьте в настройках телефона, что ему разрешён доступ к камере, и попробуйте ещё раз.",

  newMeal: "Новый приём пищи", meal: "Приём пищи", photoAlt: "Фото еды", untitled: "Приём пищи",
  needKey: "Чтобы посчитать калории, нужен ключ ИИ. Продукты можно вписать и вручную.",
  thinking: "Считаю калории…", recalculating: "Пересчитываю…",
  notFood: "На фото не видно еды. Уточните, что это, или впишите продукты вручную.", notFoodText: "Не похоже на еду. Опишите иначе или впишите продукты вручную.",
  titleLabel: "Название", itemName: "Продукт", addItem: "Добавить продукт", removeItem: "Удалить продукт",
  weight: "Вес", total: "Итого",
  scaleHint: "Измените вес, и калории с БЖУ пересчитаются сами.",
  portion: "Порция",
  hintLabel: "Уточнение для ИИ", hintPlaceholder: "Например: 200 г риса, соус без сахара", recalc: "Пересчитать",
  describeLabel: "Опишите, что съели", describePlaceholder: "Например: два яйца, тост с маслом, кофе", count: "Посчитать", describeFirst: "Напишите, что вы съели",
  aiSaid: n => `ИИ оценил в ${n} ккал`, cost: (model, usd) => `${model}, около ${usd} $`,
  save: "Сохранить", remove: "Удалить", saved: "Сохранено", savedOffline: "Сохранено. Отправится, когда появится сеть",
  storageFull: "Память браузера заполнена. Не закрывайте страницу, пока запись не отправится",
  removed: "Запись удалена", undo: "Отменить", needItem: "Добавьте хотя бы один продукт",
  discard: "Закрыть без сохранения?", discardOk: "Закрыть", retry: "Повторить",

  goalTitle: "Цель на день", goalHint: "Пустое поле означает, что цели нет.", goalWait: "Цели ещё загружаются. Попробуйте, когда появится сеть.",
  weekTitle: "Итоги недели", prevWeek: "Предыдущая неделя", nextWeek: "Следующая неделя", weekKcal: "Калории по дням", goalLine: n => `цель ${n}`, noRecords: "нет записей",
  meanKcal: "Калории в среднем", meanProtein: "Белки в среднем", goalNote: v => `цель ${v}`, weightLabel: "Вес тела", weightSame: "без изменений", weightChange: v => `${v} за неделю`,
  workouts: "Тренировки", minutes: n => (n < 60 ? `${n} мин` : `${Math.floor(n / 60)} ч${n % 60 ? ` ${n % 60} мин` : ""}`), weekNote: "Средние посчитаны по дням с записями, без сегодняшнего. Нажмите на день, чтобы открыть его.",

  adminTitle: "Панель управления", adminWaiting: n => `Панель управления, новых запросов: ${n}`, adminFail: "Не получилось. Проверьте интернет и попробуйте ещё раз.",
  sharedKey: "Общий ключ", sharedText: "Доступ вам открыл владелец приложения. Вводить ключ не нужно, фото считаются через сервер приложения.",
  sharedNone: "Ключ ещё не введён. С ним калории будут считаться у вас и у тех, кому вы откроете доступ.", sharedSaved: "Общий ключ сохранён", sharedRemoveAsk: "Удалить общий ключ? Расчёт остановится у всех, кому открыт доступ.",
  sharedPrivacy: "Ключ хранится на сервере приложения и на телефоны не попадает.", change: "Изменить",
  limitLabel: "Расчётов в день на человека", limitHint: "После этого числа расчёты остановятся до следующего дня (по Гринвичу).", limitNow: n => `До ${n} расчётов в день на человека`,
  requests: "Запросы доступа", requestsNone: "Новых запросов нет.", allow: "Разрешить", refuse: "Отклонить",
  people: "Доступ открыт", peopleNone: "Пока никому, кроме вас.", revoke: "Закрыть", revokeAsk: who => `Закрыть доступ для ${who}?`,
  adminNote: "Прежде чем разрешить, спросите у человека, он ли отправил запрос: почту при регистрации никто не проверяет. У ключа на сайте сервиса поставьте лимит расходов.",

  aiTitle: "Настройки ИИ", serviceLabel: "Сервис", keyLabel: name => `Ключ ${name}`, keySaved: tail => `Сохранён, заканчивается на ${tail}`,
  keyHelp: {
    openrouter: "Создайте отдельный ключ и сразу задайте ему лимит расходов.",
    google: "Ключ создаётся в Google AI Studio. Новый может заработать через минуту.",
    claude: "Создайте отдельный ключ: в поле Scope выберите одно рабочее пространство и поставьте лимит расходов."
  },
  keyLink: "Открыть страницу ключей", keyPrivacy: "Ключ хранится только на этом устройстве, в облако приложения он не попадает.",
  photoPrivacy: {
    openrouter: "Фото отправляются в OpenRouter и компании, чью модель вы выбрали.",
    google: "Фото отправляются в Google. На бесплатном тарифе запросы ничего не стоят, но Google использует их для улучшения своих продуктов.",
    claude: "Фото отправляются в Anthropic."
  },
  modelLabel: "Модель", modelsTop: "Для начала", modelsAll: "Все модели, которые видят фото",
  modelHint: "Цена в долларах за миллион токенов: запрос / ответ. Во что обошёлся расчёт, видно после каждого фото.",
  checking: "Проверяю ключ", keyOk: "Ключ работает", keyEmpty: "Вставьте ключ", keyNotStored: "Ключ работает, но сохранить его на устройстве не удалось: память браузера заполнена или закрыта.", removeKey: "Удалить ключ с устройства", keyRemoved: "Ключ удалён",

  errors: {
    sharedKey: "Общий ключ сейчас не работает. Напишите владельцу приложения или введите свой ключ в настройках ИИ.",
    noshared: "Общий ключ ещё не введён. Владелец приложения вводит его в панели управления.",
    access: "Доступ к общему ключу закрыт. Попросите владельца приложения открыть его.",
    auth: "Сервер не узнал ваш вход. Откройте страницу заново; если не поможет, выйдите из аккаунта и войдите снова.",
    daily: "На сегодня расчёты закончились. Впишите продукты вручную или пересчитайте завтра.",
    body: "Сервер не принял данные. Проверьте, что всё заполнено верно.",
    key: "Ключ не подошёл. Проверьте, что он скопирован целиком и не отозван.",
    denied: "Этому ключу запрещён такой запрос. Проверьте настройки ключа на сайте сервиса.",
    credit: "На счёте или в лимите ключа закончились деньги. Пополните баланс на сайте сервиса.",
    model: "Эта модель недоступна для вашего ключа. Выберите другую в настройках ИИ.",
    limit: "Слишком много запросов или исчерпан лимит расходов. Подождите минуту или проверьте лимит на сайте сервиса.",
    busy: "Сервис ИИ сейчас перегружен. Попробуйте через минуту.",
    timeout: "ИИ не ответил вовремя. Попробуйте ещё раз.",
    network: "Нет связи с ИИ. Проверьте интернет и попробуйте ещё раз.",
    refusal: "ИИ отказался разбирать это фото. Попробуйте другой снимок или впишите продукты вручную.",
    answer: "ИИ прислал неполный ответ. Попробуйте ещё раз.",
    photo: "Не удалось открыть это фото. Попробуйте другой снимок.",
    request: "Сервис ИИ отклонил запрос."
  }
};

const EN = {
  page: "Food", beta: "beta", back: "Back to workouts",
  menuTitle: "Food by photo (beta)", menuSub: "Calories and macros from a picture",
  loading: "Loading…", loadError: "The diary could not be opened. Check your connection and try again.",
  login: "Sign in to keep a food diary.", loginBtn: "Sign in", reload: "Try again",

  today: "Today", yesterday: "Yesterday", prevDay: "Previous day", nextDay: "Next day",
  kcal: "kcal", g: "g", protein: "Protein", fat: "Fat", carbs: "Carbs", P: "P", F: "F", C: "C",
  ofGoal: n => `of ${n} kcal`, left: n => `${n} kcal left`, over: n => `${n} kcal over the goal`, exact: "Goal reached",
  setGoal: "Set a daily goal", editGoal: "Edit goal",

  connectTitle: "Connect the AI", connectText: "Counting calories from a photo or a description needs an OpenRouter, Google or Claude key. You can add food by hand without one.",
  connectAdmin: "Enter the shared key in the control panel (the people icon at the top), or your own key for this device only.",
  connectBtn: "Enter key",
  askAccess: "Ask for access", accessAsked: "Request sent. Everything will start working once you are let in.",
  accessFail: "The request was not sent. Check your connection and try again.",
  empty: "Nothing logged for this day", emptyHint: "Take a photo of your food to see its calories here.",
  frequent: "Frequent dishes", repeatLabel: (title, kcal) => `Log again: ${title}, ${kcal} kcal`, repeated: (title, kcal) => `Logged: ${title}, ${kcal} kcal`,
  jobRunning: "counting", jobNoKey: "needs an AI key", jobWaits: "will be counted once you are online", jobFailed: "not counted, tap for details", jobNotFood: "no food visible",
  background: "It will be counted and logged for you", counted: (title, kcal) => `Logged: ${title}, ${kcal} kcal`,
  takePhoto: "Take a photo", gallery: "Gallery", manual: "By hand", manualLong: "Add by hand",
  pickerTitle: "The photo did not open",
  pickerApp: "This version of the app cannot open the camera or the gallery. Install the new version of the app, or open this page in Chrome.",
  pickerBrowser: "The browser did not open the camera or the gallery. Check in the phone settings that it may use the camera, then try again.",

  newMeal: "New meal", meal: "Meal", photoAlt: "Food photo", untitled: "Meal",
  needKey: "Counting the calories needs an AI key. You can also add the items by hand.",
  thinking: "Counting calories…", recalculating: "Recalculating…",
  notFood: "No food is visible in the photo. Say what it is, or add items by hand.", notFoodText: "This does not look like food. Describe it differently or add items by hand.",
  titleLabel: "Name", itemName: "Item", addItem: "Add item", removeItem: "Remove item",
  weight: "Weight", total: "Total",
  scaleHint: "Change the weight and the calories and macros follow.",
  portion: "Portion",
  hintLabel: "Clarification for the AI", hintPlaceholder: "For example: 200 g of rice, no sugar in the sauce", recalc: "Recalculate",
  describeLabel: "Describe what you ate", describePlaceholder: "For example: two eggs, buttered toast, coffee", count: "Count", describeFirst: "Write what you ate",
  aiSaid: n => `The AI estimated ${n} kcal`, cost: (model, usd) => `${model}, about $${usd}`,
  save: "Save", remove: "Delete", saved: "Saved", savedOffline: "Saved. It will sync when you are back online",
  storageFull: "Browser storage is full. Keep this page open until the entry is sent",
  removed: "Entry deleted", undo: "Undo", needItem: "Add at least one item",
  discard: "Close without saving?", discardOk: "Close", retry: "Try again",

  goalTitle: "Daily goal", goalHint: "An empty field means no goal.", goalWait: "Your goals are still loading. Try again once you are online.",
  weekTitle: "Week summary", prevWeek: "Previous week", nextWeek: "Next week", weekKcal: "Calories by day", goalLine: n => `goal ${n}`, noRecords: "nothing logged",
  meanKcal: "Average calories", meanProtein: "Average protein", goalNote: v => `goal ${v}`, weightLabel: "Body weight", weightSame: "no change", weightChange: v => `${v} this week`,
  workouts: "Workouts", minutes: n => (n < 60 ? `${n} min` : `${Math.floor(n / 60)} h${n % 60 ? ` ${n % 60} min` : ""}`), weekNote: "Averages cover the days with entries, not counting today. Tap a day to open it.",

  adminTitle: "Control panel", adminWaiting: n => `Control panel, new requests: ${n}`, adminFail: "That did not work. Check your connection and try again.",
  sharedKey: "Shared key", sharedText: "The owner of the app gave you access. You do not need a key: photos are counted through the app's server.",
  sharedNone: "No key yet. With it, calories are counted for you and for the people you let in.", sharedSaved: "Shared key saved", sharedRemoveAsk: "Remove the shared key? Counting will stop for everyone with access.",
  sharedPrivacy: "The key is stored on the app's server and never reaches the phones.", change: "Change",
  limitLabel: "Counts per person per day", limitHint: "After this number counting stops until the next day (UTC).", limitNow: n => `Up to ${n} counts per person per day`,
  requests: "Access requests", requestsNone: "No new requests.", allow: "Allow", refuse: "Decline",
  people: "People with access", peopleNone: "Nobody but you yet.", revoke: "Remove", revokeAsk: who => `Remove access for ${who}?`,
  adminNote: "Before you allow someone, ask them whether the request is theirs: emails are not verified at sign-up. Set a spend limit for the key on the service's site.",

  aiTitle: "AI settings", serviceLabel: "Service", keyLabel: name => `${name} key`, keySaved: tail => `Saved, ends in ${tail}`,
  keyHelp: {
    openrouter: "Create a separate key and give it a spend limit right away.",
    google: "Keys are created in Google AI Studio. A new one may take a minute to start working.",
    claude: "Create a separate key: pick a single workspace under Scope and set a spend limit."
  },
  keyLink: "Open the keys page", keyPrivacy: "The key stays on this device and never reaches the app's cloud.",
  photoPrivacy: {
    openrouter: "Photos are sent to OpenRouter and to the company whose model you pick.",
    google: "Photos are sent to Google. On the free tier requests cost nothing, but Google uses them to improve its products.",
    claude: "Photos are sent to Anthropic."
  },
  modelLabel: "Model", modelsTop: "To start with", modelsAll: "All models that can see photos",
  modelHint: "Dollars per million tokens: request / answer. The actual cost is shown after every photo.",
  checking: "Checking the key", keyOk: "The key works", keyEmpty: "Paste a key", keyNotStored: "The key works but could not be stored on this device: browser storage is full or blocked.", removeKey: "Remove key from this device", keyRemoved: "Key removed",

  errors: {
    sharedKey: "The shared key is not working right now. Contact the owner of the app, or enter your own key in the AI settings.",
    noshared: "There is no shared key yet. The owner of the app enters it in the control panel.",
    access: "Your access to the shared key is closed. Ask the owner of the app to open it.",
    auth: "The server did not recognise your sign-in. Reopen the page; if that does not help, sign out and in again.",
    daily: "No counts left for today. Add the items by hand or recalculate tomorrow.",
    body: "The server did not accept the data. Check that everything is filled in correctly.",
    key: "The key was not accepted. Check that it was copied in full and has not been revoked.",
    denied: "This key is not allowed to make this request. Check its settings on the service's site.",
    credit: "The account or the key limit is out of money. Top up on the service's site.",
    model: "This model is not available to your key. Pick another one in the AI settings.",
    limit: "Too many requests, or the spend limit is used up. Wait a minute or check the limit on the service's site.",
    busy: "The AI service is overloaded. Try again in a minute.",
    timeout: "The AI did not answer in time. Try again.",
    network: "The AI cannot be reached. Check your connection and try again.",
    refusal: "The AI declined to look at this photo. Try another picture or add items by hand.",
    answer: "The AI sent an incomplete answer. Try again.",
    photo: "This photo could not be opened. Try another picture.",
    request: "The AI service rejected the request."
  }
};

export const foodStrings = () => (isEn() ? EN : RU);
