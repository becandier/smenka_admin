import { describe, expect, it } from 'vitest';
import type { OrgPermission, Permissions } from '../providers/authProvider';
import { checklistInstanceRecordId } from '../utils/checklistInstanceId';
import { parseNotification, type AppNotification } from './model';
import { notificationOrgLabel, resolveNotificationTarget } from './navigation';

const ORG_A = 'org-a';
const ORG_B = 'org-b';

const org = (id: string, name: string, overrides: Partial<OrgPermission> = {}): OrgPermission => ({
  id,
  name,
  my_role: 'admin',
  my_permissions: {},
  my_access_profile: null,
  ...overrides,
});

const perms = (organizations: OrgPermission[], role = 'user'): Permissions => ({
  role,
  organizations,
});

const notification = (raw: Record<string, unknown>): AppNotification => {
  const n = parseNotification({ id: 'n1', title: 't', is_read: false, ...raw });
  if (!n) throw new Error('bad fixture');
  return n;
};

const checklist = (type: string, payload: Record<string, unknown> = {}) =>
  notification({
    type,
    payload: {
      organization_id: ORG_A,
      shift_id: 'shift-1',
      checklist_instance_ids: ['inst-1', 'inst-2'],
      ...payload,
    },
  });

const INSTANCE_PATH = `/checklist-instances/${encodeURIComponent(
  checklistInstanceRecordId('shift-1', 'inst-1'),
)}/show`;
const SHIFT_PATH = '/org-shifts/shift-1/show';

describe('resolveNotificationTarget — чек-листы', () => {
  const admin = perms([org(ORG_A, 'Кофейня')]);

  it.each(['checklist_overdue', 'checklist_reminder'])(
    '%s → карточка экземпляра checklist_instance_ids[0]',
    (type) => {
      expect(resolveNotificationTarget(checklist(type), admin, ORG_A)).toEqual({
        kind: 'navigate',
        path: INSTANCE_PATH,
        switchTo: null,
      });
    },
  );

  it('checklist_incomplete → карточка смены со всеми её чек-листами', () => {
    expect(resolveNotificationTarget(checklist('checklist_incomplete'), admin, ORG_A)).toEqual({
      kind: 'navigate',
      path: SHIFT_PATH,
      switchTo: null,
    });
  });

  it('профиль только с журналом чек-листов: incomplete ведёт в карточку экземпляра', () => {
    const profile = perms([
      org(ORG_A, 'Кофейня', {
        my_role: 'employee',
        my_permissions: { checklist_instances: 'view' },
      }),
    ]);
    expect(resolveNotificationTarget(checklist('checklist_incomplete'), profile, ORG_A)).toEqual({
      kind: 'navigate',
      path: INSTANCE_PATH,
      switchTo: null,
    });
  });

  it('профиль только с журналом смен: overdue ведёт в карточку смены', () => {
    const profile = perms([
      org(ORG_A, 'Кофейня', { my_role: 'employee', my_permissions: { shifts: 'view' } }),
    ]);
    expect(resolveNotificationTarget(checklist('checklist_overdue'), profile, ORG_A)).toEqual({
      kind: 'navigate',
      path: SHIFT_PATH,
      switchTo: null,
    });
  });

  it('сотрудник без доступа к кабинету — только отметка прочитанным', () => {
    const employee = perms([org(ORG_A, 'Кофейня', { my_role: 'employee' })]);
    expect(resolveNotificationTarget(checklist('checklist_reminder'), employee, ORG_A)).toEqual({
      kind: 'none',
    });
  });

  it('без shift_id навигации нет; без экземпляра — карточка смены', () => {
    expect(
      resolveNotificationTarget(checklist('checklist_overdue', { shift_id: null }), admin, ORG_A),
    ).toEqual({ kind: 'none' });
    expect(
      resolveNotificationTarget(
        checklist('checklist_overdue', { checklist_instance_ids: [] }),
        admin,
        ORG_A,
      ),
    ).toEqual({ kind: 'navigate', path: SHIFT_PATH, switchTo: null });
  });
});

