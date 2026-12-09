import { useCallback } from 'react';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';

// Подписка в общем контексте (SubscriptionProvider: баннер, замки фич, read-only) живёт в
// кэше react-query как useGetOne('organizations', { id }) — ключ ra-core
// ['organizations', 'getOne', { id: String(id), meta }]. После оплаты (продление, апгрейд
// Старт → Стандарт) этот кэш нужно сбросить, иначе замки штрафов остаются до перезагрузки
// страницы. Частичное совпадение ключа по { id } — сбрасывается только текущая организация.
export const invalidateOrgSubscription = (queryClient: QueryClient, orgId: string): Promise<void> =>
  queryClient.invalidateQueries({ queryKey: ['organizations', 'getOne', { id: orgId }] });

export const useInvalidateOrgSubscription = (): ((orgId: string) => Promise<void>) => {
  const queryClient = useQueryClient();
  return useCallback(
    (orgId: string) => invalidateOrgSubscription(queryClient, orgId),
    [queryClient],
  );
};
