// Сводка штрафов смены (shift_penalties_column/admin.md, «Проверка»): формат ячейки, ссылка
// на «Штрафы» с shift_id, правило видимости (null/без поля, тариф без «Штрафов», раздел закрыт),
// обновление сводки смены после назначения штрафа.
import { describe, expect, it } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import {
  invalidateShiftPenalties,
  penaltiesSummaryLabel,
  penaltiesSummaryOf,
  shiftPenaltiesPath,
  showShiftPenalties,
} from './shiftPenaltiesSummary';

const rub = (count: number, total_minor: number) => ({ count, total_minor, currency: 'RUB' });
// toLocaleString('ru-RU') разделяет разряды неразрывным пробелом.
const plain = (text: string): string => text.replace(/\u00a0/g, ' ');

describe('penaltiesSummaryLabel', () => {
  it('один штраф — только сумма', () => {
    expect(plain(penaltiesSummaryLabel(rub(1, 50000)))).toBe('500 ₽');
  });

  it('несколько — количество и сумма', () => {
    expect(plain(penaltiesSummaryLabel(rub(2, 150000)))).toBe('2 · 1 500 ₽');
    expect(plain(penaltiesSummaryLabel(rub(3, 100050)))).toBe('3 · 1 000,50 ₽');
  });
});

describe('penaltiesSummaryOf', () => {
  it('сводка из ответа бэка', () => {
    expect(
      penaltiesSummaryOf({
        id: 's1',
        penalties_summary: { count: 2, total_minor: 150000, currency: 'RUB' },
      }),
    ).toEqual({ count: 2, total_minor: 150000, currency: 'RUB' });
  });

  it('null (нет права) и нет поля (старый бэк) — null', () => {
    expect(penaltiesSummaryOf({ id: 's1', penalties_summary: null })).toBeNull();
    expect(penaltiesSummaryOf({ id: 's1' })).toBeNull();
    expect(penaltiesSummaryOf(undefined)).toBeNull();
  });
});

describe('shiftPenaltiesPath', () => {
  it('«Штрафы» с фильтром react-admin по shift_id', () => {
    const path = shiftPenaltiesPath('s-1');
    const [pathname, search] = path.split('?');
    expect(pathname).toBe('/penalties');
    expect(JSON.parse(new URLSearchParams(search).get('filter') ?? '')).toEqual({
      shift_id: 's-1',
    });
  });
});

describe('showShiftPenalties', () => {
  const none = rub(0, 0);
  const some = rub(1, 50000);
  const allowed = { hasFines: true, canViewPenalties: true };

  it('с опцией «Штрафы» и доступом к разделу — показываем, даже если штрафов нет', () => {
    expect(showShiftPenalties([none, none], allowed)).toBe(true);
  });

  it('без опции — никогда, даже со штрафами до даунгрейда', () => {
    const noFines = { ...allowed, hasFines: false };
    expect(showShiftPenalties([none, none], noFines)).toBe(false);
    expect(showShiftPenalties([none, some], noFines)).toBe(false);
  });

  it('раздел «Штрафы» закрыт (super_admin без роли) — не показываем, хотя сводка пришла', () => {
    expect(showShiftPenalties([some], { ...allowed, canViewPenalties: false })).toBe(false);
  });

  it('сводки нет ни у одной смены (нет права или старый бэк) — не показываем', () => {
    expect(showShiftPenalties([null, null], allowed)).toBe(false);
    expect(showShiftPenalties([], allowed)).toBe(false);
  });
});

describe('invalidateShiftPenalties', () => {
  it('после назначения штрафа перезапрашивается getOne именно этой смены', async () => {
    const queryClient = new QueryClient();
    // Ключи — как у useGetOne react-admin: [resource, 'getOne', { id, meta }].
    const key = (id: string) => ['org-shifts', 'getOne', { id, meta: undefined }];
    queryClient.setQueryData(key('s1'), { id: 's1', penalties_summary: rub(0, 0) });
    queryClient.setQueryData(key('s2'), { id: 's2', penalties_summary: rub(0, 0) });

    await invalidateShiftPenalties(queryClient, 's1');

    expect(queryClient.getQueryState(key('s1'))?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(key('s2'))?.isInvalidated).toBe(false);
  });
});
