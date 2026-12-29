import { describe, expect, it, vi } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import {
  applyPreferencePatch,
  createPreferencesMutationTracker,
  groupNotificationPreferences,
  isMarkAllReadDisabled,
  orgRoleLabel,
  parseNotificationPreferenceOrg,
  parseNotificationPreferences,
  parseNotificationsTab,
  type NotificationPreferenceOrg,
  type NotificationPreferencesList,
} from './preferencesModel';
import { executePreferenceUpdate, NOTIFICATION_PREFERENCES_KEY } from './hooks';

const ADMIN_GROUPS = [
  'manager_checklists',
  'subscription',
  'employee_checklists',
  'employee_shifts',
  'employee_tests',
  'employee_adjustments',
  'employee_penalties',
] as const;

const EMPLOYEE_GROUPS = [
  'employee_checklists',
  'employee_shifts',
  'employee_tests',
  'employee_adjustments',
  'employee_penalties',
] as const;

const makeOrg = (
  overrides: Partial<NotificationPreferenceOrg> = {},
): NotificationPreferenceOrg => ({
  organization_id: 'org-1',
  organization_name: 'Кофейня Центр',
  my_role: 'admin',
  enabled: true,
  available_groups: [...ADMIN_GROUPS],
  groups: {
    manager_checklists: true,
    subscription: true,
    employee_checklists: true,
    employee_shifts: true,
    employee_tests: true,
    employee_adjustments: true,
    employee_penalties: true,
  },
  ...overrides,
});

describe('parseNotificationPreferences / parseNotificationPreferenceOrg', () => {
  it('разбирает корректный ответ GET /notifications/preferences и отфильтровывает неизвестные группы', () => {
    const parsed = parseNotificationPreferences({
      items: [
        {
          organization_id: 'org-1',
          organization_name: 'Кофейня Центр',
          my_role: 'admin',
          enabled: true,
          available_groups: [
            'manager_checklists',
            'unknown_future_group',
            'subscription',
            'manager_checklists',
            'employee_shifts',
          ],
          groups: {
            manager_checklists: true,
            subscription: false,
            unknown_future_group: false,
            // employee_shifts опущен — нормализуется в true
          },
        },
        {
          organization_id: 'org-2',
          organization_name: 'Пекарня',
          my_role: 'owner',
          enabled: false,
          available_groups: ['manager_checklists', 'subscription'],
          groups: { manager_checklists: false, subscription: true },
        },
        // Битый элемент без organization_id отбрасывается
        { organization_name: 'Без ID', my_role: 'employee', enabled: true },
      ],
    });

    expect(parsed.items).toHaveLength(2);
    expect(parsed.items[0]).toEqual({
      organization_id: 'org-1',
      organization_name: 'Кофейня Центр',
      my_role: 'admin',
      enabled: true,
      available_groups: ['manager_checklists', 'subscription', 'employee_shifts'],
      groups: {
        manager_checklists: true,
        subscription: false,
        employee_shifts: true,
      },
    });
    expect(parsed.items[1]).toEqual({
      organization_id: 'org-2',
      organization_name: 'Пекарня',
      my_role: 'owner',
      enabled: false,
      available_groups: ['manager_checklists', 'subscription'],
      groups: { manager_checklists: false, subscription: true },
    });
  });

  it('безопасно обрабатывает заглушки и некорректные формы ответа', () => {
    expect(parseNotificationPreferences(null)).toEqual({ items: [] });
    expect(parseNotificationPreferences({})).toEqual({ items: [] });
    expect(parseNotificationPreferenceOrg(null)).toBeNull();
    expect(parseNotificationPreferenceOrg({ organization_id: '' })).toBeNull();
    expect(
      parseNotificationPreferenceOrg({
        organization_id: 'org-x',
        organization_name: 'X',
        my_role: 'strange_role',
        available_groups: ['future_only'],
        groups: { future_only: false },
      }),
    ).toEqual({
      organization_id: 'org-x',
      organization_name: 'X',
      my_role: 'employee',
      enabled: true,
      available_groups: [],
      groups: {},
    });
  });
});

