// Куда ведёт клик по уведомлению (checklist_notifications/admin.md, §2 «Клик по уведомлению»).
// Чистая функция без React: тип + payload → экран, с учётом прав в организации уведомления.
//
// Для каждого типа — упорядоченный список экранов-кандидатов; берётся первый, доступный
// пользователю в организации уведомления (src/access.ts). Нет кандидатов или прав — только
// отметка прочитанным. Уведомление другой организации ведёт туда с переключением организации
// (тот же механизм, что OrgSwitcher: selectOrg → redirect → refresh).
import { canSeePath, computeOrgAccess, isOrgManageable } from '../access';
import type { CurrentOrg } from '../config';
import type { Permissions } from '../providers/authProvider';
import { payloadFirstString, payloadString, type AppNotification } from './model';

export type NotificationTarget =
  | { kind: 'navigate'; path: string; switchTo: CurrentOrg | null }
  | { kind: 'none' };

interface Candidate {
  // Путь пункта меню для проверки прав (canSeePath).
  section: string;
  path: string;
}

const checklistInstancePath = (shiftId: string, instanceId: string): string =>
  // id экземпляра в админке составной "{shift_id}:{instance_id}" (dataProvider getList/getOne);
  // кодируем так же, как react-admin createPath для rowClick="show".
  `/checklist-instances/${encodeURIComponent(`${shiftId}:${instanceId}`)}/show`;

const shiftPath = (shiftId: string): string => `/org-shifts/${encodeURIComponent(shiftId)}/show`;

const checklistCandidates = (n: AppNotification, shiftFirst: boolean): Candidate[] => {
  const shiftId = payloadString(n, 'shift_id');
  if (!shiftId) return [];
  const instanceId = payloadFirstString(n, 'checklist_instance_ids');
  const shift: Candidate = { section: '/org-shifts', path: shiftPath(shiftId) };
  const instance: Candidate | null = instanceId
    ? { section: '/checklist-instances', path: checklistInstancePath(shiftId, instanceId) }
    : null;
  const ordered = shiftFirst ? [shift, instance] : [instance, shift];
  return ordered.filter((c): c is Candidate => c !== null);
};

// Экраны-кандидаты по типу, в порядке предпочтения (без учёта прав).
export const notificationCandidates = (n: AppNotification): Candidate[] => {
  switch (n.type) {
    // Один экземпляр — его карточка (пункты, фото); без права на журнал чек-листов — смена.
    case 'checklist_reminder':
    case 'checklist_overdue':
      return checklistCandidates(n, false);
    // Агрегат по смене (несколько чек-листов) — карточка смены со всеми её чек-листами;
    // без права на журнал смен — карточка первого экземпляра.
    case 'checklist_incomplete':
      return checklistCandidates(n, true);
    case 'subscription_expiring':
    case 'subscription_suspended':
      return [{ section: '/tariff', path: '/tariff' }];
    case 'shift_manual_changed': {
      const shiftId = payloadString(n, 'shift_id');
      return shiftId ? [{ section: '/org-shifts', path: shiftPath(shiftId) }] : [];
    }
    // Отдельной карточки начисления нет — реестр «Начисления».
    case 'payroll_adjustment_changed':
      return [{ section: '/adjustments', path: '/adjustments' }];
    // test_assigned: тест проходят в мобильном приложении, экрана прохождения в админке нет.
    // Незнакомый тип — только отметка прочитанным.
    default:
      return [];
  }
};

const orgEntry = (permissions: Permissions | null | undefined, orgId: string) =>
  permissions?.organizations?.find((o) => o.id === orgId) ?? null;

export const resolveNotificationTarget = (
  n: AppNotification,
  permissions: Permissions | null | undefined,
  currentOrgId: string | null,
): NotificationTarget => {
  const candidates = notificationCandidates(n);
  if (candidates.length === 0) return { kind: 'none' };

  // Организация не указана (shift_manual_changed, payroll_adjustment_changed: бэк не отдаёт
  // organization_id). Считать её текущей безопасно, только если других организаций у
  // пользователя нет, — иначе переход откроет экран не той организации.
  if (!n.organization_id) {
    const hasOtherOrgs = (permissions?.organizations ?? []).some((o) => o.id !== currentOrgId);
    if (hasOtherOrgs) return { kind: 'none' };
  }
  const targetOrgId = n.organization_id ?? currentOrgId;
  if (!targetOrgId) return { kind: 'none' };

  let switchTo: CurrentOrg | null = null;
  if (targetOrgId !== currentOrgId) {
    // Переключиться можно только в организацию со своим кабинетом: её название нужно
    // OrgSwitcher, а неуправляемую он сбрасывает (OrgSwitcher, эффект 2). super_admin
    // кабинеты открывает из раздела «Организации» — и ему нужна запись с названием.
    const entry = orgEntry(permissions, targetOrgId);
    if (!entry) return { kind: 'none' };
    if (permissions?.role !== 'super_admin' && !isOrgManageable(entry)) return { kind: 'none' };
    switchTo = { id: entry.id, name: entry.name };
  }

  const access = computeOrgAccess(permissions, targetOrgId);
  const found = candidates.find((c) => canSeePath(access, c.section));
  return found ? { kind: 'navigate', path: found.path, switchTo } : { kind: 'none' };
};

// Метка организации у уведомления не из текущей (admin.md: «показать название организации
// меткой»). null — уведомление текущей организации или без организации.
export const notificationOrgLabel = (
  n: AppNotification,
  permissions: Permissions | null | undefined,
  currentOrgId: string | null,
): string | null => {
  if (!n.organization_id || n.organization_id === currentOrgId) return null;
  return orgEntry(permissions, n.organization_id)?.name || 'Другая организация';
};
