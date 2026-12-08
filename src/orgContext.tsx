import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import {
  type CurrentOrg,
  getCurrentOrg,
  setCurrentOrg as persist,
  subscribeCurrentOrgReset,
} from './config';
import { queryClient } from './queryClient';

interface OrgContextValue {
  org: CurrentOrg | null;
  selectOrg: (org: CurrentOrg | null) => void;
}

const OrgContext = createContext<OrgContextValue>({ org: null, selectOrg: () => {} });

// Хранит выбранную организацию org-кабинета в React-состоянии (синхронно с localStorage,
// откуда её читает dataProvider). Меню и OrgSwitcher перерисовываются при смене.
export const OrgProvider = ({ children }: { children: ReactNode }) => {
  const [org, setOrg] = useState<CurrentOrg | null>(() => getCurrentOrg());

  const selectOrg = useCallback((next: CurrentOrg | null) => {
    persist(next);
    // Права (canAccess) зависят от организации, а ключ кэша react-admin её не содержит.
    queryClient.removeQueries({ queryKey: ['auth', 'canAccess'] });
    setOrg(next);
  }, []);

  // Вход другого (или того же) пользователя в этой вкладке — выбор прошлой сессии не переносится.
  useEffect(
    () =>
      subscribeCurrentOrgReset(() => {
        queryClient.removeQueries({ queryKey: ['auth', 'canAccess'] });
        setOrg(null);
      }),
    [],
  );

  return <OrgContext.Provider value={{ org, selectOrg }}>{children}</OrgContext.Provider>;
};

// Хук рядом с провайдером — осознанно (единый модуль контекста); HMR-предупреждение глушим.
// eslint-disable-next-line react-refresh/only-export-components
export const useCurrentOrg = (): OrgContextValue => useContext(OrgContext);
