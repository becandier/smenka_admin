// Личные настройки уведомлений по организациям и группам событий
// (notification_preferences/admin.md + backend.md). Чистый модуль без React:
// разбор ответов API, группировка по категориям и логика оптимистичного PATCH
// с сериализацией по организации, защитой от фонового GET и точным откатом при ошибке.
import { asRecord, nonEmptyString, NOTIFICATIONS_PATH, NOTIFICATIONS_SETTINGS_PATH } from './model';

export const NOTIFICATION_GROUPS = [
  'manager_checklists',
  'subscription',
  'employee_checklists',
  'employee_shifts',
  'employee_tests',
  'employee_adjustments',
  'employee_penalties',
] as const;

export type NotificationGroup = (typeof NOTIFICATION_GROUPS)[number];
export type NotificationGroupCategory = 'manager' | 'employee';
export type NotificationOrgRole = 'owner' | 'admin' | 'employee';
export type NotificationsTab = 'feed' | 'settings';

export interface NotificationGroupMeta {
  key: NotificationGroup;
  category: NotificationGroupCategory;
  title: string;
  description: string;
}

export const NOTIFICATION_GROUP_META: Record<NotificationGroup, NotificationGroupMeta> = {
  manager_checklists: {
    key: 'manager_checklists',
    category: 'manager',
    title: 'Чек-листы сотрудников',
    description: 'Просроченные чек-листы и смены, закрытые с невыполненными обязательными',
  },
  subscription: {
    key: 'subscription',
    category: 'manager',
    title: 'Подписка и тариф',
    description: 'Напоминания об окончании подписки и переходе в режим чтения',
  },
  employee_checklists: {
    key: 'employee_checklists',
    category: 'employee',
    title: 'Мои чек-листы',
    description: 'Напоминания заполнить чек-лист в смене',
  },
  employee_shifts: {
    key: 'employee_shifts',
    category: 'employee',
    title: 'Мои смены',
    description: 'Создание и изменение смены руководителем',
  },
  employee_tests: {
    key: 'employee_tests',
    category: 'employee',
    title: 'Мои тесты',
    description: 'Назначение новых тестов',
  },
  employee_adjustments: {
    key: 'employee_adjustments',
    category: 'employee',
    title: 'Мои начисления',
    description: 'Ручные доплаты и удержания',
  },
  employee_penalties: {
    key: 'employee_penalties',
    category: 'employee',
    title: 'Мои штрафы',
    description: 'Назначение, изменение и снятие штрафов',
  },
};

const KNOWN_GROUPS = new Set<string>(NOTIFICATION_GROUPS);

export const isNotificationGroup = (value: unknown): value is NotificationGroup =>
  typeof value === 'string' && KNOWN_GROUPS.has(value);

export const ORG_ROLE_LABELS: Record<NotificationOrgRole, string> = {
  owner: 'Владелец',
  admin: 'Администратор',
  employee: 'Сотрудник',
};

const isOrgRole = (value: unknown): value is NotificationOrgRole =>
  value === 'owner' || value === 'admin' || value === 'employee';

export const orgRoleLabel = (role: NotificationOrgRole): string => ORG_ROLE_LABELS[role];

export const parseNotificationsTab = (value: string | null | undefined): NotificationsTab =>
  value === 'settings' ? 'settings' : 'feed';

export interface NotificationPreferenceOrg {
  organization_id: string;
  organization_name: string;
  my_role: NotificationOrgRole;
  enabled: boolean;
  available_groups: NotificationGroup[];
  groups: Partial<Record<NotificationGroup, boolean>>;
}

export interface NotificationPreferencesList {
  items: NotificationPreferenceOrg[];
}

export interface NotificationPreferencePatch {
  enabled?: boolean;
  groups?: Partial<Record<NotificationGroup, boolean>>;
}

export interface NotificationGroupSection {
  category: NotificationGroupCategory;
  // Заголовок категории показывается только когда у пользователя в организации есть
  // обе категории («Руководителю» и «Мои рабочие уведомления»).
  title: string | null;
  groups: NotificationGroupMeta[];
}

