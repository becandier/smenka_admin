// Firebase Cloud Messaging в браузере (web_push/admin.md §1). Единственное место, которое
// импортирует firebase: модули грузятся динамически при первом loadPushClient(), отдельным
// чанком, — первая загрузка панели их не тянет. Вызывается, только когда браузер умеет push
// и бэк вернул enabled: true (PushProvider).
import { FIREBASE_WEB_CONFIG } from '../config';
import { PUSH_SW_PATH, PUSH_SW_SCOPE } from './model';

export interface PushClient {
  // FCM registration token этого браузера (getToken). Разрешение на уведомления уже должно
  // быть выдано: иначе SDK сам запросит его, а запрос допустим только по нажатию.
  getToken: (vapidKey: string) => Promise<string>;
  // Отписка браузера от FCM (deleteToken). Устройство на бэке удаляет вызывающий.
  deleteToken: () => Promise<void>;
  // Сообщение пришло, когда вкладка админки видна: push не показывается (это решает SDK в SW),
  // страница получает его здесь. Возвращает отписку.
  onForegroundMessage: (listener: () => void) => () => void;
}

// Сколько ждать установки SW (importScripts с gstatic) — как у SDK для своей регистрации.
const SW_ACTIVATION_TIMEOUT_MS = 10_000;

// getToken с переданной регистрацией не ждёт активации SW (SDK ждёт только регистрацию, которую
// создал сам), а pushManager.subscribe без активного SW падает: при первом включении SW ещё
// устанавливается. navigator.serviceWorker.ready не подходит — он про SW, который управляет
// страницей, а этот на узком scope ею не управляет. Таймаут не даёт зависшей установке держать
// блокировку регистрации (PushProvider) бесконечно.
const whenActive = (registration: ServiceWorkerRegistration): Promise<ServiceWorkerRegistration> =>
  new Promise((resolve, reject) => {
    if (registration.active) {
      resolve(registration);
      return;
    }
    const worker = registration.installing ?? registration.waiting;
    if (!worker) {
      reject(new Error('Service worker push-уведомлений не устанавливается'));
      return;
    }
    const finish = (error: Error | null) => {
      clearTimeout(timer);
      worker.removeEventListener('statechange', onStateChange);
      if (error) reject(error);
      else resolve(registration);
    };
    const onStateChange = () => {
      if (worker.state === 'activated') finish(null);
      else if (worker.state === 'redundant')
        finish(new Error('Service worker push-уведомлений не установился'));
    };
    const timer = setTimeout(
      () => finish(new Error('Service worker push-уведомлений не активировался вовремя')),
      SW_ACTIVATION_TIMEOUT_MS,
    );
    worker.addEventListener('statechange', onStateChange);
  });

const createPushClient = async (): Promise<PushClient | null> => {
  const [appModule, messagingModule] = await Promise.all([
    import('firebase/app'),
    import('firebase/messaging'),
  ]);
  if (!(await messagingModule.isSupported())) return null;

  const app = appModule.getApps()[0] ?? appModule.initializeApp(FIREBASE_WEB_CONFIG);
  const messaging = messagingModule.getMessaging(app);

  // SW регистрируем сами, по тому же пути и scope, что SDK по умолчанию (см. комментарий в
  // public/firebase-messaging-sw.js): регистрация одна на браузер, повторный register() вернёт её.
  let registration: Promise<ServiceWorkerRegistration> | null = null;
  const swRegistration = (): Promise<ServiceWorkerRegistration> => {
    registration ??= navigator.serviceWorker
      .register(PUSH_SW_PATH, { scope: PUSH_SW_SCOPE })
      .then(whenActive)
      .catch((error: unknown) => {
        registration = null;
        throw error;
      });
    return registration;
  };

  return {
    getToken: async (vapidKey) =>
      messagingModule.getToken(messaging, {
        vapidKey,
        serviceWorkerRegistration: await swRegistration(),
      }),
    deleteToken: async () => {
      await messagingModule.deleteToken(messaging);
    },
    onForegroundMessage: (listener) => messagingModule.onMessage(messaging, () => listener()),
  };
};

let pushClient: Promise<PushClient | null> | null = null;

// null — FCM в этом браузере не поддерживается (isSupported() = false). Результат общий на
// вкладку; сбой загрузки чанка не кэшируется — следующий вызов попробует снова.
export const loadPushClient = (): Promise<PushClient | null> => {
  pushClient ??= createPushClient().catch((error: unknown) => {
    pushClient = null;
    throw error;
  });
  return pushClient;
};

// Выход, о котором сервер не узнал (сессия уже мертва или POST /auth/logout не прошёл): устройство
// на бэке осталось за прежним аккаунтом, и его push продолжили бы приходить в этот браузер.
// Отписываем браузер от FCM: следующая отправка получит UNREGISTERED, и бэк удалит устройство.
// Разрешение браузера не меняется; следующий вход зарегистрирует новый токен.
export const forgetPushSubscription = async (): Promise<void> => {
  const client = await loadPushClient();
  await client?.deleteToken();
};
