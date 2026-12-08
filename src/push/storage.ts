// Локальное состояние push этого браузера (localStorage, общее для вкладок). Без firebase и
// React: читает и authProvider.logout (push_token), который не должен тянуть SDK.
import type { PushDeviceStore } from './device';
import { parseStoredPushDevice, parseStoredTimestamp, type PushDevice } from './model';

const DEVICE_KEY = 'smenka_admin_push_device';
// Пользователь выключил push переключателем: автоматическая регистрация не выполняется.
// Флаг про браузер, а не про аккаунт, — переживает выход (решение в web_push/STATUS.md).
const DISABLED_KEY = 'smenka_admin_push_disabled';
// Когда нажали «Не сейчас» на плашке (мс).
const BANNER_DISMISSED_KEY = 'smenka_admin_push_banner_dismissed_at';

// Ключи для фильтра события storage (изменение в другой вкладке).
export const PUSH_STORAGE_KEYS: readonly string[] = [
  DEVICE_KEY,
  DISABLED_KEY,
  BANNER_DISMISSED_KEY,
];

export const getPushDevice = (): PushDevice | null =>
  parseStoredPushDevice(localStorage.getItem(DEVICE_KEY));

export const setPushDevice = (device: PushDevice): void =>
  localStorage.setItem(DEVICE_KEY, JSON.stringify(device));

export const clearPushDevice = (): void => localStorage.removeItem(DEVICE_KEY);

export const isPushDisabledByUser = (): boolean => localStorage.getItem(DISABLED_KEY) === '1';

export const setPushDisabledByUser = (disabled: boolean): void => {
  if (disabled) localStorage.setItem(DISABLED_KEY, '1');
  else localStorage.removeItem(DISABLED_KEY);
};

export const getBannerDismissedAt = (): number | null =>
  parseStoredTimestamp(localStorage.getItem(BANNER_DISMISSED_KEY));

export const setBannerDismissedAt = (at: number): void =>
  localStorage.setItem(BANNER_DISMISSED_KEY, String(at));

// Хранилище для регистрации и выключения (push/device.ts).
export const pushDeviceStore: PushDeviceStore = {
  getDevice: getPushDevice,
  setDevice: setPushDevice,
  clearDevice: clearPushDevice,
  isDisabledByUser: isPushDisabledByUser,
  setDisabledByUser: setPushDisabledByUser,
};