export const parseNotificationPreferenceOrg = (raw: unknown): NotificationPreferenceOrg | null => {
  const r = asRecord(raw);
  const organization_id = nonEmptyString(r.organization_id);
  if (!organization_id) return null;

  const organization_name = typeof r.organization_name === 'string' ? r.organization_name : '';
  const my_role: NotificationOrgRole = isOrgRole(r.my_role) ? r.my_role : 'employee';
  const enabled = typeof r.enabled === 'boolean' ? r.enabled : true;

  // Незнакомые ключи групп безопасно игнорируем (на случай будущего расширения бэкенда).
  const seen = new Set<NotificationGroup>();
  const available_groups: NotificationGroup[] = [];
  if (Array.isArray(r.available_groups)) {
    for (const item of r.available_groups) {
      if (isNotificationGroup(item) && !seen.has(item)) {
        seen.add(item);
        available_groups.push(item);
      }
    }
  }

  const rawGroups = asRecord(r.groups);
  const groups: Partial<Record<NotificationGroup, boolean>> = {};
  for (const group of available_groups) {
    const val = rawGroups[group];
    groups[group] = typeof val === 'boolean' ? val : true;
  }

  return {
    organization_id,
    organization_name,
    my_role,
    enabled,
    available_groups,
    groups,
  };
};

export const parseNotificationPreferences = (raw: unknown): NotificationPreferencesList => {
  const r = asRecord(raw);
  const rawItems = Array.isArray(r.items) ? r.items : [];
  const items = rawItems
    .map(parseNotificationPreferenceOrg)
    .filter((item): item is NotificationPreferenceOrg => item !== null);
  return { items };
};

// Разбивает available_groups на секции для UI: если присутствуют и руководительские,
// и рабочие группы — две секции с подзаголовками; если одна категория — без подзаголовка.
export const groupNotificationPreferences = (
  availableGroups: readonly string[],
): NotificationGroupSection[] => {
  const manager: NotificationGroupMeta[] = [];
  const employee: NotificationGroupMeta[] = [];
  const seen = new Set<NotificationGroup>();

  for (const rawKey of availableGroups) {
    if (!isNotificationGroup(rawKey) || seen.has(rawKey)) continue;
    seen.add(rawKey);
    const meta = NOTIFICATION_GROUP_META[rawKey];
    if (meta.category === 'manager') manager.push(meta);
    else employee.push(meta);
  }

  if (manager.length > 0 && employee.length > 0) {
    return [
      { category: 'manager', title: 'Руководителю', groups: manager },
      { category: 'employee', title: 'Мои рабочие уведомления', groups: employee },
    ];
  }
  if (manager.length > 0) {
    return [{ category: 'manager', title: null, groups: manager }];
  }
  if (employee.length > 0) {
    return [{ category: 'employee', title: null, groups: employee }];
  }
  return [];
};

// Оптимистично применяет частичный патч (enabled и/или отдельные groups) к кэшу списка.
export const applyPreferencePatch = (
  list: NotificationPreferencesList,
  organizationId: string,
  patch: NotificationPreferencePatch,
): NotificationPreferencesList => {
  let changed = false;
  const items = list.items.map((org) => {
    if (org.organization_id !== organizationId) return org;
    changed = true;
    const nextGroups = patch.groups ? { ...org.groups, ...patch.groups } : org.groups;
    return {
      ...org,
      enabled: patch.enabled !== undefined ? patch.enabled : org.enabled,
      groups: nextGroups,
    };
  });
  return changed ? { items } : list;
};

// --- Защита от гонок, сериализация PATCH по организации и точный откат ---
// Для каждого поля (enabled или конкретная группа организации) храним:
// - confirmedValue: последнее подтверждённое сервером значение (инициализируется из кэша,
//   только когда список pending для этого поля пуст, и обновляется из ответа сервера);
// - lastConfirmedSeq: максимальный seq подтверждённого сервером ответа;
// - pending: упорядоченный список активных оптимистичных мутаций [{ seq, value }].
// Пока pending непуст, эффективное значение поля равно pending[pending.length - 1].value;
// когда pending опустел, оно равно confirmedValue. Это исключает ложный откат и залипание
// при быстрых повторных кликах по одному тумблеру (в том числе при двойном сбое в любом
// порядке) и защищает оптимистичный кэш от перезатирания фоновым GET.

const enabledFieldKey = (orgId: string): string => `${orgId}:enabled`;
const groupFieldKey = (orgId: string, group: NotificationGroup): string =>
  `${orgId}:group:${group}`;

interface FieldMutationState {
  confirmedValue: boolean;
  lastConfirmedSeq: number;
  pending: Array<{ seq: number; value: boolean }>;
}

export interface PreferenceMutationSnapshot {
  seq: number;
  organizationId: string;
  hasEnabled: boolean;
  groups: NotificationGroup[];
}

