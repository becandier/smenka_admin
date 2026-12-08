import { describe, expect, it, vi } from 'vitest';
import { NETWORK_ERROR_CODE } from '../utils/networkError';
import { disablePushDevice, registerPushDevice, type PushDeviceStore } from './device';
import type { PushClient } from './firebase';
import type { PushDevice } from './model';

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
  initial: { device?: PushDevice | null; disabled?: boolean } = {},
): PushDeviceStore & { state: { device: PushDevice | null; disabled: boolean } } => {
  const state = { device: initial.device ?? null, disabled: initial.disabled ?? false };
  return {
    state,
    getDevice: () => state.device,
    setDevice: (device) => {
      state.device = device;
    },
    clearDevice: () => {
      state.device = null;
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

describe('registerPushDevice', () => {
  it('getToken с VAPID-ключом с бэка → POST /push/devices → устройство сохранено', async () => {
    const client = fakeClient();
    const api = fakeApi();
    const store = memoryStore();
    const done = await registerPushDevice({
      client,
      vapidKey: 'BKey',
      api,
      store,
      userAgent: 'Chrome',
      explicit: false,
    });
    expect(done).toBe(true);
    expect(client.getToken).toHaveBeenCalledWith('BKey');
    expect(api.registerPushDevice).toHaveBeenCalledWith({
      token: 'fcm-token',
      app: 'admin',
      platform: 'web',
      user_agent: 'Chrome',
    });
    expect(store.state.device).toEqual({ id: 'dev-1', token: 'fcm-token' });
  });

  it('автоматическая регистрация не выполняется, если пользователь выключил push', async () => {
    const client = fakeClient();
    const api = fakeApi();
    const store = memoryStore({ disabled: true });
    const done = await registerPushDevice({
      client,
      vapidKey: 'BKey',
      api,
      store,
      userAgent: '',
      explicit: false,
    });
    expect(done).toBe(false);
    expect(client.getToken).not.toHaveBeenCalled();
    expect(api.registerPushDevice).not.toHaveBeenCalled();
    expect(store.state).toEqual({ device: null, disabled: true });
  });

  it('явное включение регистрирует и снимает флаг «выключено пользователем»', async () => {
    const store = memoryStore({ disabled: true });
    const done = await registerPushDevice({
      client: fakeClient(),
      vapidKey: 'BKey',
      api: fakeApi(),
      store,
      userAgent: '',
      explicit: true,
    });
    expect(done).toBe(true);
    expect(store.state).toEqual({ device: { id: 'dev-1', token: 'fcm-token' }, disabled: false });
  });

  it('ответ без id или ошибка API — устройство не сохраняется, флаг не снимается', async () => {
    const api = fakeApi();
    api.registerPushDevice.mockResolvedValueOnce({});
    const store = memoryStore({ disabled: true });
    const args = {
      client: fakeClient(),
      vapidKey: 'BKey',
      api,
      store,
      userAgent: '',
      explicit: true,
    };
    await expect(registerPushDevice(args)).rejects.toThrow();
    api.registerPushDevice.mockRejectedValueOnce(
      new FakeHttpError('Нет связи', 0, { code: NETWORK_ERROR_CODE }),
    );
    await expect(registerPushDevice(args)).rejects.toThrow('Нет связи');
    expect(store.state).toEqual({ device: null, disabled: true });
  });
});

describe('disablePushDevice', () => {
  const device = { id: 'dev-1', token: 'fcm-token' };

  it('DELETE /push/devices/{id} → флаг → устройство стёрто → deleteToken', async () => {
    const client = fakeClient();
    const api = fakeApi();
    const store = memoryStore({ device });
    await disablePushDevice({ client, api, store });
    expect(api.deletePushDevice).toHaveBeenCalledWith('dev-1');
    expect(client.deleteToken).toHaveBeenCalled();
    expect(store.state).toEqual({ device: null, disabled: true });
  });

  it('устройство уже удалено на бэке (404 PUSH_DEVICE_NOT_FOUND) — выключение успешно', async () => {
    const api = fakeApi();
    api.deletePushDevice.mockRejectedValueOnce(
      new FakeHttpError('Не найдено', 404, { code: 'PUSH_DEVICE_NOT_FOUND' }),
    );
    const store = memoryStore({ device });
    await disablePushDevice({ client: fakeClient(), api, store });
    expect(store.state).toEqual({ device: null, disabled: true });
  });

  it('ошибка сети — исключение, состояние прежнее (переключатель остаётся включённым)', async () => {
    const client = fakeClient();
    const api = fakeApi();
    api.deletePushDevice.mockRejectedValueOnce(
      new FakeHttpError('Нет связи', 0, { code: NETWORK_ERROR_CODE }),
    );
    const store = memoryStore({ device });
    await expect(disablePushDevice({ client, api, store })).rejects.toThrow('Нет связи');
    expect(client.deleteToken).not.toHaveBeenCalled();
    expect(store.state).toEqual({ device, disabled: false });
  });

  it('сбой deleteToken не мешает выключению: на бэке устройства уже нет', async () => {
    const client = fakeClient();
    client.deleteToken.mockRejectedValueOnce(new Error('messaging/token-unsubscribe-failed'));
    const store = memoryStore({ device });
    await disablePushDevice({ client, api: fakeApi(), store });
    expect(store.state).toEqual({ device: null, disabled: true });
  });

  it('устройства нет (не регистрировалось) — только флаг и отписка', async () => {
    const client = fakeClient();
    const api = fakeApi();
    const store = memoryStore();
    await disablePushDevice({ client, api, store });
    expect(api.deletePushDevice).not.toHaveBeenCalled();
    expect(client.deleteToken).toHaveBeenCalled();
    expect(store.state.disabled).toBe(true);
  });
});
