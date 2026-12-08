import { useCallback } from 'react';
import { useRedirect, useRefresh } from 'react-admin';
import type { CurrentOrg } from '../config';
import { useCurrentOrg } from '../orgContext';

// Открыть кабинет организации (или закрыть — next = null) и перейти на path: выбор организации,
// переход и перечитывание данных под новую организацию. Единый путь для OrgSwitcher, кнопки
// «Открыть кабинет» в списке организаций и навигации по уведомлениям.
export const useSwitchOrg = (): ((next: CurrentOrg | null, path: string) => void) => {
  const { selectOrg } = useCurrentOrg();
  const redirect = useRedirect();
  const refresh = useRefresh();
  return useCallback(
    (next: CurrentOrg | null, path: string) => {
      selectOrg(next);
      redirect(path);
      refresh();
    },
    [selectOrg, redirect, refresh],
  );
};
