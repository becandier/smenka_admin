// Состояние push этого браузера для плашки и переключателя (PushProvider → usePush).
import { createContext, useContext } from 'react';

export interface PushContextValue {
  // Браузер поддерживает FCM (isSupported) и бэк вернул enabled: true. false — плашки и
  // переключателя нет, админка работает как без push.
  available: boolean;
  permission: NotificationPermission;
  // Устройство этого браузера зарегистрировано (device_id сохранён).
  registered: boolean;
  disabledByUser: boolean;
  bannerDismissedAt: number | null;
  // Идёт включение или выключение — кнопки неактивны.
  busy: boolean;
  // Запрос разрешения (только по нажатию) и регистрация устройства.
  enable: () => Promise<void>;
  // DELETE /push/devices/{id}, deleteToken() и флаг «выключено пользователем».
  disable: () => Promise<void>;
  // «Не сейчас» на плашке.
  dismissBanner: () => void;
}

const noop = () => Promise.resolve();

export const PushContext = createContext<PushContextValue>({
  available: false,
  permission: 'default',
  registered: false,
  disabledByUser: false,
  bannerDismissedAt: null,
  busy: false,
  enable: noop,
  disable: noop,
  dismissBanner: () => undefined,
});

export const usePush = (): PushContextValue => useContext(PushContext);
