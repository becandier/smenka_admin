import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { NotificationList } from './NotificationList';
import { parseNotification, type AppNotification } from './model';

const n = (raw: Record<string, unknown>): AppNotification => {
  const parsed = parseNotification({ id: 'n', type: 'checklist_overdue', title: 'T', ...raw });
  if (!parsed) throw new Error('bad fixture');
  return parsed;
};

// Рендер в строку (без jsdom): проверяем содержимое строк списка.
const render = (items: AppNotification[], labels: Record<string, string> = {}) =>
  renderToStaticMarkup(
    <NotificationList
      items={items}
      orgLabel={(item) => labels[item.id] ?? null}
      onOpen={() => undefined}
      now={new Date('2026-12-08T12:00:00Z')}
    />,
  );

describe('NotificationList', () => {
  it('title, body, относительное время и точка «непрочитано» только у непрочитанных', () => {
    const html = render([
      n({
        id: 'a',
        title: 'Чек-лист не выполнен',
        body: 'Иван Петров не выполнил чек-лист «Открытие»',
        is_read: false,
        created_at: '2026-12-08T11:55:00Z',
      }),
      n({ id: 'b', title: 'Прочитанное', is_read: true, created_at: '2026-12-08T09:00:00Z' }),
    ]);
    expect(html).toContain('Чек-лист не выполнен');
    expect(html).toContain('Иван Петров не выполнил чек-лист «Открытие»');
    expect(html).toContain('5 мин назад');
    expect(html).toContain('3 ч назад');
    expect(html.match(/aria-label="Не прочитано"/g)?.length).toBe(1);
  });

  it('метка чужой организации', () => {
    const html = render([n({ id: 'a' }), n({ id: 'b' })], { b: 'Пекарня' });
    expect(html.match(/Пекарня/g)?.length).toBe(1);
  });
});
