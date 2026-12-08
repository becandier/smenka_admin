// Выход и push (web_push, правила для обоих клиентов): push_token в POST /auth/logout, отписка
// браузера при любом выходе, отложенная отписка при сбое deleteToken, refresh после 401 и вход
// поверх живой сессии. Firebase и tokenRefresh (тянет react-admin) подменены; localStorage,
// fetch и service worker — заглушки.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const client = vi.hoisted(() => ({
  getToken: vi.fn(),
  deleteToken: vi.fn(),
  onForegroundMessage: vi.fn(),
}));

vi.mock('./tokenRefresh', () => ({ fetchWithAuthRetry: vi.fn() }));
// Блокировка push как Web Locks: задачи по очереди.
vi.mock('../push/firebase', () => {
  let queue: Promise<unknown> = Promise.resolve();
  return {
    loadPushClient: vi.fn(() => Promise.resolve(client)),
    withPushLock: <T>(task: () => Promise<T>): Promise<T> => {
      const run = queue.then(task, task);
      queue = run.catch(() => undefined);
      return run;
    },
  };
});

import { authProvider } from './authProvider';
import { subscribeCurrentOrgReset } from '../config';
import { registerPushDevice } from '../push/device';
import { loadPushClient, withPushLock } from '../push/firebase';
import { currentSessionUserId, pushDeviceStoreFor } from '../push/storage';

const DEVICE_KEY = 'smenka_admin_push_device';
const ORPHAN_KEY = 'smenka_admin_push_unsubscribe_pending';
const device = { id: 'dev-1', token: 'fcm-token', owner: 'u1' };

const memoryStorage = () => {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
    clear: () => data.clear(),
  };
};

let storage: ReturnType<typeof memoryStorage>;
let fetchMock: ReturnType<typeof vi.fn>;
let shown: { close: ReturnType<typeof vi.fn> }[];
let hasPushSw: boolean;

const requests = () =>
  fetchMock.mock.calls.map(([url, init]) => ({
    path: String(url).replace(/^.*\/api\/v1/, ''),
    body: JSON.parse((init as { body: string }).body) as unknown,
  }));

const respond = (status: number, data: unknown) =>
  Promise.resolve(
    new Response(
      JSON.stringify(status < 400 ? { data, error: null } : { data: null, error: data }),
      {
        status,
      },
    ),
  );

const storedDevice = (): unknown => {
  const raw = storage.getItem(DEVICE_KEY);
  return raw ? JSON.parse(raw) : null;
};

