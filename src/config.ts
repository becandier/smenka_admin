// Единственное место с базовым URL и хранением токенов/текущей организации.
export const API_BASE_URL = import.meta.env.VITE_API_BASE_URL ?? 'http://localhost:8000/api/v1';

// Домен веб-версии приложения (Flutter web, app.smenka.space) — используется для сборки
// HTTPS-ссылки приглашения (invite_links, `/invite/{code}`), которая открывает нативное
// приложение, если оно установлено, иначе — веб-версию. Без хвостового слэша.
export const WEB_APP_URL = (import.meta.env.VITE_WEB_APP_URL ?? 'https://app.smenka.space').replace(
  /\/+$/,
  '',
);

// Фича-флаг входа через OAuth (Google/Apple) и раздела «Настройки платформы»
// (провайдеры входа). Выключен — кнопки на форме входа и пункт меню скрыты,
// сам функционал (компоненты/провайдеры) сохранён и включается сменой на true.
export const OAUTH_LOGIN_ENABLED = false;

// Контакт для оплаты тарифа (tariffs/admin.md, «Как оплатить»): эквайринга нет, оплата вне
// сервиса, владелец подставляет значение при деплое. Пусто — блок «Как оплатить» на экране
// «Тариф» не рендерится вовсе (заглушки вида «скоро» не ставим).
export const SUPPORT_CONTACT = (import.meta.env.VITE_SUPPORT_CONTACT ?? '').trim();

// Яндекс.Карты (карта-пикер на форме рабочих точек). Ключ задаётся при сборке Vite;
// если он пуст — карта не подключается, форма работает в ручном режиме (ввод координат).
const yandexMapsApiKey = (import.meta.env.VITE_YANDEX_MAPS_API_KEY ?? '').trim();
export const YANDEX_MAPS_SCRIPT_URL = yandexMapsApiKey
  ? `https://api-maps.yandex.ru/2.1/?apikey=${encodeURIComponent(yandexMapsApiKey)}&lang=ru_RU`
  : null;

// Web-приложение Firebase (проект smenka-6995a) для push-уведомлений (web_push/admin.md §1).
// Публичные идентификаторы, не секреты: тот же web-конфиг, что у мобилки
// (smenka_mobile/lib/firebase_options.dart, блок web). Проект один на все окружения, поэтому
// VITE-переменной нет. Копия — в public/firebase-messaging-sw.js (SW не собирается Vite),
// совпадение проверяет src/push/serviceWorker.test.ts. VAPID-ключа здесь нет: он приходит с
// бэка (GET /push/config → web_vapid_key).
export const FIREBASE_WEB_CONFIG = {
  apiKey: 'AIzaSyATt0I_8kfVZx7zxbWdVzV7zqLK3hgLrIA',
  appId: '1:907574232167:web:790c750ddad2e5fd8c40c2',
  messagingSenderId: '907574232167',
  projectId: 'smenka-6995a',
} as const;

const ACCESS_KEY = 'smenka_admin_access_token';
const REFRESH_KEY = 'smenka_admin_refresh_token';
const ORG_KEY = 'smenka_admin_current_org';

export const getAccessToken = (): string | null => localStorage.getItem(ACCESS_KEY);
export const getRefreshToken = (): string | null => localStorage.getItem(REFRESH_KEY);

export const setTokens = (access: string, refresh: string): void => {
  localStorage.setItem(ACCESS_KEY, access);
  localStorage.setItem(REFRESH_KEY, refresh);
};

// Сессия умерла (401 после неудачного тихого refresh): access стираем — checkAuth отправит на
// вход, — а refresh оставляем до logout: он передаёт его с push_token в POST /auth/logout, и бэк
// находит пользователя даже по отозванному refresh-токену и удаляет устройство этого браузера.
export const clearAccessToken = (): void => localStorage.removeItem(ACCESS_KEY);

export const clearTokens = (): void => {
  localStorage.removeItem(ACCESS_KEY);
  localStorage.removeItem(REFRESH_KEY);
  localStorage.removeItem(ORG_KEY);
};

// Текущая организация org-кабинета (выбирается OrgSwitcher'ом / при «Открыть кабинет»).
export interface CurrentOrg {
  id: string;
  name: string;
}

export const getCurrentOrg = (): CurrentOrg | null => {
  const raw = localStorage.getItem(ORG_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as CurrentOrg;
    return parsed.id ? parsed : null;
  } catch {
    return null;
  }
};

export const getCurrentOrgId = (): string | null => getCurrentOrg()?.id ?? null;

// Вход начинает сессию без выбранной организации (authProvider.login). OrgProvider держит выбор
// ещё и в React-состоянии: он живёт выше <Admin> и переживает выход и вход в той же вкладке, а
// выход стирает только хранилище — без сброса B получил бы организацию A и 403 на её запросы.
// На выходе состояние не сбрасывается: OrgSwitcher, пока права A ещё в кэше, выбрал бы её снова.
const currentOrgResetListeners = new Set<() => void>();

export const subscribeCurrentOrgReset = (listener: () => void): (() => void) => {
  currentOrgResetListeners.add(listener);
  return () => {
    currentOrgResetListeners.delete(listener);
  };
};

export const resetCurrentOrg = (): void => {
  localStorage.removeItem(ORG_KEY);
  currentOrgResetListeners.forEach((listener) => listener());
};

export const setCurrentOrg = (org: CurrentOrg | null): void => {
  if (org && org.id) localStorage.setItem(ORG_KEY, JSON.stringify(org));
  else localStorage.removeItem(ORG_KEY);
};