export interface PreferencesMutationTracker {
  begin: (
    current: NotificationPreferencesList | undefined,
    organizationId: string,
    patch: NotificationPreferencePatch,
  ) => PreferenceMutationSnapshot;
  enqueue: <T>(organizationId: string, task: () => Promise<T>) => Promise<T>;
  mergeServerResponse: (
    current: NotificationPreferencesList | undefined,
    snapshot: PreferenceMutationSnapshot,
    serverOrg: NotificationPreferenceOrg,
  ) => NotificationPreferencesList | undefined;
  rollback: (
    current: NotificationPreferencesList | undefined,
    snapshot: PreferenceMutationSnapshot,
  ) => NotificationPreferencesList | undefined;
  applyPendingToList: (list: NotificationPreferencesList) => NotificationPreferencesList;
}

const effectiveFieldValue = (state: FieldMutationState): boolean =>
  state.pending.length > 0 ? state.pending[state.pending.length - 1].value : state.confirmedValue;

export const createPreferencesMutationTracker = (): PreferencesMutationTracker => {
  let seqCounter = 0;
  const fieldStates = new Map<string, FieldMutationState>();
  const orgQueues = new Map<string, Promise<unknown>>();

  const registerPending = (
    fieldKey: string,
    currentValue: boolean,
    seq: number,
    nextValue: boolean,
  ): void => {
    const existing = fieldStates.get(fieldKey);
    if (!existing) {
      fieldStates.set(fieldKey, {
        confirmedValue: currentValue,
        lastConfirmedSeq: 0,
        pending: [{ seq, value: nextValue }],
      });
      return;
    }
    if (existing.pending.length === 0) {
      existing.confirmedValue = currentValue;
    }
    existing.pending.push({ seq, value: nextValue });
  };

  const settleFieldSuccess = (fieldKey: string, seq: number, serverValue: boolean): boolean => {
    const existing = fieldStates.get(fieldKey);
    if (!existing) return serverValue;
    existing.pending = existing.pending.filter((item) => item.seq !== seq);
    if (seq >= existing.lastConfirmedSeq) {
      existing.confirmedValue = serverValue;
      existing.lastConfirmedSeq = seq;
    }
    return effectiveFieldValue(existing);
  };

  const settleFieldRollback = (fieldKey: string, seq: number): boolean | undefined => {
    const existing = fieldStates.get(fieldKey);
    if (!existing) return undefined;
    existing.pending = existing.pending.filter((item) => item.seq !== seq);
    return effectiveFieldValue(existing);
  };

  return {
    begin(current, organizationId, patch) {
      const seq = ++seqCounter;
      const org = current?.items.find((item) => item.organization_id === organizationId);
      const snapshot: PreferenceMutationSnapshot = {
        seq,
        organizationId,
        hasEnabled: false,
        groups: [],
      };

      if (patch.enabled !== undefined) {
        registerPending(enabledFieldKey(organizationId), org?.enabled ?? true, seq, patch.enabled);
        snapshot.hasEnabled = true;
      }

      if (patch.groups) {
        for (const [key, val] of Object.entries(patch.groups)) {
          if (!isNotificationGroup(key) || typeof val !== 'boolean') continue;
          registerPending(groupFieldKey(organizationId, key), org?.groups[key] ?? true, seq, val);
          snapshot.groups.push(key);
        }
      }

      return snapshot;
    },

    enqueue<T>(organizationId: string, task: () => Promise<T>): Promise<T> {
      const prev = orgQueues.get(organizationId) ?? Promise.resolve();
      const run = prev.catch(() => undefined).then(task);
      const tail = run.then(
        () => undefined,
        () => undefined,
      );
      orgQueues.set(organizationId, tail);
      void tail.then(() => {
        if (orgQueues.get(organizationId) === tail) orgQueues.delete(organizationId);
      });
      return run;
    },

    mergeServerResponse(current, snapshot, serverOrg) {
      const orgId = serverOrg.organization_id;
      const enabled = settleFieldSuccess(enabledFieldKey(orgId), snapshot.seq, serverOrg.enabled);
      const returnedGroups = new Set<NotificationGroup>(serverOrg.available_groups);
      for (const group of snapshot.groups) {
        if (!returnedGroups.has(group)) {
          settleFieldRollback(groupFieldKey(orgId, group), snapshot.seq);
        }
      }
      const groups: Partial<Record<NotificationGroup, boolean>> = {};
      for (const group of serverOrg.available_groups) {
        groups[group] = settleFieldSuccess(
          groupFieldKey(orgId, group),
          snapshot.seq,
          serverOrg.groups[group] ?? true,
        );
      }

      const mergedOrg: NotificationPreferenceOrg = {
        ...serverOrg,
        enabled,
        groups,
      };

      if (!current) return { items: [mergedOrg] };
      const items = current.items.map((existing) =>
        existing.organization_id === orgId ? mergedOrg : existing,
      );
      return { items };
    },

    rollback(current, snapshot) {
      const orgId = snapshot.organizationId;
      const rollbackPatch: NotificationPreferencePatch = {};

      if (snapshot.hasEnabled) {
        const nextEnabled = settleFieldRollback(enabledFieldKey(orgId), snapshot.seq);
        if (nextEnabled !== undefined) rollbackPatch.enabled = nextEnabled;
      }

      const rollbackGroups: Partial<Record<NotificationGroup, boolean>> = {};
      let hasGroupRollback = false;
      for (const group of snapshot.groups) {
        const nextVal = settleFieldRollback(groupFieldKey(orgId, group), snapshot.seq);
        if (nextVal !== undefined) {
          rollbackGroups[group] = nextVal;
          hasGroupRollback = true;
        }
      }
      if (hasGroupRollback) rollbackPatch.groups = rollbackGroups;

      if (!current) return current;
      if (rollbackPatch.enabled === undefined && !rollbackPatch.groups) return current;
      return applyPreferencePatch(current, orgId, rollbackPatch);
    },

    applyPendingToList(list) {
      let listChanged = false;
      const items = list.items.map((org) => {
        const orgId = org.organization_id;
        let orgChanged = false;

        let enabled = org.enabled;
        const enabledState = fieldStates.get(enabledFieldKey(orgId));
        if (enabledState) {
          if (enabledState.pending.length > 0) {
            const pendingEnabled = effectiveFieldValue(enabledState);
            if (pendingEnabled !== enabled) {
              enabled = pendingEnabled;
              orgChanged = true;
            }
          } else {
            enabledState.confirmedValue = org.enabled;
          }
        }

        let groups = org.groups;
        for (const group of org.available_groups) {
          const gState = fieldStates.get(groupFieldKey(orgId, group));
          if (!gState) continue;
          const serverVal = org.groups[group] ?? true;
          if (gState.pending.length > 0) {
            const pendingVal = effectiveFieldValue(gState);
            if (pendingVal !== serverVal) {
              if (groups === org.groups) groups = { ...org.groups };
              groups[group] = pendingVal;
              orgChanged = true;
            }
          } else {
            gState.confirmedValue = serverVal;
          }
        }

        if (!orgChanged) return org;
        listChanged = true;
        return { ...org, enabled, groups };
      });
      return listChanged ? { items } : list;
    },
  };
};

