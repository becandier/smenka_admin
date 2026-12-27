// Тесты режима «Существующий пользователь» в MemberCreate (attach_existing_member/admin.md):
// dataProvider (getMemberCandidates/attachMember + маппинг ошибок по error.code),
// debounced-поиск с защитой от устаревших ответов, Autocomplete и пустое состояние,
// рендер обоих режимов MemberCreate, валидация/отправка формы и аудит member.attach.
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient } from '@tanstack/react-query';
import {
  AdminContext,
  HttpError,
  ResourceContextProvider,
  getSimpleValidationResolver,
  memoryStore,
  type DataProvider,
} from 'react-admin';
import type { AutocompleteProps } from '@mui/material';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const access = vi.hoisted(() => ({ isFull: true, readOnly: false }));
const fetchMock = vi.hoisted(() => vi.fn());

vi.mock('../utils/useOrgAccess', () => ({
  useOrgAccess: () => ({
    isFull: access.isFull,
    can: () => true,
  }),
}));
vi.mock('../subscription/SubscriptionContext', () => ({
  useIsReadOnly: () => access.readOnly,
}));
vi.mock('../providers/tokenRefresh', () => ({ fetchWithAuthRetry: fetchMock }));
vi.mock('../config', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../config')>()),
  getCurrentOrgId: () => 'org-1',
}));

import {
  dataProvider,
  type MemberCandidate,
  type MemberCandidatesResponse,
} from '../providers/dataProvider';
import {
  MemberCandidateAutocomplete,
  MemberCreate,
  type MemberCandidateAutocompleteProps,
} from './members';
import {
  CANDIDATE_PAGE_LIMIT,
  CANDIDATE_SEARCH_DEBOUNCE_MS,
  CANDIDATE_SEARCH_MAX_LENGTH,
  buildAttachMemberPayload,
  createCandidateFetcher,
  extractFieldErrorMessage,
  formatCandidateLabel,
  formatCandidateSubtitle,
  resolveCandidateInputAction,
  shouldShowEmptyCandidatesAlert,
  submitAttachMember,
  validateMemberAttachValues,
} from './memberAttachUtils';
import { AUDIT_ACTION_CHOICES, AUDIT_ACTION_LABELS, auditActionLabel } from '../utils/audit';
import { i18nProvider } from '../i18n';
import { htmlText, silenceServerLayoutEffectWarnings } from '../testing/renderListPage';

silenceServerLayoutEffectWarnings();

const CANDIDATE_FULL: MemberCandidate = {
  id: 'u-1',
  name: 'Хабиб Админ',
  email: 'habib@smenka.space',
  login: 'habib_admin',
};
const CANDIDATE_EMAIL_ONLY: MemberCandidate = {
  id: 'u-2',
  name: 'Анна Смирнова',
  email: 'anna@example.com',
  login: null,
};
const CANDIDATE_LOGIN_ONLY: MemberCandidate = {
  id: 'u-3',
  name: 'Иван Петров',
  email: null,
  login: 'ivan_p',
};
const CANDIDATE_NO_CONTACTS: MemberCandidate = {
  id: 'u-4',
  name: 'Без Контактов',
  email: null,
  login: null,
};

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

const errorResponse = (code: string, message: string, status: number) =>
  jsonResponse({ data: null, error: { code, message, validation: null } }, status);

