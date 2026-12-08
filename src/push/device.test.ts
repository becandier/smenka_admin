import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NETWORK_ERROR_CODE } from '../utils/networkError';
import {
  disablePushDevice,
  finishPushUnsubscribe,
  registerPushDevice,
  type PushDeviceStore,
} from './device';
import type { PushClient } from './firebase';
import { PushTimeoutError, type PushDevice } from './model';

class FakeHttpError extends Error {
  constructor(
    message: string,
    public status: number,
    public body: unknown,
  ) {
    super(message);
  }
}

const memoryStore = (
  initial: { device?: PushDevice | null; disabled?: boolean; orphan?: boolean } = {},
): PushDeviceStore & { state: { device: PushDevice | null; disabled: boolean } } => {
  const state = { device: initial.device ?? null, disabled: initial.disabled ?? false };
  let orphan = initial.orphan ?? false;
  return {
    state,
    getDevice: () => state.device,
    setDevice: (device) => {
      state.device = device;
    },
    clearDevice: () => {
      state.device = null;
    },
    hasOrphanUnsubscribe: () => orphan,
    setOrphanUnsubscribe: (pending) => {
      orphan = pending;
    },
    isDisabledByUser: () => state.disabled,
    setDisabledByUser: (disabled) => {
      state.disabled = disabled;
    },
  };
};

const fakeClient = (token = 'fcm-token') => ({
  getToken: vi.fn<PushClient['getToken']>().mockResolvedValue(token),
  deleteToken: vi.fn<PushClient['deleteToken']>().mockResolvedValue(undefined),
  onForegroundMessage: vi.fn<PushClient['onForegroundMessage']>().mockReturnValue(() => undefined),
});

const fakeApi = () => ({
  registerPushDevice: vi.fn().mockResolvedValue({ id: 'dev-1', app: 'admin', platform: 'web' }),
  deletePushDevice: vi.fn().mockResolvedValue(null),
});

// Сессия по токенам в хранилище: по умолчанию вошёл тот же u1, для кого операция.
const session = { userId: 'u1', sessionUserId: () => 'u1' as string | null };

const own: PushDevice = { id: 'dev-1', token: 'fcm-token', owner: 'u1' };

const registerArgs = (overrides: Partial<Parameters<typeof registerPushDevice>[0]> = {}) => ({
  client: fakeClient(),
  vapidKey: 'BKey',
  api: fakeApi(),
  store: memoryStore(),
  userAgent: '',
  explicit: false,
  ...session,
  ...overrides,
});

