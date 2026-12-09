// Страница «Начисления»: панель действий и заголовок (penalties_list, правки по ходу задачи).
// Рендер в строку (без jsdom), права — подменённый хук. Сам заголовок react-admin рисует
// порталом в шапку, поэтому проверяется имя ресурса в словаре, из которого он берётся.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const access = vi.hoisted(() => ({ readOnly: false }));
vi.mock('../utils/useOrgAccess', () => ({
  useSectionReadOnly: () => access.readOnly,
  useOrgAccess: () => ({ can: () => true }),
}));

import { AdjustmentList } from './adjustments';
import { i18nProvider } from '../i18n';
import {
  buttonLabels,
  renderListPage,
  silenceServerLayoutEffectWarnings,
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
});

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
