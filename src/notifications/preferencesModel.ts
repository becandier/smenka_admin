// Личные настройки уведомлений по организациям и группам событий
// (notification_preferences/admin.md + backend.md). Чистый модуль без React:
// разбор ответов API, группировка по категориям и логика оптимистичного PATCH
// с защитой от гонок при параллельных кликах и точным откатом при ошибке.
import { asRecord, nonEmptyString } from './model';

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

// --- Защита от гонок при параллельных PATCH одной организации ---
// Каждому затронутому полю (enabled или конкретная группа) назначается монотонный seq.
// Ответ более раннего запроса не перезаписывает поля, изменённые более поздним кликом,
// а откат при ошибке возвращает только те поля, которые с тех пор не менялись повторно.

const enabledFieldKey = (orgId: string): string => `${orgId}:enabled`;
const groupFieldKey = (orgId: string, group: NotificationGroup): string =>
  `${orgId}:group:${group}`;

export interface PreferenceMutationSnapshot {
  seq: number;
  organizationId: string;
  previousEnabled?: boolean;
  previousGroups: Partial<Record<NotificationGroup, boolean>>;
}

export interface PreferencesMutationTracker {
  begin: (
    current: NotificationPreferencesList | undefined,
    organizationId: string,
    patch: NotificationPreferencePatch,
  ) => PreferenceMutationSnapshot;
  mergeServerResponse: (
    current: NotificationPreferencesList | undefined,
    snapshot: PreferenceMutationSnapshot,
    serverOrg: NotificationPreferenceOrg,
  ) => NotificationPreferencesList | undefined;
  rollback: (
    current: NotificationPreferencesList | undefined,
    snapshot: PreferenceMutationSnapshot,
  ) => NotificationPreferencesList | undefined;
}

export const createPreferencesMutationTracker = (): PreferencesMutationTracker => {
  let seqCounter = 0;
  const latestFieldSeq = new Map<string, number>();

  return {
    begin(current, organizationId, patch) {
      const seq = ++seqCounter;
      const org = current?.items.find((item) => item.organization_id === organizationId);
      const snapshot: PreferenceMutationSnapshot = {
        seq,
        organizationId,
        previousGroups: {},
      };

      if (patch.enabled !== undefined) {
        latestFieldSeq.set(enabledFieldKey(organizationId), seq);
        snapshot.previousEnabled = org?.enabled ?? true;
      }

      if (patch.groups) {
        for (const [key, val] of Object.entries(patch.groups)) {
          if (!isNotificationGroup(key) || typeof val !== 'boolean') continue;
          latestFieldSeq.set(groupFieldKey(organizationId, key), seq);
          snapshot.previousGroups[key] = org?.groups[key] ?? true;
        }
      }

      return snapshot;
    },

    mergeServerResponse(current, snapshot, serverOrg) {
      if (!current) return { items: [serverOrg] };
      const orgId = serverOrg.organization_id;
      const items = current.items.map((existing) => {
        if (existing.organization_id !== orgId) return existing;

        const enabledSeq = latestFieldSeq.get(enabledFieldKey(orgId)) ?? 0;
        const enabled = enabledSeq > snapshot.seq ? existing.enabled : serverOrg.enabled;

        const groups: Partial<Record<NotificationGroup, boolean>> = {};
        for (const group of serverOrg.available_groups) {
          const gSeq = latestFieldSeq.get(groupFieldKey(orgId, group)) ?? 0;
          const existingVal = existing.groups[group];
          groups[group] =
            gSeq > snapshot.seq && existingVal !== undefined
              ? existingVal
              : (serverOrg.groups[group] ?? true);
        }

        return {
          ...serverOrg,
          enabled,
          groups,
        };
      });
      return { items };
    },

    rollback(current, snapshot) {
      if (!current) return current;
      const orgId = snapshot.organizationId;
      const rollbackPatch: NotificationPreferencePatch = {};

      if (
        snapshot.previousEnabled !== undefined &&
        latestFieldSeq.get(enabledFieldKey(orgId)) === snapshot.seq
      ) {
        rollbackPatch.enabled = snapshot.previousEnabled;
      }

      const rollbackGroups: Partial<Record<NotificationGroup, boolean>> = {};
      let hasGroupRollback = false;
      for (const [key, prevVal] of Object.entries(snapshot.previousGroups)) {
        if (!isNotificationGroup(key) || typeof prevVal !== 'boolean') continue;
        if (latestFieldSeq.get(groupFieldKey(orgId, key)) === snapshot.seq) {
          rollbackGroups[key] = prevVal;
          hasGroupRollback = true;
        }
      }
      if (hasGroupRollback) rollbackPatch.groups = rollbackGroups;

      if (rollbackPatch.enabled === undefined && !rollbackPatch.groups) return current;
      return applyPreferencePatch(current, orgId, rollbackPatch);
    },
  };
};

// Вспомогательная чистая функция: стоит ли дизейблить кнопку «Прочитать все» на ленте.
// При выбранной организации не блокируется ложно, если на текущей выборке есть непрочитанные
// или общий счётчик > 0 (или ещё не загружен).
export const isMarkAllReadDisabled = (params: {
  markingAll: boolean;
  unreadCount: number | null;
  hasUnreadOnPage: boolean;
}): boolean => params.markingAll || (params.unreadCount === 0 && !params.hasUnreadOnPage);
