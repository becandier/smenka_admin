import { describe, expect, it, vi } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import {
  applyPreferencePatch,
  createPreferencesMutationTracker,
  groupNotificationPreferences,
  isMarkAllReadDisabled,
  notificationsFeedReducer,
  orgRoleLabel,
  parseNotificationPreferenceOrg,
  parseNotificationPreferences,
  parseNotificationsTab,
  resolveActiveOrgFilter,
  type NotificationPreferenceOrg,
  type NotificationPreferencesList,
} from './preferencesModel';
import {
  executePreferenceUpdate,
  getPreferencesMutationTracker,
  NOTIFICATION_PREFERENCES_KEY,
} from './hooks';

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

const flushMicrotasks = async () => {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
};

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

describe('вспомогательные функции вкладки, ролей, ленты и кнопки «Прочитать все»', () => {
  it('parseNotificationsTab и orgRoleLabel', () => {
    expect(parseNotificationsTab(null)).toBe('feed');
    expect(parseNotificationsTab('feed')).toBe('feed');
    expect(parseNotificationsTab('settings')).toBe('settings');
    expect(parseNotificationsTab('unknown')).toBe('feed');

    expect(orgRoleLabel('owner')).toBe('Владелец');
    expect(orgRoleLabel('admin')).toBe('Администратор');
    expect(orgRoleLabel('employee')).toBe('Сотрудник');
  });

  it('notificationsFeedReducer сбрасывает pageIndex на 0 при смене организации, unreadOnly и perPage', () => {
    const start = { pageIndex: 3, perPage: 20, unreadOnly: false, selectedOrgId: '' };
    expect(notificationsFeedReducer(start, { type: 'setOrg', organizationId: 'org-2' })).toEqual({
      pageIndex: 0,
      perPage: 20,
      unreadOnly: false,
      selectedOrgId: 'org-2',
    });
    expect(notificationsFeedReducer(start, { type: 'setUnreadOnly', unreadOnly: true })).toEqual({
      pageIndex: 0,
      perPage: 20,
      unreadOnly: true,
      selectedOrgId: '',
    });
    expect(notificationsFeedReducer(start, { type: 'setPerPage', perPage: 50 })).toEqual({
      pageIndex: 0,
      perPage: 50,
      unreadOnly: false,
      selectedOrgId: '',
    });
    expect(notificationsFeedReducer(start, { type: 'setPageIndex', pageIndex: 1 })).toEqual({
      pageIndex: 1,
      perPage: 20,
      unreadOnly: false,
      selectedOrgId: '',
    });
  });

  it('resolveActiveOrgFilter возвращает пустую строку при 0/1 org или неизвестном id', () => {
    expect(resolveActiveOrgFilter([], 'org-1')).toBe('');
    expect(resolveActiveOrgFilter([{ id: 'org-1' }], 'org-1')).toBe('');
    expect(resolveActiveOrgFilter([{ id: 'org-1' }, { id: 'org-2' }], 'org-2')).toBe('org-2');
    expect(resolveActiveOrgFilter([{ id: 'org-1' }, { id: 'org-2' }], 'org-missing')).toBe('');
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

describe('applyPreferencePatch, трекер мутаций и executePreferenceUpdate', () => {
  it('applyPreferencePatch обновляет enabled и отдельные groups без мутации исходного списка', () => {
    const initial: NotificationPreferencesList = { items: [makeOrg()] };
    const next = applyPreferencePatch(initial, 'org-1', {
      groups: { subscription: false },
    });
    expect(next.items[0].groups.subscription).toBe(false);
    expect(next.items[0].groups.manager_checklists).toBe(true);
    expect(initial.items[0].groups.subscription).toBe(true);
  });

  it('сериализует сетевые PATCH одной организации строго в порядке кликов, сохраняя мгновенный оптимистичный кэш', async () => {
    const queryClient = new QueryClient();
    const initialOrg = makeOrg();
    queryClient.setQueryData<NotificationPreferencesList>(NOTIFICATION_PREFERENCES_KEY, {
      items: [initialOrg],
    });
    const tracker = getPreferencesMutationTracker(queryClient);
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

    // Оба клика применены оптимистично синхронно.
    const optimistic = queryClient.getQueryData<NotificationPreferencesList>(
      NOTIFICATION_PREFERENCES_KEY,
    );
    expect(optimistic?.items[0].groups.manager_checklists).toBe(false);
    expect(optimistic?.items[0].groups.subscription).toBe(false);

    // В сеть ушёл только 1-й PATCH; 2-й ждёт его завершения в очереди организации.
    await flushMicrotasks();
    expect(patchPreferences).toHaveBeenCalledTimes(1);
    expect(patchPreferences).toHaveBeenNthCalledWith(1, 'org-1', {
      groups: { manager_checklists: false },
    });

    // Завершается 1-й PATCH (сервер ещё не видел 2-й → subscription: true).
    resolvers[0](
      makeOrg({
        groups: { ...initialOrg.groups, manager_checklists: false, subscription: true },
      }),
    );
    await p1;
    await flushMicrotasks();

    // Оптимистичное subscription: false не мигнуло обратно, и стартовал 2-й PATCH.
    const between = queryClient.getQueryData<NotificationPreferencesList>(
      NOTIFICATION_PREFERENCES_KEY,
    );
    expect(between?.items[0].groups.manager_checklists).toBe(false);
    expect(between?.items[0].groups.subscription).toBe(false);
    expect(patchPreferences).toHaveBeenCalledTimes(2);
    expect(patchPreferences).toHaveBeenNthCalledWith(2, 'org-1', {
      groups: { subscription: false },
    });

    resolvers[1](
      makeOrg({
        groups: { ...initialOrg.groups, manager_checklists: false, subscription: false },
      }),
    );
    await p2;

    const finalState = queryClient.getQueryData<NotificationPreferencesList>(
      NOTIFICATION_PREFERENCES_KEY,
    );
    expect(finalState?.items[0].groups.manager_checklists).toBe(false);
    expect(finalState?.items[0].groups.subscription).toBe(false);
    expect(notify).not.toHaveBeenCalled();
  });

  it('двойной быстрый клик по одному тумблеру (true → false → true): успех при переупорядочивании ответов', () => {
    const tracker = createPreferencesMutationTracker();
    const initial: NotificationPreferencesList = { items: [makeOrg({ enabled: true })] };

    const snap1 = tracker.begin(initial, 'org-1', { enabled: false });
    const afterClick1 = applyPreferencePatch(initial, 'org-1', { enabled: false });
    const snap2 = tracker.begin(afterClick1, 'org-1', { enabled: true });
    const afterClick2 = applyPreferencePatch(afterClick1, 'org-1', { enabled: true });
    expect(afterClick2.items[0].enabled).toBe(true);

    // Ответ 2-го запроса пришёл раньше 1-го.
    const afterResp2 = tracker.mergeServerResponse(afterClick2, snap2, makeOrg({ enabled: true }));
    expect(afterResp2?.items[0].enabled).toBe(false); // snap1 ещё в pending? Нет, проверяем:
    // В прямом тесте без очереди, пока snap1 не завершён, pending содержит snap1 (false),
    // а после завершения snap1 (seq=1 < lastConfirmedSeq=2) подтверждённое true из snap2 побеждает!
    const afterResp1 = tracker.mergeServerResponse(afterResp2, snap1, makeOrg({ enabled: false }));
    expect(afterResp1?.items[0].enabled).toBe(true);
  });

  it('двойной быстрый клик по одному тумблеру (true → false → true): двойной сбой в прямом порядке возвращает true', async () => {
    const queryClient = new QueryClient();
    queryClient.setQueryData<NotificationPreferencesList>(NOTIFICATION_PREFERENCES_KEY, {
      items: [makeOrg({ enabled: true })],
    });
    const tracker = getPreferencesMutationTracker(queryClient);
    const notify = vi.fn();

    const patchPreferences = vi
      .fn()
      .mockRejectedValueOnce(new Error('500 #1'))
      .mockRejectedValueOnce(new Error('500 #2'));

    const p1 = executePreferenceUpdate(
      { queryClient, tracker, patchPreferences, notify },
      'org-1',
      { enabled: false },
    );
    const p2 = executePreferenceUpdate(
      { queryClient, tracker, patchPreferences, notify },
      'org-1',
      { enabled: true },
    );

    expect(await p1).toBe(false);
    expect(await p2).toBe(false);

    // Не залипает в false — возвращается к подтверждённому сервером true.
    const finalState = queryClient.getQueryData<NotificationPreferencesList>(
      NOTIFICATION_PREFERENCES_KEY,
    );
    expect(finalState?.items[0].enabled).toBe(true);
    expect(notify).toHaveBeenCalledTimes(2);
  });

  it('двойной быстрый клик по одному тумблеру (true → false → true): двойной сбой в обратном порядке возвращает true', () => {
    const tracker = createPreferencesMutationTracker();
    const initial: NotificationPreferencesList = { items: [makeOrg({ enabled: true })] };

    const snap1 = tracker.begin(initial, 'org-1', { enabled: false });
    const afterClick1 = applyPreferencePatch(initial, 'org-1', { enabled: false });
    const snap2 = tracker.begin(afterClick1, 'org-1', { enabled: true });
    const afterClick2 = applyPreferencePatch(afterClick1, 'org-1', { enabled: true });

    // Сначала откатывается 2-й клик (1-й ещё в полёте → UI показывает false),
    // затем откатывается 1-й → pending пуст → возврат к confirmedValue = true.
    const afterRollback2 = tracker.rollback(afterClick2, snap2);
    expect(afterRollback2?.items[0].enabled).toBe(false);

    const afterRollback1 = tracker.rollback(afterRollback2, snap1);
    expect(afterRollback1?.items[0].enabled).toBe(true);
  });

  it('двойной быстрый клик (true → false → true): 1-й успешен, 2-й упал → откат к подтверждённому false', async () => {
    const queryClient = new QueryClient();
    queryClient.setQueryData<NotificationPreferencesList>(NOTIFICATION_PREFERENCES_KEY, {
      items: [makeOrg({ enabled: true })],
    });
    const tracker = getPreferencesMutationTracker(queryClient);
    const notify = vi.fn();

    const patchPreferences = vi
      .fn()
      .mockResolvedValueOnce(makeOrg({ enabled: false }))
      .mockRejectedValueOnce(new Error('Сеть пропала'));

    const p1 = executePreferenceUpdate(
      { queryClient, tracker, patchPreferences, notify },
      'org-1',
      { enabled: false },
    );
    const p2 = executePreferenceUpdate(
      { queryClient, tracker, patchPreferences, notify },
      'org-1',
      { enabled: true },
    );

    expect(await p1).toBe(true);
    expect(await p2).toBe(false);

    const finalState = queryClient.getQueryData<NotificationPreferencesList>(
      NOTIFICATION_PREFERENCES_KEY,
    );
    expect(finalState?.items[0].enabled).toBe(false);
    expect(notify).toHaveBeenCalledWith('Сеть пропала', { type: 'error' });
  });

  it('при ошибке PATCH откатывает только провалившееся поле, не теряя второе успешное поле', async () => {
    const queryClient = new QueryClient();
    const initialOrg = makeOrg();
    queryClient.setQueryData<NotificationPreferencesList>(NOTIFICATION_PREFERENCES_KEY, {
      items: [initialOrg],
    });
    const tracker = getPreferencesMutationTracker(queryClient);
    const notify = vi.fn();

    const patchPreferences = vi
      .fn()
      .mockRejectedValueOnce(new Error('Сервер недоступен'))
      .mockResolvedValueOnce(
        makeOrg({
          groups: { ...initialOrg.groups, manager_checklists: false, subscription: true },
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

    expect(await p1).toBe(false);
    expect(await p2).toBe(true);

    const finalState = queryClient.getQueryData<NotificationPreferencesList>(
      NOTIFICATION_PREFERENCES_KEY,
    );
    expect(finalState?.items[0].groups.subscription).toBe(true);
    expect(finalState?.items[0].groups.manager_checklists).toBe(false);
    expect(notify).toHaveBeenCalledWith('Сервер недоступен', { type: 'error' });
  });

  it('защита от фонового GET: cancelQueries + applyPendingToList не перезатирают in-flight PATCH, а трекер привязан к QueryClient', async () => {
    const queryClient = new QueryClient();
    const otherClient = new QueryClient();
    const tracker = getPreferencesMutationTracker(queryClient);
    expect(getPreferencesMutationTracker(queryClient)).toBe(tracker);
    expect(getPreferencesMutationTracker(otherClient)).not.toBe(tracker);

    const initialOrg = makeOrg({ enabled: true });
    queryClient.setQueryData<NotificationPreferencesList>(NOTIFICATION_PREFERENCES_KEY, {
      items: [initialOrg],
    });

    const cancelSpy = vi.spyOn(queryClient, 'cancelQueries');
    let resolvePatch: (value: unknown) => void = () => undefined;
    const patchPreferences = vi.fn(
      () =>
        new Promise((resolve) => {
          resolvePatch = resolve;
        }),
    );

    const pendingPatch = executePreferenceUpdate(
      { queryClient, tracker, patchPreferences, notify: vi.fn() },
      'org-1',
      { enabled: false },
    );
    await flushMicrotasks();

    expect(cancelSpy).toHaveBeenCalledWith({ queryKey: NOTIFICATION_PREFERENCES_KEY });

    // Пока PATCH в полёте, приходит фоновый GET со старым enabled=true и свежим subscription=false.
    const mergedGet = tracker.applyPendingToList({
      items: [
        makeOrg({
          enabled: true,
          groups: { ...initialOrg.groups, subscription: false },
        }),
      ],
    });
    // In-flight enabled=false защищено от перезатирания, незатронутое поле приняло свежий GET.
    expect(mergedGet.items[0].enabled).toBe(false);
    expect(mergedGet.items[0].groups.subscription).toBe(false);

    resolvePatch(
      makeOrg({
        enabled: false,
        groups: { ...initialOrg.groups, subscription: false },
      }),
    );
    await pendingPatch;
  });
});