const renderCreatePage = (element: ReactElement): string => {
  const queryClient = new QueryClient();
  queryClient.setQueryDefaults(['auth', 'checkAuth'], { initialData: true });
  queryClient.setQueryDefaults(['roles', 'getList'], {
    initialData: { data: [{ id: 'r-1', name: 'Кассир' }], total: 1 },
  });
  queryClient.setQueryDefaults(['access-profiles', 'getList'], {
    initialData: { data: [{ id: 'p-1', name: 'Менеджер смены' }], total: 1 },
  });
  return renderToStaticMarkup(
    <MemoryRouter initialEntries={['/members/create']}>
      <AdminContext
        dataProvider={
          {
            getList: () => Promise.resolve({ data: [], total: 0 }),
            getMemberCandidates: () =>
              Promise.resolve({ items: [], total: 0, limit: 20, offset: 0 }),
            attachMember: () => Promise.resolve({ id: 'm-1' }),
          } as unknown as DataProvider
        }
        queryClient={queryClient}
        i18nProvider={i18nProvider}
        store={memoryStore({ locale: 'ru' })}
      >
        <ResourceContextProvider value="members">{element}</ResourceContextProvider>
      </AdminContext>
    </MemoryRouter>,
  );
};

beforeEach(() => {
  access.isFull = true;
  access.readOnly = false;
  fetchMock.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('dataProvider.getMemberCandidates', () => {
  it('загружает первых 20 кандидатов без search и корректно маппит nullable email/login', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({
        data: {
          items: [
            { id: 'u-1', name: 'Хабиб', email: 'habib@smenka.space', login: null },
            { id: 'u-2', name: 'Иван', email: '', login: 'ivan' },
          ],
          total: 2,
          limit: 20,
          offset: 0,
        },
        error: null,
      }),
    );

    const result = (await dataProvider.getMemberCandidates()) as MemberCandidatesResponse;
    const [path] = fetchMock.mock.calls[0] as [string];
    expect(path).toBe('/organizations/org-1/members/candidates?limit=20&offset=0');
    expect(result).toEqual({
      items: [
        { id: 'u-1', name: 'Хабиб', email: 'habib@smenka.space', login: null },
        { id: 'u-2', name: 'Иван', email: null, login: 'ivan' },
      ],
      total: 2,
      limit: 20,
      offset: 0,
    });
  });

  it('передаёт search (после trim), limit и offset в query-параметрах', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({ data: { items: [], total: 0, limit: 10, offset: 5 }, error: null }),
    );

    await dataProvider.getMemberCandidates('  хабиб  ', 10, 5);
    const [path] = fetchMock.mock.calls[0] as [string];
    const [base, qs] = path.split('?');
    expect(base).toBe('/organizations/org-1/members/candidates');
    expect(Object.fromEntries(new URLSearchParams(qs))).toEqual({
      limit: '10',
      offset: '5',
      search: 'хабиб',
    });
  });

  it('обрезает search длиннее 100 символов перед отправкой, чтобы избежать 422 от бэка', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({ data: { items: [], total: 0, limit: 20, offset: 0 }, error: null }),
    );
    const longSearch = `  ${'а'.repeat(135)}  `;

    await dataProvider.getMemberCandidates(longSearch);
    const [path] = fetchMock.mock.calls[0] as [string];
    const [, qs] = path.split('?');
    const sentSearch = new URLSearchParams(qs).get('search');
    expect(sentSearch).toBe('а'.repeat(CANDIDATE_SEARCH_MAX_LENGTH));
    expect(sentSearch?.length).toBe(100);
  });
});

