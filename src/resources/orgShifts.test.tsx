// «Журнал смен»: столбец «Штрафы» и строка «Штрафы» детали смены (shift_penalties_column/
// admin.md, «Проверка»). Рендер в строку (без jsdom): данные списка — в кэше react-query, права
// и тариф — подменённые хуки. Меню «Столбцы» (поповер) здесь не открыть: доступность столбца
// видна по заголовку таблицы — меню строится из тех же столбцов (useTableColumns.menuColumns).
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { RecordContextProvider } from 'react-admin';

const access = vi.hoisted(() => ({ hasFines: true }));

vi.mock('../utils/useOrgAccess', () => ({
  useSectionReadOnly: () => false,
  useOrgAccess: () => ({ can: () => true, isSuper: false, isOrgManager: true }),
}));
vi.mock('../subscription/SubscriptionContext', () => ({
  useHasFeature: () => access.hasFines,
  useIsReadOnly: () => false,
}));

import { OrgShiftList } from './orgShifts';
import { ShiftPenaltiesRow } from './shiftPenalties';
import { LOCAL_STORAGE_KEY, TableLayoutStore } from '../tableColumns/store';
import { TableLayoutStoreContext } from '../tableColumns/context';
import {
  htmlText as text,
  renderListPage,
  silenceServerLayoutEffectWarnings,
  tableHeaders as headers,
  tableRows as bodyRows,
} from '../testing/renderListPage';

const shift = (raw: Record<string, unknown>) => ({
  id: 's1',
  user_id: 'u1',
  user_name: 'Иван Петров',
  display_name: null,
  user_email: 'ivan@example.com',
  role: 'employee',
  custom_role_name: null,
  status: 'finished',
  started_at: '2026-12-08T06:00:00Z',
  finished_at: '2026-12-08T14:00:00Z',
  worked_seconds: 28800,
  work_location: null,
  checklists_summary: null,
  schedule_name: null,
  late_seconds: null,
  overtime: null,
  organization_timezone: 'Europe/Moscow',
  is_deleted: false,
  penalties_summary: { count: 0, total_minor: 0, currency: 'RUB' },
  ...raw,
});

const summary = (count: number, total_minor: number) => ({ count, total_minor, currency: 'RUB' });

const ROWS = [
  shift({ id: 's1' }),
  shift({ id: 's2', penalties_summary: summary(1, 50000) }),
  shift({ id: 's3', penalties_summary: summary(2, 150000) }),
];

const STANDARD_HEADERS = [
  'Сотрудник',
  'Email',
  'Роль',
  'Кастомная роль',
  'Статус',
  'Пометки',
  'Гео',
  'Начало',
  'Конец',
  'Отработано',
  'Точка',
  'Чек-листы',
  'График',
  'Опоздание',
  'Переработка',
];

const render = (rows: unknown[] = ROWS) =>
  renderListPage('org-shifts', <OrgShiftList />, rows).html;

const penaltiesCells = (html: string): string[] => {
  const index = headers(html).indexOf('Штрафы');
  return bodyRows(html).map((row) => row[index]);
};

silenceServerLayoutEffectWarnings();

beforeEach(() => {
  access.hasFines = true;
});