beforeEach(() => {
  storage = memoryStorage();
  vi.stubGlobal('localStorage', storage);
  fetchMock = vi.fn((url: string) =>
    url.endsWith('/auth/login')
      ? respond(200, { access_token: 'new-access', refresh_token: 'new-refresh' })
      : respond(200, { message: 'ok' }),
  );
  vi.stubGlobal('fetch', fetchMock);
  shown = [{ close: vi.fn() }, { close: vi.fn() }];
  hasPushSw = true;
  vi.stubGlobal('navigator', {
    serviceWorker: {
      getRegistration: vi.fn(() =>
        Promise.resolve(hasPushSw ? { getNotifications: () => Promise.resolve(shown) } : undefined),
      ),
    },
  });
  client.deleteToken.mockReset().mockResolvedValue(undefined);
  vi.mocked(loadPushClient).mockClear();
  storage.setItem('smenka_admin_access_token', 'access');
  storage.setItem('smenka_admin_refresh_token', 'refresh');
  storage.setItem(DEVICE_KEY, JSON.stringify(device));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('authProvider.logout и push', () => {
  it('push_token уходит в POST /auth/logout, браузер отписан, запись стёрта, уведомления закрыты', async () => {
    await authProvider.logout({});
    expect(requests()).toEqual([
      { path: '/auth/logout', body: { refresh_token: 'refresh', push_token: 'fcm-token' } },
    ]);
    expect(storage.getItem('smenka_admin_access_token')).toBeNull();
    expect(storage.getItem('smenka_admin_refresh_token')).toBeNull();
    await vi.waitFor(() => expect(storedDevice()).toBeNull());
    expect(client.deleteToken).toHaveBeenCalledOnce();
    for (const notification of shown) expect(notification.close).toHaveBeenCalled();
  });

  it('POST /auth/logout не прошёл — выход локально, отписка и стирание записи всё равно', async () => {
    fetchMock.mockImplementationOnce(() => Promise.reject(new TypeError('Failed to fetch')));
    await authProvider.logout({});
    expect(storage.getItem('smenka_admin_refresh_token')).toBeNull();
    await vi.waitFor(() => expect(storedDevice()).toBeNull());
    expect(client.deleteToken).toHaveBeenCalledOnce();
  });

  it('без refresh-токена — запроса нет, браузер всё равно отписан', async () => {
    storage.removeItem('smenka_admin_refresh_token');
    await authProvider.logout({});
    expect(fetchMock).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(storedDevice()).toBeNull());
    expect(client.deleteToken).toHaveBeenCalledOnce();
  });

  it('deleteToken упал (сеть) — запись остаётся с владельцем и пометкой «нужна отписка»', async () => {
    client.deleteToken.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await authProvider.logout({});
    await vi.waitFor(() => expect(client.deleteToken).toHaveBeenCalledOnce());
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(storedDevice()).toEqual({ ...device, unsubscribe: true });
  });

  it('выход во время регистрации, дошедшей до бэка, и сбой deleteToken — пометка без записи, повтор после входа', async () => {
    storage.removeItem(DEVICE_KEY);
    storage.setItem('smenka_admin_access_token', `h.${btoa(JSON.stringify({ sub: 'u1' }))}.s`);
    client.getToken.mockResolvedValue('fcm-new');
    let answerPost = (): void => undefined;
    const api = {
      registerPushDevice: () =>
        new Promise<unknown>((resolve) => {
          answerPost = () => resolve({ id: 'dev-2' });
        }),
      deletePushDevice: () => Promise.resolve(null),
    };
    const registering = withPushLock(() =>
      registerPushDevice({
        client,
        vapidKey: 'BKey',
        api,
        store: pushDeviceStoreFor('u1'),
        userAgent: '',
        explicit: false,
        userId: 'u1',
        sessionUserId: currentSessionUserId,
      }),
    );
    await vi.waitFor(() => expect(client.getToken).toHaveBeenCalled());
    client.deleteToken.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await authProvider.logout({});
    answerPost();
    // POST прошёл, но сессии уже нет — запись не сохранена; отписка выхода ждала блокировку.
    await expect(registering).resolves.toBe(false);
    await vi.waitFor(() => expect(storage.getItem(ORPHAN_KEY)).toBe('1'));
    expect(storedDevice()).toBeNull();

    await authProvider.login({ username: 'b@example.com', password: 'secret' });
    await vi.waitFor(() => expect(storage.getItem(ORPHAN_KEY)).toBeNull());
    expect(client.deleteToken).toHaveBeenCalledTimes(2);
  });

  it('push в браузере не включали (нет SW) — SDK не грузится', async () => {
    storage.removeItem(DEVICE_KEY);
    hasPushSw = false;
    await authProvider.logout({});
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(requests()).toEqual([{ path: '/auth/logout', body: { refresh_token: 'refresh' } }]);
    expect(loadPushClient).not.toHaveBeenCalled();
  });
});

// POST /auth/logout, ответ на который придёт по вызову release().
const hangLogout = (): (() => void) => {
  let release = (): void => undefined;
  fetchMock.mockImplementationOnce(
    () =>
      new Promise<Response>((resolve) => {
        release = () => void resolve(new Response('{"data":{},"error":null}', { status: 200 }));
      }),
  );
  return () => release();
};

describe('authProvider.logout: гонки', () => {
  it('POST /auth/logout висит, а пользователь вошёл заново — новые токены остаются', async () => {
    const release = hangLogout();
    const loggingOut = authProvider.logout({});
    expect(storage.getItem('smenka_admin_access_token')).toBeNull();
    expect(storage.getItem('smenka_admin_refresh_token')).toBeNull();
    await authProvider.login({ username: 'b@example.com', password: 'secret' });
    release();
    await loggingOut;
    expect(requests().map((r) => r.path)).toEqual(['/auth/logout', '/auth/login']);
    expect(storage.getItem('smenka_admin_access_token')).toBe('new-access');
    expect(storage.getItem('smenka_admin_refresh_token')).toBe('new-refresh');
  });

  it('несколько 401 подряд → несколько logout: один POST /auth/logout и одна отписка', async () => {
    const release = hangLogout();
    await Promise.all(
      [1, 2, 3].map(() => authProvider.checkError({ status: 401 }).catch(() => undefined)),
    );
    const logouts = [1, 2, 3].map(() => authProvider.logout({}));
    release();
    await Promise.all(logouts);
    expect(requests()).toEqual([
      { path: '/auth/logout', body: { refresh_token: 'refresh', push_token: 'fcm-token' } },
    ]);
    await vi.waitFor(() => expect(storedDevice()).toBeNull());
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(client.deleteToken).toHaveBeenCalledOnce();
  });
});

describe('authProvider: 401 и вход поверх живой сессии', () => {
  it('checkError на 401 стирает только access: logout ещё отправит refresh и push_token', async () => {
    await expect(authProvider.checkError({ status: 401 })).rejects.toThrow();
    expect(storage.getItem('smenka_admin_access_token')).toBeNull();
    expect(storage.getItem('smenka_admin_refresh_token')).toBe('refresh');
    await authProvider.logout({});
    expect(requests()).toEqual([
      { path: '/auth/logout', body: { refresh_token: 'refresh', push_token: 'fcm-token' } },
    ]);
  });

  it('вход поверх живой сессии сначала завершает её, как выход', async () => {
    await authProvider.login({ username: 'b@example.com', password: 'secret' });
    expect(requests()).toEqual([
      { path: '/auth/login', body: { login: 'b@example.com', password: 'secret' } },
      { path: '/auth/logout', body: { refresh_token: 'refresh', push_token: 'fcm-token' } },
    ]);
    expect(storage.getItem('smenka_admin_access_token')).toBe('new-access');
    expect(storage.getItem('smenka_admin_refresh_token')).toBe('new-refresh');
    await vi.waitFor(() => expect(storedDevice()).toBeNull());
    expect(client.deleteToken).toHaveBeenCalledOnce();
  });

  it('вход начинается без выбранной организации: хранилище и OrgProvider сброшены', async () => {
    storage.removeItem('smenka_admin_access_token');
    storage.removeItem('smenka_admin_refresh_token');
    storage.setItem('smenka_admin_current_org', JSON.stringify({ id: 'org-a', name: 'Org A' }));
    const reset = vi.fn();
    const unsubscribe = subscribeCurrentOrgReset(reset);
    await authProvider.login({ username: 'b@example.com', password: 'secret' });
    unsubscribe();
    expect(storage.getItem('smenka_admin_current_org')).toBeNull();
    expect(reset).toHaveBeenCalled();
  });

  it('обычный вход (сессии нет) — без выхода; отписка, не дописанная прошлым выходом, повторяется', async () => {
    storage.removeItem('smenka_admin_access_token');
    storage.removeItem('smenka_admin_refresh_token');
    storage.setItem(DEVICE_KEY, JSON.stringify({ ...device, unsubscribe: true }));
    await authProvider.login({ username: 'a@example.com', password: 'secret' });
    expect(requests().map((r) => r.path)).toEqual(['/auth/login']);
    await vi.waitFor(() => expect(storedDevice()).toBeNull());
    expect(client.deleteToken).toHaveBeenCalledOnce();
  });
});
