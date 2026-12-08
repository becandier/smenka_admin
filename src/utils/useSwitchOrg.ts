import { useCallback } from 'react';
import { useRedirect, useRefresh } from 'react-admin';
import { useNavigate } from 'react-router-dom';
import type { CurrentOrg } from '../config';
import { useCurrentOrg } from '../orgContext';

export interface SwitchOrgOptions {
  // Заменить текущую запись истории (переход с промежуточного маршрута, например /push/:id
  // открытия push-уведомления), а не добавить новую.
  replace?: boolean;
}

// Открыть кабинет организации (или закрыть — next = null) и перейти на path: выбор организации,
// переход и перечитывание данных под новую организацию. Единый путь для OrgSwitcher, кнопки
// «Открыть кабинет» в списке организаций и навигации по уведомлениям.
export const useSwitchOrg = (): ((
  next: CurrentOrg | null,
  path: string,
  options?: SwitchOrgOptions,
) => void) => {
  const { selectOrg } = useCurrentOrg();
  const redirect = useRedirect();
  const navigate = useNavigate();
  const refresh = useRefresh();
  return useCallback(
    (next: CurrentOrg | null, path: string, { replace = false }: SwitchOrgOptions = {}) => {
      selectOrg(next);
      if (replace) void navigate(path, { replace: true });
      else redirect(path);
      refresh();
    },
    [selectOrg, redirect, navigate, refresh],
  );
};
