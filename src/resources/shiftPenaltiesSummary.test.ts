// Сводка штрафов смены (shift_penalties_column/admin.md, «Проверка»): формат ячейки, ссылка
// на «Штрафы» с shift_id, правило видимости (null/без поля, тариф без «Штрафов»).
import { describe, expect, it } from 'vitest';
import {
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
