// Логика режима «Существующий пользователь» в MemberCreate (attach_existing_member/admin.md):
// форматирование кандидатов, валидация, сборка тела запроса, обработка ошибок по error.code,
// debounced-загрузка с защитой от гонки устаревших ответов. Чистый модуль без React.
import type {
  AttachMemberPayload,
  MemberCandidate,
  MemberCandidatesResponse,
} from '../providers/dataProvider';
import { normalizeDisplayName } from '../utils/memberName';

export type MemberCreateMode = 'new' | 'existing';

export const CANDIDATE_PAGE_LIMIT = 20;
export const CANDIDATE_SEARCH_DEBOUNCE_MS = 250;
export const CANDIDATE_SEARCH_MAX_LENGTH = 100;

// Извлекает отображаемую строку ошибки поля: getSimpleValidationResolver из ra-core кладёт
// в fieldState.error.message объект `{ message: string }` (или RaTranslationObj), тогда как
// setSubmissionErrors — обычную строку. Прямой рендер объекта в MUI helperText роняет React.
export const extractFieldErrorMessage = (error: unknown): string | undefined => {
  if (typeof error === 'string') {
    return error.trim() !== '' ? error : undefined;
  }
  if (typeof error === 'object' && error !== null && 'message' in error) {
    return extractFieldErrorMessage((error as { message?: unknown }).message);
  }
  return undefined;
};

export interface CandidateInputChangeParams {
  nextInput: string;
  reason: string;
  hasSelected: boolean;
  currentSearch: string;
}

export interface CandidateInputChangeAction {
  clearSelection: boolean;
  nextSearch: string | null;
  loadImmediate: boolean;
}

// Решение по обновлению поиска и загрузке кандидатов при onInputChange MUI Autocomplete.
// При blur с невыбранным текстом MUI (clearOnBlur=true) вызывает reason='reset' с nextInput='':
// если был активный поиск и кандидат не выбран, сбрасываем search и сразу грузим начальный список.
export const resolveCandidateInputAction = ({
  nextInput,
  reason,
  hasSelected,
  currentSearch,
}: CandidateInputChangeParams): CandidateInputChangeAction => {
  if (reason === 'input') {
    return {
      clearSelection: hasSelected,
      nextSearch: nextInput,
      loadImmediate: false,
    };
  }
  if (reason === 'clear') {
    return {
      clearSelection: false,
      nextSearch: '',
      loadImmediate: true,
    };
  }
  if (reason === 'reset' && nextInput === '' && !hasSelected && currentSearch !== '') {
    return {
      clearSelection: false,
      nextSearch: '',
      loadImmediate: true,
    };
  }
  return {
    clearSelection: false,
    nextSearch: null,
    loadImmediate: false,
  };
};

// «По профилю» без выбранного профиля — ошибка формы (селекта может не быть вовсе, если
// профилей ещё нет, поэтому ошибка — на самом переключателе).
export const validateAccessMode = (
  values: Record<string, any>,
  errors: Record<string, string>,
): void => {
  if (values.access_mode === 'profile' && !values.access_profile_id) {
    errors.access_mode = 'Выберите профиль доступа';
  }
};

// Подпись кандидата под именем: email и/или @login. Явная обработка null/пустых строк.
export const formatCandidateSubtitle = (candidate: MemberCandidate): string | null => {
  const parts: string[] = [];
  const email = typeof candidate.email === 'string' ? candidate.email.trim() : '';
  const login = typeof candidate.login === 'string' ? candidate.login.trim() : '';
  if (email !== '') parts.push(email);
  if (login !== '') parts.push(`@${login}`);
  return parts.length > 0 ? parts.join(' · ') : null;
};

// Текст выбранного кандидата в текстовом поле Autocomplete.
export const formatCandidateLabel = (candidate: MemberCandidate): string => {
  const name = typeof candidate.name === 'string' ? candidate.name.trim() : '';
  if (name !== '') return name;
  return formatCandidateSubtitle(candidate) ?? candidate.id;
};

// Пустой список при пустом поиске (и без ошибки) → информационный Alert со ссылкой на инвайт.
export const shouldShowEmptyCandidatesAlert = (state: {
  loading: boolean;
  hasLoaded: boolean;
  loadError: string | null;
  total: number;
  search: string;
}): boolean =>
  !state.loading &&
  state.hasLoaded &&
  state.loadError === null &&
  state.total === 0 &&
  state.search.trim() === '';

export const validateMemberAttachValues = (values: Record<string, any>): Record<string, any> => {
  const errors: Record<string, string> = {};
  const userId = typeof values.user_id === 'string' ? values.user_id.trim() : '';
  if (userId === '') {
    errors.user_id = 'Выберите пользователя';
  }
  validateAccessMode(values, errors);
  return errors;
};

