// Service worker: app shell (precache) + runtime-кэш модулей Firebase с CDN gstatic.
// Увеличивайте CACHE_VERSION при каждом релизе, чтобы клиенты обновили оболочку.
const CACHE_VERSION = "v99";
const SHELL_CACHE = "fitness-shell-" + CACHE_VERSION;
const RUNTIME_CACHE = "fitness-runtime-" + CACHE_VERSION;

const SHELL = [
  "./", "index.html", "desktop.html", "food.html", "admin.html", "styles.css", "recap.css", "desktop.css", "food.css", "manifest.webmanifest", "firebase-config.js",
  "js/theme-init.js", "js/splash-init.js", "js/app.js", "js/desktopApp.js", "js/shell.js", "js/palette.js", "js/i18n.js", "js/auth.js", "js/db.js", "js/store.js", "js/metrics.js", "js/chart.js", "js/bodyMap.js", "js/timer.js", "js/ui.js", "js/files.js", "js/watch.js", "js/watchData.js", "js/pwa.js", "js/updates.js", "js/pages.js",
  "js/views/auth.js", "js/views/workout.js", "js/views/workoutShare.js", "share.css", "js/views/programs.js", "js/views/exercises.js", "js/views/progress.js",
  "js/recap.js", "js/recapStrings.js", "js/views/recap.js", "js/backups.js", "js/views/recovery.js", "js/views/history.js", "js/views/settings.js", "js/views/entryCard.js", "js/views/desktopViews.js",
  // vendor/anthropic.js сюда не входит: он нужен только вместе с сетью и докачивается при первом фото
  "js/food.js", "js/foodAi.js", "js/foodRest.js", "js/foodClaude.js", "js/foodApp.js", "js/foodPhotos.js", "js/foodStrings.js",
  "js/foodEstimate.js", "js/foodServer.js", "js/foodKeys.js", "js/foodJobs.js", "js/foodMeal.js", "js/foodSettings.js", "js/foodList.js", "js/adminApp.js", "js/adminPerson.js", "js/adminStats.js", "js/foodWeek.js", "js/foodPlan.js", "js/foodGoals.js", "js/foodReview.js", "js/foodAdvice.js",
  "icons/icon.svg", "icons/icon-maskable.svg", "icons/icon-192.png", "icons/icon-512.png", "icons/icon-maskable-512.png", "icons/apple-touch-icon.png"
];
// Основные модули Firebase кэшируем сразу (best effort), остальные чанки — при первом обращении.
const CDN = [
  "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js",
  "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js",
  "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js"
];

self.addEventListener("install", event => {
  event.waitUntil((async () => {
    const shell = await caches.open(SHELL_CACHE);
    // Файлы берутся из этого кэша до следующего релиза, поэтому набор должен быть целым и свежим:
    // метка версии в адресе обходит копию, которую CDN мог сохранить до публикации.
    // Не пришёл хотя бы один файл — установка не удалась, и работает прежняя версия.
    await Promise.all(SHELL.map(async u => {
      const res = await fetch(`${u}?${CACHE_VERSION}`, { cache: "reload" });
      if (!res.ok) throw new Error(`${u}: HTTP ${res.status}`);
      await shell.put(u, res); // сразу: непрочитанные ответы держали бы соединения, и остальные файлы не пришли бы
    }));
    const rt = await caches.open(RUNTIME_CACHE);
    await Promise.all(CDN.map(u => rt.add(u).catch(() => {})));
    await refreshOlderShells(shell);
    // Без skipWaiting: новая версия ждёт кнопки «Обновить» или следующего холодного запуска.
  })());
});

// Воркеры до v93 включительно берут файлы из сети, а без сети или на медленной — из своего кэша. Пока новый
// ждёт, кладём и туда файлы новой версии, чтобы старые и новые модули не смешивались. С v94 воркер отдаёт
// только свой кэш: он остаётся целым, и трогать его нельзя.
const LAST_NETWORK_FIRST = 93;
async function refreshOlderShells(shell) {
  for (const name of await caches.keys()) {
    if (!(Number(name.match(/^fitness-shell-v(\d+)$/)?.[1]) <= LAST_NETWORK_FIRST)) continue;
    const old = await caches.open(name);
    for (const request of await shell.keys()) {
      const response = await shell.match(request);
      await old.delete(request, { ignoreSearch: true });
      await old.put(request, response);
    }
  }
}

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    for (const k of await caches.keys()) if (/^fitness-(shell|runtime)-/.test(k) && ![SHELL_CACHE, RUNTIME_CACHE].includes(k)) await caches.delete(k);
    await self.clients.claim();
  })());
});

