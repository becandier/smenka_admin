// Открытие уведомления по маршруту /push/:id (web_push/admin.md §3) без React: PushOpenPage
// подставляет dataProvider, useOpenNotification и навигацию, open.test.ts — заглушки.
// Не UUID в адресе, чужое уведомление (404), уведомление без экрана или ошибка загрузки — лента.
import type { NotificationTarget } from '../notifications/navigation';
import { parseNotification, type AppNotification } from '../notifications/model';
import { apiErrorCode, isNotificationId, pushErrorMessage } from './model';

export interface PushOpenDeps {
  getNotification: (id: string) => Promise<unknown>;
  // useOpenNotification: отметка прочитанным и переход по типу с переключением организации.
  openNotification: (
    notification: AppNotification,
    options: { replace: true },
  ) => Promise<NotificationTarget>;
  // Лента «Уведомления» с заменой записи /push/:id в истории.
  openFeed: () => void;
  notifyError: (message: string) => void;
}

export const openPushNotification = async (
  notificationId: string | undefined,
  deps: PushOpenDeps,
): Promise<void> => {
  if (!isNotificationId(notificationId)) {
    deps.openFeed();
    return;
  }
  let raw: unknown;
  try {
    raw = await deps.getNotification(notificationId);
  } catch (error) {
    // Чужое уведомление (push пришёл прошлому аккаунту этого браузера) — молча в ленту.
    if (apiErrorCode(error) !== 'NOTIFICATION_NOT_FOUND') {
      deps.notifyError(pushErrorMessage(error, 'Не удалось открыть уведомление'));
    }
    deps.openFeed();
    return;
  }
  const notification = parseNotification(raw);
  if (!notification) {
    deps.openFeed();
    return;
  }
  const target = await deps.openNotification(notification, { replace: true });
  if (target.kind === 'none') deps.openFeed();
};
