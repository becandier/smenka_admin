// Тесты дорожки admin фичи notification_preferences (admin.md, раздел «Тесты»):
// - dataProvider: getNotifications/markAllNotificationsRead с organization_id,
//   getNotificationPreferences, updateNotificationPreferences;
// - вкладка «Настройки»: 2 организации, дизейбл групп при enabled=false, минимальный PATCH,
//   откат и нотификация при ошибке, состояния loading/error/empty и карточка PushToggle;
// - вкладка «Лента»: фильтр по организациям (все организации из permissions, скрыт при 0/1),
//   смена организации сбрасывает offset → 0, клик по «Прочитать все» передаёт organization_id;
// - колокольчик: реальный клик по кнопке «Настройки уведомлений» → закрытие + /notifications?tab=settings;
// - левое меню: секция «Личное» с пунктом «Уведомления» и бейджем, видна без прав кабинета.
import type { ReactElement, ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient } from '@tanstack/react-query';
import { AdminContext, memoryStore, type AuthProvider, type DataProvider } from 'react-admin';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const fetchMock = vi.hoisted(() => vi.fn());
const pushState = vi.hoisted(() => ({
  available: false,
  permission: 'default',
  registered: false,
  disabledByUser: false,
  bannerSnoozed: false,
  busy: false,
  enable: vi.fn().mockResolvedValue(undefined),
  disable: vi.fn().mockResolvedValue(undefined),
  dismissBanner: vi.fn(),
}));
const currentOrgState = vi.hoisted(() => ({
  org: null as { id: string; name: string } | null,
}));
const permissionsState = vi.hoisted(() => ({
  role: 'user',
  organizations: [] as Array<{
    id: string;
    name: string;
    my_role: string | null;
    my_permissions: Record<string, string>;
    my_access_profile: null;
  }>,
}));

vi.mock('../providers/tokenRefresh', () => ({ fetchWithAuthRetry: fetchMock }));
vi.mock('../push/context', () => ({ usePush: () => pushState }));
vi.mock('../orgContext', () => ({
  useCurrentOrg: () => ({ org: currentOrgState.org, setOrg: vi.fn() }),
}));

import { dataProvider } from '../providers/dataProvider';
import { i18nProvider } from '../i18n';
import { htmlText, silenceServerLayoutEffectWarnings } from '../testing/renderListPage';
import { NOTIFICATIONS_PATH, NOTIFICATIONS_SETTINGS_PATH } from './model';
import {
  LISTS_KEY,
  NOTIFICATIONS_KEY,
  NOTIFICATION_PREFERENCES_KEY,
  UNREAD_COUNT_KEY,
  executeMarkAllNotificationsRead,
  executePreferenceUpdate,
  getPreferencesMutationTracker,
} from './hooks';
import {
  createBellNavigationHandlers,
  notificationsFeedReducer,
  resolveActiveOrgFilter,
  type NotificationPreferenceOrg,
  type NotificationPreferencesList,
} from './preferencesModel';
import { NotificationPreferenceCard, NotificationSettingsView } from './NotificationSettingsTab';
import {
  NotificationsFeedTab,
  NotificationsFeedView,
  NotificationsPage,
} from './NotificationsPage';
import { BellPopoverView } from './NotificationBell';
import { MyMenu } from '../layout/Layout';

silenceServerLayoutEffectWarnings();

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

const ORG_ADMIN: NotificationPreferenceOrg = {
  organization_id: 'org-1',
  organization_name: 'Кофейня Центр',
  my_role: 'admin',
  enabled: true,
  available_groups: [
    'manager_checklists',
    'subscription',
    'employee_checklists',
    'employee_shifts',
    'employee_tests',
    'employee_adjustments',
    'employee_penalties',
  ],
  groups: {
    manager_checklists: true,
    subscription: false,
    employee_checklists: true,
    employee_shifts: true,
    employee_tests: true,
    employee_adjustments: true,
    employee_penalties: true,
  },
};

const ORG_OWNER_DISABLED: NotificationPreferenceOrg = {
  organization_id: 'org-2',
  organization_name: 'Пекарня Север',
  my_role: 'owner',
  enabled: false,
  available_groups: ['manager_checklists', 'subscription'],
  groups: {
    manager_checklists: true,
    subscription: false,
  },
};