describe('groupNotificationPreferences', () => {
  it('owner (только руководительские группы): одна секция без подзаголовка', () => {
    const sections = groupNotificationPreferences(['manager_checklists', 'subscription']);
    expect(sections).toHaveLength(1);
    expect(sections[0].category).toBe('manager');
    expect(sections[0].title).toBeNull();
    expect(sections[0].groups.map((g) => g.key)).toEqual(['manager_checklists', 'subscription']);
  });

  it('admin (руководительские + рабочие): две секции с подзаголовками', () => {
    const sections = groupNotificationPreferences(ADMIN_GROUPS);
    expect(sections).toHaveLength(2);
    expect(sections[0].category).toBe('manager');
    expect(sections[0].title).toBe('Руководителю');
    expect(sections[0].groups.map((g) => g.key)).toEqual(['manager_checklists', 'subscription']);
    expect(sections[1].category).toBe('employee');
    expect(sections[1].title).toBe('Мои рабочие уведомления');
    expect(sections[1].groups.map((g) => g.key)).toEqual([...EMPLOYEE_GROUPS]);
  });

  it('employee без профиля доступа (только рабочие): одна секция без подзаголовка', () => {
    const sections = groupNotificationPreferences(EMPLOYEE_GROUPS);
    expect(sections).toHaveLength(1);
    expect(sections[0].category).toBe('employee');
    expect(sections[0].title).toBeNull();
    expect(sections[0].groups.map((g) => g.key)).toEqual([...EMPLOYEE_GROUPS]);
  });

  it('employee с профилем checklist_instances >= view: две секции («Руководителю» + «Мои рабочие уведомления»)', () => {
    const sections = groupNotificationPreferences(['manager_checklists', ...EMPLOYEE_GROUPS]);
    expect(sections).toHaveLength(2);
    expect(sections[0].title).toBe('Руководителю');
    expect(sections[0].groups.map((g) => g.key)).toEqual(['manager_checklists']);
    expect(sections[1].title).toBe('Мои рабочие уведомления');
    expect(sections[1].groups.map((g) => g.key)).toEqual([...EMPLOYEE_GROUPS]);
  });

  it('игнорирует неизвестные группы и дубли', () => {
    const sections = groupNotificationPreferences([
      'future_1',
      'employee_shifts',
      'employee_shifts',
      'future_2',
    ]);
    expect(sections).toHaveLength(1);
    expect(sections[0].title).toBeNull();
    expect(sections[0].groups.map((g) => g.key)).toEqual(['employee_shifts']);
    expect(groupNotificationPreferences(['future_only'])).toEqual([]);
  });
});

describe('вспомогательные функции вкладки, ролей и кнопки «Прочитать все»', () => {
  it('parseNotificationsTab и orgRoleLabel', () => {
    expect(parseNotificationsTab(null)).toBe('feed');
    expect(parseNotificationsTab('feed')).toBe('feed');
    expect(parseNotificationsTab('settings')).toBe('settings');
    expect(parseNotificationsTab('unknown')).toBe('feed');

    expect(orgRoleLabel('owner')).toBe('Владелец');
    expect(orgRoleLabel('admin')).toBe('Администратор');
    expect(orgRoleLabel('employee')).toBe('Сотрудник');
  });

  it('isMarkAllReadDisabled не блокирует ложно при наличии непрочитанных на выборке или unreadCount > 0', () => {
    expect(
      isMarkAllReadDisabled({ markingAll: false, unreadCount: 0, hasUnreadOnPage: false }),
    ).toBe(true);
    expect(
      isMarkAllReadDisabled({ markingAll: false, unreadCount: 0, hasUnreadOnPage: true }),
    ).toBe(false);
    expect(
      isMarkAllReadDisabled({ markingAll: false, unreadCount: 3, hasUnreadOnPage: false }),
    ).toBe(false);
    expect(
      isMarkAllReadDisabled({ markingAll: false, unreadCount: null, hasUnreadOnPage: false }),
    ).toBe(false);
    expect(isMarkAllReadDisabled({ markingAll: true, unreadCount: 5, hasUnreadOnPage: true })).toBe(
      true,
    );
  });
});

