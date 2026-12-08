import { AuthProvider } from 'react-admin';
import {
  API_BASE_URL,
  clearAccessToken,
  clearTokens,
  getAccessToken,
  getRefreshToken,
  resetCurrentOrg,
  setTokens,
} from '../config';
import { postJsonRaw } from './httpJson';
import { fetchWithAuthRetry } from './tokenRefresh';
import { getCurrentOrgId } from '../config';
import { logoutRequestBody } from '../push/model';
import { beginPushLogout, finishPushLogout, retryPendingPushUnsubscribe } from '../push/session';
import {
  actionLevel,
  canAccessTarget,
  computeOrgAccess,
  parseAccessProfileRef,
  parseSectionPermissions,
  type AccessProfileRef,
  type SectionPermissions,
} from '../access';

// Ошибка авторизации с сохранённым кодом контракта (для маппинга по error.code)
// и HTTP-статусом (checkError отличает 401-сессию от 5xx/сети именно по status).
interface AuthError extends Error {
  code?: string;
  status?: number;
}

const post = async (path: string, body: unknown): Promise<any> => {
  const { ok, json } = await postJsonRaw(path, body);
  if (!ok || json?.error) {
    const err: AuthError = new Error(json?.error?.message ?? 'Ошибка авторизации');
    err.code = json?.error?.code;
    throw err;
  }
  return json?.data;
};

// Сообщение для формы входа по error.code (контракт security_hardening).
// react-admin показывает message отклонённого login как нотификацию.
const loginErrorMessage = (error: unknown): string => {
  // Явный type-guard вместо приведения: код берём только у объекта с полем code.
  const code =
    error && typeof error === 'object' && 'code' in error ? (error as AuthError).code : undefined;
  switch (code) {
    case 'ACCOUNT_LOCKED':
      return 'Слишком много попыток входа, попробуйте позже';
    case 'RATE_LIMIT_EXCEEDED':
      return 'Слишком много запросов, подождите';
    default:
      return (error as Error)?.message ?? 'Ошибка авторизации';
  }
};

// GET без авторизации (нужен до входа — конфиг OAuth-кнопок на LoginPage).
const publicGet = async (path: string): Promise<any> => {
  const res = await fetch(`${API_BASE_URL}${path}`, { headers: { Accept: 'application/json' } });
  let json: any;
  try {
    json = await res.json();
  } catch {
    json = null;
  }
  if (!res.ok || json?.error) {
    // code/status сохраняем по тому же контракту, что post/authGet — на случай, если
    // ошибку этого хелпера когда-нибудь начнут разбирать по error.code, а не глотать.
    const err: AuthError = new Error(json?.error?.message ?? 'Ошибка запроса');
    err.code = json?.error?.code;
    err.status = res.status;
    throw err;
  }
  return json?.data;
};

// Авторизация и тихий retry протухшего access-токена — в fetchWithAuthRetry() (tokenRefresh.ts),
// как и в request() из dataProvider.ts.
const authGet = async (path: string): Promise<any> => {
  const res = await fetchWithAuthRetry(path, { headers: { Accept: 'application/json' } });
  let json: any;
  try {
    json = await res.json();
  } catch {
    json = null;
  }
  if (!res.ok || json?.error) {
    // Сохраняем HTTP-статус и error.code: по ним checkError/getPermissions отличают
    // 401 (мёртвая сессия) от 5xx/сети. Раньше status терялся и 401 «глотался».
    const err: AuthError = new Error(json?.error?.message ?? 'Ошибка запроса');
    err.code = json?.error?.code;
    err.status = res.status;
    throw err;
  }
  return json?.data;
};

// Конфигурация OAuth-провайдера для web (oauth_login): показывать кнопку и с каким
// Client ID/Services ID инициализировать SDK. null — провайдер не настроен супер-админом.
export interface OauthProviderConfig {
  client_id: string;
  enabled: boolean;
}
export interface OauthConfig {
  google: OauthProviderConfig | null;
  apple: OauthProviderConfig | null;
}

// GET /auth/oauth/config?client_type=web — public, дергается на LoginPage до рендера кнопок.
export const getOauthConfig = async (): Promise<OauthConfig> => {
  const data = await publicGet('/auth/oauth/config?client_type=web');
  return { google: data?.google ?? null, apple: data?.apple ?? null };
};

