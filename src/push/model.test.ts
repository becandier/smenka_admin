import { describe, expect, it } from 'vitest';
import { NETWORK_ERROR_MESSAGE, networkHttpErrorArgs } from '../utils/networkError';
import {
  BANNER_SNOOZE_MS,
  PUSH_CLICK_MESSAGE,
  USER_AGENT_MAX_LENGTH,
  apiErrorCode,
  isBannerSnoozed,
  logoutRequestBody,
  parsePushClickMessage,
  parsePushConfig,
  parsePushDisabledUsers,
  parseStoredPushDevice,
  parseStoredTimestamp,
  PushTimeoutError,
  isDeviceOf,
  isNotificationId,
  jwtSubject,
  registrationFailure,
  withTimeout,
  pushDeviceBody,
  pushErrorMessage,
  pushOpenPath,
  pushToggleState,
  registeredDeviceId,
  shouldShowPushBanner,
  withPushDisabledUser,
  type PushUiState,
} from './model';

// HttpError react-admin в vitest не импортируется (см. utils/networkError.ts) — та же форма.
class FakeHttpError extends Error {
  constructor(
    message: string,
    public status: number,
    public body: unknown,
  ) {
    super(message);
  }
}

const ready: PushUiState = {
  available: true,
  permission: 'default',
  registered: false,
  disabledByUser: false,
  bannerSnoozed: false,
};

describe('parsePushConfig', () => {
  it('enabled с VAPID-ключом', () => {
    expect(parsePushConfig({ enabled: true, web_vapid_key: 'BKey' })).toEqual({
      enabled: true,
      webVapidKey: 'BKey',
    });
  });

  it('выключено бэком, без ключа, заглушка после разлогина или старый ответ — недоступно', () => {
    expect(parsePushConfig({ enabled: false, web_vapid_key: null }).enabled).toBe(false);
    expect(parsePushConfig({ enabled: true, web_vapid_key: null }).enabled).toBe(false);
    expect(parsePushConfig({ enabled: true, web_vapid_key: '' }).enabled).toBe(false);
    expect(parsePushConfig({ enabled: 'true', web_vapid_key: 'BKey' }).enabled).toBe(false);
    expect(parsePushConfig(null).enabled).toBe(false);
    expect(parsePushConfig([]).enabled).toBe(false);
  });
});

describe('pushDeviceBody', () => {
  it('app admin, platform web, user agent обрезан до 512', () => {
    const ua = 'x'.repeat(USER_AGENT_MAX_LENGTH + 10);
    expect(pushDeviceBody('tok', ua)).toEqual({
      token: 'tok',
      app: 'admin',
      platform: 'web',
      user_agent: 'x'.repeat(USER_AGENT_MAX_LENGTH),
    });
  });

  it('пустой user agent не отправляется', () => {
    expect(pushDeviceBody('tok', '  ')).toEqual({ token: 'tok', app: 'admin', platform: 'web' });
  });
});

describe('registeredDeviceId', () => {
  it('id из ответа POST /push/devices', () => {
    expect(registeredDeviceId({ id: 'dev-1', app: 'admin', platform: 'web' })).toBe('dev-1');
  });

  it('ответ без id — null', () => {
    expect(registeredDeviceId({})).toBeNull();
    expect(registeredDeviceId(null)).toBeNull();
    expect(registeredDeviceId({ id: 42 })).toBeNull();
  });
});

describe('logoutRequestBody', () => {
  it('push_token — токен зарегистрированного устройства', () => {
    expect(logoutRequestBody('refresh', { id: 'dev-1', token: 'tok', owner: 'u1' })).toEqual({
      refresh_token: 'refresh',
      push_token: 'tok',
    });
  });

  it('устройства нет — только refresh_token', () => {
    expect(logoutRequestBody('refresh', null)).toEqual({ refresh_token: 'refresh' });
  });
});

