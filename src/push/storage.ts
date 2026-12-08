// Локальное состояние push этого браузера (localStorage, общее для вкладок). Без firebase и
// React: читает и authProvider.logout (push_token), который не должен тянуть SDK.
import { getAccessToken } from '../config';
import type { PushDeviceRecord, PushDeviceStore } from './device';
import {
  jwtSubject,
  parsePushDisabledUsers,
  parseStoredPushDevice,
  parseStoredTimestamp,
  withPushDisabledUser,
  type PushDevice,
  type PushDisabledUsers,
} from './model';

const DEVICE_KEY = 'smenka_admin_push_device';
// Кто из пользователей выключил push переключателем (model.ts → parsePushDisabledUsers): для них
// автоматическая регистрация не выполняется. Переживает выход.
const DISABLED_USERS_KEY = 'smenka_admin_push_disabled_users';
// Отписка не удалась, а записи устройства нет (device.ts → PushDeviceRecord.hasOrphanUnsubscribe).
const ORPHAN_UNSUBSCRIBE_KEY = 'smenka_admin_push_unsubscribe_pending';
// Когда нажали «Не сейчас» на плашке (мс).
const BANNER_DISMISSED_KEY = 'smenka_admin_push_banner_dismissed_at';

// Ключи для фильтра события storage (изменение в другой вкладке).
export const PUSH_STORAGE_KEYS: readonly string[] = [
  DEVICE_KEY,
  DISABLED_USERS_KEY,
  BANNER_DISMISSED_KEY,
];

export const getPushDevice = (): PushDevice | null =>
  parseStoredPushDevice(localStorage.getItem(DEVICE_KEY));

export const setPushDevice = (device: PushDevice): void =>
  localStorage.setItem(DEVICE_KEY, JSON.stringify(device));

export const clearPushDevice = (): void => localStorage.removeItem(DEVICE_KEY);

export const pushDeviceRecord: PushDeviceRecord = {
  getDevice: getPushDevice,
  setDevice: setPushDevice,
  clearDevice: clearPushDevice,
  hasOrphanUnsubscribe: () => localStorage.getItem(ORPHAN_UNSUBSCRIBE_KEY) !== null,
  setOrphanUnsubscribe: (pending) => {
    if (pending) localStorage.setItem(ORPHAN_UNSUBSCRIBE_KEY, '1');
    else localStorage.removeItem(ORPHAN_UNSUBSCRIBE_KEY);
  },
};

// Кто вошёл в этом браузере сейчас — по токену в хранилище, а не по кэшу профиля (device.ts).
export const currentSessionUserId = (): string | null => jwtSubject(getAccessToken());

export const getPushDisabledUsers = (): PushDisabledUsers =>
  parsePushDisabledUsers(localStorage.getItem(DISABLED_USERS_KEY));

const setPushDisabledForUser = (userId: string, disabled: boolean): void => {
  const next = withPushDisabledUser(getPushDisabledUsers(), userId, disabled);
  if (Object.keys(next).length > 0) localStorage.setItem(DISABLED_USERS_KEY, JSON.stringify(next));
  else localStorage.removeItem(DISABLED_USERS_KEY);
};

export const getBannerDismissedAt = (): number | null =>
  parseStoredTimestamp(localStorage.getItem(BANNER_DISMISSED_KEY));

export const setBannerDismissedAt = (at: number): void =>
  localStorage.setItem(BANNER_DISMISSED_KEY, String(at));

// Хранилище для регистрации и выключения (push/device.ts) от имени пользователя userId.
export const pushDeviceStoreFor = (userId: string): PushDeviceStore => ({
  ...pushDeviceRecord,
  isDisabledByUser: () => getPushDisabledUsers()[userId] === true,
  setDisabledByUser: (disabled) => setPushDisabledForUser(userId, disabled),
});