// Поиск React-элементов в дереве (без jsdom) для проверки реальных обработчиков onChange/onClick.
const collectElements = (
  node: ReactNode,
  predicate: (el: ReactElement<Record<string, unknown>>) => boolean,
  acc: Array<ReactElement<Record<string, unknown>>> = [],
): Array<ReactElement<Record<string, unknown>>> => {
  if (!node || typeof node !== 'object') return acc;
  if (Array.isArray(node)) {
    for (const child of node) collectElements(child, predicate, acc);
    return acc;
  }
  const el = node as ReactElement<Record<string, unknown>>;
  if (el.props) {
    if (predicate(el)) acc.push(el);
    if ('children' in el.props) {
      collectElements(el.props.children as ReactNode, predicate, acc);
    }
  }
  return acc;
};

const renderWithAdmin = (
  element: ReactElement,
  options: {
    url?: string;
    seed?: (queryClient: QueryClient) => void;
    dp?: Partial<DataProvider> & Record<string, unknown>;
  } = {},
): { html: string; queryClient: QueryClient } => {
  const queryClient = new QueryClient();
  queryClient.setQueryDefaults(['auth', 'checkAuth'], { initialData: true });
  queryClient.setQueryDefaults(['auth', 'getPermissions'], {
    initialData: permissionsState,
  });
  queryClient.setQueryData(['auth', 'getPermissions', {}], permissionsState);
  options.seed?.(queryClient);

  const authProvider = {
    login: () => Promise.resolve(),
    logout: () => Promise.resolve(),
    checkAuth: () => Promise.resolve(),
    checkError: () => Promise.resolve(),
    getPermissions: () => Promise.resolve(permissionsState),
  } as unknown as AuthProvider;

  const html = renderToStaticMarkup(
    <MemoryRouter initialEntries={[options.url ?? '/notifications']}>
      <AdminContext
        authProvider={authProvider}
        dataProvider={
          {
            getList: () => Promise.resolve({ data: [], total: 0 }),
            getNotifications: () => Promise.resolve({ items: [], total: 0 }),
            getUnreadNotificationsCount: () => Promise.resolve({ count: 0 }),
            markAllNotificationsRead: () => Promise.resolve({ updated: 0 }),
            getNotificationPreferences: () => Promise.resolve({ items: [] }),
            updateNotificationPreferences: () => Promise.resolve(ORG_ADMIN),
            ...options.dp,
          } as unknown as DataProvider
        }
        queryClient={queryClient}
        i18nProvider={i18nProvider}
        store={memoryStore({ locale: 'ru' })}
      >
        {element}
      </AdminContext>
    </MemoryRouter>,
  );
  return { html, queryClient };
};

beforeEach(() => {
  fetchMock.mockReset();
  pushState.available = false;
  pushState.registered = false;
  pushState.disabledByUser = false;
  pushState.permission = 'default';
  pushState.busy = false;
  currentOrgState.org = null;
  permissionsState.role = 'user';
  permissionsState.organizations = [];
});

describe('dataProvider: методы уведомлений и настроек', () => {
  it('getNotifications передаёт organization_id только когда он задан', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ data: { items: [], total: 0 }, error: null }));

    await dataProvider.getNotifications({ limit: 20, offset: 0, unread: false });
    expect(fetchMock.mock.calls[0][0]).toBe('/notifications?limit=20&offset=0');

    await dataProvider.getNotifications({
      limit: 20,
      offset: 40,
      unread: true,
      organization_id: 'org-2',
    });
    expect(fetchMock.mock.calls[1][0]).toBe(
      '/notifications?limit=20&offset=40&unread=true&organization_id=org-2',
    );
  });

  it('markAllNotificationsRead передаёт organization_id в query-параметре', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ data: { updated: 3 }, error: null }));

    await dataProvider.markAllNotificationsRead();
    expect(fetchMock.mock.calls[0][0]).toBe('/notifications/read-all');
    expect((fetchMock.mock.calls[0][1] as { method: string }).method).toBe('POST');

    await dataProvider.markAllNotificationsRead('org-1');
    expect(fetchMock.mock.calls[1][0]).toBe('/notifications/read-all?organization_id=org-1');
    expect((fetchMock.mock.calls[1][1] as { method: string }).method).toBe('POST');
  });

  it('getNotificationPreferences и updateNotificationPreferences шлют корректные GET и PATCH без хвостового слэша', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ data: { items: [ORG_ADMIN] }, error: null }));
    const list = await dataProvider.getNotificationPreferences();
    expect(fetchMock.mock.calls[0][0]).toBe('/notifications/preferences');
    expect(list).toEqual({ items: [ORG_ADMIN] });

    fetchMock.mockResolvedValueOnce(
      jsonResponse({ data: { ...ORG_ADMIN, enabled: false }, error: null }),
    );
    await dataProvider.updateNotificationPreferences('org-1', { enabled: false });
    expect(fetchMock.mock.calls[1][0]).toBe('/notifications/preferences/org-1');
    expect(fetchMock.mock.calls[1][1]).toMatchObject({
      method: 'PATCH',
      body: JSON.stringify({ enabled: false }),
    });

    fetchMock.mockResolvedValueOnce(jsonResponse({ data: ORG_ADMIN, error: null }));
    await dataProvider.updateNotificationPreferences('org-1', {
      groups: { subscription: false },
    });
    expect(fetchMock.mock.calls[2][0]).toBe('/notifications/preferences/org-1');
    expect(fetchMock.mock.calls[2][1]).toMatchObject({
      method: 'PATCH',
      body: JSON.stringify({ groups: { subscription: false } }),
    });
  });
});

