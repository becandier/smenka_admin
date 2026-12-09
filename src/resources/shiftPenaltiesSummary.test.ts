// Сводка штрафов смены (shift_penalties_column/admin.md, «Проверка»): формат ячейки, ссылка
// на «Штрафы» с shift_id, правило видимости (null/без поля, тариф без «Штрафов»).
import { describe, expect, it } from 'vitest';
import {
  penaltiesSummaryLabel,
  penaltiesSummaryOf,
  shiftPenaltiesPath,
  showShiftPenalties,
} from './shiftPenaltiesSummary';

// toLocaleString('ru-RU') разделяет разряды неразрывным пробелом.
const plain = (text: string): string => text.replace(/\u00a0/g, ' ');

describe('penaltiesSummaryLabel', () => {
  it('нет штрафов — «—»', () => {
    expect(penaltiesSummaryLabel({ count: 0, total_minor: 0 })).toBe('—');
  });

  it('один штраф — только сумма', () => {
    expect(plain(penaltiesSummaryLabel({ count: 1, total_minor: 50000 }))).toBe('500 ₽');
  });

  it('несколько — количество и сумма', () => {
    expect(plain(penaltiesSummaryLabel({ count: 2, total_minor: 150000 }))).toBe('2 · 1 500 ₽');
    expect(plain(penaltiesSummaryLabel({ count: 3, total_minor: 100050 }))).toBe('3 · 1 000,50 ₽');
  });
});

describe('penaltiesSummaryOf', () => {
  it('сводка из ответа бэка', () => {
    expect(
      penaltiesSummaryOf({
        id: 's1',
        penalties_summary: { count: 2, total_minor: 150000, currency: 'RUB' },
      }),
    ).toEqual({ count: 2, total_minor: 150000 });
  });

  it('null (нет права), нет поля (старый бэк), битое значение — null', () => {
    expect(penaltiesSummaryOf({ id: 's1', penalties_summary: null })).toBeNull();
    expect(penaltiesSummaryOf({ id: 's1' })).toBeNull();
    expect(penaltiesSummaryOf({ id: 's1', penalties_summary: { count: '2' } })).toBeNull();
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
  const none = { count: 0, total_minor: 0 };
  const some = { count: 1, total_minor: 50000 };

  it('с опцией «Штрафы» — показываем, даже если штрафов на странице нет', () => {
    expect(showShiftPenalties([none, none], true)).toBe(true);
  });

  it('без опции — только если на странице есть штрафы (выписаны до даунгрейда)', () => {
    expect(showShiftPenalties([none, none], false)).toBe(false);
    expect(showShiftPenalties([none, some], false)).toBe(true);
  });

  it('сводки нет ни у одной смены (нет права или старый бэк) — не показываем', () => {
    expect(showShiftPenalties([null, null], true)).toBe(false);
    expect(showShiftPenalties([], true)).toBe(false);
  });
});