/** Файл приложения — сразу с устройства. Новые файлы приходят только вместе с новой версией воркера. */
async function cacheFirst(request, cacheName, fallbackUrl) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request, { ignoreSearch: true });
  if (cached) return cached;
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 3000);
    const res = await fetch(request, { cache: "no-cache", signal: ctrl.signal });
    clearTimeout(t);
    if (res && res.ok) cache.put(request, res.clone());
    return res;
  } catch {
    return (fallbackUrl && (await cache.match(fallbackUrl))) || Response.error();
  }
}

async function staleWhileRevalidate(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request, { ignoreSearch: true });
  const network = fetch(request).then(res => {
    if (res && (res.ok || res.type === "opaque")) cache.put(request, res.clone());
    return res;
  }).catch(() => null);
  return cached || (await network) || Response.error();
}

self.addEventListener("fetch", event => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  // Ответы API авторизации и базы данных никогда не кэшируем и не перехватываем.
  if (/(^|\.)googleapis\.com$/.test(url.hostname) || /(^|\.)firebasedatabase\.app$/.test(url.hostname) ||
      /(^|\.)firebaseio\.com$/.test(url.hostname) || url.pathname.startsWith("/__/auth/")) return;
  if (url.pathname === "/native-photo.jpg") return; // снимок из Android-приложения: не кэшируем
  if (url.origin === self.location.origin) {
    if (req.mode === "navigate") {
      const fallback = url.pathname.includes("desktop") ? "desktop.html" : "index.html";
      event.respondWith(cacheFirst(req, SHELL_CACHE, fallback));
      return;
    }
    event.respondWith(cacheFirst(req, SHELL_CACHE));
  } else if (url.hostname === "www.gstatic.com" && url.pathname.startsWith("/firebasejs/")) {
    event.respondWith(staleWhileRevalidate(req, RUNTIME_CACHE));
  }
  // Прочие запросы (identitytoolkit / securetoken / Realtime Database) не трогаем: офлайн обрабатывают Firebase SDK и локальная очередь.
});

self.addEventListener("notificationclick", event => {
  event.notification.close();
  event.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const c of all) {
      if ("focus" in c) return c.focus();
    }
    if (self.clients.openWindow) return self.clients.openWindow("./");
  })());
});

let restTimerTimeout = null;
let finishRestWait = null; // незавершённый waitUntil не даёт новой версии воркера вступить в силу

function cancelRestTimer() {
  clearTimeout(restTimerTimeout);
  restTimerTimeout = null;
  finishRestWait?.();
  finishRestWait = null;
}

self.addEventListener("message", event => {
  if (event.data && event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  } else if (event.data && event.data.type === "SCHEDULE_REST_NOTIFICATION") {
    cancelRestTimer();
    const { endAt, title, body, sound, vibration } = event.data;
    const delay = Math.max(0, (Number(endAt) || 0) - Date.now());

    const triggerNotification = async () => {
      try {
        const opts = {
          body: body || "",
          icon: "icons/icon-192.png",
          badge: "icons/icon-192.png",
          tag: "fitness-rest-timer",
          renotify: true,
          silent: sound === false
        };
        if (vibration !== false) {
          opts.vibrate = [250, 120, 250, 120, 400];
        }
        await self.registration.showNotification(title || "Отдых окончен", opts);
      } catch (err) {
        console.warn("SW showNotification error:", err);
      }
    };

    if (delay <= 0) {
      triggerNotification();
    } else {
      const promise = new Promise(resolve => {
        finishRestWait = resolve;
        restTimerTimeout = setTimeout(async () => {
          await triggerNotification();
          restTimerTimeout = null;
          resolve();
        }, delay);
      });
      if (event.waitUntil) event.waitUntil(promise);
    }
  } else if (event.data && event.data.type === "CANCEL_REST_NOTIFICATION") {
    cancelRestTimer();
  }
});