describe('Вкладка «Настройки» (NotificationSettingsView и NotificationPreferenceCard)', () => {
  it('отображает 2 организации с ролями, подзаголовками по категориям и дизейблом групп при enabled=false', () => {
    const html = renderToStaticMarkup(
      <NotificationSettingsView
        data={{ items: [ORG_ADMIN, ORG_OWNER_DISABLED] }}
        isPending={false}
        isError={false}
        onRetry={vi.fn()}
        onToggleOrg={vi.fn()}
        onToggleGroup={vi.fn()}
      />,
    );
    const plain = htmlText(html);

    expect(plain).toContain('Уведомления по организациям');
    expect(plain).toContain('Кофейня Центр');
    expect(plain).toContain('Администратор');
    expect(plain).toContain('Пекарня Север');
    expect(plain).toContain('Владелец');
    // Подзаголовки есть только один раз — для admin (у owner только руководительские).
    expect(plain.match(/Руководителю/g)?.length).toBe(1);
    expect(plain.match(/Мои рабочие уведомления/g)?.length).toBe(1);
    // Для выключенной организации показана поясняющая подпись.
    expect(plain).toContain(
      'Все уведомления этой организации отключены (не приходят ни в ленту, ни в push)',
    );
    // PushToggle скрыт при available=false — карточка «Этот браузер» не рендерится.
    expect(plain).not.toContain('Этот браузер');

    // Проверяем disabled на тумблерах групп выключенной организации и сохранение их checked.
    const disabledCardHtml = renderToStaticMarkup(
      <NotificationPreferenceCard
        org={ORG_OWNER_DISABLED}
        onToggleOrg={vi.fn()}
        onToggleGroup={vi.fn()}
      />,
    );
    const inputs = [...disabledCardHtml.matchAll(/<input[^>]*type="checkbox"[^>]*>/g)].map(
      (m) => m[0],
    );
    // 1 главный тумблер (не disabled, не checked) + 2 групповых (оба disabled; первый checked, второй нет).
    expect(inputs).toHaveLength(3);
    expect(inputs[0]).not.toContain('disabled');
    expect(inputs[0]).not.toContain('checked');
    expect(inputs[1]).toContain('disabled');
    expect(inputs[1]).toContain('checked');
    expect(inputs[2]).toContain('disabled');
    expect(inputs[2]).not.toContain('checked');
  });

  it('показывает карточку «Этот браузер» с пояснением, когда web push доступен', () => {
    pushState.available = true;
    pushState.registered = true;
    pushState.permission = 'granted';

    const html = renderToStaticMarkup(
      <NotificationSettingsView
        data={{ items: [ORG_ADMIN] }}
        isPending={false}
        isError={false}
        onRetry={vi.fn()}
        onToggleOrg={vi.fn()}
        onToggleGroup={vi.fn()}
      />,
    );
    const plain = htmlText(html);
    expect(plain).toContain('Этот браузер');
    expect(plain).toContain('Push-уведомления в этом браузере');
    expect(plain).toContain(
      'Выключает всплывающие уведомления только в этом браузере. Настройки ниже действуют на все устройства и ленту.',
    );
  });

  it('отображает состояния loading, error (с кнопкой «Повторить») и empty', () => {
    const loadingHtml = renderToStaticMarkup(
      <NotificationSettingsView
        data={null}
        isPending
        isError={false}
        onRetry={vi.fn()}
        onToggleOrg={vi.fn()}
        onToggleGroup={vi.fn()}
      />,
    );
    expect(loadingHtml).toContain('role="progressbar"');

    const errorHtml = renderToStaticMarkup(
      <NotificationSettingsView
        data={null}
        isPending={false}
        isError
        onRetry={vi.fn()}
        onToggleOrg={vi.fn()}
        onToggleGroup={vi.fn()}
      />,
    );
    expect(htmlText(errorHtml)).toContain('Не удалось загрузить настройки уведомлений');
    expect(htmlText(errorHtml)).toContain('Повторить');

    const emptyHtml = renderToStaticMarkup(
      <NotificationSettingsView
        data={{ items: [] }}
        isPending={false}
        isError={false}
        onRetry={vi.fn()}
        onToggleOrg={vi.fn()}
        onToggleGroup={vi.fn()}
      />,
    );
    expect(htmlText(emptyHtml)).toContain('Вы пока не состоите ни в одной организации');
  });

  it('переключение главного тумблера и тумблера группы отправляет минимальный PATCH, а ошибка откатывает и уведомляет', async () => {
    const queryClient = new QueryClient();
    queryClient.setQueryData<NotificationPreferencesList>(NOTIFICATION_PREFERENCES_KEY, {
      items: [ORG_ADMIN, ORG_OWNER_DISABLED],
    });
    const tracker = getPreferencesMutationTracker(queryClient);
    const notify = vi.fn();
    const patchPreferences = vi
      .fn()
      .mockResolvedValueOnce({ ...ORG_ADMIN, enabled: false })
      .mockRejectedValueOnce(new Error('Ошибка сохранения'));

    const pendingPromises: Array<Promise<boolean>> = [];
    const onToggleOrg = (orgId: string, enabled: boolean) => {
      pendingPromises.push(
        executePreferenceUpdate({ queryClient, tracker, patchPreferences, notify }, orgId, {
          enabled,
        }),
      );
    };
    const onToggleGroup = (
      orgId: string,
      group: NotificationPreferenceOrg['available_groups'][number],
      enabled: boolean,
    ) => {
      pendingPromises.push(
        executePreferenceUpdate({ queryClient, tracker, patchPreferences, notify }, orgId, {
          groups: { [group]: enabled },
        }),
      );
    };

    // Вызываем напрямую функцию карточки и дёргаем onChange у главного Switch и у Switch группы.
    const tree = NotificationPreferenceCard({
      org: ORG_ADMIN,
      onToggleOrg,
      onToggleGroup,
    });
    const switches = collectElements(
      tree,
      (el) =>
        typeof el.props.onChange === 'function' &&
        typeof el.props.checked === 'boolean' &&
        Boolean(el.props.inputProps),
    );
    expect(switches.length).toBe(1 + ORG_ADMIN.available_groups.length);

    // 1. Главный тумблер → PATCH { enabled: false }.
    const masterOnChange = switches[0].props.onChange as (e: {
      target: { checked: boolean };
    }) => void;
    masterOnChange({ target: { checked: false } });
    await pendingPromises[0];
    expect(patchPreferences).toHaveBeenNthCalledWith(1, 'org-1', { enabled: false });
    expect(
      queryClient.getQueryData<NotificationPreferencesList>(NOTIFICATION_PREFERENCES_KEY)?.items[0]
        .enabled,
    ).toBe(false);

    // 2. Тумблер группы subscription (индекс 2: master=0, manager_checklists=1, subscription=2) → ошибка → откат + notify.
    const subscriptionOnChange = switches[2].props.onChange as (e: {
      target: { checked: boolean };
    }) => void;
    subscriptionOnChange({ target: { checked: true } });
    // Сразу оптимистично стал true.
    expect(
      queryClient.getQueryData<NotificationPreferencesList>(NOTIFICATION_PREFERENCES_KEY)?.items[0]
        .groups.subscription,
    ).toBe(true);

    await pendingPromises[1];
    expect(patchPreferences).toHaveBeenNthCalledWith(2, 'org-1', {
      groups: { subscription: true },
    });
    // Откат к исходному false + уведомление об ошибке.
    expect(
      queryClient.getQueryData<NotificationPreferencesList>(NOTIFICATION_PREFERENCES_KEY)?.items[0]
        .groups.subscription,
    ).toBe(false);
    expect(notify).toHaveBeenCalledWith('Ошибка сохранения', { type: 'error' });
  });
});

