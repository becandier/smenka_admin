// Страница «Штрафы» (penalties_list/admin.md, «Проверка»). Рендер в строку (без jsdom): данные
// списка и проверка входа подставлены в кэш react-query, права и тариф — подменённые хуки.
// Клики (диалоги) здесь не проверить — диалог назначения проверен через penaltySubmitData
// (penaltyForm.test.ts) и вручную в браузере.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient } from '@tanstack/react-query';
import { AdminContext, ResourceContextProvider, memoryStore, type DataProvider } from 'react-admin';

const access = vi.hoisted(() => ({ readOnly: false, hasFines: true }));
const fetchMock = vi.hoisted(() => vi.fn());

vi.mock('../utils/useOrgAccess', () => ({
  useSectionReadOnly: () => access.readOnly,
  useOrgAccess: () => ({ can: () => true }),
}));
vi.mock('../subscription/SubscriptionContext', () => ({
  useHasFeature: () => access.hasFines,
  useIsReadOnly: () => access.readOnly,
}));
vi.mock('../providers/tokenRefresh', () => ({ fetchWithAuthRetry: fetchMock }));
vi.mock('../config', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../config')>()),
  getCurrentOrgId: () => 'org-1',
}));

import { PenaltyList } from './penalties';
import { penaltySubmitData } from './penaltyForm';
import { i18nProvider } from '../i18n';
import { dataProvider } from '../providers/dataProvider';

const penalty = (raw: Record<string, unknown>) => ({
  id: 'p1',
  member_id: 'm1',
  user_id: 'u1',
  user_name: 'Иван Петров',
  display_name: null,
  template_id: null,
  reason: 'Опоздание',
  amount_minor: 50000,
  currency: 'RUB',
  shift_id: null,
  occurred_at: '2026-12-08T06:00:00Z',
  comment: null,
  created_by_user_id: 'a1',
  created_by_name: 'Анна Админ',
  created_at: '2026-12-08T06:00:00Z',
  updated_at: '2026-12-08T06:00:00Z',
  organization_timezone: 'Europe/Moscow',
  ...raw,
});

const ROWS = [
  penalty({ id: 'p1', shift_id: 's1', comment: 'Повторно' }),
  // Старый бэк: created_by_name не приходит → «—».
  {
    ...penalty({ id: 'p2', user_name: 'Пётр Сидоров', reason: 'Форма' }),
    created_by_name: undefined,
  },
  penalty({ id: 'p3', reason: 'Снятый', is_deleted: true }),
];

const render = (url = '/penalties', rows: unknown[] = ROWS) => {
  const queryClient = new QueryClient();
  queryClient.setQueryDefaults(['auth', 'checkAuth'], { initialData: true });
  queryClient.setQueryDefaults(['penalties', 'getList'], {
    initialData: { data: rows, total: rows.length },
  });
  const html = renderToStaticMarkup(
    <MemoryRouter initialEntries={[url]}>
      <AdminContext
        dataProvider={{} as DataProvider}
        queryClient={queryClient}
        i18nProvider={i18nProvider}
        store={memoryStore({ locale: 'ru' })}
      >
        <ResourceContextProvider value="penalties">
          <PenaltyList />
        </ResourceContextProvider>
      </AdminContext>
    </MemoryRouter>,
  );
  return { html, queryClient };
};

const text = (html: string): string =>
  html
    .replace(/<style[^>]*>.*?<\/style>/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
const headers = (html: string): string[] =>
  [...html.matchAll(/<th[^>]*>(.*?)<\/th>/g)].map((m) => text(m[1])).filter((t) => t !== '');
const bodyRows = (html: string): string[][] => {
  const body = html.slice(html.indexOf('<tbody'));
  return [...body.matchAll(/<tr[^>]*>(.*?)<\/tr>/g)].map((row) =>
    [...row[1].matchAll(/<td[^>]*>(.*?)<\/td>/g)].map((cell) => text(cell[1])),
  );
};
const count = (html: string, needle: string): number => html.split(needle).length - 1;

// Рендер в строку предупреждает о каждом useLayoutEffect (роутер, MUI) — шум, а не дефект;
// прочие ошибки консоли проходят как есть.
const consoleError = console.error.bind(console);
vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
  if (typeof args[0] === 'string' && args[0].includes('useLayoutEffect does nothing on the server'))
    return;
  consoleError(...args);
});

beforeEach(() => {
  access.readOnly = false;
  access.hasFines = true;
  fetchMock.mockReset();
});

