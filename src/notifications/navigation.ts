// Куда ведёт клик по уведомлению (checklist_notifications/admin.md, §2 «Клик по уведомлению»).
// Чистая функция без React: тип + payload → экран, с учётом прав в организации уведомления.
//
// Для каждого типа — упорядоченный список экранов-кандидатов; берётся первый, доступный
// пользователю в организации уведомления (src/access.ts). Нет кандидатов или прав — только
// отметка прочитанным. Уведомление другой организации ведёт туда с переключением организации
// (useSwitchOrg — тот же путь, что у OrgSwitcher).
import { canAccessTarget, computeOrgAccess } from '../access';
import type { CurrentOrg } from '../config';
import type { Permissions } from '../providers/authProvider';
import { checklistInstanceRecordId } from '../utils/checklistInstanceId';
import { payloadFirstString, payloadString, type AppNotification } from './model';

export type NotificationTarget =
  | { kind: 'navigate'; path: string; switchTo: CurrentOrg | null }
  | { kind: 'none' };

interface Candidate {
  // Цель карты прав (ресурс или custom-route, src/access.ts) для canAccessTarget.
  target: string;
  path: string;
}

const isCandidate = (c: Candidate | null): c is Candidate => c !== null;

const shiftCandidate = (n: AppNotification): Candidate | null => {
  const shiftId = payloadString(n, 'shift_id');
  return shiftId
    ? { target: 'org-shifts', path: `/org-shifts/${encodeURIComponent(shiftId)}/show` }
    : null;
};

// Кодируем id так же, как react-admin createPath для rowClick="show" в реестре.
const instanceCandidate = (n: AppNotification): Candidate | null => {
  const shiftId = payloadString(n, 'shift_id');
  const instanceId = payloadFirstString(n, 'checklist_instance_ids');
  if (!shiftId || !instanceId) return null;
  const id = encodeURIComponent(checklistInstanceRecordId(shiftId, instanceId));
  return { target: 'checklist-instances', path: `/checklist-instances/${id}/show` };
};

// Экраны-кандидаты по типу, в порядке предпочтения (без учёта прав).
const notificationCandidates = (n: AppNotification): Candidate[] => {
  switch (n.type) {
    // Один экземпляр — его карточка (пункты, фото); без права на журнал чек-листов — смена.
    case 'checklist_reminder':
    case 'checklist_overdue':
      return [instanceCandidate(n), shiftCandidate(n)].filter(isCandidate);
    // Агрегат по смене (несколько чек-листов) — карточка смены со всеми её чек-листами;
    // без права на журнал смен — карточка первого экземпляра.
    case 'checklist_incomplete':
      return [shiftCandidate(n), instanceCandidate(n)].filter(isCandidate);
    case 'subscription_expiring':
    case 'subscription_suspended':
      return [{ target: '/tariff', path: '/tariff' }];
    // Карточка смены грузится с include_deleted=true — открывается и удалённая смена.
    case 'shift_manual_changed':
      return [shiftCandidate(n)].filter(isCandidate);
    // Отдельной карточки начисления нет — реестр «Начисления».
    case 'payroll_adjustment_changed':
      return [{ target: 'adjustments', path: '/adjustments' }];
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

  // Вход в кабинет — та же модель, что у меню (access.hasCabinet).
  const access = computeOrgAccess(permissions, targetOrgId);
  if (!access.hasCabinet) return { kind: 'none' };

  let switchTo: CurrentOrg | null = null;
  if (targetOrgId !== currentOrgId) {
    // Для переключения нужно название организации — берём из списка организаций пользователя.
    const entry = orgEntry(permissions, targetOrgId);
    if (!entry) return { kind: 'none' };
    switchTo = { id: entry.id, name: entry.name };
  }

  const found = candidates.find((c) => canAccessTarget(access, c.target));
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