// --- Состояние вкладки «Лента» (чистые хелперы для фильтра и пагинации) ---

export interface NotificationsFeedState {
  pageIndex: number;
  perPage: number;
  unreadOnly: boolean;
  selectedOrgId: string;
}

export type NotificationsFeedAction =
  | { type: 'setOrg'; organizationId: string }
  | { type: 'setUnreadOnly'; unreadOnly: boolean }
  | { type: 'setPageIndex'; pageIndex: number }
  | { type: 'setPerPage'; perPage: number };

export const notificationsFeedReducer = (
  state: NotificationsFeedState,
  action: NotificationsFeedAction,
): NotificationsFeedState => {
  switch (action.type) {
    case 'setOrg':
      return { ...state, selectedOrgId: action.organizationId, pageIndex: 0 };
    case 'setUnreadOnly':
      return { ...state, unreadOnly: action.unreadOnly, pageIndex: 0 };
    case 'setPageIndex':
      return { ...state, pageIndex: action.pageIndex };
    case 'setPerPage':
      return { ...state, perPage: action.perPage, pageIndex: 0 };
  }
};

export const resolveActiveOrgFilter = (
  organizations: ReadonlyArray<{ id: string }>,
  selectedOrgId: string,
): string =>
  organizations.length >= 2 && organizations.some((o) => o.id === selectedOrgId)
    ? selectedOrgId
    : '';

// Вспомогательная чистая функция: стоит ли дизейблить кнопку «Прочитать все» на ленте.
// При выбранной организации не блокируется ложно, если на текущей выборке есть непрочитанные
// или общий счётчик > 0 (или ещё не загружен).
export const isMarkAllReadDisabled = (params: {
  markingAll: boolean;
  unreadCount: number | null;
  hasUnreadOnPage: boolean;
}): boolean => params.markingAll || (params.unreadCount === 0 && !params.hasUnreadOnPage);

export const createBellNavigationHandlers = (
  close: () => void,
  redirect: (path: string) => void,
) => ({
  onAll: () => {
    close();
    redirect(NOTIFICATIONS_PATH);
  },
  onSettings: () => {
    close();
    redirect(NOTIFICATIONS_SETTINGS_PATH);
  },
});