describe('разбор localStorage', () => {
  it('устройство: id, token и владелец обязательны, пометка отписки — только true', () => {
    expect(parseStoredPushDevice('{"id":"d","token":"t","owner":"u1"}')).toEqual({
      id: 'd',
      token: 't',
      owner: 'u1',
    });
    expect(parseStoredPushDevice('{"id":"d","token":"t","owner":"u1","unsubscribe":true}')).toEqual(
      { id: 'd', token: 't', owner: 'u1', unsubscribe: true },
    );
    expect(parseStoredPushDevice('{"id":"d","token":"t","owner":"u1","unsubscribe":1}')).toEqual({
      id: 'd',
      token: 't',
      owner: 'u1',
    });
    expect(parseStoredPushDevice('{"id":"d","token":"t"}')).toBeNull();
    expect(parseStoredPushDevice('{"id":"d"}')).toBeNull();
    expect(parseStoredPushDevice('{"id":"d","token":""}')).toBeNull();
    expect(parseStoredPushDevice('not json')).toBeNull();
    expect(parseStoredPushDevice(null)).toBeNull();
  });

  it('выключившие push пользователи: только true по непустому id', () => {
    expect(parsePushDisabledUsers('{"u1":true,"u2":false,"u3":1,"":true}')).toEqual({ u1: true });
    expect(parsePushDisabledUsers('[true]')).toEqual({});
    expect(parsePushDisabledUsers('not json')).toEqual({});
    expect(parsePushDisabledUsers(null)).toEqual({});
  });

  it('флаг одного пользователя не трогает других', () => {
    const users = withPushDisabledUser({ u1: true }, 'u2', true);
    expect(users).toEqual({ u1: true, u2: true });
    expect(withPushDisabledUser(users, 'u1', false)).toEqual({ u2: true });
    expect(withPushDisabledUser({ u1: true }, 'u1', true)).toEqual({ u1: true });
    expect(withPushDisabledUser({}, 'u1', false)).toEqual({});
  });

  it('отметка времени: положительное число', () => {
    expect(parseStoredTimestamp('1765200000000')).toBe(1765200000000);
    expect(parseStoredTimestamp('abc')).toBeNull();
    expect(parseStoredTimestamp('0')).toBeNull();
    expect(parseStoredTimestamp(null)).toBeNull();
  });
});

describe('ошибки', () => {
  it('apiErrorCode — error.code из тела HttpError', () => {
    const error = new FakeHttpError('Нет', 404, { code: 'PUSH_DEVICE_NOT_FOUND' });
    expect(apiErrorCode(error)).toBe('PUSH_DEVICE_NOT_FOUND');
    expect(apiErrorCode(new Error('x'))).toBeNull();
    expect(apiErrorCode(null)).toBeNull();
  });

  it('сеть — стандартный текст NETWORK_ERROR', () => {
    const args = networkHttpErrorArgs();
    const error = new FakeHttpError(args.message, args.status, args.body);
    expect(pushErrorMessage(error, 'fallback')).toBe(NETWORK_ERROR_MESSAGE);
  });

  it('ошибка API с кодом — текст бэка, без кода и ошибки Firebase — общий текст', () => {
    const api = new FakeHttpError('Слишком много запросов', 429, { code: 'RATE_LIMIT_EXCEEDED' });
    expect(pushErrorMessage(api, 'fallback')).toBe('Слишком много запросов');
    expect(pushErrorMessage(new FakeHttpError('Bad Gateway', 502, {}), 'fallback')).toBe(
      'fallback',
    );
    const firebase = Object.assign(new Error('Messaging: token-subscribe-failed'), {
      code: 'messaging/token-subscribe-failed',
    });
    expect(pushErrorMessage(firebase, 'fallback')).toBe('fallback');
  });
});

describe('нажатие на push', () => {
  it('маршрут открытия — /push/<id>, без id — «Уведомления»', () => {
    expect(pushOpenPath('n-1')).toBe('/push/n-1');
    expect(pushOpenPath('a/b')).toBe('/push/a%2Fb');
    expect(pushOpenPath(null)).toBe('/notifications');
  });

  it('сообщение SW: своё — id или null, чужое (Firebase SDK) — undefined', () => {
    expect(parsePushClickMessage({ type: PUSH_CLICK_MESSAGE, notification_id: 'n-1' })).toBe('n-1');
    expect(parsePushClickMessage({ type: PUSH_CLICK_MESSAGE, notification_id: '' })).toBeNull();
    expect(parsePushClickMessage({ type: PUSH_CLICK_MESSAGE })).toBeNull();
    expect(
      parsePushClickMessage({ isFirebaseMessaging: true, messageType: 'push-received' }),
    ).toBeUndefined();
    expect(parsePushClickMessage(null)).toBeUndefined();
    expect(parsePushClickMessage('smenka:push-click')).toBeUndefined();
  });
});

describe('плашка «Включите уведомления»', () => {
  const now = 1_765_200_000_000;

  it('доступно и разрешение не запрашивали — показывается', () => {
    expect(shouldShowPushBanner(ready)).toBe(true);
  });

  it('не поддерживается или выключено бэком — нет', () => {
    expect(shouldShowPushBanner({ ...ready, available: false })).toBe(false);
  });

  it('разрешение уже выдано или запрещено — нет', () => {
    expect(shouldShowPushBanner({ ...ready, permission: 'granted' })).toBe(false);
    expect(shouldShowPushBanner({ ...ready, permission: 'denied' })).toBe(false);
  });

  it('отложена «Не сейчас» — нет', () => {
    expect(shouldShowPushBanner({ ...ready, bannerSnoozed: true })).toBe(false);
  });

  it('«Не сейчас» действует 7 дней', () => {
    expect(isBannerSnoozed(null, now)).toBe(false);
    expect(isBannerSnoozed(now, now)).toBe(true);
    expect(isBannerSnoozed(now - BANNER_SNOOZE_MS + 1, now)).toBe(true);
    expect(isBannerSnoozed(now - BANNER_SNOOZE_MS, now)).toBe(false);
  });

  it('отметка «в будущем» (часы ушли назад) не прячет плашку', () => {
    expect(isBannerSnoozed(now + 60_000, now)).toBe(false);
  });
});

