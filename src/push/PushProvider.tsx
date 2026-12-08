// Push-уведомления в браузере админки (web_push/admin.md §1, §4, §5; правила — mobile.md §5, §7):
// доступность, регистрация устройства, включение и выключение. Монтируется в Layout, то есть
// только для вошедшего пользователя; firebase грузится лениво (push/firebase.ts).
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useDataProvider, useNotify } from 'react-admin';
import { useRefreshNotifications } from '../notifications/hooks';
import { PushContext, type PushContextValue } from './context';
import { loadPushClient, type PushClient } from './firebase';
import {
  apiErrorCode,
  isBannerSnoozed,
  parsePushConfig,
  pushDeviceBody,
  pushErrorMessage,
  registeredDeviceId,
  type PushUiState,
} from './model';
import {
  PUSH_STORAGE_KEYS,
  clearPushDevice,
  getBannerDismissedAt,
  getPushDevice,
  isPushDisabledByUser,
  setBannerDismissedAt,
  setPushDevice,
  setPushDisabledByUser,
} from './storage';

const PUSH_CONFIG_KEY = ['push', 'config'] as const;

// Давно открытая вкладка регистрируется повторно при возврате в неё: SDK мог обновить токен, а
// бэк по регистрации обновляет last_seen_at.
const REREGISTER_AFTER_MS = 24 * 60 * 60 * 1000;

// Дешёвая проверка до запроса конфига и загрузки SDK; точную даёт isSupported() в push/firebase.ts.
const browserCanPush = (): boolean =>
  'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

const readPermission = (): NotificationPermission =>
  'Notification' in window ? Notification.permission : 'denied';

type LocalState = Pick<PushUiState, 'registered' | 'disabledByUser' | 'bannerSnoozed'>;

// Срок отсрочки плашки считается при чтении (а не при рендере): при старте, по «Не сейчас»,
// при возврате во вкладку и при изменении в другой вкладке.
const readLocalState = (): LocalState => ({
  registered: getPushDevice() !== null,
  disabledByUser: isPushDisabledByUser(),
  bannerSnoozed: isBannerSnoozed(getBannerDismissedAt(), Date.now()),
});

const sameLocalState = (a: LocalState, b: LocalState): boolean =>
  a.registered === b.registered &&
  a.disabledByUser === b.disabledByUser &&
  a.bannerSnoozed === b.bannerSnoozed;

// Регистрация и выключение из нескольких вкладок сразу выполняются по очереди (Web Locks):
// SDK не создаёт два токена, а выключение не перетирается параллельной регистрацией.
const withPushLock = async <T,>(task: () => Promise<T>): Promise<T> =>
  'locks' in navigator ? await navigator.locks.request('smenka-admin-push', task) : task();

