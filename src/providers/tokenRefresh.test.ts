// Тихий refresh после 401 (tokenRefresh.ts): запрос без access не обновляет токены оставшимся
// refresh — иначе завершённая сессия «оживает». react-admin в vitest не грузится (см.
// utils/networkError.ts), поэтому HttpError подменён.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('react-admin', () => ({
  HttpError: class HttpError extends Error {
    constructor(
      message: string,
      readonly status: number,
      readonly body: unknown,
    ) {
      super(message);
    }
  },
}));

import { fetchWithAuthRetry, refreshTokens } from './tokenRefresh';

const memoryStorage = () => {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
  };
};

let storage: ReturnType<typeof memoryStorage>;
let fetchMock: ReturnType<typeof vi.fn>;

const paths = () => fetchMock.mock.calls.map(([url]) => String(url).replace(/^.*\/api\/v1/, ''));
const authHeaders = () =>
  fetchMock.mock.calls.map(([, init]) =>
    new Headers((init as RequestInit).headers).get('Authorization'),
  );

const json = (status: number, body: unknown) =>
  Promise.resolve(new Response(JSON.stringify(body), { status }));

beforeEach(() => {
  storage = memoryStorage();
  vi.stubGlobal('localStorage', storage);
  fetchMock = vi.fn((url: string) =>
    url.endsWith('/auth/refresh')
      ? json(200, { data: { access_token: 'revived', refresh_token: 'r2' }, error: null })
      : json(401, { data: null, error: { code: 'UNAUTHORIZED', message: 'no' } }),
  );
  vi.stubGlobal('fetch', fetchMock);
  storage.setItem('smenka_admin_refresh_token', 'refresh');
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('refresh после 401', () => {
  it('запрос без access не вызывает /auth/refresh и не создаёт токенов', async () => {
    const res = await fetchWithAuthRetry('/users/me');
    expect(res.status).toBe(401);
    expect(paths()).toEqual(['/users/me']);
    expect(storage.getItem('smenka_admin_access_token')).toBeNull();
    expect(storage.getItem('smenka_admin_refresh_token')).toBe('refresh');
    await expect(refreshTokens(null)).resolves.toBe(false);
  });

  it('пока запрос без access шёл, вошли заново — повтор с новым токеном, без refresh', async () => {
    fetchMock.mockImplementationOnce(() => {
      storage.setItem('smenka_admin_access_token', 'fresh');
      return json(401, { data: null, error: { code: 'UNAUTHORIZED', message: 'no' } });
    });
    await fetchWithAuthRetry('/users/me');
    expect(paths()).toEqual(['/users/me', '/users/me']);
    expect(authHeaders()).toEqual([null, 'Bearer fresh']);
  });

  it('запрос с протухшим access — один refresh и повтор с новым токеном', async () => {
    storage.setItem('smenka_admin_access_token', 'stale');
    await fetchWithAuthRetry('/users/me');
    expect(paths()).toEqual(['/users/me', '/auth/refresh', '/users/me']);
    expect(authHeaders()).toEqual(['Bearer stale', null, 'Bearer revived']);
  });
});