describe('resolveNotificationTarget — другие типы', () => {
  const admin = perms([org(ORG_A, 'Кофейня')]);

  it.each(['subscription_expiring', 'subscription_suspended'])('%s → «Тариф»', (type) => {
    const n = notification({ type, payload: { organization_id: ORG_A, days_left: 3 } });
    expect(resolveNotificationTarget(n, admin, ORG_A)).toEqual({
      kind: 'navigate',
      path: '/tariff',
      switchTo: null,
    });
  });

  it('«Тариф» недоступен обладателю профиля доступа', () => {
    const profile = perms([
      org(ORG_A, 'Кофейня', { my_role: 'employee', my_permissions: { settings: 'manage' } }),
    ]);
    const n = notification({ type: 'subscription_expiring', payload: { organization_id: ORG_A } });
    expect(resolveNotificationTarget(n, profile, ORG_A)).toEqual({ kind: 'none' });
  });

  it('shift_manual_changed → карточка смены (организация не указана, она у пользователя одна)', () => {
    const n = notification({ type: 'shift_manual_changed', payload: { shift_id: 'shift-9' } });
    expect(resolveNotificationTarget(n, admin, ORG_A)).toEqual({
      kind: 'navigate',
      path: '/org-shifts/shift-9/show',
      switchTo: null,
    });
  });

  it('удалённая смена тоже открывается: карточка грузится с include_deleted=true', () => {
    const n = notification({
      type: 'shift_manual_changed',
      payload: { shift_id: 'shift-9', action: 'deleted' },
    });
    expect(resolveNotificationTarget(n, admin, ORG_A)).toMatchObject({
      kind: 'navigate',
      path: '/org-shifts/shift-9/show',
    });
  });

  it.each(['shift_manual_changed', 'payroll_adjustment_changed'])(
    '%s без организации при нескольких организациях — без навигации (неоднозначно)',
    (type) => {
      const two = perms([org(ORG_A, 'Кофейня'), org(ORG_B, 'Пекарня')]);
      const n = notification({ type, payload: { shift_id: 'shift-9', adjustment_id: 'x' } });
      expect(resolveNotificationTarget(n, two, ORG_A)).toEqual({ kind: 'none' });
    },
  );

  it('payroll_adjustment_changed → реестр «Начисления»', () => {
    const n = notification({ type: 'payroll_adjustment_changed', payload: { adjustment_id: 'x' } });
    expect(resolveNotificationTarget(n, admin, ORG_A)).toEqual({
      kind: 'navigate',
      path: '/adjustments',
      switchTo: null,
    });
  });

  it.each(['test_assigned', 'something_new'])('%s — без навигации', (type) => {
    const n = notification({ type, payload: { organization_id: ORG_A } });
    expect(resolveNotificationTarget(n, admin, ORG_A)).toEqual({ kind: 'none' });
  });

  it('без выбранной и без указанной организации — без навигации', () => {
    const n = notification({ type: 'shift_manual_changed', payload: { shift_id: 'shift-9' } });
    expect(resolveNotificationTarget(n, admin, null)).toEqual({ kind: 'none' });
  });
});

describe('resolveNotificationTarget — другая организация', () => {
  it('переключает на организацию уведомления, если в ней есть кабинет', () => {
    const p = perms([org(ORG_A, 'Кофейня'), org(ORG_B, 'Пекарня')]);
    const n = checklist('checklist_overdue', { organization_id: ORG_B });
    expect(resolveNotificationTarget(n, p, ORG_A)).toEqual({
      kind: 'navigate',
      path: INSTANCE_PATH,
      switchTo: { id: ORG_B, name: 'Пекарня' },
    });
  });

  it('organization_id верхнего уровня важнее payload', () => {
    const p = perms([org(ORG_A, 'Кофейня'), org(ORG_B, 'Пекарня')]);
    const n = notification({
      type: 'subscription_expiring',
      organization_id: ORG_B,
      payload: { organization_id: ORG_A },
    });
    expect(resolveNotificationTarget(n, p, ORG_A)).toMatchObject({
      switchTo: { id: ORG_B, name: 'Пекарня' },
    });
  });

  it('организация без кабинета или неизвестная — без навигации', () => {
    const p = perms([org(ORG_A, 'Кофейня'), org(ORG_B, 'Пекарня', { my_role: 'employee' })]);
    expect(
      resolveNotificationTarget(
        checklist('checklist_overdue', { organization_id: ORG_B }),
        p,
        ORG_A,
      ),
    ).toEqual({ kind: 'none' });
    expect(
      resolveNotificationTarget(checklist('checklist_overdue', { organization_id: 'x' }), p, ORG_A),
    ).toEqual({ kind: 'none' });
  });

  it('super_admin без выбранного кабинета: открывает кабинет организации из списка', () => {
    const p = perms([org(ORG_B, 'Пекарня', { my_role: null })], 'super_admin');
    const n = notification({ type: 'subscription_suspended', payload: { organization_id: ORG_B } });
    expect(resolveNotificationTarget(n, p, null)).toEqual({
      kind: 'navigate',
      path: '/tariff',
      switchTo: { id: ORG_B, name: 'Пекарня' },
    });
  });
});

describe('notificationOrgLabel', () => {
  const p = perms([org(ORG_A, 'Кофейня'), org(ORG_B, 'Пекарня')]);

  it('название чужой организации, null для текущей и для уведомления без организации', () => {
    expect(
      notificationOrgLabel(checklist('checklist_overdue', { organization_id: ORG_B }), p, ORG_A),
    ).toBe('Пекарня');
    expect(notificationOrgLabel(checklist('checklist_overdue'), p, ORG_A)).toBeNull();
    expect(notificationOrgLabel(notification({ type: 'test_assigned' }), p, ORG_A)).toBeNull();
  });

  it('неизвестная организация — общая метка', () => {
    expect(
      notificationOrgLabel(checklist('checklist_overdue', { organization_id: 'gone' }), p, ORG_A),
    ).toBe('Другая организация');
  });
});