describe('Страница /notifications: вкладки и вкладка «Лента» с фильтром по организации', () => {
  it('синхронизируется с ?tab=feed|settings и скрывает фильтр организации при 0 и 1 организации', () => {
    // 0 организаций — фильтр скрыт.
    permissionsState.organizations = [];
    const { html: zeroOrgsHtml } = renderWithAdmin(<NotificationsPage />, {
      url: '/notifications',
      seed: (qc) => {
        qc.setQueryData(
          [...LISTS_KEY, { limit: 20, offset: 0, unread: false, organization_id: null }],
          { items: [], total: 0 },
        );
      },
    });
    expect(zeroOrgsHtml).not.toContain('notifications-org-filter');

    // 1 организация — фильтр скрыт.
    permissionsState.organizations = [
      {
        id: 'org-1',
        name: 'Единственная',
        my_role: 'employee',
        my_permissions: {},
        my_access_profile: null,
      },
    ];

    const { html: feedHtml } = renderWithAdmin(<NotificationsPage />, {
      url: '/notifications',
      seed: (qc) => {
        qc.setQueryData(
          [...LISTS_KEY, { limit: 20, offset: 0, unread: false, organization_id: null }],
          { items: [], total: 0 },
        );
      },
    });
    const feedText = htmlText(feedHtml);
    expect(feedText).toContain('Лента');
    expect(feedText).toContain('Настройки');
    expect(feedText).toContain('Только непрочитанные');
    expect(feedHtml).not.toContain('notifications-org-filter');

    const { html: settingsHtml } = renderWithAdmin(<NotificationsPage />, {
      url: '/notifications?tab=settings',
      seed: (qc) => {
        qc.setQueryData(NOTIFICATION_PREFERENCES_KEY, { items: [ORG_ADMIN] });
      },
    });
    const settingsText = htmlText(settingsHtml);
    expect(settingsText).toContain('Уведомления по организациям');
    expect(settingsText).toContain('Кофейня Центр');
    expect(settingsText).not.toContain('Только непрочитанные');
  });

  it('при >=2 организациях (включая employee без прав кабинета) показывает селект, сбрасывает offset при смене org и пробрасывает organization_id в «Прочитать все»', async () => {
    const orgs = [
      {
        id: 'org-1',
        name: 'Кофейня Центр',
        my_role: 'admin',
        my_permissions: {},
        my_access_profile: null,
      },
      {
        id: 'org-emp',
        name: 'Точка Сотрудника',
        my_role: 'employee',
        my_permissions: {},
        my_access_profile: null,
      },
    ];
    permissionsState.organizations = orgs;

    const { html, queryClient } = renderWithAdmin(
      <NotificationsFeedTab organizations={orgs} initialOrganizationId="org-emp" />,
      {
        seed: (qc) => {
          qc.setQueryData(UNREAD_COUNT_KEY, 0);
          qc.setQueryData(
            [...LISTS_KEY, { limit: 20, offset: 0, unread: false, organization_id: 'org-emp' }],
            {
              items: [
                {
                  id: 'n-1',
                  type: 'employee_shifts',
                  title: 'Изменена смена',
                  body: null,
                  payload: { organization_id: 'org-emp' },
                  is_read: false,
                  created_at: '2026-12-29T10:00:00Z',
                  organization_id: 'org-emp',
                },
              ],
              total: 1,
            },
          );
        },
      },
    );

    const text = htmlText(html);
    expect(html).toContain('notifications-org-filter');
    expect(text).toContain('Точка Сотрудника');
    expect(text).toContain('Изменена смена');
    // Запрос списка зарегистрирован в кэше ровно с organization_id: 'org-emp'.
    const listQueries = queryClient.getQueryCache().findAll({ queryKey: LISTS_KEY });
    expect(
      listQueries.some((q) => JSON.stringify(q.queryKey).includes('"organization_id":"org-emp"')),
    ).toBe(true);
    // Кнопка «Прочитать все» НЕ заблокирована, т.к. на текущей выборке есть непрочитанное.
    expect(html).not.toMatch(/<button[^>]*disabled[^>]*>[^<]*Прочитать все/);

    // При unreadCount === 0 и пустой выборке кнопка «Прочитать все» заблокирована.
    const { html: emptyOrgHtml } = renderWithAdmin(
      <NotificationsFeedTab organizations={orgs} initialOrganizationId="org-1" />,
      {
        seed: (qc) => {
          qc.setQueryData(UNREAD_COUNT_KEY, 0);
          qc.setQueryData(
            [...LISTS_KEY, { limit: 20, offset: 0, unread: false, organization_id: 'org-1' }],
            { items: [], total: 0 },
          );
        },
      },
    );
    expect(emptyOrgHtml).toMatch(/<button[^>]*disabled=""[^>]*>.*?Прочитать все/);

    // При unreadCount > 0 и пустой текущей странице кнопка активна.
    const { html: hasGlobalUnreadHtml } = renderWithAdmin(
      <NotificationsFeedTab organizations={orgs} initialOrganizationId="org-1" />,
      {
        seed: (qc) => {
          qc.setQueryData(UNREAD_COUNT_KEY, 2);
          qc.setQueryData(
            [...LISTS_KEY, { limit: 20, offset: 0, unread: false, organization_id: 'org-1' }],
            { items: [], total: 0 },
          );
        },
      },
    );
    expect(hasGlobalUnreadHtml).not.toMatch(/<button[^>]*disabled=""[^>]*>.*?Прочитать все/);

    // Интерактивная проверка NotificationsFeedView: смена Select со страницы > 0 сбрасывает
    // pageIndex → 0 (offset → 0), а реальный клик по «Прочитать все» вызывает markAllNotificationsRead('org-emp').
    let feedState = { pageIndex: 2, perPage: 20, unreadOnly: false, selectedOrgId: 'org-1' };
    const markAllSpy = vi.fn().mockResolvedValue({ updated: 1 });
    const notifySpy = vi.fn();
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');
    const markAllPromises: Array<Promise<void>> = [];

    const buildTree = () => {
      const activeOrgId = resolveActiveOrgFilter(orgs, feedState.selectedOrgId);
      return NotificationsFeedView({
        organizations: orgs,
        activeOrgId,
        unreadOnly: feedState.unreadOnly,
        pageIndex: feedState.pageIndex,
        perPage: feedState.perPage,
        page: { items: [], total: 60 },
        isPending: false,
        isError: false,
        markAllDisabled: false,
        orgLabel: () => null,
        labelRowsPerPage: 'Строк на странице:',
        formatDisplayedRows: ({ from, to, count }) => `${from}–${to} из ${count}`,
        onOrgChange: (organizationId) => {
          feedState = notificationsFeedReducer(feedState, { type: 'setOrg', organizationId });
        },
        onUnreadOnlyChange: (unreadOnly) => {
          feedState = notificationsFeedReducer(feedState, { type: 'setUnreadOnly', unreadOnly });
        },
        onMarkAll: () => {
          markAllPromises.push(
            executeMarkAllNotificationsRead(
              { queryClient, markAllNotificationsRead: markAllSpy, notify: notifySpy },
              activeOrgId || null,
            ),
          );
        },
        onOpen: vi.fn(),
        onPageChange: (pageIndex) => {
          feedState = notificationsFeedReducer(feedState, { type: 'setPageIndex', pageIndex });
        },
        onRowsPerPageChange: (perPage) => {
          feedState = notificationsFeedReducer(feedState, { type: 'setPerPage', perPage });
        },
      });
    };

    const initialTree = buildTree();
    const selectEl = collectElements(
      initialTree,
      (el) => el.props.id === 'notifications-org-filter' && typeof el.props.onChange === 'function',
    )[0];
    expect(selectEl).toBeDefined();
    (selectEl.props.onChange as (e: { target: { value: string } }) => void)({
      target: { value: 'org-emp' },
    });

    // Смена организации со страницы 2 сбросила pageIndex → 0 (offset = 0) и выбрала org-emp.
    expect(feedState.selectedOrgId).toBe('org-emp');
    expect(feedState.pageIndex).toBe(0);
    expect(feedState.pageIndex * feedState.perPage).toBe(0);

    // Клик по кнопке «Прочитать все» передаёт выбранный organization_id='org-emp'.
    const updatedTree = buildTree();
    const markAllButton = collectElements(
      updatedTree,
      (el) => el.props.children === 'Прочитать все' && typeof el.props.onClick === 'function',
    )[0];
    expect(markAllButton).toBeDefined();
    (markAllButton.props.onClick as () => void)();
    await Promise.all(markAllPromises);

    expect(markAllSpy).toHaveBeenCalledWith('org-emp');
    expect(notifySpy).toHaveBeenCalledWith('Все уведомления прочитаны', { type: 'info' });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: NOTIFICATIONS_KEY });
  });
});

