// Push-уведомления в браузере админки (web_push/admin.md). Чистый модуль без React и firebase:
// константы, общие со service worker, разбор ответов API и правила показа плашки/переключателя.
// Ответы разбираются по форме, а не приводятся типом: бэк делается параллельно, а обёртка
// useDataProvider после разлогина подменяет ответ заглушкой.
import { NOTIFICATIONS_PATH, asRecord, nonEmptyString } from '../notifications/model';
import { NETWORK_ERROR_CODE, networkErrorMessage } from '../utils/networkError';

// Service worker — путь и scope по умолчанию Firebase SDK (public/firebase-messaging-sw.js).
export const PUSH_SW_PATH = '/firebase-messaging-sw.js';
export const PUSH_SW_SCOPE = '/firebase-cloud-messaging-push-scope';

// Тип сообщения SW → окно о нажатии на push. Та же строка — в public/firebase-messaging-sw.js.
export const PUSH_CLICK_MESSAGE = 'smenka:push-click';

// Маршрут открытия уведомления по нажатию на push (custom route, push/PushOpenPage.tsx): грузит
// уведомление по GET /notifications/{id} и ведёт туда же, куда клик в ленте. SW открывает его
// новым окном (`/#/push/<id>`), если вкладки админки нет; без входа react-admin вернёт на него
// после логина.
export const PUSH_OPEN_ROUTE = '/push/:notificationId';

// Путь маршрута открытия; без id — страница «Уведомления».
export const pushOpenPath = (notificationId: string | null): string =>
  notificationId ? `/push/${encodeURIComponent(notificationId)}` : NOTIFICATIONS_PATH;

// Сообщение SW о нажатии на push: { type: PUSH_CLICK_MESSAGE, notification_id }. undefined —
// чужое сообщение (например, служебные сообщения Firebase SDK), null — нажатие без id.
export const parsePushClickMessage = (data: unknown): string | null | undefined => {
  const r = asRecord(data);
  if (r.type !== PUSH_CLICK_MESSAGE) return undefined;
  return nonEmptyString(r.notification_id);
};

// GET /push/config. Без VAPID-ключа подписаться нельзя — такой ответ считается выключенным.
export interface PushConfig {
  enabled: boolean;
  webVapidKey: string | null;
}

export const parsePushConfig = (raw: unknown): PushConfig => {
  const r = asRecord(raw);
  const webVapidKey = nonEmptyString(r.web_vapid_key);
  return { enabled: r.enabled === true && webVapidKey !== null, webVapidKey };
};

// Тело POST /push/devices. user_agent — для диагностики, бэк хранит до 512 символов.
export interface PushDeviceBody {
  token: string;
  app: 'admin';
  platform: 'web';
  user_agent?: string;
}

export const USER_AGENT_MAX_LENGTH = 512;

export const pushDeviceBody = (token: string, userAgent: string): PushDeviceBody => {
  const body: PushDeviceBody = { token, app: 'admin', platform: 'web' };
  const ua = userAgent.trim().slice(0, USER_AGENT_MAX_LENGTH);
  if (ua) body.user_agent = ua;
  return body;
};

// id устройства из ответа POST /push/devices; null — ответ без id.
export const registeredDeviceId = (raw: unknown): string | null => nonEmptyString(asRecord(raw).id);

// Устройство этого браузера, сохранённое после регистрации: id — для DELETE при выключении,
// token — для push_token в POST /auth/logout, owner — пользователь, на которого оно
// зарегистрировано (id профиля = sub JWT). unsubscribe — выход не смог отписать браузер от FCM
// (deleteToken упал): отписка повторяется при следующем открытии админки и перед регистрацией
// следующего входа, а запись до тех пор не считается зарегистрированным устройством.
export interface PushDevice {
  id: string;
  token: string;
  owner: string;
  unsubscribe?: true;
}

export const parseStoredPushDevice = (raw: string | null): PushDevice | null => {
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  const r = asRecord(parsed);
  const id = nonEmptyString(r.id);
  const token = nonEmptyString(r.token);
  const owner = nonEmptyString(r.owner);
  if (!id || !token || !owner) return null;
  return r.unsubscribe === true ? { id, token, owner, unsubscribe: true } : { id, token, owner };
};

// Устройство зарегистрировано на этого пользователя и не ждёт отписки.
export const isDeviceOf = (device: PushDevice | null, userId: string | null): boolean =>
  device !== null && userId !== null && device.owner === userId && !device.unsubscribe;

// Пользователь сессии по access-токену в хранилище (sub JWT = id профиля, smenka_back
// core/security.py). Подпись и срок не проверяются: значение нужно, чтобы сверить, что действие
// с push выполняется для того, кто сейчас вошёл в этом браузере, а не для кэша прошлого входа.
export const jwtSubject = (token: string | null): string | null => {
  const payload = token?.split('.')[1];
  if (!payload) return null;
  try {
    const base64 = payload.replace(/-/g, '+').replace(/_/g, '/');
    const json = atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, '='));
    return nonEmptyString(asRecord(JSON.parse(json)).sub);
  } catch {
    return null;
  }
};

// id уведомления в маршруте /push/:id — UUID (бэк отдаёт только их); иное — сразу в ленту.
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isNotificationId = (value: string | undefined): value is string =>
  value !== undefined && UUID_RE.test(value);

// Операции с FCM и API под блокировкой push (getToken, deleteToken, POST и DELETE устройства)
// ограничены по времени: зависший запрос не должен держать блокировку и переключатель вечно.
// Сама операция не отменяется — по таймауту перестаём её ждать.
export const PUSH_OP_TIMEOUT_MS = 20_000;
// getToken — отдельный предел: первая подписка в свежем профиле включает установку SW и загрузку
// скриптов gstatic и на медленной сети длится дольше 20 с. По «Включить» она не должна падать по
// таймауту, чтобы потом пройти на повторе; переключатель и плашка всё это время показывают загрузку.
export const PUSH_GET_TOKEN_TIMEOUT_MS = 60_000;

