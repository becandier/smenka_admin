// Регистрация, выключение и отписка push этого браузера (web_push/admin.md §4–5, правила —
// mobile.md §5, §7) без React: API, FCM-клиент и хранилище передаются явно, логику проверяет
// device.test.ts. Все функции вызываются под общей блокировкой Web Locks (push/firebase.ts →
// withPushLock), поэтому шаги одной операции не перемешиваются с другой вкладкой.
//
// Сессия: перед каждым шагом с сетью регистрация и выключение сверяют пользователя, для которого
// они запущены, с тем, кто вошёл сейчас по токенам в хранилище (sessionUserId), — не с кэшем
// профиля. Пользователь другой или токенов нет (вышли, вошли под другим аккаунтом в другой
// вкладке) — операция молча прекращается. Отписку при выходе сверять не с чем: сессии уже нет.
import type { PushClient } from './firebase';
import {
  PUSH_GET_TOKEN_TIMEOUT_MS,
  PUSH_OP_TIMEOUT_MS,
  apiErrorCode,
  pushDeviceBody,
  registeredDeviceId,
  withTimeout,
  type PushDevice,
  type PushDeviceBody,
} from './model';

export interface PushDeviceApi {
  registerPushDevice: (body: PushDeviceBody) => Promise<unknown>;
  deletePushDevice: (deviceId: string) => Promise<unknown>;
}

// Запись устройства этого браузера (push/storage.ts → pushDeviceRecord).
export interface PushDeviceRecord {
  getDevice: () => PushDevice | null;
  setDevice: (device: PushDevice) => void;
  clearDevice: () => void;
  // Отписка не удалась, а записи устройства нет (выход во время регистрации, которая дошла до бэка,
  // но запись сохранить не успела): отдельная пометка без id и владельца.
  hasOrphanUnsubscribe: () => boolean;
  setOrphanUnsubscribe: (pending: boolean) => void;
}

// Отписка браузера, которую не дописал прошлый выход: запись с пометкой или пометка без записи.
export const needsUnsubscribe = (record: PushDeviceRecord): boolean =>
  record.getDevice()?.unsubscribe === true || record.hasOrphanUnsubscribe();

// Запись устройства и флаг «выключено» пользователя userId (push/storage.ts → pushDeviceStoreFor).
export interface PushDeviceStore extends PushDeviceRecord {
  isDisabledByUser: () => boolean;
  setDisabledByUser: (disabled: boolean) => void;
}

interface SessionArgs {
  // Для кого операция: id профиля пользователя, открывшего админку.
  userId: string;
  // Кто вошёл сейчас: sub access-токена в хранилище; null — токенов нет.
  sessionUserId: () => string | null;
  timeoutMs?: number;
}

// Отписка браузера от FCM после выхода (и перед регистрацией, если прошлый выход её не дописал:
// иначе getToken вернул бы тот же токен, и устройство прежнего владельца перешло бы к новому без
// его ведома). Сбой — исключение, запись остаётся с пометкой unsubscribe для повтора, а без записи
// ставится отдельная пометка. Запись без пометки — живая регистрация следующего входа: её токен не
// трогаем.
export const finishPushUnsubscribe = async ({
  client,
  record,
  timeoutMs = PUSH_OP_TIMEOUT_MS,
}: {
  // null — SW нашего scope нет или FCM не поддерживается: подписки нет, отписывать нечего.
  client: PushClient | null;
  record: PushDeviceRecord;
  timeoutMs?: number;
}): Promise<void> => {
  const device = record.getDevice();
  if (device && !device.unsubscribe) return;
  if (client) {
    try {
      await withTimeout(client.deleteToken(), timeoutMs, 'deleteToken');
    } catch (error) {
      if (!device) record.setOrphanUnsubscribe(true);
      throw error;
    }
  }
  if (device) record.clearDevice();
  record.setOrphanUnsubscribe(false);
};

// getToken → POST /push/devices {token, app: admin, platform: web} → сохранить {id, token, owner}.
// Автоматическая регистрация (explicit: false) не выполняется, если пользователь выключил push:
// флаг перечитывается здесь, под блокировкой, — регистрация, ждавшая выключения в другой вкладке,
// не отменит его. Явное включение снимает флаг. true — устройство зарегистрировано, false —
// регистрация не нужна или сессия сменилась.
export const registerPushDevice = async ({
  client,
  vapidKey,
  api,
  store,
  userAgent,
  explicit,
  userId,
  sessionUserId,
  timeoutMs = PUSH_OP_TIMEOUT_MS,
  getTokenTimeoutMs = PUSH_GET_TOKEN_TIMEOUT_MS,
}: SessionArgs & {
  client: PushClient;
  vapidKey: string;
  getTokenTimeoutMs?: number;
  api: PushDeviceApi;
  store: PushDeviceStore;
  userAgent: string;
  explicit: boolean;
}): Promise<boolean> => {
  const current = () => sessionUserId() === userId;
  if (!current()) return false;
  if (!explicit && store.isDisabledByUser()) return false;
  if (needsUnsubscribe(store)) {
    await finishPushUnsubscribe({ client, record: store, timeoutMs });
    if (!current()) return false;
  }
  const token = await withTimeout(client.getToken(vapidKey), getTokenTimeoutMs, 'getToken');
  if (!current()) return false;
  const response = await withTimeout(
    api.registerPushDevice(pushDeviceBody(token, userAgent)),
    timeoutMs,
    'POST /push/devices',
  );
  const id = registeredDeviceId(response);
  if (!id) throw new Error('Сервер не вернул id устройства');
  // POST ушёл уже с токенами другого входа — устройство на бэке у того, кто вошёл; запись не
  // сохраняем, его регистрация сохранит свою.
  if (!current()) return false;
  store.setDevice({ id, token, owner: userId });
  store.setDisabledByUser(false);
  return true;
};

// Выключение переключателем: DELETE /push/devices/{id} → флаг «выключено пользователем» →
// стереть устройство → deleteToken(). Устройство уже удалено на бэке (404 PUSH_DEVICE_NOT_FOUND,
// например после UNREGISTERED от FCM) — цель достигнута. Другая ошибка API пробрасывается, а
// локальное состояние не меняется: переключатель остаётся включённым. Сбой deleteToken не
// критичен — на бэке устройства уже нет; запись, ждущая отписки после выхода, при этом остаётся.
// false — сессия сменилась, ничего не сделано.
export const disablePushDevice = async ({
  client,
  api,
  store,
  userId,
  sessionUserId,
  timeoutMs = PUSH_OP_TIMEOUT_MS,
}: SessionArgs & {
  client: PushClient | null;
  api: PushDeviceApi;
  store: PushDeviceStore;
}): Promise<boolean> => {
  const current = () => sessionUserId() === userId;
  if (!current()) return false;
  const device = store.getDevice();
  if (device && device.owner === userId && !device.unsubscribe) {
    try {
      await withTimeout(api.deletePushDevice(device.id), timeoutMs, 'DELETE /push/devices');
    } catch (error) {
      if (apiErrorCode(error) !== 'PUSH_DEVICE_NOT_FOUND') throw error;
    }
  }
  store.setDisabledByUser(true);
  if (device && !device.unsubscribe) store.clearDevice();
  if (!current()) return true;
  await finishPushUnsubscribe({ client, record: store, timeoutMs }).catch(() => undefined);
  return true;
};