export const buildAttachMemberPayload = (
  values: Record<string, unknown>,
  isFull: boolean,
): AttachMemberPayload | null => {
  const userId = typeof values.user_id === 'string' ? values.user_id.trim() : '';
  if (userId === '') return null;

  const roleId =
    typeof values.role_id === 'string' && values.role_id.trim() !== ''
      ? values.role_id.trim()
      : null;
  const displayName = normalizeDisplayName(
    typeof values.display_name === 'string' ? values.display_name : null,
  );

  // Обладатель профиля с members:manage (isFull === false) не может назначать admin
  // или access_profile_id — всегда отправляем employee и не включаем access_profile_id.
  if (!isFull) {
    return {
      user_id: userId,
      role: 'employee',
      role_id: roleId,
      display_name: displayName,
    };
  }

  const accessMode = values.access_mode;
  if (accessMode === 'full') {
    return {
      user_id: userId,
      role: 'admin',
      role_id: roleId,
      display_name: displayName,
    };
  }

  if (accessMode === 'profile') {
    const profileId =
      typeof values.access_profile_id === 'string' && values.access_profile_id.trim() !== ''
        ? values.access_profile_id.trim()
        : null;
    const payload: AttachMemberPayload = {
      user_id: userId,
      role: 'employee',
      role_id: roleId,
      display_name: displayName,
    };
    if (profileId !== null) payload.access_profile_id = profileId;
    return payload;
  }

  return {
    user_id: userId,
    role: 'employee',
    role_id: roleId,
    display_name: displayName,
  };
};

export const extractAttachSubmitError = (
  error: unknown,
): { fieldErrors: Record<string, string> | null; message: string } => {
  const err = error as { message?: unknown; body?: { errors?: unknown } } | null | undefined;
  const message =
    typeof err?.message === 'string' && err.message.trim() !== ''
      ? err.message
      : 'Не удалось добавить сотрудника';

  const rawErrors = err?.body?.errors;
  if (typeof rawErrors === 'object' && rawErrors !== null && !Array.isArray(rawErrors)) {
    const fieldErrors: Record<string, string> = {};
    for (const [key, value] of Object.entries(rawErrors)) {
      if (typeof value === 'string' && value.trim() !== '') {
        fieldErrors[key] = value;
      }
    }
    if (Object.keys(fieldErrors).length > 0) {
      return { fieldErrors, message };
    }
  }
  return { fieldErrors: null, message };
};

export interface AttachSubmitDeps {
  attachMember: (payload: AttachMemberPayload) => Promise<unknown>;
  notify: (message: string, options?: { type?: 'success' | 'error' | 'info' | 'warning' }) => void;
  refresh: () => void;
  redirect: (redirectTo: string, resource?: string) => void;
}

export const submitAttachMember = async (
  deps: AttachSubmitDeps,
  values: Record<string, unknown>,
  isFull: boolean,
): Promise<Record<string, string> | undefined> => {
  const payload = buildAttachMemberPayload(values, isFull);
  if (!payload) {
    return { user_id: 'Выберите пользователя' };
  }
  try {
    await deps.attachMember(payload);
    deps.notify('Сотрудник добавлен в организацию', { type: 'success' });
    deps.refresh();
    deps.redirect('list', 'members');
    return undefined;
  } catch (error: unknown) {
    const parsed = extractAttachSubmitError(error);
    if (parsed.fieldErrors) return parsed.fieldErrors;
    deps.notify(parsed.message, { type: 'error' });
    return undefined;
  }
};

export interface CandidateFetcherCallbacks {
  onLoading: () => void;
  onSuccess: (items: MemberCandidate[], total: number) => void;
  onError: (message: string) => void;
}

// Загрузка кандидатов с debounce (при вводе) и stale request guard (последовательный seq):
// устаревшие ответы отбрасываются и не перезаписывают более свежий поиск.
export const createCandidateFetcher = (
  fetchCandidates: (
    search?: string,
    limit?: number,
    offset?: number,
  ) => Promise<MemberCandidatesResponse>,
  callbacks: CandidateFetcherCallbacks,
  debounceMs = CANDIDATE_SEARCH_DEBOUNCE_MS,
) => {
  let seq = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;

  const cancelTimer = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const run = async (search: string) => {
    const currentSeq = ++seq;
    callbacks.onLoading();
    try {
      const trimmed = search.trim();
      const result = await fetchCandidates(
        trimmed === '' ? undefined : trimmed,
        CANDIDATE_PAGE_LIMIT,
        0,
      );
      if (disposed || currentSeq !== seq) return;
      const items = Array.isArray(result?.items) ? result.items : [];
      const total = typeof result?.total === 'number' ? result.total : items.length;
      callbacks.onSuccess(items, total);
    } catch (error: unknown) {
      if (disposed || currentSeq !== seq) return;
      const message =
        error instanceof Error && error.message.trim() !== ''
          ? error.message
          : 'Не удалось загрузить список пользователей';
      callbacks.onError(message);
    }
  };

  const load = (search: string, { immediate = false }: { immediate?: boolean } = {}) => {
    if (disposed) return;
    cancelTimer();
    if (immediate) {
      void run(search);
      return;
    }
    // Сбрасываем актуальность предыдущих летящих запросов сразу при новом вводе.
    seq += 1;
    timer = setTimeout(() => {
      timer = null;
      void run(search);
    }, debounceMs);
  };

  const dispose = () => {
    disposed = true;
    cancelTimer();
    seq += 1;
  };

  return { load, dispose };
};