// Параметры входа: пароль ИЛИ OAuth (id-токен, полученный на LoginPage от Google/Apple SDK).
// useLogin() передаёт params как есть в authProvider.login — переиспользуем его для обеих веток
// (редирект/инвалидация кэша после входа отрабатывают одинаково).
export type LoginParams =
  | { username: string; password: string }
  | { oauthProvider: 'google'; idToken: string }
  | { oauthProvider: 'apple'; identityToken: string; email?: string; name?: string };

// Роль + список организаций пользователя для RBAC-гейтинга и OrgSwitcher.
// my_permissions/my_access_profile — эффективные права в организации (access_profiles,
// backend.md «OrganizationResponse»): для owner/admin/super_admin — все разделы, для
// сотрудника — права его профиля доступа или {}.
export interface OrgPermission {
  id: string;
  name: string;
  my_role: string | null;
  my_permissions: SectionPermissions;
  my_access_profile: AccessProfileRef | null;
}
export interface Permissions {
  role: string;
  organizations: OrgPermission[];
}

// Загрузка роли + организаций пользователя. Ошибку /users/me НЕ глотает (её обработка —
// в getPermissions). Сбой под-запроса /organizations деградирует до пустого списка:
// роль уже получена, OrgSwitcher просто будет пуст.
const loadPermissions = async (): Promise<Permissions> => {
  const me = await authGet('/users/me');
  const role: string = me?.role ?? 'user';
  let organizations: OrgPermission[];
  try {
    const orgs = await authGet('/organizations');
    const items: any[] = orgs?.items ?? [];
    organizations = items.map((o) => ({
      id: o.id,
      name: o.name,
      my_role: o.my_role ?? null,
      my_permissions: parseSectionPermissions(o.my_permissions),
      my_access_profile: parseAccessProfileRef(o.my_access_profile),
    }));
  } catch {
    organizations = [];
  }
  return { role, organizations };
};

// Последние загруженные права — для canAccess: react-admin вызывает его на каждую кнопку/
// строку списка, ходить за /users/me + /organizations на каждый вызов нельзя. Кэш обновляется
// при каждом getPermissions (react-admin перечитывает права после входа/refresh) и
// сбрасывается на login/logout, чтобы права прошлого пользователя не пережили смену аккаунта.
let permissionsCache: Promise<Permissions> | null = null;

const loadPermissionsCached = (): Promise<Permissions> => {
  const pending = loadPermissions();
  permissionsCache = pending;
  // Сбой не кэшируем: следующий вызов попробует снова.
  pending.catch(() => {
    if (permissionsCache === pending) permissionsCache = null;
  });
  return pending;
};

// Конец сессии этого браузера — logout и вход поверх ещё живой сессии (вошли под другим
// аккаунтом из старой вкладки или «Назад» на экран входа): бэк узнаёт о выходе по refresh-токену
// и удаляет устройство по push_token (web_push/admin.md §4), push этого браузера отписывается
// (push/session.ts), токены стираются. Выход локально выполняется, даже если бэк недоступен.
//
// Токены стираются синхронно, до запроса: пока POST /auth/logout висит, можно войти снова (в этой
// или другой вкладке), и поздний clearTokens() стёр бы уже новые токены; а оставшийся refresh
// позволил бы запросу без access «оживить» сессию через /auth/refresh. Параллельные вызовы
// (несколько 401 подряд → несколько logout) ждут уже начатый выход, второго POST и второй
// отписки нет.
let sessionEnding: Promise<void> | null = null;

const endSession = (): Promise<void> => {
  const refresh = getRefreshToken();
  if (sessionEnding && refresh === null && getAccessToken() === null) return sessionEnding;
  const pushDevice = beginPushLogout();
  clearTokens();
  permissionsCache = null;
  const ending = (async () => {
    if (refresh) {
      try {
        await post('/auth/logout', logoutRequestBody(refresh, pushDevice));
      } catch {
        // выход локально даже если бэк недоступен
      }
    }
    finishPushLogout();
  })();
  sessionEnding = ending;
  void ending.finally(() => {
    if (sessionEnding === ending) sessionEnding = null;
  });
  return ending;
};