describe('registerPushDevice', () => {
  it('getToken с VAPID-ключом с бэка → POST /push/devices → устройство сохранено за пользователем', async () => {
    const client = fakeClient();
    const api = fakeApi();
    const store = memoryStore();
    const done = await registerPushDevice(
      registerArgs({ client, api, store, userAgent: 'Chrome' }),
    );
    expect(done).toBe(true);
    expect(client.getToken).toHaveBeenCalledWith('BKey');
    expect(api.registerPushDevice).toHaveBeenCalledWith({
      token: 'fcm-token',
      app: 'admin',
      platform: 'web',
      user_agent: 'Chrome',
    });
    expect(store.state.device).toEqual(own);
  });

  it('автоматическая регистрация не выполняется, если пользователь выключил push', async () => {
    const client = fakeClient();
    const api = fakeApi();
    const store = memoryStore({ disabled: true });
    const done = await registerPushDevice(registerArgs({ client, api, store }));
    expect(done).toBe(false);
    expect(client.getToken).not.toHaveBeenCalled();
    expect(api.registerPushDevice).not.toHaveBeenCalled();
    expect(store.state).toEqual({ device: null, disabled: true });
  });

  it('явное включение регистрирует и снимает флаг «выключено пользователем»', async () => {
    const store = memoryStore({ disabled: true });
    const done = await registerPushDevice(registerArgs({ store, explicit: true }));
    expect(done).toBe(true);
    expect(store.state).toEqual({ device: own, disabled: false });
  });

  it('ответ без id или ошибка API — устройство не сохраняется, флаг не снимается', async () => {
    const api = fakeApi();
    api.registerPushDevice.mockResolvedValueOnce({});
    const store = memoryStore({ disabled: true });
    const args = registerArgs({ api, store, explicit: true });
    await expect(registerPushDevice(args)).rejects.toThrow();
    api.registerPushDevice.mockRejectedValueOnce(
      new FakeHttpError('Нет связи', 0, { code: NETWORK_ERROR_CODE }),
    );
    await expect(registerPushDevice(args)).rejects.toThrow('Нет связи');
    expect(store.state).toEqual({ device: null, disabled: true });
  });

  it('вошёл другой пользователь или токенов нет — ничего не делает', async () => {
    for (const sessionUserId of [() => 'u2', () => null]) {
      const client = fakeClient();
      const api = fakeApi();
      const store = memoryStore();
      const done = await registerPushDevice(
        registerArgs({ client, api, store, explicit: true, sessionUserId }),
      );
      expect(done).toBe(false);
      expect(client.getToken).not.toHaveBeenCalled();
      expect(api.registerPushDevice).not.toHaveBeenCalled();
      expect(store.state.device).toBeNull();
    }
  });

  it('сессия сменилась, пока шёл getToken, — POST не отправляется', async () => {
    let current: string | null = 'u1';
    const client = fakeClient();
    client.getToken.mockImplementationOnce(() => {
      current = 'u2';
      return Promise.resolve('fcm-token');
    });
    const api = fakeApi();
    const store = memoryStore();
    const done = await registerPushDevice(
      registerArgs({ client, api, store, sessionUserId: () => current }),
    );
    expect(done).toBe(false);
    expect(api.registerPushDevice).not.toHaveBeenCalled();
    expect(store.state.device).toBeNull();
  });

  it('сессия сменилась, пока шёл POST, — запись не сохраняется', async () => {
    let current: string | null = 'u1';
    const api = fakeApi();
    api.registerPushDevice.mockImplementationOnce(() => {
      current = null;
      return Promise.resolve({ id: 'dev-1' });
    });
    const store = memoryStore();
    const done = await registerPushDevice(
      registerArgs({ api, store, sessionUserId: () => current }),
    );
    expect(done).toBe(false);
    expect(store.state.device).toBeNull();
  });

  it('запись ждёт отписки после выхода — сначала deleteToken, потом новая регистрация', async () => {
    const client = fakeClient();
    const order: string[] = [];
    client.deleteToken.mockImplementationOnce(() => {
      order.push('deleteToken');
      return Promise.resolve();
    });
    client.getToken.mockImplementationOnce(() => {
      order.push('getToken');
      return Promise.resolve('new-token');
    });
    const store = memoryStore({ device: { ...own, owner: 'u0', unsubscribe: true } });
    const done = await registerPushDevice(registerArgs({ client, store }));
    expect(done).toBe(true);
    expect(order).toEqual(['deleteToken', 'getToken']);
    expect(store.state.device).toEqual({ id: 'dev-1', token: 'new-token', owner: 'u1' });
  });

  it('отписка прошлого выхода снова не удалась — регистрации нет, пометка остаётся', async () => {
    const client = fakeClient();
    client.deleteToken.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const pending: PushDevice = { ...own, owner: 'u0', unsubscribe: true };
    const store = memoryStore({ device: pending });
    await expect(registerPushDevice(registerArgs({ client, store }))).rejects.toThrow();
    expect(client.getToken).not.toHaveBeenCalled();
    expect(store.state.device).toEqual(pending);
  });

  it('пометка «нужна отписка» без записи — сначала deleteToken, пометка снята, потом регистрация', async () => {
    const client = fakeClient();
    const order: string[] = [];
    client.deleteToken.mockImplementationOnce(() => {
      order.push('deleteToken');
      return Promise.resolve();
    });
    client.getToken.mockImplementationOnce(() => {
      order.push('getToken');
      return Promise.resolve('new-token');
    });
    const store = memoryStore({ orphan: true });
    expect(await registerPushDevice(registerArgs({ client, store }))).toBe(true);
    expect(order).toEqual(['deleteToken', 'getToken']);
    expect(store.hasOrphanUnsubscribe()).toBe(false);
  });

  it('пометка без записи, отписка снова не удалась — регистрации нет, пометка остаётся', async () => {
    const client = fakeClient();
    client.deleteToken.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const store = memoryStore({ orphan: true });
    await expect(registerPushDevice(registerArgs({ client, store }))).rejects.toThrow();
    expect(client.getToken).not.toHaveBeenCalled();
    expect(store.hasOrphanUnsubscribe()).toBe(true);
  });

  it('зависший getToken отпускает блокировку по таймауту', async () => {
    const client = fakeClient();
    client.getToken.mockReturnValueOnce(new Promise<string>(() => undefined));
    await expect(
      registerPushDevice(registerArgs({ client, getTokenTimeoutMs: 10 })),
    ).rejects.toBeInstanceOf(PushTimeoutError);
  });

  describe('лимиты по умолчанию', () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    const after = <T>(ms: number, value: T) =>
      new Promise<T>((resolve) => setTimeout(() => resolve(value), ms));

    it('первая подписка дольше 20 с (установка SW, скрипты gstatic) — не таймаут', async () => {
      const client = fakeClient();
      client.getToken.mockReturnValueOnce(after(45_000, 'slow-token'));
      const store = memoryStore();
      const done = registerPushDevice(registerArgs({ client, store }));
      await vi.advanceTimersByTimeAsync(45_000);
      await expect(done).resolves.toBe(true);
      expect(store.state.device).toEqual({ ...own, token: 'slow-token' });
    });

    it('getToken ждём 60 с, POST /push/devices — 20 с', async () => {
      const client = fakeClient();
      client.getToken.mockReturnValueOnce(new Promise<string>(() => undefined));
      const hungToken = registerPushDevice(registerArgs({ client }));
      const tokenResult = hungToken.then(
        () => 'resolved',
        (error: unknown) => error,
      );
      await vi.advanceTimersByTimeAsync(59_999);
      expect(await Promise.race([tokenResult, Promise.resolve('pending')])).toBe('pending');
      await vi.advanceTimersByTimeAsync(1);
      expect(await tokenResult).toBeInstanceOf(PushTimeoutError);

      const api = fakeApi();
      api.registerPushDevice.mockReturnValueOnce(new Promise(() => undefined));
      const hungPost = registerPushDevice(registerArgs({ api })).catch((error: unknown) => error);
      await vi.advanceTimersByTimeAsync(20_000);
      expect(await hungPost).toBeInstanceOf(PushTimeoutError);
    });
  });
});

