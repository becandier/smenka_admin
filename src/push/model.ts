// Push-уведомления в браузере админки (web_push/admin.md). Чистый модуль без React и firebase:
// константы, общие со service worker, разбор ответов API и правила показа плашки/переключателя.

// Service worker — путь и scope по умолчанию Firebase SDK (public/firebase-messaging-sw.js).
export const PUSH_SW_PATH = '/firebase-messaging-sw.js';
export const PUSH_SW_SCOPE = '/firebase-cloud-messaging-push-scope';

// Тип сообщения SW → окно о нажатии на push. Та же строка — в public/firebase-messaging-sw.js.
export const PUSH_CLICK_MESSAGE = 'smenka:push-click';
