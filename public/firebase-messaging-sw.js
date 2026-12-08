// Service worker push-уведомлений админки (smenka/docs/tasks/web_push/admin.md §2–3,
// docs/ARCHITECTURE.md «Push-уведомления в браузере»). Обычный скрипт без сборки: Vite копирует
// public/ как есть, nginx отдаёт файл с Cache-Control: no-cache.
//
// Путь и scope — умолчания Firebase SDK (/firebase-messaging-sw.js,
// /firebase-cloud-messaging-push-scope). Страница регистрирует SW сама (src/push/firebase.ts),
// но deleteToken() без getToken() в той же сессии регистрирует SW по умолчанию — это должен
// быть тот же файл с тем же конфигом, поэтому конфиг зашит здесь, а не передаётся в URL.
// Узкий scope: SW не управляет окнами админки и не перехватывает fetch.

// Версия compat-скриптов = версия пакета firebase (package.json, закреплена точно), конфиг =
// FIREBASE_WEB_CONFIG (src/config.ts), тип сообщения = PUSH_CLICK_MESSAGE (src/push/model.ts).
// Расхождение ловит src/push/serviceWorker.test.ts.
const FIREBASE_VERSION = '13.4.0';
const FIREBASE_CONFIG = {
  apiKey: 'AIzaSyATt0I_8kfVZx7zxbWdVzV7zqLK3hgLrIA',
  appId: '1:907574232167:web:790c750ddad2e5fd8c40c2',
  messagingSenderId: '907574232167',
  projectId: 'smenka-6995a',
};
const PUSH_CLICK_MESSAGE = 'smenka:push-click';
const APP_ICON = '/icon-192.png';

const asString = (value) => (typeof value === 'string' ? value : '');

// Нажатие на push. Окно админки уже открыто → postMessage + focus(): navigate() работает только
// для окна под управлением этого SW, а им SW на узком scope не управляет — навигацию делает
// страница (src/push/clickBridge.ts → маршрут /push/:id). Окна нет → новое окно сразу на этот
// маршрут: страница откроет уведомление по GET /notifications/{id}, при необходимости после входа.
const openNotification = async (notificationId) => {
  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  // Chrome отдаёт окна в порядке последнего фокуса: первое — то, с которым работали последним.
  const target = windows.find((client) => client.focused) || windows[0];
  if (target) {
    target.postMessage({ type: PUSH_CLICK_MESSAGE, notification_id: notificationId });
    await target.focus().catch(() => undefined);
    return;
  }
  const path = notificationId ? `/push/${encodeURIComponent(notificationId)}` : '/notifications';
  await self.clients.openWindow(`/#${path}`);
};

// Регистрируем до importScripts, чтобы получить событие первыми. Обработчик SDK реагирует только
// на уведомления, показанные им самим (data.FCM_MSG — сообщения с блоком notification); бэкенд шлёт
// data-only (web_push/backend.md P5), такие показывает showPush ниже.
self.addEventListener('notificationclick', (event) => {
  const data = event.notification.data || {};
  if (data.FCM_MSG) return;
  event.notification.close();
  event.waitUntil(openNotification(asString(data.notification_id)));
});

// Заголовок, текст и tag — из data (одинаковый tag заменяет прежнее уведомление, backend.md P6;
// renotify — замена снова звучит и показывает баннер, а не обновляется молча, как в SW мобилки).
const showPush = (data) => {
  const options = {
    body: asString(data.body),
    icon: APP_ICON,
    lang: 'ru',
    data: { notification_id: asString(data.notification_id) },
  };
  const tag = asString(data.tag);
  if (tag) {
    options.tag = tag;
    options.renotify = true;
  }
  const createdAt = Date.parse(asString(data.created_at));
  if (!Number.isNaN(createdAt)) options.timestamp = createdAt;
  return self.registration.showNotification(asString(data.title) || 'Smenka', options);
};

// WebKit (Safari на macOS, любой браузер на iOS) требует показывать уведомление на каждый push:
// push без показа он считает тихим и после нескольких таких отзывает подписку. SDK при видимой
// вкладке показ пропускает, поэтому на WebKit при видимой вкладке показываем сами (колокольчик
// при этом всё равно обновляется через onMessage). При скрытой показывает onBackgroundMessage, как
// везде; если видимость сменилась между проверками, одинаковый tag не даст дубля. Правило то же,
// что в SW мобилки (smenka_mobile/web/firebase-messaging-sw.js).
const mustShowEveryPush = (userAgent) =>
  /iPhone|iPad|iPod/.test(userAgent) ||
  (/Macintosh/.test(userAgent) &&
    /Safari\//.test(userAgent) &&
    !/(Chrome|Chromium|CriOS|Edg|OPR|Firefox|FxiOS)\//.test(userAgent));

// Видимое окно — тот же критерий, что у SDK (client.visibilityState).
const hasVisibleWindow = async () => {
  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  return windows.some((client) => client.visibilityState === 'visible');
};

const readPushData = (event) => {
  try {
    const payload = event.data ? event.data.json() : null;
    return payload && payload.data ? payload.data : null;
  } catch {
    return null;
  }
};

self.addEventListener('push', (event) => {
  if (!mustShowEveryPush(self.navigator.userAgent)) return;
  const data = readPushData(event);
  if (!data) return;
  event.waitUntil(hasVisibleWindow().then((visible) => (visible ? showPush(data) : undefined)));
});

importScripts(
  `https://www.gstatic.com/firebasejs/${FIREBASE_VERSION}/firebase-app-compat.js`,
  `https://www.gstatic.com/firebasejs/${FIREBASE_VERSION}/firebase-messaging-compat.js`,
);

firebase.initializeApp(FIREBASE_CONFIG);
// Видимую вкладку админки SDK обрабатывает сам: push не показывается (кроме WebKit, см. выше),
// сообщение уходит странице (onMessage → колокольчик сразу перечитывает счётчик). Сюда попадают
// сообщения, когда видимых вкладок нет.
firebase.messaging().onBackgroundMessage((payload) => showPush(payload.data || {}));