export const authProvider: AuthProvider = {
  login: async (params: LoginParams) => {
    let data: any;
    try {
      if (!('oauthProvider' in params)) {
        // react-admin шлёт username/password; бэк принимает ровно одно из полей email/login,
        // причём login — это «логин или email» (см. schemas/auth.py). Отправляем введённое
        // значение как login, поле email не шлём вовсе — иначе логин сотрудника (не email)
        // падает на бэковой валидации email-формата.
        data = await post('/auth/login', { login: params.username, password: params.password });
      } else if (params.oauthProvider === 'google') {
        data = await post('/auth/oauth/google', { id_token: params.idToken, client_type: 'web' });
      } else {
        data = await post('/auth/oauth/apple', {
          identity_token: params.identityToken,
          client_type: 'web',
          email: params.email,
          name: params.name,
        });
      }
    } catch (error) {
      // 423 ACCOUNT_LOCKED / 429 RATE_LIMIT_EXCEEDED (пароль) и коды oauth_login
      // (INVALID_OAUTH_TOKEN и т.д., для них достаточно message) → понятная нотификация.
      // Переписываем message исходной ошибки и пробрасываем её же (сохраняем причину).
      if (error instanceof Error) error.message = loginErrorMessage(error);
      throw error;
    }
    // Контракт {data,error}: при успехе data с токенами обязателен; страхуемся от нарушения.
    if (!data?.access_token || !data?.refresh_token) {
      throw new Error('Ошибка авторизации: сервер не вернул токены');
    }
    // Вход поверх живой сессии этого браузера — сначала она завершается, как при выходе: push
    // прежнего аккаунта не должен остаться за браузером.
    if (getAccessToken() || getRefreshToken()) await endSession();
    resetCurrentOrg();
    setTokens(data.access_token, data.refresh_token);
    permissionsCache = null;
    void retryPendingPushUnsubscribe().catch(() => undefined);
  },

  logout: endSession,

  checkAuth: () =>
    getAccessToken() ? Promise.resolve() : Promise.reject(new Error('Не авторизован')),

  checkError: (error) => {
    const status = (error as { status?: number })?.status;
    // 401 сюда долетает только если тихий retry уже случился на уровне request()/authGet()
    // (single-flight refresh, см. tokenRefresh.ts) и провалился — сессия реально мертва.
    // Успешный silent refresh до checkError не доходит вообще (исходный запрос уже отработал).
    if (status === 401) {
      // Refresh остаётся до logout, который react-admin вызовет следом (config.ts → clearAccessToken).
      clearAccessToken();
      return Promise.reject(new Error('Сессия истекла'));
    }
    // 403 — нет прав на конкретное действие; не разлогиниваем.
    return Promise.resolve();
  },

  getIdentity: async () => {
    const user = (await authGet('/users/me')) ?? {};
    return { id: user.id ?? '', fullName: user.name ?? user.email ?? '', role: user.role };
  },

  getPermissions: async (): Promise<Permissions | null> => {
    if (!getAccessToken()) return null;
    try {
      return await loadPermissionsCached();
    } catch (error) {
      // loadPermissions() дергает authGet(), которая уже тихо ретраила 401 один раз
      // (single-flight refresh) — если ошибка всё равно 401, refresh-токен тоже мёртв.
      // Сеть/5xx сессию не трогаем: пробрасываем как есть, checkError на не-401 резолвится
      // без ложного логаута, а Dashboard покажет ошибку вместо вечного спиннера.
      const status = (error as { status?: number })?.status;
      if (status === 401) clearAccessToken();
      throw error;
    }
  },

  // Встроенный гейтинг react-admin 5 (CreateButton/EditButton/DeleteButton/BulkDeleteButton,
  // rowClick списков, контроллеры List/Edit/Show) — поверх той же карты ресурс→раздел, что и
  // меню/маршруты (src/access.ts): list/show/export → view, create/edit/delete → manage.
  canAccess: async ({ resource, action }) => {
    if (!getAccessToken()) return false;
    let perms: Permissions;
    try {
      perms = await (permissionsCache ?? loadPermissionsCached());
    } catch {
      // Права не загрузились (сеть/5xx) — fail-open: бэк всё равно режет 403, а отказ здесь
      // увёл бы пользователя на /access-denied из-за временного сбоя.
      return true;
    }
    const access = computeOrgAccess(perms, getCurrentOrgId());
    return canAccessTarget(access, resource, actionLevel(resource, action));
  },
};
