// Хуки ленты уведомлений (checklist_notifications/admin.md, §2). Запросы — через
// useDataProvider (обёртка react-admin разлогинит на 401), кэш — общий QueryClient, чтобы
// колокольчик, popover и страница «Уведомления» видели одни и те же данные.
import { useCallback, useEffect, useRef } from 'react';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useDataProvider, useNotify, usePermissions, useRedirect, useRefresh } from 'react-admin';
import { useCurrentOrg } from '../orgContext';
import type { Permissions } from '../providers/authProvider';
import {
  parseNotificationPage,
  parseUnreadCount,
  type AppNotification,
  type NotificationPage,
} from './model';
import {
  notificationOrgLabel,
  resolveNotificationTarget,
  type NotificationTarget,
} from './navigation';

const NOTIFICATIONS_KEY = ['notifications'] as const;
const UNREAD_COUNT_KEY = [...NOTIFICATIONS_KEY, 'unread-count'] as const;

// admin.md: счётчик раз в 60 с, пока вкладка видима, и при возврате во вкладку.
export const UNREAD_POLL_INTERVAL_MS = 60_000;

const errorMessage = (e: unknown, fallback: string): string =>
  e instanceof Error && e.message ? e.message : fallback;

// Стандартная нотификация об ошибке загрузки (admin.md) — один раз на серию неудач: опрос раз
// в минуту при лежащем API не должен сыпать одинаковыми тостами.
const useNotifyOnError = (status: 'pending' | 'error' | 'success', enabled: boolean): void => {
  const notify = useNotify();
  const failed = useRef(false);
  useEffect(() => {
    if (!enabled) return;
    if (status === 'error' && !failed.current) {
      failed.current = true;
      notify('Не удалось загрузить уведомления', { type: 'error' });
    }
    if (status === 'success') failed.current = false;
  }, [status, enabled, notify]);
};

// Число непрочитанных; null — ошибка загрузки (колокольчик без бейджа).
// watch — опрос и нотификация об ошибке: включает только колокольчик (он смонтирован всегда),
// остальные потребители (страница «Уведомления») читают тот же кэш без второго таймера.
export const useUnreadNotificationsCount = ({ watch = true } = {}): number | null => {
  const dataProvider = useDataProvider();
  const { data, status, refetch } = useQuery({
    queryKey: UNREAD_COUNT_KEY,
    queryFn: async () => parseUnreadCount(await dataProvider.getUnreadNotificationsCount()),
    // Интервал react-query не срабатывает в скрытой вкладке (focusManager = Page Visibility
    // API), а при возврате в неё запрос повторяется (refetchOnWindowFocus).
    refetchInterval: watch ? UNREAD_POLL_INTERVAL_MS : false,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    retry: 1,
  });

  // React Query v5 слушает только visibilitychange; фокус окна при видимой вкладке
  // (переключение из другого приложения) ловим сами. cancelRefetch: false — не дублирует
  // уже идущий запрос.
  useEffect(() => {
    if (!watch) return;
    const onFocus = () => void refetch({ cancelRefetch: false });
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [refetch, watch]);

  useNotifyOnError(status, watch);

  return status === 'success' ? data : null;
};

export interface NotificationsQuery {
  limit: number;
  offset: number;
  unread: boolean;
}

export const useNotificationsPage = (
  query: NotificationsQuery,
  enabled = true,
): { page: NotificationPage | null; isPending: boolean; isError: boolean } => {
  const dataProvider = useDataProvider();
  const { data, status, isFetching, isPlaceholderData } = useQuery({
    queryKey: [...NOTIFICATIONS_KEY, 'list', query],
    queryFn: async () =>
      parseNotificationPage(
        await dataProvider.getNotifications({
          limit: query.limit,
          offset: query.offset,
          unread: query.unread,
        }),
      ),
    enabled,
    // Страница/фильтр меняются без мигания пустым состоянием.
    placeholderData: keepPreviousData,
    retry: 1,
  });
  // Нотификацию об ошибке даёт колокольчик (он смонтирован всегда и опрашивает тот же API);
  // здесь ошибка видна в самом списке — без второго одинакового тоста.
  return {
    page: data ?? null,
    isPending: status === 'pending' || (isFetching && isPlaceholderData),
    isError: status === 'error',
  };
};

const useInvalidateNotifications = () => {
  const queryClient = useQueryClient();
  return useCallback(
    () => queryClient.invalidateQueries({ queryKey: NOTIFICATIONS_KEY }),
    [queryClient],
  );
};

// «Прочитать все» (POST /notifications/read-all).
export const useMarkAllNotificationsRead = (): (() => Promise<void>) => {
  const dataProvider = useDataProvider();
  const notify = useNotify();
  const invalidate = useInvalidateNotifications();
  return useCallback(async () => {
    try {
      await dataProvider.markAllNotificationsRead();
      notify('Все уведомления прочитаны', { type: 'info' });
    } catch (e) {
      notify(errorMessage(e, 'Не удалось отметить уведомления прочитанными'), { type: 'error' });
    } finally {
      void invalidate();
    }
  }, [dataProvider, notify, invalidate]);
};

// Клик по уведомлению: POST /read (если не прочитано), затем навигация по типу
// (navigation.ts). Уведомление другой организации переключает организацию тем же путём,
// что OrgSwitcher: selectOrg → redirect → refresh. Возвращает принятое решение — popover
// закрывается, только если был переход.
export const useOpenNotification = (): ((n: AppNotification) => Promise<NotificationTarget>) => {
  const dataProvider = useDataProvider();
  const notify = useNotify();
  const invalidate = useInvalidateNotifications();
  const { permissions } = usePermissions<Permissions>();
  const { org, selectOrg } = useCurrentOrg();
  const redirect = useRedirect();
  const refresh = useRefresh();
  const currentOrgId = org?.id ?? null;

  return useCallback(
    async (n: AppNotification) => {
      if (!n.is_read) {
        try {
          await dataProvider.markNotificationRead(n.id);
        } catch (e) {
          // Отметка не удалась — переход всё равно выполняем: он от неё не зависит.
          notify(errorMessage(e, 'Не удалось отметить уведомление прочитанным'), {
            type: 'error',
          });
        }
        void invalidate();
      }
      const target = resolveNotificationTarget(n, permissions, currentOrgId);
      if (target.kind === 'navigate') {
        if (target.switchTo) selectOrg(target.switchTo);
        redirect(target.path);
        if (target.switchTo) refresh();
      }
      return target;
    },
    [dataProvider, notify, invalidate, permissions, currentOrgId, selectOrg, redirect, refresh],
  );
};

// Метка организации у уведомления не из текущей (навигация.ts → notificationOrgLabel).
export const useNotificationOrgLabel = (): ((n: AppNotification) => string | null) => {
  const { permissions } = usePermissions<Permissions>();
  const { org } = useCurrentOrg();
  const currentOrgId = org?.id ?? null;
  return useCallback(
    (n: AppNotification) => notificationOrgLabel(n, permissions, currentOrgId),
    [permissions, currentOrgId],
  );
};
