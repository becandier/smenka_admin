// Хуки ленты уведомлений (checklist_notifications/admin.md, §2). Запросы — через
// useDataProvider (обёртка react-admin разлогинит на 401), кэш — общий QueryClient, чтобы
// колокольчик, popover и страница «Уведомления» видели одни и те же данные.
import { useCallback, useEffect, useRef } from 'react';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useDataProvider, useNotify, usePermissions, useRedirect } from 'react-admin';
import { useCurrentOrg } from '../orgContext';
import type { Permissions } from '../providers/authProvider';
import { useNavigate } from 'react-router-dom';
import { useSwitchOrg, type SwitchOrgOptions } from '../utils/useSwitchOrg';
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
const LISTS_KEY = [...NOTIFICATIONS_KEY, 'list'] as const;
const UNREAD_COUNT_KEY = [...NOTIFICATIONS_KEY, 'unread-count'] as const;

// admin.md: счётчик раз в 60 с, пока вкладка видима, и при возврате во вкладку.
const UNREAD_POLL_INTERVAL_MS = 60_000;

const errorMessage = (e: unknown, fallback: string): string =>
  e instanceof Error && e.message ? e.message : fallback;

// Число непрочитанных; null — ошибка загрузки (колокольчик без бейджа) или ещё не загружено.
// watch — запросы, опрос и нотификация об ошибке: включает только колокольчик (он смонтирован
// всегда). Остальные потребители (страница «Уведомления») только читают тот же кэш.
export const useUnreadNotificationsCount = ({ watch = true } = {}): number | null => {
  const dataProvider = useDataProvider();
  const notify = useNotify();
  const { data, status, refetch } = useQuery({
    queryKey: UNREAD_COUNT_KEY,
    queryFn: async () => parseUnreadCount(await dataProvider.getUnreadNotificationsCount()),
    enabled: watch,
    // Интервал react-query не срабатывает в скрытой вкладке (focusManager = Page Visibility
    // API), а при возврате в неё запрос повторяется (refetchOnWindowFocus).
    refetchInterval: UNREAD_POLL_INTERVAL_MS,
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

  // Стандартная нотификация об ошибке загрузки (admin.md) — одна на серию неудач: опрос раз в
  // минуту при лежащем API не должен сыпать одинаковыми тостами. Список ошибку показывает у
  // себя, второго тоста не даёт.
  const failed = useRef(false);
  useEffect(() => {
    if (!watch) return;
    if (status === 'error' && !failed.current) {
      failed.current = true;
      notify('Не удалось загрузить уведомления', { type: 'error' });
    }
    if (status === 'success') failed.current = false;
  }, [status, watch, notify]);

  return status === 'success' ? data : null;
};

export interface NotificationsPageState {
  page: NotificationPage | null;
  isPending: boolean;
  isError: boolean;
}

export const useNotificationsPage = (query: {
  limit: number;
  offset: number;
  unread: boolean;
}): NotificationsPageState => {
  const dataProvider = useDataProvider();
  const { data, status } = useQuery({
    queryKey: [...LISTS_KEY, query],
    queryFn: async () => parseNotificationPage(await dataProvider.getNotifications(query)),
    // Страница/фильтр меняются без мигания пустым состоянием.
    placeholderData: keepPreviousData,
    retry: 1,
  });
  return { page: data ?? null, isPending: status === 'pending', isError: status === 'error' };
};

// «Прочитать все» (POST /notifications/read-all).
export const useMarkAllNotificationsRead = (): (() => Promise<void>) => {
  const dataProvider = useDataProvider();
  const notify = useNotify();
  const queryClient = useQueryClient();
  return useCallback(async () => {
    try {
      await dataProvider.markAllNotificationsRead();
      notify('Все уведомления прочитаны', { type: 'info' });
    } catch (e) {
      notify(errorMessage(e, 'Не удалось отметить уведомления прочитанными'), { type: 'error' });
    } finally {
      void queryClient.invalidateQueries({ queryKey: NOTIFICATIONS_KEY });
    }
  }, [dataProvider, notify, queryClient]);
};

// Клик по уведомлению: POST /read (если не прочитано), затем навигация по типу
// (navigation.ts). Уведомление другой организации переключает организацию (useSwitchOrg).
// Возвращает принятое решение — popover закрывается, только если был переход.
// replace — переход заменяет текущую запись истории (открытие push с маршрута /push/:id).
export const useOpenNotification = (): ((
  n: AppNotification,
  options?: SwitchOrgOptions,
) => Promise<NotificationTarget>) => {
  const dataProvider = useDataProvider();
  const notify = useNotify();
  const queryClient = useQueryClient();
  const { permissions } = usePermissions<Permissions>();
  const { org } = useCurrentOrg();
  const redirect = useRedirect();
  const navigate = useNavigate();
  const switchOrg = useSwitchOrg();
  const currentOrgId = org?.id ?? null;

  return useCallback(
    async (n: AppNotification, { replace = false }: SwitchOrgOptions = {}) => {
      const target = resolveNotificationTarget(n, permissions, currentOrgId);
      if (!n.is_read) {
        try {
          await dataProvider.markNotificationRead(n.id);
        } catch (e) {
          // Отметка не удалась — переход всё равно выполняем: он от неё не зависит.
          notify(errorMessage(e, 'Не удалось отметить уведомление прочитанным'), {
            type: 'error',
          });
        }
        if (target.kind === 'none') {
          // Остаёмся на месте — обновляем видимый список и счётчик.
          void queryClient.invalidateQueries({ queryKey: NOTIFICATIONS_KEY });
        } else if (!target.switchTo) {
          // Список сейчас закроется: помечаем устаревшим без запроса (перечитается при
          // следующем открытии). При переключении организации всё перечитает refresh().
          void queryClient.invalidateQueries({ queryKey: LISTS_KEY, refetchType: 'none' });
          void queryClient.invalidateQueries({ queryKey: UNREAD_COUNT_KEY });
        }
      }
      if (target.kind === 'navigate') {
        if (target.switchTo) switchOrg(target.switchTo, target.path, { replace });
        else if (replace) void navigate(target.path, { replace: true });
        else redirect(target.path);
      }
      return target;
    },
    [dataProvider, notify, queryClient, permissions, currentOrgId, redirect, navigate, switchOrg],
  );
};

// Новое уведомление пришло push'ем, пока вкладка видна (web_push): счётчик и открытые списки
// перечитываются сразу, не дожидаясь опроса раз в 60 с.
export const useRefreshNotifications = (): (() => void) => {
  const queryClient = useQueryClient();
  return useCallback(
    () => void queryClient.invalidateQueries({ queryKey: NOTIFICATIONS_KEY }),
    [queryClient],
  );
};

// Метка организации у уведомления не из текущей (navigation.ts → notificationOrgLabel).
export const useNotificationOrgLabel = (): ((n: AppNotification) => string | null) => {
  const { permissions } = usePermissions<Permissions>();
  const { org } = useCurrentOrg();
  const currentOrgId = org?.id ?? null;
  return useCallback(
    (n: AppNotification) => notificationOrgLabel(n, permissions, currentOrgId),
    [permissions, currentOrgId],
  );
};
