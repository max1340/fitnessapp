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

  connectTitle: "Подключите ИИ", connectText: "Чтобы считать калории по фото, нужен ключ OpenRouter, Google или Claude. Вписывать еду вручную можно и без него.",
  connectBtn: "Ввести ключ",
  empty: "За этот день записей нет", emptyHint: "Сфотографируйте еду, и здесь появятся калории.",
  takePhoto: "Снять еду", gallery: "Галерея", manual: "Вручную", manualLong: "Вписать вручную",
  pickerTitle: "Фото не открылось",
  pickerApp: "Эта версия приложения не умеет открывать камеру и галерею. Установите новую версию приложения или откройте эту страницу в Chrome.",
  pickerBrowser: "Браузер не открыл камеру или галерею. Проверьте в настройках телефона, что ему разрешён доступ к камере, и попробуйте ещё раз.",

  newMeal: "Новый приём пищи", meal: "Приём пищи", photoAlt: "Фото еды", untitled: "Приём пищи",
  needKey: "Фото готово. Чтобы посчитать калории, введите ключ ИИ. Продукты можно вписать и вручную.",
  thinking: "Считаю калории…", recalculating: "Пересчитываю…",
  notFood: "На фото не видно еды. Уточните, что это, или впишите продукты вручную.",
  titleLabel: "Название", itemName: "Продукт", addItem: "Добавить продукт", removeItem: "Удалить продукт",
  weight: "Вес", total: "Итого",
  scaleHint: "Измените вес, и калории с БЖУ пересчитаются сами.",
  hintLabel: "Уточнение для ИИ", hintPlaceholder: "Например: 200 г риса, соус без сахара", recalc: "Пересчитать",
  aiSaid: n => `ИИ оценил в ${n} ккал`, cost: (model, usd) => `${model}, около ${usd} $`,
  save: "Сохранить", remove: "Удалить", saved: "Сохранено", savedOffline: "Сохранено. Отправится, когда появится сеть",
  storageFull: "Память браузера заполнена. Не закрывайте страницу, пока запись не отправится",
  removed: "Запись удалена", undo: "Отменить", needItem: "Добавьте хотя бы один продукт",
  discard: "Закрыть без сохранения?", discardOk: "Закрыть", retry: "Повторить",

  goalTitle: "Цель на день", goalHint: "Пустое поле означает, что цели нет.", goalWait: "Цели ещё загружаются. Попробуйте, когда появится сеть.",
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

  connectTitle: "Connect the AI", connectText: "Counting calories from photos needs an OpenRouter, Google or Claude key. You can add food by hand without one.",
  connectBtn: "Enter key",
  empty: "Nothing logged for this day", emptyHint: "Take a photo of your food to see its calories here.",
  takePhoto: "Take a photo", gallery: "Gallery", manual: "By hand", manualLong: "Add by hand",
  pickerTitle: "The photo did not open",
  pickerApp: "This version of the app cannot open the camera or the gallery. Install the new version of the app, or open this page in Chrome.",
  pickerBrowser: "The browser did not open the camera or the gallery. Check in the phone settings that it may use the camera, then try again.",

  newMeal: "New meal", meal: "Meal", photoAlt: "Food photo", untitled: "Meal",
  needKey: "The photo is ready. Enter an AI key to count the calories, or add the items by hand.",
  thinking: "Counting calories…", recalculating: "Recalculating…",
  notFood: "No food is visible in the photo. Say what it is, or add items by hand.",
  titleLabel: "Name", itemName: "Item", addItem: "Add item", removeItem: "Remove item",
  weight: "Weight", total: "Total",
  scaleHint: "Change the weight and the calories and macros follow.",
  hintLabel: "Clarification for the AI", hintPlaceholder: "For example: 200 g of rice, no sugar in the sauce", recalc: "Recalculate",
  aiSaid: n => `The AI estimated ${n} kcal`, cost: (model, usd) => `${model}, about $${usd}`,
  save: "Save", remove: "Delete", saved: "Saved", savedOffline: "Saved. It will sync when you are back online",
  storageFull: "Browser storage is full. Keep this page open until the entry is sent",
  removed: "Entry deleted", undo: "Undo", needItem: "Add at least one item",
  discard: "Close without saving?", discardOk: "Close", retry: "Try again",

  goalTitle: "Daily goal", goalHint: "An empty field means no goal.", goalWait: "Your goals are still loading. Try again once you are online.",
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
