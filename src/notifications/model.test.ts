import { describe, expect, it } from 'vitest';
import { formatRelativeTime, badgeCount } from './format';
import { organizationTime } from '../utils/time';
import {
  parseNotification,
  parseNotificationPage,
  parseUnreadCount,
  payloadFirstString,
} from './model';

describe('parseNotification', () => {
  it('разбирает элемент ленты и берёт организацию из payload', () => {
    const n = parseNotification({
      id: 'n1',
      type: 'checklist_overdue',
      title: 'Чек-лист не выполнен',
      body: 'Иван Петров не выполнил чек-лист «Открытие»',
      payload: { organization_id: 'org-1', checklist_instance_ids: ['i1'] },
      is_read: false,
      created_at: '2026-12-08T09:00:00Z',
    });
    expect(n).toMatchObject({
      id: 'n1',
      type: 'checklist_overdue',
      is_read: false,
      organization_id: 'org-1',
    });
    expect(n && payloadFirstString(n, 'checklist_instance_ids')).toBe('i1');
  });

  it('без id или type — null; пустые body/payload нормализуются', () => {
    expect(parseNotification({ type: 'x' })).toBeNull();
    expect(parseNotification({ id: 'x' })).toBeNull();
    expect(parseNotification(null)).toBeNull();
    expect(parseNotification({ id: 'x', type: 't', body: '', payload: null })).toMatchObject({
      body: null,
      payload: {},
      organization_id: null,
      is_read: false,
    });
  });
});

describe('parseNotificationPage / parseUnreadCount', () => {
  it('отбрасывает битые элементы и читает total', () => {
    const page = parseNotificationPage({
      items: [{ id: 'a', type: 't' }, { foo: 1 }],
      total: 42,
      limit: 20,
      offset: 0,
    });
    expect(page.items.map((n) => n.id)).toEqual(['a']);
    expect(page.total).toBe(42);
  });

  it('заглушка вместо ответа — пустая страница и ноль', () => {
    expect(parseNotificationPage({})).toEqual({ items: [], total: 0 });
    expect(parseNotificationPage(null)).toEqual({ items: [], total: 0 });
    expect(parseUnreadCount({})).toBe(0);
    expect(parseUnreadCount({ count: 7 })).toBe(7);
    expect(parseUnreadCount({ count: -1 })).toBe(0);
  });
});

describe('formatRelativeTime', () => {
  const now = new Date('2026-12-08T12:00:00Z');
  const utc = organizationTime('UTC');

  it.each([
    ['2026-12-08T11:59:30Z', 'только что'],
    ['2026-12-08T12:00:20Z', 'только что'],
    ['2026-12-08T11:55:00Z', '5 мин назад'],
    ['2026-12-08T09:00:00Z', '3 ч назад'],
    ['2026-12-06T11:00:00Z', '2 дн. назад'],
  ])('%s → %s', (value, expected) => {
    expect(formatRelativeTime(value, now, utc)).toBe(expected);
  });

  it('старше недели — дата; битое значение — прочерк', () => {
    expect(formatRelativeTime('2026-11-01T10:00:00Z', now, utc)).toBe('01.11.2026');
    expect(formatRelativeTime('', now, utc)).toBe('—');
    expect(formatRelativeTime('nope', now, utc)).toBe('—');
  });

  it('бейдж только для положительного числа', () => {
    expect(badgeCount(3)).toBe(3);
    expect(badgeCount(0)).toBe(0);
    expect(badgeCount(null)).toBe(0);
  });
});