describe('переключатель «Push-уведомления в этом браузере»', () => {
  it('push недоступен — скрыт', () => {
    expect(pushToggleState({ ...ready, available: false, permission: 'granted' })).toBe('hidden');
  });

  it('запрещено в браузере — неактивен с подсказкой', () => {
    expect(pushToggleState({ ...ready, permission: 'denied', registered: true })).toBe('denied');
  });

  it('разрешение есть и устройство зарегистрировано — включён', () => {
    expect(pushToggleState({ ...ready, permission: 'granted', registered: true })).toBe('on');
  });

  it('разрешения нет, устройство не зарегистрировано или выключено пользователем — выключен', () => {
    expect(pushToggleState(ready)).toBe('off');
    expect(pushToggleState({ ...ready, permission: 'granted' })).toBe('off');
    expect(
      pushToggleState({ ...ready, permission: 'granted', registered: true, disabledByUser: true }),
    ).toBe('off');
  });
});

describe('сессия и устройство', () => {
  const jwt = (payload: unknown) =>
    `h.${btoa(JSON.stringify(payload)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}.s`;

  it('jwtSubject — sub из payload access-токена (base64url без выравнивания)', () => {
    expect(jwtSubject(jwt({ sub: '3f1c9a52-0b7e-4d3a-9c1e-5a6b7c8d9e0f', exp: 1 }))).toBe(
      '3f1c9a52-0b7e-4d3a-9c1e-5a6b7c8d9e0f',
    );
    expect(jwtSubject(jwt({ sub: 'u?>' }))).toBe('u?>');
    expect(jwtSubject(jwt({ exp: 1 }))).toBeNull();
    expect(jwtSubject('not-a-jwt')).toBeNull();
    expect(jwtSubject('h.%%%.s')).toBeNull();
    expect(jwtSubject(null)).toBeNull();
  });

  it('isDeviceOf — своё устройство без пометки отписки', () => {
    const device = { id: 'd', token: 't', owner: 'u1' };
    expect(isDeviceOf(device, 'u1')).toBe(true);
    expect(isDeviceOf(device, 'u2')).toBe(false);
    expect(isDeviceOf(device, null)).toBe(false);
    expect(isDeviceOf({ ...device, unsubscribe: true }, 'u1')).toBe(false);
    expect(isDeviceOf(null, 'u1')).toBe(false);
  });
});

describe('маршрут /push/:id', () => {
  it('принимает только UUID', () => {
    expect(isNotificationId('3f1c9a52-0b7e-4d3a-9c1e-5a6b7c8d9e0f')).toBe(true);
    expect(isNotificationId('3F1C9A52-0B7E-4D3A-9C1E-5A6B7C8D9E0F')).toBe(true);
    expect(isNotificationId('n-own')).toBe(false);
    expect(isNotificationId('../users/me')).toBe(false);
    expect(isNotificationId('')).toBe(false);
    expect(isNotificationId(undefined)).toBe(false);
  });
});

describe('таймаут и повтор регистрации', () => {
  it('withTimeout — результат, ошибка операции или PushTimeoutError', async () => {
    await expect(withTimeout(Promise.resolve(1), 50, 'op')).resolves.toBe(1);
    await expect(withTimeout(Promise.reject(new Error('boom')), 50, 'op')).rejects.toThrow('boom');
    await expect(withTimeout(new Promise(() => undefined), 10, 'getToken')).rejects.toBeInstanceOf(
      PushTimeoutError,
    );
  });

  it('сеть, 5xx и таймаут — повтор; 4xx — без повтора; ошибки FCM — только при возврате во вкладку', () => {
    const net = networkHttpErrorArgs();
    expect(registrationFailure(new FakeHttpError(net.message, net.status, net.body))).toBe('retry');
    expect(registrationFailure(new FakeHttpError('Bad Gateway', 502, {}))).toBe('retry');
    expect(registrationFailure(new PushTimeoutError('POST /push/devices'))).toBe('retry');
    expect(
      registrationFailure(new FakeHttpError('Ошибка', 422, { code: 'VALIDATION_ERROR' })),
    ).toBe('permanent');
    expect(registrationFailure(new FakeHttpError('Нет доступа', 403, { code: 'FORBIDDEN' }))).toBe(
      'permanent',
    );
    expect(
      registrationFailure(
        Object.assign(new Error('Messaging: token-subscribe-failed'), {
          code: 'messaging/token-subscribe-failed',
        }),
      ),
    ).toBe('other');
  });
});