describe('Журнал смен: столбец «Штрафы»', () => {
  it('по умолчанию включён — последним из столбцов данных', () => {
    expect(headers(render())).toEqual([...STANDARD_HEADERS, 'Штрафы']);
  });

  it('ячейки: «—», сумма, количество и сумма', () => {
    expect(penaltiesCells(render())).toEqual(['—', '500 ₽', '2 · 1 500 ₽']);
  });

  it('сумма — ссылка на «Штрафы» с фильтром по смене', () => {
    const html = render();
    const filter = encodeURIComponent(JSON.stringify({ shift_id: 's3' }));
    expect(html).toContain(`href="/penalties?filter=${filter}"`);
    // «—» без штрафов — не ссылка.
    expect(html).not.toContain(encodeURIComponent(JSON.stringify({ shift_id: 's1' })));
  });

  it('penalties_summary: null (нет права на штрафы) — столбца нет', () => {
    const html = render(ROWS.map((row) => ({ ...row, penalties_summary: null })));
    expect(headers(html)).toEqual(STANDARD_HEADERS);
  });

  it('старый бэк без поля — столбца нет', () => {
    const html = render(ROWS.map((row) => ({ ...row, penalties_summary: undefined })));
    expect(headers(html)).toEqual(STANDARD_HEADERS);
  });

  it('без опции «Штрафы» и без штрафов на странице — столбца нет', () => {
    access.hasFines = false;
    expect(headers(render([shift({ id: 's1' }), shift({ id: 's2' })]))).toEqual(STANDARD_HEADERS);
  });

  it('без опции «Штрафы», но со штрафами до даунгрейда — столбец есть', () => {
    access.hasFines = false;
    const html = render();
    expect(headers(html)).toContain('Штрафы');
    expect(penaltiesCells(html)).toEqual(['—', '500 ₽', '2 · 1 500 ₽']);
  });

  it('набор столбцов, сохранённый до появления «Штрафов», не ломается', () => {
    // Пользователь раньше переставил «Статус» вторым и скрыл Email.
    const saved = {
      v: 1,
      order: [
        'employee',
        'status',
        'email',
        'role',
        'custom_role',
        'marks',
        'geo',
        'started_at',
        'finished_at',
        'worked',
        'work_location',
        'checklists',
        'schedule',
        'late',
        'overtime',
      ],
      hidden: ['email'],
    };
    const storage = {
      getItem: (key: string) =>
        key === LOCAL_STORAGE_KEY
          ? JSON.stringify({ userId: 'u1', layouts: { 'org-shifts': saved } })
          : null,
      setItem: () => undefined,
    };
    const store = new TableLayoutStore({
      api: {
        load: () => new Promise(() => undefined),
        save: () => new Promise(() => undefined),
        remove: () => new Promise(() => undefined),
      },
      storage,
      onSaveError: () => undefined,
    });
    store.setUser('u1');

    const { html } = renderListPage(
      'org-shifts',
      <TableLayoutStoreContext.Provider value={store}>
        <OrgShiftList />
      </TableLayoutStoreContext.Provider>,
      ROWS,
    );
    expect(headers(html)).toEqual([
      'Сотрудник',
      'Статус',
      'Роль',
      'Кастомная роль',
      'Пометки',
      'Гео',
      'Начало',
      'Конец',
      'Отработано',
      'Точка',
      'Чек-листы',
      'График',
      'Опоздание',
      'Переработка',
      'Штрафы',
    ]);
    store.dispose();
  });
});

describe('Деталь смены: строка «Штрафы»', () => {
  const rowHtml = (record: Record<string, unknown>) =>
    renderToStaticMarkup(
      <MemoryRouter>
        <RecordContextProvider value={record}>
          <ShiftPenaltiesRow />
        </RecordContextProvider>
      </MemoryRouter>,
    );
  const renderRow = (record: Record<string, unknown>) => text(rowHtml(record));

  it('сумма со ссылкой на отфильтрованные «Штрафы»', () => {
    const record = shift({ id: 's3', penalties_summary: summary(2, 150000) });
    expect(renderRow(record)).toBe('Штрафы 2 · 1 500 ₽');
    const filter = encodeURIComponent(JSON.stringify({ shift_id: 's3' }));
    expect(rowHtml(record)).toContain(`href="/penalties?filter=${filter}"`);
  });

  it('без штрафов — «—»', () => {
    expect(renderRow(shift({ id: 's1' }))).toBe('Штрафы —');
  });

  it('null или нет поля — строки нет', () => {
    expect(renderRow(shift({ penalties_summary: null }))).toBe('');
    expect(renderRow(shift({ penalties_summary: undefined }))).toBe('');
  });

  it('без опции «Штрафы»: строка только при штрафах', () => {
    access.hasFines = false;
    expect(renderRow(shift({ id: 's1' }))).toBe('');
    expect(renderRow(shift({ id: 's2', penalties_summary: summary(1, 50000) }))).toBe(
      'Штрафы 500 ₽',
    );
  });
});