export const PushProvider = ({ children }: { children: ReactNode }) => {
  const dataProvider = useDataProvider();
  const notify = useNotify();
  const [canPush] = useState(browserCanPush);

  // Ошибка или старый бэк без /push/config — push просто недоступен, без тоста.
  const config = useQuery({
    queryKey: PUSH_CONFIG_KEY,
    queryFn: async () => parsePushConfig(await dataProvider.getPushConfig()),
    enabled: canPush,
    staleTime: Infinity,
    retry: 1,
  });
  const vapidKey = config.data?.enabled ? config.data.webVapidKey : null;

  const [client, setClient] = useState<PushClient | null>(null);
  useEffect(() => {
    if (!vapidKey) return;
    let active = true;
    loadPushClient().then(
      (loaded) => {
        if (active) setClient(loaded);
      },
      (error: unknown) => console.warn('push: не удалось загрузить Firebase SDK', error),
    );
    return () => {
      active = false;
    };
  }, [vapidKey]);
  const available = client !== null && vapidKey !== null;

  // Вкладка видна — SDK в SW не показывает push, а передаёт сообщение сюда (admin.md §3):
  // колокольчик перечитывает счётчик сразу.
  const refreshNotifications = useRefreshNotifications();
  useEffect(
    () => (client ? client.onForegroundMessage(refreshNotifications) : undefined),
    [client, refreshNotifications],
  );

  const [permission, setPermission] = useState(readPermission);
  const [local, setLocal] = useState(readLocalState);
  const [busy, setBusy] = useState(false);
  const syncLocal = useCallback(() => {
    const next = readLocalState();
    setLocal((prev) => (sameLocalState(prev, next) ? prev : next));
  }, []);

  // Разрешение меняют в настройках сайта, не уходя со страницы: Permissions API сообщает об этом
  // сразу (где поддерживается), остальные браузеры — при возврате во вкладку (ниже).
  useEffect(() => {
    if (!('permissions' in navigator)) return;
    let status: PermissionStatus | null = null;
    let active = true;
    const onChange = () => setPermission(readPermission());
    navigator.permissions.query({ name: 'notifications' }).then(
      (result) => {
        if (!active) return;
        status = result;
        status.addEventListener('change', onChange);
      },
      () => undefined,
    );
    return () => {
      active = false;
      status?.removeEventListener('change', onChange);
    };
  }, []);

  // Разрешение могли поменять в настройках браузера, состояние — в другой вкладке.
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState !== 'visible') return;
      setPermission(readPermission());
      syncLocal();
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === null || PUSH_STORAGE_KEYS.includes(e.key)) syncLocal();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('storage', onStorage);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('storage', onStorage);
    };
  }, [syncLocal]);

  // POST /push/devices с токеном этого браузера; сервер делает upsert по токену и переносит
  // устройство при смене аккаунта. Одновременные вызовы в вкладке ждут один и тот же запрос.
  const inFlight = useRef<Promise<void> | null>(null);
  const lastRegisteredAt = useRef<number | null>(null);
  const register = useCallback(async () => {
    if (!client || !vapidKey) return;
    inFlight.current ??= withPushLock(async () => {
      const token = await client.getToken(vapidKey);
      const raw = await dataProvider.registerPushDevice(pushDeviceBody(token, navigator.userAgent));
      const id = registeredDeviceId(raw);
      if (!id) throw new Error('Сервер не вернул id устройства');
      setPushDevice({ id, token });
    }).finally(() => {
      inFlight.current = null;
    });
    await inFlight.current;
    lastRegisteredAt.current = Date.now();
  }, [client, vapidKey, dataProvider]);

  // Автоматическая регистрация (mobile.md §5): при открытии админки после входа и при возврате
  // в давно открытую вкладку — если разрешение уже выдано и пользователь не выключил push.
  const autoRegisterAllowed = available && permission === 'granted' && !local.disabledByUser;
  const autoRegister = useCallback(() => {
    if (!autoRegisterAllowed) return;
    const last = lastRegisteredAt.current;
    if (last !== null && Date.now() - last < REREGISTER_AFTER_MS) return;
    register()
      .catch((error: unknown) => console.warn('push: регистрация устройства не удалась', error))
      .finally(syncLocal);
  }, [autoRegisterAllowed, register, syncLocal]);

  useEffect(() => {
    autoRegister();
    const onVisibility = () => {
      if (document.visibilityState === 'visible') autoRegister();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [autoRegister]);

  const enable = useCallback(async () => {
    // Системный запрос — строго по нажатию и до любого await: иначе Safari и Firefox его не
    // покажут (запрос вне жеста пользователя).
    const current = readPermission();
    const requested =
      current === 'default' ? Notification.requestPermission() : Promise.resolve(current);
    setBusy(true);
    try {
      const next = await requested;
      setPermission(next);
      if (next !== 'granted') return;
      await register();
      setPushDisabledByUser(false);
    } catch (error) {
      notify(pushErrorMessage(error, 'Не удалось включить push-уведомления'), { type: 'error' });
    } finally {
      syncLocal();
      setBusy(false);
    }
  }, [register, notify, syncLocal]);

  const disable = useCallback(async () => {
    setBusy(true);
    try {
      await withPushLock(async () => {
        const device = getPushDevice();
        if (device) {
          try {
            await dataProvider.deletePushDevice(device.id);
          } catch (error) {
            // Устройство уже удалено на бэке (например, FCM ответил UNREGISTERED) — цель достигнута.
            if (apiErrorCode(error) !== 'PUSH_DEVICE_NOT_FOUND') throw error;
          }
        }
        setPushDisabledByUser(true);
        clearPushDevice();
        lastRegisteredAt.current = null;
        // Локальная отписка от FCM. Устройство на бэке уже удалено, поэтому сбой не критичен.
        await client?.deleteToken().catch(() => undefined);
      });
    } catch (error) {
      notify(pushErrorMessage(error, 'Не удалось выключить push-уведомления'), { type: 'error' });
    } finally {
      syncLocal();
      setBusy(false);
    }
  }, [client, dataProvider, notify, syncLocal]);

  const dismissBanner = useCallback(() => {
    setBannerDismissedAt(Date.now());
    syncLocal();
  }, [syncLocal]);

  const value = useMemo<PushContextValue>(
    () => ({ available, permission, ...local, busy, enable, disable, dismissBanner }),
    [available, permission, local, busy, enable, disable, dismissBanner],
  );

  return <PushContext.Provider value={value}>{children}</PushContext.Provider>;
};