describe('disablePushDevice', () => {
  const disableArgs = (store: PushDeviceStore, overrides = {}) => ({
    client: fakeClient(),
    api: fakeApi(),
    store,
    ...session,
    ...overrides,
  });

  it('DELETE /push/devices/{id} → флаг → устройство стёрто → deleteToken', async () => {
    const client = fakeClient();
    const api = fakeApi();
    const store = memoryStore({ device: own });
    expect(await disablePushDevice(disableArgs(store, { client, api }))).toBe(true);
    expect(api.deletePushDevice).toHaveBeenCalledWith('dev-1');
    expect(client.deleteToken).toHaveBeenCalled();
    expect(store.state).toEqual({ device: null, disabled: true });
  });

  it('устройство уже удалено на бэке (404 PUSH_DEVICE_NOT_FOUND) — выключение успешно', async () => {
    const api = fakeApi();
    api.deletePushDevice.mockRejectedValueOnce(
      new FakeHttpError('Не найдено', 404, { code: 'PUSH_DEVICE_NOT_FOUND' }),
    );
    const store = memoryStore({ device: own });
    await disablePushDevice(disableArgs(store, { api }));
    expect(store.state).toEqual({ device: null, disabled: true });
  });

  it('ошибка сети — исключение, состояние прежнее (переключатель остаётся включённым)', async () => {
    const client = fakeClient();
    const api = fakeApi();
    api.deletePushDevice.mockRejectedValueOnce(
      new FakeHttpError('Нет связи', 0, { code: NETWORK_ERROR_CODE }),
    );
    const store = memoryStore({ device: own });
    await expect(disablePushDevice(disableArgs(store, { client, api }))).rejects.toThrow(
      'Нет связи',
    );
    expect(client.deleteToken).not.toHaveBeenCalled();
    expect(store.state).toEqual({ device: own, disabled: false });
  });

  it('сбой deleteToken не мешает выключению: на бэке устройства уже нет', async () => {
    const client = fakeClient();
    client.deleteToken.mockRejectedValueOnce(new Error('messaging/token-unsubscribe-failed'));
    const store = memoryStore({ device: own });
    await disablePushDevice(disableArgs(store, { client }));
    expect(store.state).toEqual({ device: null, disabled: true });
    // Запись стёрта, браузер ещё подписан: отписка повторится (session.ts).
    expect(store.hasOrphanUnsubscribe()).toBe(true);
  });

  it('устройства нет (не регистрировалось) — только флаг и отписка', async () => {
    const client = fakeClient();
    const api = fakeApi();
    const store = memoryStore();
    await disablePushDevice(disableArgs(store, { client, api }));
    expect(api.deletePushDevice).not.toHaveBeenCalled();
    expect(client.deleteToken).toHaveBeenCalled();
    expect(store.state.disabled).toBe(true);
  });

  it('устройство другого пользователя — DELETE не шлём (бэк ответил бы 404), запись стираем', async () => {
    const api = fakeApi();
    const store = memoryStore({ device: { ...own, owner: 'u0' } });
    await disablePushDevice(disableArgs(store, { api }));
    expect(api.deletePushDevice).not.toHaveBeenCalled();
    expect(store.state).toEqual({ device: null, disabled: true });
  });

  it('вошёл другой пользователь или токенов нет — ничего не делает', async () => {
    const client = fakeClient();
    const api = fakeApi();
    const store = memoryStore({ device: own });
    const done = await disablePushDevice(
      disableArgs(store, { client, api, sessionUserId: () => 'u2' }),
    );
    expect(done).toBe(false);
    expect(api.deletePushDevice).not.toHaveBeenCalled();
    expect(client.deleteToken).not.toHaveBeenCalled();
    expect(store.state).toEqual({ device: own, disabled: false });
  });
});