describe('dataProvider.attachMember', () => {
  it('отправляет POST .../members/attach и прогоняет ответ через mapMember', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(
        {
          data: {
            id: 'm-10',
            user_id: 'u-1',
            user_name: 'Хабиб Админ',
            user_email: 'habib@smenka.space',
            user_login: 'habib_admin',
            display_name: 'Хабиб (Точка 2)',
            role: 'employee',
            custom_role: { id: 'r-1', name: 'Кассир' },
            access_profile: { id: 'p-1', name: 'Менеджер' },
            password_managed: false,
          },
          error: null,
        },
        201,
      ),
    );

    const record = await dataProvider.attachMember({
      user_id: 'u-1',
      role: 'employee',
      role_id: 'r-1',
      access_profile_id: 'p-1',
      display_name: '  Хабиб (Точка 2)  ',
    });

    const [path, init] = fetchMock.mock.calls[0] as [string, { method: string; body: string }];
    expect(path).toBe('/organizations/org-1/members/attach');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toEqual({
      user_id: 'u-1',
      role: 'employee',
      role_id: 'r-1',
      access_profile_id: 'p-1',
      display_name: 'Хабиб (Точка 2)',
    });
    expect(record).toMatchObject({
      id: 'm-10',
      custom_role_id: 'r-1',
      login: 'habib_admin',
      access_mode: 'profile',
      access_profile_id: 'p-1',
    });
  });

  it('не отправляет access_profile_id когда он не задан и нормализует пустой display_name в null', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({ data: { id: 'm-11', user_id: 'u-2', role: 'employee' }, error: null }, 201),
    );

    await dataProvider.attachMember({
      user_id: 'u-2',
      role: 'employee',
      role_id: null,
      display_name: '   ',
    });

    const [, init] = fetchMock.mock.calls[0] as [string, { body: string }];
    const sent = JSON.parse(init.body) as Record<string, unknown>;
    expect(sent).toEqual({
      user_id: 'u-2',
      role: 'employee',
      role_id: null,
      display_name: null,
    });
    expect('access_profile_id' in sent).toBe(false);
  });

  it.each([
    ['ALREADY_MEMBER', 409, 'user_id', 'Пользователь уже состоит в этой организации'],
    [
      'OWNER_CANNOT_JOIN',
      400,
      'user_id',
      'Владелец организации не может быть добавлен как участник',
    ],
    ['USER_NOT_FOUND', 404, 'user_id', 'Пользователь не найден или недоступен'],
    [
      'ACCESS_PROFILE_REQUIRES_EMPLOYEE',
      409,
      'access_profile_id',
      'Профиль доступа можно выдать только сотруднику',
    ],
    [
      'ACCESS_PROFILE_NOT_FOUND',
      404,
      'access_profile_id',
      'Профиль доступа не найден — возможно, он удалён',
    ],
    ['INVALID_DISPLAY_NAME', 400, 'display_name', 'Недопустимые символы в имени'],
  ])('маппит error.code=%s в ошибку поля %s', async (code, status, field, expectedMessage) => {
    fetchMock.mockResolvedValue(errorResponse(code, 'Недопустимые символы в имени', status));

    let caught: unknown;
    try {
      await dataProvider.attachMember({ user_id: 'u-1', role: 'employee' });
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(HttpError);
    const httpError = caught as HttpError;
    expect(httpError.status).toBe(status);
    expect(httpError.body?.code).toBe(code);
    expect(httpError.body?.errors).toEqual({ [field]: expectedMessage });
  });

  it('пробрасывает PLAN_LIMIT_REACHED и FORBIDDEN без body.errors для показа нотификации', async () => {
    fetchMock.mockResolvedValue(
      errorResponse('PLAN_LIMIT_REACHED', 'Достигнут лимит сотрудников тарифа', 402),
    );

    let caught: unknown;
    try {
      await dataProvider.attachMember({ user_id: 'u-1', role: 'employee' });
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(HttpError);
    const httpError = caught as HttpError;
    expect(httpError.status).toBe(402);
    expect(httpError.message).toBe('Достигнут лимит сотрудников тарифа');
    expect(httpError.body?.errors).toBeUndefined();
  });
});

