import { useCallback } from 'react';
import type { RaRecord } from 'react-admin';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useHasFeature } from '../subscription/SubscriptionContext';
import { formatMoneyMinor } from '../utils/format';
import { useOrgAccess } from '../utils/useOrgAccess';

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

// Показывать ли штрафы для набора смен (страница журнала или одна смена в детали): в тарифе
// есть «Штрафы», сводка пришла (есть право penalties:view, новый бэк) и раздел «Штрафы»
// открыт в кабинете — ссылка ведёт туда. Без опции — никогда, даже со штрафами, выписанными
// до даунгрейда (решение аналитика 2026-12-09: столбец не «прыгает» при листании, старые
// штрафы видны на странице «Штрафы»). Раздел закрыт super_admin без роли owner/admin
// (access.ts), хотя бэк отдаёт ему сводку.
export const showShiftPenalties = (
  summaries: readonly (PenaltiesSummary | null)[],
  { hasFines, canViewPenalties }: { hasFines: boolean; canViewPenalties: boolean },
): boolean => hasFines && canViewPenalties && summaries.some((s) => s !== null);

export const useShowShiftPenalties = (records: readonly RaRecord[]): boolean => {
  const hasFines = useHasFeature('fines');
  const { can } = useOrgAccess();
  return showShiftPenalties(records.map(penaltiesSummaryOf), {
    hasFines,
    canViewPenalties: can('penalties', 'view'),
  });
};

// Штраф назначен из детали смены: penalties_summary в её getOne устарел — перезапросить, иначе
// строка «Штрафы» показывает старое до перезагрузки. Ключ — как у useGetOne react-admin
// ([resource, 'getOne', { id, meta }]); частичное совпадение без meta.
export const invalidateShiftPenalties = (
  queryClient: QueryClient,
  shiftId: string,
): Promise<void> =>
  queryClient.invalidateQueries({ queryKey: ['org-shifts', 'getOne', { id: shiftId }] });

export const useInvalidateShiftPenalties = (): ((shiftId: string) => Promise<void>) => {
  const queryClient = useQueryClient();
  return useCallback(
    (shiftId: string) => invalidateShiftPenalties(queryClient, shiftId),
    [queryClient],
  );
};
