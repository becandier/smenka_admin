// Хуки ленты уведомлений (checklist_notifications/admin.md, §2). Запросы — через
// useDataProvider (обёртка react-admin разлогинит на 401), кэш — общий QueryClient, чтобы
// колокольчик, popover и страница «Уведомления» видели одни и те же данные.
import { useCallback, useEffect, useRef } from 'react';
import {
  keepPreviousData,
  useQuery,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query';
import { useDataProvider, useNotify, usePermissions } from 'react-admin';
import { useCurrentOrg } from '../orgContext';
import type { Permissions } from '../providers/authProvider';
import { useGoTo, useSwitchOrg, type SwitchOrgOptions } from '../utils/useSwitchOrg';
import {
  parseNotificationPage,
  parseUnreadCount,
  type AppNotification,
  type NotificationPage,
} from './model';
import {
  applyPreferencePatch,
  createPreferencesMutationTracker,
  parseNotificationPreferenceOrg,
  parseNotificationPreferences,
  type NotificationPreferencePatch,
  type NotificationPreferencesList,
  type PreferencesMutationTracker,
} from './preferencesModel';
import {
  notificationOrgLabel,
  resolveNotificationTarget,
  type NotificationTarget,
} from './navigation';

export const NOTIFICATIONS_KEY = ['notifications'] as const;
export const LISTS_KEY = [...NOTIFICATIONS_KEY, 'list'] as const;
export const UNREAD_COUNT_KEY = [...NOTIFICATIONS_KEY, 'unread-count'] as const;
export const NOTIFICATION_PREFERENCES_KEY = ['notification-preferences'] as const;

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
  organization_id?: string | null;
}): NotificationsPageState => {
  const dataProvider = useDataProvider();
  const normalizedOrgId = query.organization_id || null;
  const queryParams = {
    limit: query.limit,
    offset: query.offset,
    unread: query.unread,
    organization_id: normalizedOrgId,
  };
  const { data, status } = useQuery({
    queryKey: [...LISTS_KEY, queryParams],
    queryFn: async () => parseNotificationPage(await dataProvider.getNotifications(queryParams)),
    // Страница/фильтр меняются без мигания пустым состоянием.
    placeholderData: keepPreviousData,
    retry: 1,
  });
  return { page: data ?? null, isPending: status === 'pending', isError: status === 'error' };
};

// «Прочитать все» (POST /notifications/read-all[?organization_id=...]).
export interface MarkAllNotificationsReadDeps {
  queryClient: QueryClient;
  markAllNotificationsRead: (organizationId?: string) => Promise<unknown>;
  notify: (message: string, options?: { type?: 'error' | 'info' | 'success' | 'warning' }) => void;
}

export const executeMarkAllNotificationsRead = async (
  deps: MarkAllNotificationsReadDeps,
  organizationId?: string | null,
): Promise<void> => {
  try {
    await deps.markAllNotificationsRead(organizationId || undefined);
    deps.notify('Все уведомления прочитаны', { type: 'info' });
  } catch (e) {
    deps.notify(errorMessage(e, 'Не удалось отметить уведомления прочитанными'), { type: 'error' });
  } finally {
    void deps.queryClient.invalidateQueries({ queryKey: NOTIFICATIONS_KEY });
  }
};

export const useMarkAllNotificationsRead = (): ((
  organizationId?: string | null,
) => Promise<void>) => {
  const dataProvider = useDataProvider();
  const notify = useNotify();
  const queryClient = useQueryClient();
  return useCallback(
    (organizationId?: string | null) =>
      executeMarkAllNotificationsRead(
        {
          queryClient,
          markAllNotificationsRead: (orgId) => dataProvider.markAllNotificationsRead(orgId),
          notify,
        },
        organizationId,
      ),
    [dataProvider, notify, queryClient],
  );
};

// --- Настройки уведомлений по организациям (notification_preferences/admin.md) ---

// Привязываем трекер мутаций и очередь PATCH-запросов к экземпляру QueryClient:
// переживает переключение вкладок «Настройки → Лента → Настройки» и остаётся
// полностью изолированным на каждый `new QueryClient()` в тестах.
const trackersByClient = new WeakMap<QueryClient, PreferencesMutationTracker>();

export const getPreferencesMutationTracker = (
  queryClient: QueryClient,
): PreferencesMutationTracker => {
  let tracker = trackersByClient.get(queryClient);
  if (!tracker) {
    tracker = createPreferencesMutationTracker();
    trackersByClient.set(queryClient, tracker);
  }
  return tracker;
};