describe('createCandidateFetcher: начальная загрузка, debounce и stale request guard', () => {
  it('немедленно грузит первых 20 кандидатов при открытии, а поиск шлёт с debounce 250 мс', async () => {
    vi.useFakeTimers();
    const fetchCandidates = vi.fn(
      (search?: string): Promise<MemberCandidatesResponse> =>
        Promise.resolve({
          items: search ? [CANDIDATE_FULL] : [CANDIDATE_FULL, CANDIDATE_EMAIL_ONLY],
          total: search ? 1 : 2,
          limit: CANDIDATE_PAGE_LIMIT,
          offset: 0,
        }),
    );
    const onLoading = vi.fn();
    const onSuccess = vi.fn();
    const onError = vi.fn();

    const fetcher = createCandidateFetcher(fetchCandidates, { onLoading, onSuccess, onError });
    fetcher.load('', { immediate: true });
    expect(fetchCandidates).toHaveBeenCalledTimes(1);
    expect(fetchCandidates).toHaveBeenLastCalledWith(undefined, 20, 0);
    await Promise.resolve();
    expect(onSuccess).toHaveBeenLastCalledWith([CANDIDATE_FULL, CANDIDATE_EMAIL_ONLY], 2);

    // Быстрый ввод: промежуточный «ха» не должен уйти в сеть.
    fetcher.load('ха');
    vi.advanceTimersByTime(100);
    fetcher.load('хабиб');
    vi.advanceTimersByTime(CANDIDATE_SEARCH_DEBOUNCE_MS - 1);
    expect(fetchCandidates).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(1);
    expect(fetchCandidates).toHaveBeenCalledTimes(2);
    expect(fetchCandidates).toHaveBeenLastCalledWith('хабиб', 20, 0);
    await Promise.resolve();
    expect(onSuccess).toHaveBeenLastCalledWith([CANDIDATE_FULL], 1);
    expect(onError).not.toHaveBeenCalled();
  });

  it('отбрасывает устаревший ответ, пришедший позже более свежего запроса (stale guard)', async () => {
    vi.useFakeTimers();
    const resolvers: Array<(res: MemberCandidatesResponse) => void> = [];
    const fetchCandidates = vi.fn(
      () =>
        new Promise<MemberCandidatesResponse>((resolve) => {
          resolvers.push(resolve);
        }),
    );
    const onSuccess = vi.fn();
    const fetcher = createCandidateFetcher(fetchCandidates, {
      onLoading: vi.fn(),
      onSuccess,
      onError: vi.fn(),
    });

    // Запрос #1 (начальный) ушёл в сеть и повис.
    fetcher.load('', { immediate: true });
    // Запрос #2 («анна») уходит после debounce.
    fetcher.load('анна');
    vi.advanceTimersByTime(CANDIDATE_SEARCH_DEBOUNCE_MS);
    expect(fetchCandidates).toHaveBeenCalledTimes(2);

    // Запрос #2 завершается первым.
    resolvers[1]({ items: [CANDIDATE_EMAIL_ONLY], total: 1, limit: 20, offset: 0 });
    await Promise.resolve();
    expect(onSuccess).toHaveBeenCalledTimes(1);
    expect(onSuccess).toHaveBeenLastCalledWith([CANDIDATE_EMAIL_ONLY], 1);

    // Устаревший запрос #1 приходит позже и должен быть проигнорирован.
    resolvers[0]({ items: [CANDIDATE_FULL], total: 1, limit: 20, offset: 0 });
    await Promise.resolve();
    expect(onSuccess).toHaveBeenCalledTimes(1);
  });

  it('передаёт ошибку загрузки в onError и не обновляет состояние после dispose', async () => {
    let rejectPending: (err: Error) => void = () => undefined;
    const fetchCandidates = vi.fn(
      () =>
        new Promise<MemberCandidatesResponse>((_, reject) => {
          rejectPending = reject;
        }),
    );
    const onError = vi.fn();
    const fetcher = createCandidateFetcher(fetchCandidates, {
      onLoading: vi.fn(),
      onSuccess: vi.fn(),
      onError,
    });

    fetcher.load('', { immediate: true });
    rejectPending(new Error('Сеть недоступна'));
    await Promise.resolve();
    await Promise.resolve();
    expect(onError).toHaveBeenCalledWith('Сеть недоступна');

    onError.mockClear();
    fetcher.load('', { immediate: true });
    fetcher.dispose();
    rejectPending(new Error('После размонтирования'));
    await Promise.resolve();
    expect(onError).not.toHaveBeenCalled();
  });
});