describe('applyPreferencePatch и executePreferenceUpdate (оптимистичное обновление, гонки, откат)', () => {
  it('applyPreferencePatch обновляет enabled и отдельные groups без мутации исходного списка', () => {
    const initial: NotificationPreferencesList = { items: [makeOrg()] };
    const next = applyPreferencePatch(initial, 'org-1', {
      groups: { subscription: false },
    });
    expect(next.items[0].groups.subscription).toBe(false);
    expect(next.items[0].groups.manager_checklists).toBe(true);
    expect(initial.items[0].groups.subscription).toBe(true);
  });

  it('параллельные клики по двум разным группам не теряют изменения даже при переупорядочивании ответов', async () => {
    const queryClient = new QueryClient();
    const initialOrg = makeOrg();
    queryClient.setQueryData<NotificationPreferencesList>(NOTIFICATION_PREFERENCES_KEY, {
      items: [initialOrg],
    });
    const tracker = createPreferencesMutationTracker();
    const notify = vi.fn();

    const resolvers: Array<(value: unknown) => void> = [];
    const patchPreferences = vi.fn(
      () =>
        new Promise((resolve) => {
          resolvers.push(resolve);
        }),
    );

    const p1 = executePreferenceUpdate(
      { queryClient, tracker, patchPreferences, notify },
      'org-1',
      { groups: { manager_checklists: false } },
    );
    const p2 = executePreferenceUpdate(
      { queryClient, tracker, patchPreferences, notify },
      'org-1',
      { groups: { subscription: false } },
    );

    // Оба клика применены оптимистично сразу.
    const optimistic = queryClient.getQueryData<NotificationPreferencesList>(
      NOTIFICATION_PREFERENCES_KEY,
    );
    expect(optimistic?.items[0].groups.manager_checklists).toBe(false);
    expect(optimistic?.items[0].groups.subscription).toBe(false);

    // Ответ на 2-й запрос пришёл раньше 1-го (с обеими изменениями).
    resolvers[1](
      makeOrg({
        groups: { ...initialOrg.groups, manager_checklists: false, subscription: false },
      }),
    );
    await p2;

    // Ответ на 1-й запрос пришёл позже и содержит старое subscription: true.
    resolvers[0](
      makeOrg({
        groups: { ...initialOrg.groups, manager_checklists: false, subscription: true },
      }),
    );
    await p1;

    // Более ранний ответ НЕ затёр изменение subscription из 2-го клика.
    const finalState = queryClient.getQueryData<NotificationPreferencesList>(
      NOTIFICATION_PREFERENCES_KEY,
    );
    expect(finalState?.items[0].groups.manager_checklists).toBe(false);
    expect(finalState?.items[0].groups.subscription).toBe(false);
    expect(notify).not.toHaveBeenCalled();
  });

  it('при ошибке PATCH откатывает только провалившееся поле и показывает notify(error)', async () => {
    const queryClient = new QueryClient();
    const initialOrg = makeOrg();
    queryClient.setQueryData<NotificationPreferencesList>(NOTIFICATION_PREFERENCES_KEY, {
      items: [initialOrg],
    });
    const tracker = createPreferencesMutationTracker();
    const notify = vi.fn();

    let rejectFirst: (err: Error) => void = () => undefined;
    let resolveSecond: (value: unknown) => void = () => undefined;
    const patchPreferences = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise((_, reject) => {
            rejectFirst = reject;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveSecond = resolve;
          }),
      );

    const p1 = executePreferenceUpdate(
      { queryClient, tracker, patchPreferences, notify },
      'org-1',
      { groups: { subscription: false } },
    );
    const p2 = executePreferenceUpdate(
      { queryClient, tracker, patchPreferences, notify },
      'org-1',
      { groups: { manager_checklists: false } },
    );

    // Первый запрос упал, второй прошёл успешно.
    rejectFirst(new Error('Сервер недоступен'));
    const ok1 = await p1;
    expect(ok1).toBe(false);

    resolveSecond(
      makeOrg({
        groups: { ...initialOrg.groups, manager_checklists: false, subscription: true },
      }),
    );
    const ok2 = await p2;
    expect(ok2).toBe(true);

    const finalState = queryClient.getQueryData<NotificationPreferencesList>(
      NOTIFICATION_PREFERENCES_KEY,
    );
    expect(finalState?.items[0].groups.subscription).toBe(true);
    expect(finalState?.items[0].groups.manager_checklists).toBe(false);
    expect(notify).toHaveBeenCalledWith('Сервер недоступен', { type: 'error' });
  });
});
