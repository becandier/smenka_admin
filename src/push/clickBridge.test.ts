import { afterEach, describe, expect, it, vi } from 'vitest';
import { listenPushClicks } from './clickBridge';
import { PUSH_CLICK_MESSAGE } from './model';

const setup = () => {
  const serviceWorker = Object.assign(new EventTarget(), { startMessages: vi.fn() });
  const location = { hash: '#/members' };
  vi.stubGlobal('navigator', { serviceWorker });
  vi.stubGlobal('window', { location });
  listenPushClicks();
  const post = (data: unknown) =>
    serviceWorker.dispatchEvent(new MessageEvent('message', { data }));
  return { serviceWorker, location, post };
};

describe('listenPushClicks (нажатие на push при открытой вкладке)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('сообщения SW включены сразу: вкладкой с узким scope SW не управляет', () => {
    const { serviceWorker } = setup();
    expect(serviceWorker.startMessages).toHaveBeenCalledOnce();
  });

  it('сообщение о нажатии — переход на маршрут /push/:id', () => {
    const { location, post } = setup();
    post({ type: PUSH_CLICK_MESSAGE, notification_id: 'a/b' });
    expect(location.hash).toBe('/push/a%2Fb');
  });

  it('нажатие без id — лента', () => {
    const { location, post } = setup();
    post({ type: PUSH_CLICK_MESSAGE });
    expect(location.hash).toBe('/notifications');
  });

  it('чужие сообщения (служебные Firebase SDK) не трогают адрес', () => {
    const { location, post } = setup();
    post({ isFirebaseMessaging: true, messageType: 'push-received' });
    post(null);
    expect(location.hash).toBe('#/members');
  });

  it('браузер без service worker — слушатель не ставится', () => {
    vi.stubGlobal('navigator', {});
    expect(() => listenPushClicks()).not.toThrow();
  });
});
