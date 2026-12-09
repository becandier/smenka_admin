// Push при смене сессии (правила для обоих клиентов, web_push/STATUS.md): выход — в том числе
// вход поверх живой сессии — и повтор отписки, которую выход не дописал. Для authProvider и
// main.tsx; firebase грузится, только если в браузере есть SW push (push когда-то включали).
import { finishPushUnsubscribe, needsUnsubscribe } from './device';
import { loadPushClient, withPushLock } from './firebase';
import { PUSH_SW_SCOPE, type PushDevice } from './model';
import { getPushDevice, pushDeviceRecord, setPushDevice } from './storage';

const pushRegistration = async (): Promise<ServiceWorkerRegistration | undefined> =>
  'serviceWorker' in navigator ? navigator.serviceWorker.getRegistration(PUSH_SW_SCOPE) : undefined;

// Отписка браузера от FCM под блокировкой push. SW нашего scope нет — push здесь не включали:
// SDK не грузим (deleteToken без регистрации зарегистрировал бы SW сам), отписывать нечего.
// Сбой deleteToken (сеть) — запись устройства остаётся с пометкой unsubscribe, а без записи
// ставится отдельная пометка (device.ts).
// onlyPending — повтор: под блокировкой отписка уже могла пройти (выход в этой же вкладке).
const unsubscribeBrowser = ({ onlyPending }: { onlyPending: boolean }): Promise<void> =>
  withPushLock(async () => {
    if (onlyPending && !needsUnsubscribe(pushDeviceRecord)) return;
    const client = (await pushRegistration()) ? await loadPushClient() : null;
    await finishPushUnsubscribe({ client, record: pushDeviceRecord });
  });

// Уведомления прежнего аккаунта, уже показанные системой, после выхода не нужны.
const closePushNotifications = async (): Promise<void> => {
  const registration = await pushRegistration();
  if (!registration) return;
  for (const notification of await registration.getNotifications()) notification.close();
};

// Выход, шаг 1 — до POST /auth/logout: устройство помечается «нужна отписка» (переключатель во
// всех вкладках гаснет сразу), его токен уходит в push_token — бэк удалит устройство, если оно
// принадлежит пользователю refresh-токена.
export const beginPushLogout = (): PushDevice | null => {
  const device = getPushDevice();
  if (device && !device.unsubscribe) setPushDevice({ ...device, unsubscribe: true });
  return device;
};

// Выход, шаг 2 — фоном, не задерживая выход: закрыть показанные уведомления и отписать браузер
// от FCM при любом выходе. Если бэк о выходе не узнал, следующая отправка получит UNREGISTERED,
// и он удалит устройство сам. Разрешение браузера и флаг «выключено пользователем» не меняются.
export const finishPushLogout = (): void => {
  void closePushNotifications().catch(() => undefined);
  void unsubscribeBrowser({ onlyPending: false }).catch(() => undefined);
};

// Повтор отписки, которую не дописал прошлый выход: при открытии админки и после входа.
// Регистрация следующего входа тоже начинает с неё (device.ts → registerPushDevice).
export const retryPendingPushUnsubscribe = async (): Promise<void> => {
  if (!needsUnsubscribe(pushDeviceRecord)) return;
  await unsubscribeBrowser({ onlyPending: true });
};
