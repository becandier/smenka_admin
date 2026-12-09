// Страница «Начисления»: панель действий и заголовок (penalties_list, правки по ходу задачи).
// Рендер в строку (без jsdom), права — подменённый хук. Сам заголовок react-admin рисует
// порталом в шапку, поэтому проверяется имя ресурса в словаре, из которого он берётся.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const access = vi.hoisted(() => ({ readOnly: false }));
const fetchMock = vi.hoisted(() => vi.fn());
vi.mock('../utils/useOrgAccess', () => ({
  useSectionReadOnly: () => access.readOnly,
  useOrgAccess: () => ({ can: () => true }),
}));
vi.mock('../providers/tokenRefresh', () => ({ fetchWithAuthRetry: fetchMock }));
vi.mock('../config', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../config')>()),
  getCurrentOrgId: () => 'org-1',
}));

import type { DataProvider } from 'react-admin';
import { AdjustmentList } from './adjustments';
import { i18nProvider } from '../i18n';
import { dataProvider } from '../providers/dataProvider';
import {
  buttonLabels,
  htmlText,
  renderListPage,
  silenceServerLayoutEffectWarnings,
  tableRows,
} from '../testing/renderListPage';

const ROWS = [
  {
    id: 'a1',
    member_id: 'm1',
    user_id: 'u1',
    user_name: 'Иван Петров',
    display_name: null,
    shift_id: null,
    amount_minor: 100000,
    currency: 'RUB',
    reason: 'Премия',
    comment: null,
    occurred_at: '2026-12-08T06:00:00Z',
    created_by_user_id: 'a1',
    created_by_name: 'Анна Админ',
    created_at: '2026-12-08T06:00:00Z',
    organization_timezone: 'Europe/Moscow',
    category_id: null,
    category_name: null,
  },
];

silenceServerLayoutEffectWarnings();

beforeEach(() => {
  access.readOnly = false;
  fetchMock.mockReset();
});

const urlWithFilter = (filter: Record<string, unknown>) =>
  `/adjustments?${new URLSearchParams({ filter: JSON.stringify(filter) }).toString()}`;

// Параметры GET .../adjustments, которые уйдут при фильтре страницы: фильтр из URL → параметры
// getList (кэш react-query) → dataProvider → строка запроса.
const sentQuery = async (filter: Record<string, unknown>): Promise<Record<string, string>> => {
  const { queryClient } = renderListPage(
    'adjustments',
    <AdjustmentList />,
    ROWS,
    urlWithFilter(filter),
  );
  const [query] = queryClient.getQueryCache().findAll({ queryKey: ['adjustments', 'getList'] });
  fetchMock.mockResolvedValue(
    new Response(JSON.stringify({ data: { items: [], total: 0 }, error: null })),
  );
  await dataProvider.getList(
    'adjustments',
    query.queryKey[2] as Parameters<DataProvider['getList']>[1],
  );
  const [path] = fetchMock.mock.calls[0] as [string];
  return Object.fromEntries(new URLSearchParams(path.split('?')[1]));
};

describe('AdjustmentList', () => {
  it('панель: «Добавить фильтр», «Добавить начисление», «Столбцы» — порядок как у «Штрафов»', () => {
    const { html } = renderListPage('adjustments', <AdjustmentList />, ROWS);
    expect(buttonLabels(html).slice(0, 3)).toEqual([
      'Добавить фильтр',
      'Добавить начисление',
      'Столбцы',
    ]);
  });

  it('read-only: фильтры и «Столбцы» остаются', () => {
    access.readOnly = true;
    const { html } = renderListPage('adjustments', <AdjustmentList />, ROWS);
    expect(buttonLabels(html).slice(0, 2)).toEqual(['Добавить фильтр', 'Столбцы']);
  });

  it('фильтр «С даты» из URL показан и уходит в параметры списка', () => {
    const url = `/adjustments?${new URLSearchParams({
      filter: JSON.stringify({ date_from: '2026-12-01' }),
      displayedFilters: JSON.stringify({ date_from: true }),
    }).toString()}`;
    const { html, queryClient } = renderListPage('adjustments', <AdjustmentList />, ROWS, url);
    expect(html).toContain('name="date_from"');
    const [query] = queryClient.getQueryCache().findAll({ queryKey: ['adjustments', 'getList'] });
    expect((query.queryKey[2] as { filter: Record<string, unknown> }).filter).toMatchObject({
      date_from: '2026-12-01',
    });
  });
});

describe('AdjustmentList: фильтр «Тип» на сервере', () => {
  it.each([
    ['credit', 'credit'],
    ['debit', 'debit'],
  ])('«Тип» = %s → type=%s в запросе', async (type, sent) => {
    expect((await sentQuery({ type })).type).toBe(sent);
  });

  it('«Все» и без фильтра — параметр type не передаётся', async () => {
    expect(await sentQuery({ type: 'all' })).not.toHaveProperty('type');
    fetchMock.mockReset();
    expect(await sentQuery({})).not.toHaveProperty('type');
  });

  it('таблица — ответ сервера как есть, без фильтрации страницы на клиенте', () => {
    // Сервер вернул удержание при «Тип: Доплата» (старый бэк без параметра) — строка видна,
    // а не «Начислений пока нет» поверх «1–10 из N».
    const debit = { ...ROWS[0], id: 'a2', amount_minor: -5000, reason: 'Штраф кассы' };
    const { html } = renderListPage(
      'adjustments',
      <AdjustmentList />,
      [debit],
      urlWithFilter({ type: 'credit' }),
    );
    expect(tableRows(html).map((r) => r[2])).toEqual(['Штраф кассы']);
    expect(htmlText(html)).not.toContain('Начислений пока нет');
  });
});

describe('заголовки страниц финансов', () => {
  // Заголовок списка react-admin — resources.<name>.name во множественном числе.
  it.each([
    ['adjustments', 'Начисления'],
    ['adjustment-categories', 'Категории начислений'],
    ['penalties', 'Штрафы'],
    ['penalty-templates', 'Шаблоны штрафов'],
  ])('%s → «%s»', (resource, title) => {
    expect(i18nProvider.translate(`resources.${resource}.name`, { smart_count: 2 })).toBe(title);
  });
});
