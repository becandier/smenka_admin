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
}

export const penaltiesSummaryOf = (record: RaRecord | undefined): PenaltiesSummary | null => {
  const value: unknown = record?.penalties_summary;
  if (typeof value !== 'object' || value === null) return null;
  const { count, total_minor } = value as Record<string, unknown>;
  if (typeof count !== 'number' || typeof total_minor !== 'number') return null;
  return { count, total_minor };
};

// «—» без штрафов, «500 ₽» за один, «2 · 1 500 ₽» за несколько. Деньги — formatMoneyMinor,
// как на странице «Штрафы»; валюта на практике всегда RUB (мультивалютность вне scope бэка).
export const penaltiesSummaryLabel = (summary: PenaltiesSummary): string => {
  if (summary.count <= 0) return '—';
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