describe('PenaltyList: столбцы', () => {
  it('столбцы как у начислений, имя назначившего, «—» без поля и без смены', () => {
    const { html } = render();
    expect(headers(html)).toEqual([
      'Сотрудник',
      'Сумма',
      'Причина',
      'Дата',
      'Смена',
      'Кто назначил',
      'Комментарий',
    ]);
    const [first, second] = bodyRows(html);
    expect(first.slice(0, 7)).toEqual([
      'Иван Петров',
      '500 ₽',
      'Опоздание',
      '08.12.2026',
      'Смена',
      'Анна Админ',
      'Повторно',
    ]);
    expect(html).toContain('href="/org-shifts/s1/show"');
    expect(second.slice(0, 7)).toEqual([
      'Пётр Сидоров',
      '500 ₽',
      'Форма',
      '08.12.2026',
      '—',
      '—',
      '—',
    ]);
  });

  it('удалённая строка погашена', () => {
    const { html } = render();
    expect(html).toContain('opacity:0.55');
    const { html: active } = render('/penalties', [ROWS[0]]);
    expect(active).not.toContain('opacity:0.55');
  });

  it('пустой список — «Штрафов пока нет»', () => {
    const { html } = render('/penalties', []);
    expect(text(html)).toContain('Штрафов пока нет');
  });
});

describe('PenaltyList: действия', () => {
  it('управление: назначить, исправить, удалить, восстановить, столбцы', () => {
    const html = text(render().html);
    expect(html).toContain('Назначить штраф');
    expect(html).toContain('Восстановить');
    expect(html).toContain('Столбцы');
    const raw = render().html;
    expect(count(raw, 'aria-label="Исправить"')).toBe(2);
    expect(count(raw, 'aria-label="Удалить штраф"')).toBe(2);
  });

  it('read-only: действий нет, «Столбцы» остаются', () => {
    access.readOnly = true;
    const { html } = render();
    expect(text(html)).not.toContain('Назначить штраф');
    expect(text(html)).not.toContain('Восстановить');
    expect(html).not.toContain('aria-label="Исправить"');
    expect(html).not.toContain('aria-label="Удалить штраф"');
    expect(text(html)).toContain('Столбцы');
  });

  it('без опции «Штрафы»: назначить, исправить и восстановить — под замком, удалить можно', () => {
    access.hasFines = false;
    const { html } = render();
    expect(html).toMatch(/<button[^>]*disabled[^>]*>(?:(?!<\/button>).)*Назначить штраф/);
    expect(html).toMatch(/<button[^>]*disabled[^>]*>(?:(?!<\/button>).)*Восстановить/);
    expect(html).toMatch(/<button[^>]*disabled[^>]*aria-label="Исправить"/);
    expect(html).toMatch(/<button(?![^>]*disabled)[^>]*aria-label="Удалить штраф"/);
  });
});

describe('PenaltyList: фильтры', () => {
  it('фильтры страницы уходят в GET .../penalties', async () => {
    const filter = {
      member_id: 'm1',
      date_from: '2026-12-01',
      date_to: '2026-12-09',
      include_deleted: true,
    };
    const url = `/penalties?${new URLSearchParams({
      filter: JSON.stringify(filter),
      displayedFilters: JSON.stringify({ date_from: true, date_to: true }),
    }).toString()}`;
    const { html, queryClient } = render(url);
    for (const name of ['member_id', 'date_from', 'date_to', 'include_deleted']) {
      expect(html).toContain(`name="${name}"`);
    }

    const [query] = queryClient.getQueryCache().findAll({ queryKey: ['penalties', 'getList'] });
    const params = query.queryKey[2] as Parameters<DataProvider['getList']>[1];
    expect(params.filter).toEqual({ ...filter, __organization_timezone: 'Europe/Moscow' });

    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ data: { items: [], total: 0 }, error: null })),
    );
    await dataProvider.getList('penalties', params);
    const [path] = fetchMock.mock.calls[0] as [string];
    const [base, search] = path.split('?');
    expect(base).toBe('/organizations/org-1/penalties');
    const sent = Object.fromEntries(new URLSearchParams(search));
    expect(sent).toEqual({
      limit: '10',
      offset: '0',
      member_id: 'm1',
      date_from: '2026-11-30T21:00:00.000Z',
      date_to: '2026-12-09T20:59:59.999Z',
      include_deleted: 'true',
    });
  });
});

describe('PenaltyList: назначение', () => {
  it('POST уходит с member_id выбранного в диалоге сотрудника', async () => {
    // Диалог со страницы: сотрудник не зафиксирован (memberId не передан) — берётся выбранный.
    const result = penaltySubmitData(
      {
        memberId: 'm2',
        templateId: null,
        reason: 'Опоздание',
        amount: '500',
        shiftId: null,
        occurredAt: '2026-12-08T09:00',
        comment: '',
      },
      null,
      'Europe/Moscow',
    );
    if (!('data' in result)) throw new Error('форма не прошла проверку');
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ data: penalty({ id: 'new', member_id: 'm2' }), error: null })),
    );
    await dataProvider.create('penalties', { data: result.data });
    const [path, init] = fetchMock.mock.calls[0] as [string, { method: string; body: string }];
    expect(path).toBe('/organizations/org-1/penalties');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toEqual({
      member_id: 'm2',
      template_id: null,
      reason: 'Опоздание',
      amount_minor: 50000,
      currency: 'RUB',
      shift_id: null,
      occurred_at: '2026-12-08T06:00:00.000Z',
      comment: null,
    });
  });
});
