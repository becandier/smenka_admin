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
