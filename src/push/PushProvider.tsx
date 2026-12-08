// Push-уведомления в браузере админки (web_push/admin.md §1, §4, §5; правила — mobile.md §5, §7):
// доступность, регистрация устройства, включение и выключение. Монтируется в Layout, то есть
// только для вошедшего пользователя; firebase грузится лениво (push/firebase.ts).
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useDataProvider, useGetIdentity, useNotify } from 'react-admin';
import { useRefreshNotifications } from '../notifications/hooks';
import { PushContext, type PushContextValue } from './context';
import { disablePushDevice, registerPushDevice, type PushDeviceApi } from './device';
import { loadPushClient, withPushLock, type PushClient } from './firebase';
import {
  REGISTRATION_RETRY_DELAYS_MS,
  isBannerSnoozed,
  isDeviceOf,
  parsePushConfig,
  pushErrorMessage,
  registrationFailure,
  type PushDevice,
  type PushDisabledUsers,
} from './model';
import {
  PUSH_STORAGE_KEYS,
  currentSessionUserId,
  getBannerDismissedAt,
  getPushDevice,
  getPushDisabledUsers,
  pushDeviceStoreFor,
  setBannerDismissedAt,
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

interface LocalState {
  device: PushDevice | null;
  disabledUsers: PushDisabledUsers;
  bannerSnoozed: boolean;
}

// Срок отсрочки плашки считается при чтении (а не при рендере): при старте, по «Не сейчас»,
// при возврате во вкладку и при изменении в другой вкладке.
const readLocalState = (): LocalState => ({
  device: getPushDevice(),
  disabledUsers: getPushDisabledUsers(),
  bannerSnoozed: isBannerSnoozed(getBannerDismissedAt(), Date.now()),
});

const sameLocalState = (a: LocalState, b: LocalState): boolean =>
  a.bannerSnoozed === b.bannerSnoozed &&
  JSON.stringify(a.device) === JSON.stringify(b.device) &&
  JSON.stringify(a.disabledUsers) === JSON.stringify(b.disabledUsers);

// Повтор автоматической регистрации (model.ts → registrationFailure): номер следующей паузы из
// REGISTRATION_RETRY_DELAYS_MS, запланированный повтор и запрет после 4xx.
interface RetryState {
  attempt: number;
  timer: ReturnType<typeof setTimeout> | null;
  blocked: boolean;
}

const resetRetry = (state: RetryState): void => {
  if (state.timer) clearTimeout(state.timer);
  state.timer = null;
  state.attempt = 0;
  state.blocked = false;
};

export const PushProvider = ({ children }: { children: ReactNode }) => {
  const dataProvider = useDataProvider();
  const notify = useNotify();
  const canPush = browserCanPush();
  // Пользователь — id профиля (getIdentity → GET /users/me): флаг «выключено» и владелец
  // устройства — по нему. Перед каждым шагом с сетью device.ts сверяет его с тем, кто вошёл по
  // токенам в хранилище (кэш профиля мог остаться от прошлого входа).
  const { identity } = useGetIdentity();
  const userId = identity?.id ? String(identity.id) : null;
  const store = useMemo(() => (userId ? pushDeviceStoreFor(userId) : null), [userId]);
  // Методы dataProvider (через обёртку useDataProvider: 401 разлогинивает) для push/device.ts.
  const api = useMemo<PushDeviceApi>(
    () => ({
      registerPushDevice: (body) => dataProvider.registerPushDevice(body),
      deletePushDevice: (deviceId) => dataProvider.deletePushDevice(deviceId),
    }),
    [dataProvider],
  );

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
  const available = client !== null && vapidKey !== null && store !== null;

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
  // Пока пользователь неизвестен, push недоступен (available), поэтому false здесь ни на что не влияет.
  const disabledByUser = userId !== null && local.disabledUsers[userId] === true;
  const registered = isDeviceOf(local.device, userId);

  // Разрешение меняют в настройках сайта, не уходя со страницы: Permissions API сообщает об этом
  // сразу (где поддерживается), остальные браузеры — при возврате во вкладку (onVisibility ниже).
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

  // POST /push/devices с токеном этого браузера (push/device.ts); сервер делает upsert по токену
  // и переносит устройство при смене аккаунта.
  const lastRegisteredAt = useRef<number | null>(null);
  const register = useCallback(
    async (explicit: boolean): Promise<boolean> => {
      if (!client || !vapidKey || !userId || !store) return false;
      const done = await withPushLock(() =>
        registerPushDevice({
          client,
          vapidKey,
          api,
          store,
          userAgent: navigator.userAgent,
          explicit,
          userId,
          sessionUserId: currentSessionUserId,
        }),
      );
      if (done) lastRegisteredAt.current = Date.now();
      return done;
    },
    [client, vapidKey, api, userId, store],
  );

  // Автоматическая регистрация (mobile.md §5): при открытии админки после входа и при возврате
  // в давно открытую вкладку — если разрешение уже выдано и пользователь не выключил push.
  // Повторные вызовы, пока регистрация идёт (StrictMode, смена состояния), её не дублируют.
  // Сбой сети, 5xx или таймаут — повтор через 1, 5 и 15 минут и при возврате во вкладку; 4xx —
  // без повторов до перезагрузки или явного включения.
  const autoInFlight = useRef(false);
  const retry = useRef<RetryState>({ attempt: 0, timer: null, blocked: false });
  const autoRegisterRef = useRef<() => void>(() => undefined);
  const autoRegisterAllowed = available && permission === 'granted' && !disabledByUser;
  const autoRegister = useCallback(() => {
    const state = retry.current;
    if (!autoRegisterAllowed || autoInFlight.current || state.blocked) return;
    const last = lastRegisteredAt.current;
    if (last !== null && Date.now() - last < REREGISTER_AFTER_MS) return;
    if (state.timer) clearTimeout(state.timer);
    state.timer = null;
    autoInFlight.current = true;
    register(false)
      .then((done) => {
        if (done) state.attempt = 0;
      })
      .catch((error: unknown) => {
        console.warn('push: регистрация устройства не удалась', error);
        const failure = registrationFailure(error);
        if (failure === 'permanent') state.blocked = true;
        if (failure !== 'retry') return;
        const delay = REGISTRATION_RETRY_DELAYS_MS[state.attempt];
        if (delay === undefined) return;
        state.attempt += 1;
        state.timer = setTimeout(() => {
          state.timer = null;
          autoRegisterRef.current();
        }, delay);
      })
      .finally(() => {
        autoInFlight.current = false;
        syncLocal();
      });
  }, [autoRegisterAllowed, register, syncLocal]);

  // Запланированный повтор вызывает актуальную версию autoRegister; таймер снимается при уходе.
  useEffect(() => {
    autoRegisterRef.current = autoRegister;
  }, [autoRegister]);
  useEffect(() => {
    const state = retry.current;
    return () => {
      if (state.timer) clearTimeout(state.timer);
    };
  }, []);

  // Возврат во вкладку: разрешение могли поменять в настройках браузера, состояние — в другой
  // вкладке, давно открытая вкладка регистрируется повторно. Изменения из других вкладок — storage.
  useEffect(() => {
    autoRegister();
    const onVisibility = () => {
      if (document.visibilityState !== 'visible') return;
      setPermission(readPermission());
      syncLocal();
      autoRegister();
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
  }, [autoRegister, syncLocal]);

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
      if (await register(true)) resetRetry(retry.current);
    } catch (error) {
      notify(pushErrorMessage(error, 'Не удалось включить push-уведомления'), { type: 'error' });
    } finally {
      syncLocal();
      setBusy(false);
    }
  }, [register, notify, syncLocal]);

  const disable = useCallback(async () => {
    if (!userId || !store) return;
    setBusy(true);
    try {
      await withPushLock(() =>
        disablePushDevice({ client, api, store, userId, sessionUserId: currentSessionUserId }),
      );
      lastRegisteredAt.current = null;
    } catch (error) {
      notify(pushErrorMessage(error, 'Не удалось выключить push-уведомления'), { type: 'error' });
    } finally {
      syncLocal();
      setBusy(false);
    }
  }, [client, api, userId, store, notify, syncLocal]);

  const dismissBanner = useCallback(() => {
    setBannerDismissedAt(Date.now());
    syncLocal();
  }, [syncLocal]);

  const value = useMemo<PushContextValue>(
    () => ({
      available,
      permission,
      registered,
      disabledByUser,
      bannerSnoozed: local.bannerSnoozed,
      busy,
      enable,
      disable,
      dismissBanner,
    }),
    [
      available,
      permission,
      registered,
      disabledByUser,
      local.bannerSnoozed,
      busy,
      enable,
      disable,
      dismissBanner,
    ],
  );

  return <PushContext.Provider value={value}>{children}</PushContext.Provider>;
};