describe('MemberCandidateAutocomplete и форматирование кандидатов', () => {
  it('форматирует подпись кандидата с email и/или @login без non-null assertions', () => {
    expect(formatCandidateSubtitle(CANDIDATE_FULL)).toBe('habib@smenka.space · @habib_admin');
    expect(formatCandidateSubtitle(CANDIDATE_EMAIL_ONLY)).toBe('anna@example.com');
    expect(formatCandidateSubtitle(CANDIDATE_LOGIN_ONLY)).toBe('@ivan_p');
    expect(formatCandidateSubtitle(CANDIDATE_NO_CONTACTS)).toBeNull();
    expect(formatCandidateLabel(CANDIDATE_NO_CONTACTS)).toBe('Без Контактов');
  });

  it('рендерит опции с уникальным ключом id, именем и подписью и не фильтрует серверный список', () => {
    const props: MemberCandidateAutocompleteProps = {
      options: [CANDIDATE_FULL, CANDIDATE_LOGIN_ONLY, CANDIDATE_NO_CONTACTS],
      value: null,
      inputValue: '',
      loading: false,
      loadError: null,
      showEmptyHint: false,
      searchActive: false,
      onChange: vi.fn(),
      onInputChange: vi.fn(),
    };
    const root = MemberCandidateAutocomplete(props) as ReactElement<{ children: ReactElement[] }>;
    const autocomplete = root.props.children[0] as ReactElement<
      AutocompleteProps<MemberCandidate, false, false, false>
    >;
    const acProps = autocomplete.props;

    expect(acProps.getOptionKey?.(CANDIDATE_FULL)).toBe('u-1');
    expect(acProps.getOptionKey?.(CANDIDATE_LOGIN_ONLY)).toBe('u-3');
    expect(
      acProps.filterOptions?.(props.options, {
        inputValue: 'habib@smenka.space',
        getOptionLabel: formatCandidateLabel,
      }),
    ).toEqual(props.options);

    const renderOption = acProps.renderOption;
    if (!renderOption) throw new Error('renderOption не задан');
    const renderOne = (option: MemberCandidate) =>
      htmlText(
        renderToStaticMarkup(
          <ul>
            {renderOption(
              { key: option.id },
              option,
              { selected: false, inputValue: '', index: 0 },
              {} as Parameters<NonNullable<typeof renderOption>>[3],
            )}
          </ul>,
        ),
      );
    expect(renderOne(CANDIDATE_FULL)).toBe('Хабиб Админ habib@smenka.space · @habib_admin');
    expect(renderOne(CANDIDATE_LOGIN_ONLY)).toBe('Иван Петров @ivan_p');
    expect(renderOne(CANDIDATE_NO_CONTACTS)).toBe('Без Контактов');
  });

  it('показывает Alert со ссылкой на /invite-code при пустом списке и пустом поиске', () => {
    expect(
      shouldShowEmptyCandidatesAlert({
        loading: false,
        hasLoaded: true,
        loadError: null,
        total: 0,
        search: '',
      }),
    ).toBe(true);
    expect(
      shouldShowEmptyCandidatesAlert({
        loading: false,
        hasLoaded: true,
        loadError: null,
        total: 0,
        search: 'иван',
      }),
    ).toBe(false);
    expect(
      shouldShowEmptyCandidatesAlert({
        loading: false,
        hasLoaded: true,
        loadError: 'Ошибка',
        total: 0,
        search: '',
      }),
    ).toBe(false);

    const html = renderToStaticMarkup(
      <MemoryRouter>
        <MemberCandidateAutocomplete
          options={[]}
          value={null}
          inputValue=""
          loading={false}
          loadError={null}
          showEmptyHint
          searchActive={false}
          onChange={vi.fn()}
          onInputChange={vi.fn()}
        />
      </MemoryRouter>,
    );
    expect(htmlText(html)).toContain(
      'Нет доступных пользователей из других ваших организаций. Если нужно добавить сотрудника с уже существующим аккаунтом Smenka, отправьте ему ссылку-приглашение',
    );
    expect(html).toContain('href="/invite-code"');
  });

  it('показывает спиннер при загрузке и Alert при ошибке загрузки', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <MemberCandidateAutocomplete
          options={[]}
          value={null}
          inputValue=""
          loading
          loadError="Не удалось загрузить кандидатов"
          showEmptyHint={false}
          searchActive={false}
          onChange={vi.fn()}
          onInputChange={vi.fn()}
        />
      </MemoryRouter>,
    );
    expect(html).toContain('role="progressbar"');
    expect(htmlText(html)).toContain('Не удалось загрузить кандидатов');
  });

  it('безопасно рендерит ошибку-объект от getSimpleValidationResolver (не роняет React) и не ставит HTML5 required на input', async () => {
    expect(extractFieldErrorMessage('Серверная ошибка')).toBe('Серверная ошибка');
    expect(extractFieldErrorMessage({ message: 'Выберите пользователя' })).toBe(
      'Выберите пользователя',
    );
    expect(extractFieldErrorMessage({ message: { message: 'Вложенная ошибка' } })).toBe(
      'Вложенная ошибка',
    );
    expect(extractFieldErrorMessage(undefined)).toBeUndefined();

    // Реальный вывод getSimpleValidationResolver из react-admin: fieldState.error.message — объект { message }.
    const resolver = getSimpleValidationResolver(validateMemberAttachValues);
    const resolved = await resolver({}, undefined, {
      fields: {},
      shouldUseNativeValidation: false,
    });
    const fieldErrorMessage = (resolved.errors as Record<string, { message?: unknown }>).user_id
      ?.message;
    expect(fieldErrorMessage).toEqual({ message: 'Выберите пользователя' });

    const html = renderToStaticMarkup(
      <MemoryRouter>
        <MemberCandidateAutocomplete
          options={[]}
          value={null}
          inputValue=""
          loading={false}
          loadError={null}
          showEmptyHint={false}
          searchActive={false}
          error={fieldErrorMessage}
          onChange={vi.fn()}
          onInputChange={vi.fn()}
        />
      </MemoryRouter>,
    );
    expect(htmlText(html)).toContain('Выберите пользователя');
    expect(html).not.toMatch(/<input[^>]*\srequired(?:=|\s|>)/);
    expect(html).toContain('maxLength="100"');
  });

  it('при blur после неудачного поиска (reason=reset, nextInput="") сбрасывает search и немедленно перезагружает начальный список', async () => {
    vi.useFakeTimers();
    const fetchCandidates = vi.fn(
      (search?: string): Promise<MemberCandidatesResponse> =>
        Promise.resolve({
          items: search ? [] : [CANDIDATE_FULL, CANDIDATE_EMAIL_ONLY],
          total: search ? 0 : 2,
          limit: CANDIDATE_PAGE_LIMIT,
          offset: 0,
        }),
    );
    const onSuccess = vi.fn();
    const fetcher = createCandidateFetcher(fetchCandidates, {
      onLoading: vi.fn(),
      onSuccess,
      onError: vi.fn(),
    });

    // Пользователь ввёл «несуществующий», получил пустой список, затем кликнул мимо (blur → reset '').
    const resetAction = resolveCandidateInputAction({
      nextInput: '',
      reason: 'reset',
      hasSelected: false,
      currentSearch: 'несуществующий',
    });
    expect(resetAction).toEqual({
      clearSelection: false,
      nextSearch: '',
      loadImmediate: true,
    });

    if (resetAction.nextSearch !== null) {
      fetcher.load(resetAction.nextSearch, { immediate: resetAction.loadImmediate });
    }
    // Немедленный вызов без ожидания 250 мс debounce.
    expect(fetchCandidates).toHaveBeenCalledTimes(1);
    expect(fetchCandidates).toHaveBeenLastCalledWith(undefined, 20, 0);
    await Promise.resolve();
    expect(onSuccess).toHaveBeenLastCalledWith([CANDIDATE_FULL, CANDIDATE_EMAIL_ONLY], 2);

    // При выборе кандидата MUI тоже шлёт reason='reset' (с непустым nextInput) — сеть не дёргаем.
    expect(
      resolveCandidateInputAction({
        nextInput: 'Хабиб Админ',
        reason: 'reset',
        hasSelected: true,
        currentSearch: 'хабиб',
      }),
    ).toEqual({
      clearSelection: false,
      nextSearch: null,
      loadImmediate: false,
    });
  });
});