describe('Колокольчик (BellPopoverView и createBellNavigationHandlers): кнопка «Настройки»', () => {
  it('рендерит кнопку «Настройки уведомлений» и реальный клик по ней закрывает popover и переходит на /notifications?tab=settings', () => {
    const close = vi.fn();
    const redirect = vi.fn();
    const nav = createBellNavigationHandlers(close, redirect);

    const viewProps = {
      page: { items: [], total: 0 },
      isPending: false,
      isError: false,
      onOpen: vi.fn(),
      orgLabel: () => null,
      onAll: nav.onAll,
      onSettings: nav.onSettings,
    };

    const html = renderToStaticMarkup(<BellPopoverView {...viewProps} />);
    expect(html).toContain('aria-label="Настройки уведомлений"');

    // Находим IconButton в реальном дереве BellPopoverView и вызываем её onClick.
    const tree = BellPopoverView(viewProps);
    const settingsButton = collectElements(
      tree,
      (el) =>
        el.props['aria-label'] === 'Настройки уведомлений' &&
        typeof el.props.onClick === 'function',
    )[0];
    expect(settingsButton).toBeDefined();
    (settingsButton.props.onClick as () => void)();

    expect(close).toHaveBeenCalledTimes(1);
    expect(redirect).toHaveBeenCalledTimes(1);
    expect(redirect).toHaveBeenCalledWith(NOTIFICATIONS_SETTINGS_PATH);
    expect(NOTIFICATIONS_SETTINGS_PATH).toBe('/notifications?tab=settings');

    // Также проверяем кнопку «Все уведомления».
    const allButton = collectElements(
      tree,
      (el) => el.props.children === 'Все уведомления' && typeof el.props.onClick === 'function',
    )[0];
    expect(allButton).toBeDefined();
    (allButton.props.onClick as () => void)();
    expect(close).toHaveBeenCalledTimes(2);
    expect(redirect).toHaveBeenLastCalledWith(NOTIFICATIONS_PATH);
  });
});