export interface NotificationPreferencesState {
  data: NotificationPreferencesList | null;
  isPending: boolean;
  isError: boolean;
  refetch: () => Promise<unknown>;
}

export const useNotificationPreferences = (): NotificationPreferencesState => {
  const dataProvider = useDataProvider();
  const queryClient = useQueryClient();
  const tracker = getPreferencesMutationTracker(queryClient);
  const { data, status, refetch } = useQuery({
    queryKey: NOTIFICATION_PREFERENCES_KEY,
    queryFn: async () =>
      tracker.applyPendingToList(
        parseNotificationPreferences(await dataProvider.getNotificationPreferences()),
      ),
    retry: 1,
  });
  return {
    data: data ?? null,
    isPending: status === 'pending',
    isError: status === 'error',
    refetch,
  };
};

// Оптимистичное сохранение PATCH /notifications/preferences/{organization_id}:
// - отменяет летящий фоновый GET (чтобы не перезатёр оптимистичный кэш);
// - синхронно обновляет кэш React Query;
// - сериализует сетевые PATCH-запросы для одной организации в порядке кликов;
// - откатывает к последнему подтверждённому значению сервера + показывает notify при ошибке.
export interface PreferenceUpdateDeps {
  queryClient: QueryClient;
  tracker: PreferencesMutationTracker;
  patchPreferences: (
    organizationId: string,
    patch: NotificationPreferencePatch,
  ) => Promise<unknown>;
  notify: (message: string, options?: { type?: 'error' | 'info' | 'success' | 'warning' }) => void;
}

export const executePreferenceUpdate = async (
  deps: PreferenceUpdateDeps,
  organizationId: string,
  patch: NotificationPreferencePatch,
): Promise<boolean> => {
  void deps.queryClient.cancelQueries({ queryKey: NOTIFICATION_PREFERENCES_KEY });

  const current = deps.queryClient.getQueryData<NotificationPreferencesList>(
    NOTIFICATION_PREFERENCES_KEY,
  );
  const snapshot = deps.tracker.begin(current, organizationId, patch);

  deps.queryClient.setQueryData<NotificationPreferencesList | undefined>(
    NOTIFICATION_PREFERENCES_KEY,
    (prev) => (prev ? applyPreferencePatch(prev, organizationId, patch) : prev),
  );

  try {
    const raw = await deps.tracker.enqueue(organizationId, () =>
      deps.patchPreferences(organizationId, patch),
    );
    const parsed = parseNotificationPreferenceOrg(raw);
    if (parsed) {
      deps.queryClient.setQueryData<NotificationPreferencesList | undefined>(
        NOTIFICATION_PREFERENCES_KEY,
        (prev) => deps.tracker.mergeServerResponse(prev, snapshot, parsed),
      );
      return true;
    }
    deps.queryClient.setQueryData<NotificationPreferencesList | undefined>(
      NOTIFICATION_PREFERENCES_KEY,
      (prev) => deps.tracker.rollback(prev, snapshot),
    );
    return false;
  } catch (e) {
    deps.queryClient.setQueryData<NotificationPreferencesList | undefined>(
      NOTIFICATION_PREFERENCES_KEY,
      (prev) => deps.tracker.rollback(prev, snapshot),
    );
    deps.notify(errorMessage(e, 'Не удалось сохранить настройки уведомлений'), { type: 'error' });
    return false;
  }
};

export const useUpdateNotificationPreferences = (): ((
  organizationId: string,
  patch: NotificationPreferencePatch,
) => Promise<boolean>) => {
  const dataProvider = useDataProvider();
  const notify = useNotify();
  const queryClient = useQueryClient();
  const tracker = getPreferencesMutationTracker(queryClient);

  return useCallback(
    (organizationId: string, patch: NotificationPreferencePatch) =>
      executePreferenceUpdate(
        {
          queryClient,
          tracker,
          patchPreferences: (orgId, body) =>
            dataProvider.updateNotificationPreferences(orgId, body),
          notify,
        },
        organizationId,
        patch,
      ),
    [dataProvider, notify, queryClient, tracker],
  );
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
  const goTo = useGoTo();
  const switchOrg = useSwitchOrg();
  const currentOrgId = org?.id ?? null;

  return useCallback(
    async (n: AppNotification, options?: SwitchOrgOptions) => {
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
        if (target.switchTo) switchOrg(target.switchTo, target.path, options);
        else goTo(target.path, options);
      }
      return target;
    },
    [dataProvider, notify, queryClient, permissions, currentOrgId, goTo, switchOrg],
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