describe('finishPushUnsubscribe (выход)', () => {
  const pending: PushDevice = { ...own, unsubscribe: true };

  it('deleteToken прошёл — запись с пометкой стёрта', async () => {
    const client = fakeClient();
    const store = memoryStore({ device: pending });
    await finishPushUnsubscribe({ client, record: store });
    expect(client.deleteToken).toHaveBeenCalled();
    expect(store.state.device).toBeNull();
  });

  it('deleteToken упал (сеть) — запись остаётся с владельцем и пометкой для повтора', async () => {
    const client = fakeClient();
    client.deleteToken.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const store = memoryStore({ device: pending });
    await expect(finishPushUnsubscribe({ client, record: store })).rejects.toThrow();
    expect(store.state.device).toEqual(pending);
  });

  it('зависший deleteToken — таймаут, запись остаётся', async () => {
    const client = fakeClient();
    client.deleteToken.mockReturnValueOnce(new Promise<void>(() => undefined));
    const store = memoryStore({ device: pending });
    await expect(
      finishPushUnsubscribe({ client, record: store, timeoutMs: 10 }),
    ).rejects.toBeInstanceOf(PushTimeoutError);
    expect(store.state.device).toEqual(pending);
  });

  it('SW push нет (client null) — отписывать нечего, запись стёрта', async () => {
    const store = memoryStore({ device: pending });
    await finishPushUnsubscribe({ client: null, record: store });
    expect(store.state.device).toBeNull();
  });

  it('запись без пометки — живая регистрация следующего входа: токен и запись не трогаются', async () => {
    const client = fakeClient();
    const store = memoryStore({ device: own });
    await finishPushUnsubscribe({ client, record: store });
    expect(client.deleteToken).not.toHaveBeenCalled();
    expect(store.state.device).toEqual(own);
  });

  it('записи нет — выход всё равно отписывает браузер', async () => {
    const client = fakeClient();
    await finishPushUnsubscribe({ client, record: memoryStore() });
    expect(client.deleteToken).toHaveBeenCalled();
  });

  it('записи нет и deleteToken упал — отдельная пометка «нужна отписка» для повтора', async () => {
    const client = fakeClient();
    client.deleteToken.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const store = memoryStore();
    await expect(finishPushUnsubscribe({ client, record: store })).rejects.toThrow();
    expect(store.hasOrphanUnsubscribe()).toBe(true);
    expect(store.state.device).toBeNull();
  });

  it('повтор по пометке без записи прошёл — пометка снята', async () => {
    const client = fakeClient();
    const store = memoryStore({ orphan: true });
    await finishPushUnsubscribe({ client, record: store });
    expect(client.deleteToken).toHaveBeenCalledOnce();
    expect(store.hasOrphanUnsubscribe()).toBe(false);
  });
});