describe('Левое меню (MyMenu): секция «Личное» и пункт «Уведомления»', () => {
  it('видна пользователю без прав кабинета (employee, orgOpen=false) и отображает бейдж из кэша', () => {
    permissionsState.role = 'user';
    permissionsState.organizations = [
      {
        id: 'org-1',
        name: 'Кафе',
        my_role: 'employee',
        my_permissions: {},
        my_access_profile: null,
      },
    ];
    currentOrgState.org = null;

    const { html } = renderWithAdmin(<MyMenu />, {
      seed: (qc) => {
        qc.setQueryData(UNREAD_COUNT_KEY, 7);
      },
    });
    const text = htmlText(html);
    expect(text).toContain('Личное');
    expect(text).toContain('Уведомления');
    expect(text).toContain('7');
    expect(html).toContain('href="/notifications"');
    // Нет верхних секций → лишний Divider (<hr>) сверху не рендерится.
    expect(html).not.toContain('<hr');
  });

  it('отделяется Divider от секции «Платформа» для super_admin', () => {
    permissionsState.role = 'super_admin';
    const { html } = renderWithAdmin(<MyMenu />, {
      seed: (qc) => {
        qc.setQueryData(UNREAD_COUNT_KEY, 0);
      },
    });
    const text = htmlText(html);
    expect(text).toContain('Платформа');
    expect(text).toContain('Личное');
    expect(text).toContain('Уведомления');
    expect(html).toContain('<hr');
  });
});
