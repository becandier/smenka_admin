// Регистрация и выключение push этого браузера (web_push/admin.md §4–5, правила — mobile.md §5,
// §7) без React: API, FCM-клиент и хранилище передаются явно, логику проверяет device.test.ts.
// PushProvider вызывает обе функции под общей блокировкой Web Locks.
import type { PushClient } from './firebase';
import {
  apiErrorCode,
  pushDeviceBody,
  registeredDeviceId,
  type PushDevice,
  type PushDeviceBody,
} from './model';

export interface PushDeviceApi {
  registerPushDevice: (body: PushDeviceBody) => Promise<unknown>;
  deletePushDevice: (deviceId: string) => Promise<unknown>;
}

// Локальное состояние; флаг «выключено» — текущего пользователя (push/storage.ts → pushDeviceStoreFor).
export interface PushDeviceStore {
  getDevice: () => PushDevice | null;
  setDevice: (device: PushDevice) => void;
  clearDevice: () => void;
  isDisabledByUser: () => boolean;
  setDisabledByUser: (disabled: boolean) => void;
}

// getToken → POST /push/devices {token, app: admin, platform: web} → сохранить {id, token}.
// Автоматическая регистрация (explicit: false) не выполняется, если пользователь выключил push:
// флаг перечитывается здесь, под блокировкой, — регистрация, ждавшая выключения в другой вкладке,
// не отменит его. Явное включение снимает флаг. true — устройство зарегистрировано.
export const registerPushDevice = async ({
  client,
  vapidKey,
  api,
  store,
  userAgent,
  explicit,
}: {
  client: PushClient;
  vapidKey: string;
  api: PushDeviceApi;
  store: PushDeviceStore;
  userAgent: string;
  explicit: boolean;
}): Promise<boolean> => {
  if (!explicit && store.isDisabledByUser()) return false;
  const token = await client.getToken(vapidKey);
  const id = registeredDeviceId(await api.registerPushDevice(pushDeviceBody(token, userAgent)));
  if (!id) throw new Error('Сервер не вернул id устройства');
  store.setDevice({ id, token });
  store.setDisabledByUser(false);
  return true;
};

// Выключение переключателем: DELETE /push/devices/{id} → флаг «выключено пользователем» →
// стереть устройство → deleteToken(). Устройство уже удалено на бэке (404 PUSH_DEVICE_NOT_FOUND,
// например после UNREGISTERED от FCM) — цель достигнута. Другая ошибка API пробрасывается, а
// локальное состояние не меняется: переключатель остаётся включённым. Сбой deleteToken не
// критичен — на бэке устройства уже нет.
export const disablePushDevice = async ({
  client,
  api,
  store,
}: {
  client: PushClient | null;
  api: PushDeviceApi;
  store: PushDeviceStore;
}): Promise<void> => {
  const device = store.getDevice();
  if (device) {
    try {
      await api.deletePushDevice(device.id);
    } catch (error) {
      if (apiErrorCode(error) !== 'PUSH_DEVICE_NOT_FOUND') throw error;
    }
  }
  store.setDisabledByUser(true);
  store.clearDevice();
  await client?.deleteToken().catch(() => undefined);
};