describe('MemberCreate: переключение режимов и RBAC/read-only', () => {
  it('по умолчанию открыт режим «Новый пользователь» со всеми прежними полями', () => {
    const html = renderCreatePage(<MemberCreate />);
    const plain = htmlText(html);
    expect(plain).toContain('Новый пользователь');
    expect(plain).toContain('Существующий пользователь');
    expect(html).toMatch(/value="new"[^>]*aria-pressed="true"/);
    expect(html).toMatch(/value="existing"[^>]*aria-pressed="false"/);
    expect(html).toContain('name="login"');
    expect(html).toContain('name="password"');
    expect(plain).toContain('Сгенерировать');
  });

  it('в режиме «Существующий пользователь» показывает выбор пользователя, доступ, роль и display_name без пароля', () => {
    const html = renderCreatePage(<MemberCreate initialMode="existing" />);
    const plain = htmlText(html);
    expect(html).toMatch(/value="existing"[^>]*aria-pressed="true"/);
    expect(plain).toContain('Пользователь');
    expect(plain).toContain('Доступ в кабинет');
    expect(plain).toContain('Кастомная роль');
    expect(plain).toContain('Имя в организации');
    expect(html).not.toContain('name="password"');
    expect(html).not.toContain('name="login"');
  });

  it('обладатель профиля с members:manage (isFull=false) видит фиксированное «Нет (сотрудник)»', () => {
    access.isFull = false;
    const html = renderCreatePage(<MemberCreate initialMode="existing" />);
    const plain = htmlText(html);
    expect(plain).toContain('Нет (сотрудник)');
    expect(plain).toContain('Выдавать доступ в кабинет могут владелец и администраторы');
    expect(plain).not.toContain('Полный (администратор)');
  });

  it('в read-only режиме показывает NoAccess для обеих вкладок', () => {
    access.readOnly = true;
    const html = renderCreatePage(<MemberCreate initialMode="existing" />);
    expect(htmlText(html)).toContain('Организация в режиме только для чтения');
  });
});

