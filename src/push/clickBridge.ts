// Нажатие на push при уже открытой вкладке админки (web_push/admin.md §3): SW фокусирует окно и
// присылает { type: PUSH_CLICK_MESSAGE, notification_id }, а навигацию делает страница — переходом
// на маршрут /push/:id (push/PushOpenPage.tsx), тем же, что открывает SW, если вкладки нет.
// Слушатель ставится в main.tsx до рендера и без React: сообщение может прийти и на экран входа —
// тогда react-admin отправит на логин и вернёт на маршрут после входа.
import { parsePushClickMessage, pushOpenPath } from './model';

export const listenPushClicks = (): void => {
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.addEventListener('message', (event: MessageEvent) => {
    const notificationId = parsePushClickMessage(event.data);
    if (notificationId === undefined) return;
    // Hash-роутер react-admin: смена hash = переход внутри SPA без перезагрузки.
    window.location.hash = pushOpenPath(notificationId);
  });
  // Окну, которым SW не управляет (узкий scope), сообщения доставляются после startMessages()
  // или загрузки документа — включаем сразу.
  navigator.serviceWorker.startMessages();
};
