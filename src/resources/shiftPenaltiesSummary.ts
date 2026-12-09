import type { RaRecord } from 'react-admin';
import { useHasFeature } from '../subscription/SubscriptionContext';
import { formatMoneyMinor } from '../utils/format';

// Штрафы смены в «Журнале смен» и детали смены (shift_penalties_column/admin.md): сводка,
// подпись, ссылка и правило видимости. Компоненты — shiftPenalties.tsx.

// ShiftResponse.penalties_summary (shift_penalties_column/backend.md): живые штрафы с shift_id
// этой смены. null — у запрашивающего нет права penalties:view; поля нет вовсе — старый бэк
// во время выкатки. В обоих случаях штрафы не показываем.
export interface PenaltiesSummary {
  count: number;
  total_minor: number;
  currency: string;
}

// Как соседние сводки журнала (checklists_summary, overtime): форму поля задаёт контракт.
export const penaltiesSummaryOf = (record: RaRecord | undefined): PenaltiesSummary | null =>
  (record?.penalties_summary ?? null) as PenaltiesSummary | null;

// Сумма штрафов смены (count ≥ 1): «500 ₽» за один, «2 · 1 500 ₽» за несколько. Деньги —
// formatMoneyMinor, как на странице «Штрафы»; валюта на практике всегда RUB (мультивалютность
// вне scope бэка).
export const penaltiesSummaryLabel = (summary: PenaltiesSummary): string => {
  const amount = formatMoneyMinor(summary.total_minor);
  return summary.count > 1 ? `${summary.count} · ${amount}` : amount;
};

// Страница «Штрафы» под фильтром по смене — фильтр списка react-admin в URL.
export const shiftPenaltiesPath = (shiftId: string): string =>
  `/penalties?${new URLSearchParams({ filter: JSON.stringify({ shift_id: shiftId }) }).toString()}`;

// Показывать ли штрафы для набора смен (страница журнала или одна смена в детали): поле
// пришло хотя бы у одной смены, и либо в тарифе есть «Штрафы», либо штрафы реально есть —
// выписанные до даунгрейда остаются видны (BILLING.md §4), а пустым столбцом «Старт» не засоряем.
export const showShiftPenalties = (
  summaries: readonly (PenaltiesSummary | null)[],
  hasFines: boolean,
): boolean => {
  const present = summaries.filter((s): s is PenaltiesSummary => s !== null);
  return present.length > 0 && (hasFines || present.some((s) => s.count > 0));
};

export const useShowShiftPenalties = (records: readonly RaRecord[]): boolean => {
  const hasFines = useHasFeature('fines');
  return showShiftPenalties(records.map(penaltiesSummaryOf), hasFines);
};