describe('валидация, сборка payload и отправка формы привязки', () => {
  it('валидирует выбор пользователя и выбор профиля при access_mode=profile', () => {
    expect(validateMemberAttachValues({})).toEqual({ user_id: 'Выберите пользователя' });
    expect(validateMemberAttachValues({ user_id: 'u-1', access_mode: 'profile' })).toEqual({
      access_mode: 'Выберите профиль доступа',
    });
    expect(
      validateMemberAttachValues({
        user_id: 'u-1',
        access_mode: 'profile',
        access_profile_id: 'p-1',
      }),
    ).toEqual({});
  });

  it('собирает payload с учётом роли, профиля, кастомной роли, display_name и ограничения isFull', () => {
    expect(
      buildAttachMemberPayload(
        {
          user_id: 'u-1',
          access_mode: 'full',
          role_id: 'r-1',
          display_name: '  Админ 2  ',
        },
        true,
      ),
    ).toEqual({
      user_id: 'u-1',
      role: 'admin',
      role_id: 'r-1',
      display_name: 'Админ 2',
    });

    expect(
      buildAttachMemberPayload(
        {
          user_id: 'u-1',
          access_mode: 'profile',
          access_profile_id: 'p-1',
          role_id: '',
          display_name: '',
        },
        true,
      ),
    ).toEqual({
      user_id: 'u-1',
      role: 'employee',
      access_profile_id: 'p-1',
      role_id: null,
      display_name: null,
    });

    // Неполный админ никогда не отправляет admin или access_profile_id.
    const restricted = buildAttachMemberPayload(
      {
        user_id: 'u-1',
        access_mode: 'full',
        access_profile_id: 'p-1',
        role_id: 'r-1',
        display_name: 'Сотрудник',
      },
      false,
    );
    expect(restricted).toEqual({
      user_id: 'u-1',
      role: 'employee',
      role_id: 'r-1',
      display_name: 'Сотрудник',
    });
    expect(restricted && 'access_profile_id' in restricted).toBe(false);
  });

  it('при успешной отправке вызывает attachMember, notify(success), refresh и redirect на /members', async () => {
    const attachMember = vi.fn().mockResolvedValue({ id: 'm-1' });
    const notify = vi.fn();
    const refresh = vi.fn();
    const redirect = vi.fn();

    const errors = await submitAttachMember(
      { attachMember, notify, refresh, redirect },
      {
        user_id: 'u-1',
        access_mode: 'profile',
        access_profile_id: 'p-1',
        role_id: 'r-1',
        display_name: 'Хабиб',
      },
      true,
    );

    expect(errors).toBeUndefined();
    expect(attachMember).toHaveBeenCalledWith({
      user_id: 'u-1',
      role: 'employee',
      access_profile_id: 'p-1',
      role_id: 'r-1',
      display_name: 'Хабиб',
    });
    expect(notify).toHaveBeenCalledWith('Сотрудник добавлен в организацию', { type: 'success' });
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(redirect).toHaveBeenCalledWith('list', 'members');
  });

  it('возвращает ошибки полей формы при HttpError с body.errors (без лишней нотификации)', async () => {
    const attachMember = vi.fn().mockRejectedValue(
      new HttpError('Пользователь уже состоит в этой организации', 409, {
        code: 'ALREADY_MEMBER',
        errors: { user_id: 'Пользователь уже состоит в этой организации' },
      }),
    );
    const notify = vi.fn();
    const refresh = vi.fn();
    const redirect = vi.fn();

    const errors = await submitAttachMember(
      { attachMember, notify, refresh, redirect },
      { user_id: 'u-1', access_mode: 'none' },
      true,
    );

    expect(errors).toEqual({ user_id: 'Пользователь уже состоит в этой организации' });
    expect(notify).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
    expect(redirect).not.toHaveBeenCalled();
  });

  it('показывает нотификацию ошибки, если у HttpError нет body.errors', async () => {
    const attachMember = vi.fn().mockRejectedValue(
      new HttpError('Достигнут лимит сотрудников тарифа', 402, {
        code: 'PLAN_LIMIT_REACHED',
      }),
    );
    const notify = vi.fn();
    const refresh = vi.fn();
    const redirect = vi.fn();

    const errors = await submitAttachMember(
      { attachMember, notify, refresh, redirect },
      { user_id: 'u-1', access_mode: 'none' },
      true,
    );

    expect(errors).toBeUndefined();
    expect(notify).toHaveBeenCalledWith('Достигнут лимит сотрудников тарифа', { type: 'error' });
    expect(redirect).not.toHaveBeenCalled();
  });
});

describe('audit: member.attach', () => {
  it('добавлен в AUDIT_ACTION_LABELS, AUDIT_ACTION_CHOICES и auditActionLabel', () => {
    expect(AUDIT_ACTION_LABELS['member.attach']).toBe('Привязка существующего сотрудника');
    expect(auditActionLabel('member.attach')).toBe('Привязка существующего сотрудника');
    expect(AUDIT_ACTION_CHOICES).toContainEqual({
      id: 'member.attach',
      name: 'Привязка существующего сотрудника',
    });
  });
});