export class PushTimeoutError extends Error {
  constructor(operation: string) {
    super(`Push: ${operation} не ответил вовремя`);
    this.name = 'PushTimeoutError';
  }
}

export const withTimeout = <T>(promise: Promise<T>, ms: number, operation: string): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new PushTimeoutError(operation)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });

// Повтор автоматической регистрации (правило для обоих клиентов): сеть, 5xx (например, 502 во
// время автодеплоя) и таймаут — через 1, 5 и 15 минут и при возврате во вкладку; 4xx — не
// повторяем до перезагрузки или явного включения; прочее (ошибки FCM в браузере) — только при
// возврате во вкладку.
export const REGISTRATION_RETRY_DELAYS_MS = [60_000, 300_000, 900_000] as const;

export type RegistrationFailure = 'retry' | 'permanent' | 'other';

export const registrationFailure = (error: unknown): RegistrationFailure => {
  if (error instanceof PushTimeoutError) return 'retry';
  if (apiErrorCode(error) === NETWORK_ERROR_CODE) return 'retry';
  const status = asRecord(error).status;
  if (typeof status === 'number' && status >= 500) return 'retry';
  if (typeof status === 'number' && status >= 400) return 'permanent';
  return 'other';
};

// Флаг «выключено пользователем» — по пользователю, правило для обоих клиентов (web_push/STATUS.md):
// {"<userId>": true} в localStorage. Выход флаг не сбрасывает: выключение пользователем A не мешает
// автоматической регистрации B в том же браузере, а A после повторного входа остаётся без push.
export type PushDisabledUsers = Readonly<Record<string, true>>;

export const parsePushDisabledUsers = (raw: string | null): PushDisabledUsers => {
  if (!raw) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {};
  }
  return Object.fromEntries(
    Object.entries(asRecord(parsed)).filter(
      (entry): entry is [string, true] => entry[0] !== '' && entry[1] === true,
    ),
  );
};

export const withPushDisabledUser = (
  users: PushDisabledUsers,
  userId: string,
  disabled: boolean,
): PushDisabledUsers => {
  const rest = Object.fromEntries(Object.entries(users).filter(([id]) => id !== userId));
  return disabled ? { ...rest, [userId]: true } : rest;
};

// Тело POST /auth/logout: push_token — токен этого браузера, бэк удалит устройство, если оно
// принадлежит пользователю refresh-токена (web_push/backend.md, «API»).
export const logoutRequestBody = (
  refreshToken: string,
  device: PushDevice | null,
): { refresh_token: string; push_token?: string } =>
  device
    ? { refresh_token: refreshToken, push_token: device.token }
    : { refresh_token: refreshToken };

// Отметка времени (мс) из localStorage; null — нет или испорчена.
export const parseStoredTimestamp = (raw: string | null): number | null => {
  if (!raw) return null;
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? value : null;
};

// error.code ошибки API (HttpError.body.code, ERROR_FORMAT.md) или null.
export const apiErrorCode = (error: unknown): string | null => {
  const body = asRecord(error).body;
  return nonEmptyString(asRecord(body).code);
};

// Текст ошибки включения/выключения: сеть — стандартный текст NETWORK_ERROR, ошибка API —
// сообщение бэка, остальное (FirebaseError, отказ регистрации SW) — общий текст: их message
// технический и пользователю ничего не говорит.
export const pushErrorMessage = (error: unknown, fallback: string): string => {
  const code = apiErrorCode(error);
  const network = networkErrorMessage(code);
  if (network) return network;
  if (code && error instanceof Error && error.message) return error.message;
  return fallback;
};

// Состояние push этого браузера для плашки и переключателя (поля PushContextValue).
export interface PushUiState {
  // FCM поддерживается браузером и бэк вернул enabled: true.
  available: boolean;
  permission: NotificationPermission;
  registered: boolean;
  disabledByUser: boolean;
  // Плашку скрыли «Не сейчас» меньше 7 дней назад (isBannerSnoozed).
  bannerSnoozed: boolean;
}

// «Не сейчас» скрывает плашку на 7 дней (mobile.md §6).
export const BANNER_SNOOZE_MS = 7 * 24 * 60 * 60 * 1000;

// Отметка «в будущем» (часы устройства ушли назад) не прячет плашку бессрочно.
export const isBannerSnoozed = (dismissedAt: number | null, now: number): boolean => {
  if (dismissedAt === null) return false;
  const elapsed = now - dismissedAt;
  return elapsed >= 0 && elapsed < BANNER_SNOOZE_MS;
};

// Плашка «Включите уведомления»: push доступен, разрешение ещё не запрашивали (default) и плашку
// не откладывали. При denied плашки нет — подсказка у переключателя.
export const shouldShowPushBanner = (state: PushUiState): boolean =>
  state.available && state.permission === 'default' && !state.bannerSnoozed;

// Переключатель «Push-уведомления в этом браузере» (mobile.md §7): скрыт, если push недоступен
// (браузер не поддерживает или бэк выключил); запрещено в браузере — неактивен с подсказкой;
// включён — есть разрешение и устройство зарегистрировано, а пользователь push не выключал.
export type PushToggleState = 'hidden' | 'denied' | 'on' | 'off';

export const pushToggleState = (state: PushUiState): PushToggleState => {
  if (!state.available) return 'hidden';
  if (state.permission === 'denied') return 'denied';
  return state.permission === 'granted' && state.registered && !state.disabledByUser ? 'on' : 'off';
};
