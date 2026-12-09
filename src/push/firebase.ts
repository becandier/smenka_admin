// Firebase Cloud Messaging в браузере (web_push/admin.md §1). Единственное место, которое
// импортирует firebase: модули грузятся динамически при первом loadPushClient(), отдельным
// чанком, — первая загрузка панели их не тянет. Вызывается, только когда браузер умеет push
// и бэк вернул enabled: true (PushProvider).
import { FIREBASE_WEB_CONFIG } from '../config';
import { PUSH_GET_TOKEN_TIMEOUT_MS, PUSH_SW_PATH, PUSH_SW_SCOPE } from './model';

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

// Сколько ждать установки SW (importScripts с gstatic): это первый шаг getToken, поэтому в пределах
// его лимита. Таймаут нужен и сам по себе: зависшая установка сбрасывает запомненную регистрацию,
// и следующая попытка регистрирует SW заново.
const SW_ACTIVATION_TIMEOUT_MS = PUSH_GET_TOKEN_TIMEOUT_MS;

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
    import('@firebase/app'),
    import('@firebase/messaging'),
  ]);
  if (!(await messagingModule.isSupported())) return null;

  const app = appModule.getApps()[0] ?? appModule.initializeApp(FIREBASE_WEB_CONFIG);
  const messaging = messagingModule.getMessaging(app);

  // SW регистрируем сами, по тому же пути и scope, что SDK по умолчанию (см. комментарий в
  // public/firebase-messaging-sw.js): регистрация одна на браузер, повторный register() вернёт её.
  // register() существующую регистрацию не обновляет, а окнами SW не управляет — навигация его
  // проверку тоже не запускает: после деплоя новый SW проверяем сами (update() — фоном, его сбой
  // не мешает работать со старым).
  let registration: Promise<ServiceWorkerRegistration> | null = null;
  const swRegistration = (): Promise<ServiceWorkerRegistration> => {
    registration ??= navigator.serviceWorker
      .register(PUSH_SW_PATH, { scope: PUSH_SW_SCOPE })
      .then((reg) => {
        reg.update().catch(() => undefined);
        return whenActive(reg);
      })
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

// Регистрация, выключение и отписка при выходе из нескольких вкладок выполняются по очереди
// (Web Locks): SDK не создаёт два токена, выключение не перетирается параллельной регистрацией,
// а отписка после выхода — регистрацией следующего входа (её запрос встаёт в очередь позже).
export const withPushLock = async <T>(task: () => Promise<T>): Promise<T> =>
  'locks' in navigator ? await navigator.locks.request('smenka-admin-push', task) : task();
