import { describe, expect, it, vi } from 'vitest';
import type { NotificationTarget } from '../notifications/navigation';
import { openPushNotification, type PushOpenDeps } from './open';

class FakeHttpError extends Error {
  constructor(
    message: string,
    public status: number,
    public body: unknown,
  ) {
    super(message);
  }
}

const ID = '3f1c9a52-0b7e-4d3a-9c1e-5a6b7c8d9e0f';
const raw = {
  id: ID,
  type: 'checklist_overdue',
  title: 'Чек-лист просрочен',
  body: 'Иван не выполнил чек-лист',
  payload: { shift_id: 's-1', checklist_instance_ids: ['i-1'] },
  organization_id: 'org-b',
  is_read: false,
  created_at: '2026-12-09T10:00:00Z',
};

const deps = (target: NotificationTarget = { kind: 'navigate', path: '/x', switchTo: null }) => ({
  getNotification: vi.fn<PushOpenDeps['getNotification']>().mockResolvedValue(raw),
  openNotification: vi.fn<PushOpenDeps['openNotification']>().mockResolvedValue(target),
  openFeed: vi.fn<PushOpenDeps['openFeed']>(),
  notifyError: vi.fn<PushOpenDeps['notifyError']>(),
});

describe('openPushNotification (маршрут /push/:id)', () => {
  it('успех — открытие как из ленты (useOpenNotification: прочитано и переход) с заменой /push/:id', async () => {
    const d = deps();
    await openPushNotification(ID, d);
    expect(d.getNotification).toHaveBeenCalledWith(ID);
    expect(d.openNotification).toHaveBeenCalledWith(
      expect.objectContaining({ id: ID, type: 'checklist_overdue', is_read: false }),
      { replace: true },
    );
    expect(d.openFeed).not.toHaveBeenCalled();
  });

  it('404 NOTIFICATION_NOT_FOUND (уведомление прошлого аккаунта) — молча в ленту', async () => {
    const d = deps();
    d.getNotification.mockRejectedValueOnce(
      new FakeHttpError('Не найдено', 404, { code: 'NOTIFICATION_NOT_FOUND' }),
    );
    await openPushNotification(ID, d);
    expect(d.openFeed).toHaveBeenCalledOnce();
    expect(d.notifyError).not.toHaveBeenCalled();
    expect(d.openNotification).not.toHaveBeenCalled();
  });

  it('другая ошибка — сообщение и лента', async () => {
    const d = deps();
    d.getNotification.mockRejectedValueOnce(
      new FakeHttpError('Сервис недоступен', 503, { code: 'SERVICE_UNAVAILABLE' }),
    );
    await openPushNotification(ID, d);
    expect(d.notifyError).toHaveBeenCalledWith('Сервис недоступен');
    expect(d.openFeed).toHaveBeenCalledOnce();
  });

  it('уведомление без экрана в админке — лента', async () => {
    const d = deps({ kind: 'none' });
    await openPushNotification(ID, d);
    expect(d.openNotification).toHaveBeenCalled();
    expect(d.openFeed).toHaveBeenCalledOnce();
  });

  it('ответ не разбирается — лента', async () => {
    const d = deps();
    d.getNotification.mockResolvedValueOnce({});
    await openPushNotification(ID, d);
    expect(d.openNotification).not.toHaveBeenCalled();
    expect(d.openFeed).toHaveBeenCalledOnce();
  });

  it('в адресе не UUID — лента без запроса', async () => {
    for (const id of ['n-own', '..%2Fusers%2Fme', undefined]) {
      const d = deps();
      await openPushNotification(id, d);
      expect(d.getNotification).not.toHaveBeenCalled();
      expect(d.openFeed).toHaveBeenCalledOnce();
    }
  });
});
