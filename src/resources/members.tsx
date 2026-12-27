import { useCallback, useEffect, useRef, useState } from 'react';
import {
  List,
  TextField,
  Edit,
  Create,
  FunctionField,
  SimpleForm,
  SelectInput,
  TextInput,
  ReferenceInput,
  SearchInput,
  DeleteButton,
  TopToolbar,
  FilterButton,
  CreateButton,
  maxLength,
  required,
  email,
  useDataProvider,
  useInput,
  useRecordContext,
  useRedirect,
  useGetList,
  useNotify,
  useRefresh,
  RadioButtonGroupInput,
  type RaRecord,
} from 'react-admin';
import { useFormContext, useWatch } from 'react-hook-form';
import { Link as RouterLink } from 'react-router-dom';
import {
  Alert,
  Autocomplete,
  Box,
  Button,
  Chip,
  CircularProgress,
  FormHelperText,
  Link as MuiLink,
  TextField as MuiTextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material';
import AutorenewIcon from '@mui/icons-material/Autorenew';
import LockResetIcon from '@mui/icons-material/LockReset';
import { MEMBER_ROLE_CHOICES, formatRateBadge } from '../utils/format';
import {
  validateLoginFormat,
  validatePasswordFormat,
  generateClientPassword,
} from '../utils/credentials';
import { useOrgAccess } from '../utils/useOrgAccess';
import { useCurrentOrg } from '../orgContext';
import type {
  AttachMemberPayload,
  MemberCandidate,
  MemberCandidatesResponse,
} from '../providers/dataProvider';
import { useIsReadOnly } from '../subscription/SubscriptionContext';
import { TariffAwareToolbar } from '../subscription/TariffAwareToolbar';
import { MemberRatesSection } from './memberRates';
import { MemberPenaltiesSection } from './penalties';
import { MemberNameCell } from '../components/MemberNameCell';
import { NoAccess } from '../components/NoAccess';
import { OrganizationTimeText } from '../components/TimeText';
import { ResetPasswordDialog, useIssuedCredentials } from './memberCredentials';
import {
  CANDIDATE_SEARCH_MAX_LENGTH,
  createCandidateFetcher,
  extractFieldErrorMessage,
  formatCandidateLabel,
  formatCandidateSubtitle,
  resolveCandidateInputAction,
  shouldShowEmptyCandidatesAlert,
  submitAttachMember,
  validateAccessMode,
  validateMemberAttachValues,
  type MemberCreateMode,
} from './memberAttachUtils';
import { ColumnsDatagrid, TableColumns, TableColumnsButton } from '../tableColumns/TableColumns';
import { unavailableColumn } from '../tableColumns/fields';

// Управление сотрудниками (кнопка «Добавить», смена пароля, правка логина, удаление) —
// право «Сотрудники · управление» (access_profiles/admin.md §2): полный администратор или
// профиль с members:manage. Финальная проверка — на бэке (403), здесь только прячем.
const useCanManageMembers = (): boolean => useOrgAccess().can('members', 'manage');

// «Доступ в кабинет» (access_profiles/admin.md §2).
const ACCESS_MODE_CHOICES = [
  { id: 'none', name: 'Нет (сотрудник)' },
  { id: 'full', name: 'Полный (администратор)' },
  { id: 'profile', name: 'По профилю' },
];

const profileName = (r: RaRecord | undefined): string | null => {
  const name = r?.access_profile?.name;
  return typeof name === 'string' && name !== '' ? name : null;
};

// Колонка списка: «Администратор» / имя профиля / «—».
const accessField = (r: RaRecord) => {
  if (r.role === 'admin') return 'Администратор';
  return profileName(r) ?? '—';
};

// Текст текущего значения — для read-only контрола обладателя профиля.
const accessText = (r: RaRecord | undefined): string => {
  if (r?.role === 'admin') return 'Полный (администратор)';
  const name = profileName(r);
  return name ? `По профилю: ${name}` : 'Нет (сотрудник)';
};

const ProfileSelect = () => {
  const { data, isPending } = useGetList('access-profiles', {
    pagination: { page: 1, perPage: 1000 },
    sort: { field: 'name', order: 'ASC' },
  });
  if (!isPending && (data ?? []).length === 0) {
    return (
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        Сначала создайте профиль доступа —{' '}
        <MuiLink component={RouterLink} to="/access-profiles/create">
          создать профиль
        </MuiLink>
      </Typography>
    );
  }
  return (
    <ReferenceInput
      source="access_profile_id"
      reference="access-profiles"
      sort={{ field: 'name', order: 'ASC' }}
      perPage={1000}
    >
      <SelectInput
        label="Профиль доступа"
        optionText="name"
        validate={required('Выберите профиль доступа')}
      />
    </ReferenceInput>
  );
};

// Единый контрол «Доступ в кабинет»: выдавать доступ могут только полные администраторы;
// обладателю профиля (даже с members:manage) он показан зафиксированным/только для чтения.
const AccessModeInput = ({ mode }: { mode: 'create' | 'edit' }) => {
  const { isFull } = useOrgAccess();
  const record = useRecordContext();
  const accessMode = useWatch({ name: 'access_mode' });
  if (!isFull) {
    return (
      <Box sx={{ my: 1 }}>
        <Typography variant="caption" color="text.secondary">
          Доступ в кабинет
        </Typography>
        <Typography variant="body2">
          {mode === 'create' ? 'Нет (сотрудник)' : accessText(record)}
        </Typography>
        {mode === 'create' && (
          <FormHelperText>Выдавать доступ в кабинет могут владелец и администраторы</FormHelperText>
        )}
      </Box>
    );
  }
  return (
    <>
      <RadioButtonGroupInput
        source="access_mode"
        label="Доступ в кабинет"
        choices={ACCESS_MODE_CHOICES}
        defaultValue="none"
      />
      {accessMode === 'profile' && <ProfileSelect />}
    </>
  );
};

const memberFilters = [
  <SearchInput key="q" source="q" alwaysOn />,
  <SelectInput key="role" source="role" label="Системная роль" choices={MEMBER_ROLE_CHOICES} />,
];

// Колонка текущей ставки из MemberResponse.current_rate (additive nullable):
// null/отсутствует (старый бэк) → акцентная плашка «Ставка не задана».
const rateField = (r: RaRecord) =>
  r.current_rate ? (
    formatRateBadge(r.current_rate)
  ) : (
    <Chip size="small" color="warning" variant="outlined" label="Ставка не задана" />
  );

// Колонка «Имя» — единое правило отображения (member_display_name/admin.md): display_name
// основной строкой, user_name подписью. sortBy сохраняет прежнюю сортировку по клику
// на заголовок (TextField source="user_name" была сортируемой).
const nameField = (r: RaRecord) => (
  <MemberNameCell user_name={r.user_name} display_name={r.display_name} />
);

// user_email контрактно остаётся типом str (backend.md, п.5) — пустая строка, а не null,
// при отсутствии почты. EmailField.emptyText реагирует только на null/undefined (см. её
// исходник), поэтому пустую строку обрабатываем сами, а не полагаемся на встроенный emptyText.
const emailField = (r: RaRecord) =>
  typeof r.user_email === 'string' && r.user_email !== '' ? (
    <MuiLink href={`mailto:${r.user_email}`} onClick={(e) => e.stopPropagation()} variant="body2">
      {r.user_email}
    </MuiLink>
  ) : (
    '—'
  );

// Тулбар списка: сохраняем стандартную кнопку фильтров (роль — не alwaysOn), «Добавить
// сотрудника» — только owner/admin (admin.md, «Появляется штатная кнопка»). Read-only
// (backend.md «Read-only режим») прячет создание сотрудника — не входит в исключения
// (только DELETE/выход сотрудника исключён, см. TariffAwareToolbar в MemberEdit ниже).
const MemberListActions = () => {
  const canManage = useCanManageMembers();
  const isReadOnly = useIsReadOnly();
  return (
    <TopToolbar>
      <FilterButton />
      {canManage && !isReadOnly && <CreateButton label="Добавить сотрудника" />}
      <TableColumnsButton />
    </TopToolbar>
  );
};

export const MemberList = () => {
  const { isFull, can } = useOrgAccess();
  // current_rate бэк заполняет полному администратору или при payroll:view.
  const showRate = isFull || can('payroll');
  // Столбцы (table_column_settings): key — идентификатор столбца в раскладке. «Ставка» без
  // права — unavailableColumn: не видна ни в таблице, ни в меню, но место в раскладке хранит.
  const fields = [
    <FunctionField key="name" label="Имя" render={nameField} sortBy="user_name" />,
    <TextField key="login" source="user_login" label="Логин" emptyText="—" />,
    <FunctionField key="email" label="Email" render={emailField} />,
    <FunctionField key="access" label="Доступ в кабинет" render={accessField} sortBy="role" />,
    <TextField key="custom_role" source="custom_role.name" label="Кастомная роль" emptyText="—" />,
    showRate ? (
      <FunctionField key="rate" label="Ставка" render={rateField} />
    ) : (
      unavailableColumn('rate')
    ),
    <FunctionField
      key="joined_at"
      label="Присоединился"
      render={(record: RaRecord) => <OrganizationTimeText value={record.joined_at} />}
    />,
  ];
  return (
    <TableColumns tableId="members" fields={fields}>
      <List
        filters={memberFilters}
        sort={{ field: 'joined_at', order: 'DESC' }}
        exporter={false}
        actions={<MemberListActions />}
      >
        <ColumnsDatagrid rowClick="edit" bulkActionButtons={false} />
      </List>
    </TableColumns>
  );
};

// Форма создания сотрудника (admin.md, «Создание сотрудника»): логин ИЛИ email обязателен;
// пароль опционален (пусто — сгенерирует сервер, см. GeneratePasswordButton — клиентское
// превью, не обязательное). Серверные LOGIN_TAKEN/EMAIL_TAKEN/VALIDATION_ERROR — через
// error.body.errors (dataProvider.create, resource members).
const validateMemberCreate = (values: Record<string, any>): Record<string, any> => {
  const errors: Record<string, string> = {};
  const login = typeof values.login === 'string' ? values.login.trim() : '';
  const emailValue = typeof values.email === 'string' ? values.email.trim() : '';
  if (login === '' && emailValue === '') {
    errors.login = 'Укажите логин или email';
  }
  const loginError = validateLoginFormat(login);
  if (loginError) errors.login = loginError;
  const passwordError = validatePasswordFormat(values.password);
  if (passwordError) errors.password = passwordError;
  validateAccessMode(values, errors);
  return errors;
};

// Кнопка рядом с полем пароля: подставляет клиентское превью (generateClientPassword) —
// админ может увидеть/поправить пароль до отправки. Пустое поле при сабмите всё равно
// приведёт к серверной генерации (dataProvider не шлёт пустую строку как password).
const GeneratePasswordButton = () => {
  const { setValue } = useFormContext();
  return (
    <Button
      size="small"
      startIcon={<AutorenewIcon />}
      onClick={() =>
        setValue('password', generateClientPassword(), {
          shouldDirty: true,
          shouldValidate: true,
          shouldTouch: true,
        })
      }
    >
      Сгенерировать
    </Button>
  );
};

// Выбор системной роли при создании: обе роли (employee/admin) доступны и owner, и admin
// организации (admin_grants_admin_role/admin.md, «RBAC») — бэк снял прежнее ограничение
// update_member_role на назначение admin только владельцем. defaultValue="employee" ниже
// оставляет повышение осознанным выбором, а не случайным дефолтом.
const MemberCreateFields = () => {
  return (
    <>
      <TextInput source="name" label="Имя" validate={required()} fullWidth />
      <TextInput
        source="login"
        label="Логин"
        helperText="Сотрудник будет входить по этому логину — латиница, цифры, . _ -, 3–32 символа"
        inputProps={{ maxLength: 32 }}
      />
      <TextInput source="email" label="Email" type="email" validate={email()} fullWidth />
      <TextInput source="phone" label="Телефон" />
      <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 1 }}>
        <TextInput
          source="password"
          label="Пароль"
          helperText="Пусто — сервер сгенерирует пароль автоматически"
          fullWidth
        />
        <GeneratePasswordButton />
      </Box>
      <AccessModeInput mode="create" />
      <ReferenceInput source="role_id" reference="roles">
        <SelectInput label="Кастомная роль" optionText="name" emptyText="— нет —" />
      </ReferenceInput>
      <TextInput
        source="display_name"
        label="Имя в организации"
        helperText="Как сотрудник отображается в организации. Пусто — показываем «Имя»"
        inputProps={{ maxLength: 100 }}
        validate={maxLength(100, 'Не более 100 символов')}
        fullWidth
      />
    </>
  );
};

export interface MemberCandidateAutocompleteProps {
  options: MemberCandidate[];
  value: MemberCandidate | null;
  inputValue: string;
  loading: boolean;
  loadError: string | null;
  showEmptyHint: boolean;
  searchActive: boolean;
  error?: unknown;
  onChange: (next: MemberCandidate | null) => void;
  onInputChange: (nextInput: string, reason: string) => void;
  onBlur?: () => void;
}

// Серверный выбор существующего пользователя для привязки (attach_existing_member/admin.md).
// filterOptions={(items) => items} отключает клиентский фильтр MUI, чтобы серверный поиск
// по email/login не скрывался из списка опций.
export const MemberCandidateAutocomplete = ({
  options,
  value,
  inputValue,
  loading,
  loadError,
  showEmptyHint,
  searchActive,
  error,
  onChange,
  onInputChange,
  onBlur,
}: MemberCandidateAutocompleteProps) => {
  const errorText = extractFieldErrorMessage(error);

  return (
    <Box sx={{ width: '100%', mb: 2 }}>
      <Autocomplete
        options={options}
        value={value}
        inputValue={inputValue}
        loading={loading}
        loadingText="Загрузка…"
        noOptionsText={searchActive ? 'Пользователи не найдены' : 'Нет доступных пользователей'}
        filterOptions={(items) => items}
        getOptionLabel={formatCandidateLabel}
        getOptionKey={(option) => option.id}
        isOptionEqualToValue={(option, current) => option.id === current.id}
        onChange={(_, next) => onChange(next)}
        onInputChange={(_, nextInput, reason) => onInputChange(nextInput, reason)}
        onBlur={onBlur}
        renderOption={({ key, ...props }, option) => {
          const subtitle = formatCandidateSubtitle(option);
          return (
            <li key={key} {...props}>
              <div>
                <Typography variant="body2">{formatCandidateLabel(option)}</Typography>
                {subtitle && (
                  <Typography variant="caption" color="text.secondary">
                    {subtitle}
                  </Typography>
                )}
              </div>
            </li>
          );
        }}
        renderInput={(params) => (
          <MuiTextField
            {...params}
            label="Пользователь"
            InputLabelProps={{ ...params.InputLabelProps, required: true }}
            inputProps={{ ...params.inputProps, maxLength: CANDIDATE_SEARCH_MAX_LENGTH }}
            error={Boolean(errorText)}
            helperText={errorText}
            InputProps={{
              ...params.InputProps,
              endAdornment: (
                <>
                  {loading ? <CircularProgress color="inherit" size={20} /> : null}
                  {params.InputProps.endAdornment}
                </>
              ),
            }}
          />
        )}
      />
      {loadError && (
        <Alert severity="error" sx={{ mt: 1 }}>
          {loadError}
        </Alert>
      )}
      {showEmptyHint && (
        <Alert severity="info" sx={{ mt: 1 }}>
          Нет доступных пользователей из других ваших организаций. Если нужно добавить сотрудника с
          уже существующим аккаунтом Smenka, отправьте ему{' '}
          <MuiLink component={RouterLink} to="/invite-code">
            ссылку-приглашение
          </MuiLink>
          .
        </Alert>
      )}
    </Box>
  );
};

const MemberCandidateInput = () => {
  const dataProvider = useDataProvider();
  const { org } = useCurrentOrg();
  const orgId = org?.id ?? null;
  const { field, fieldState } = useInput({ source: 'user_id' });
  const [options, setOptions] = useState<MemberCandidate[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selected, setSelected] = useState<MemberCandidate | null>(null);
  const [inputValue, setInputValue] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const fetcherRef = useRef<ReturnType<typeof createCandidateFetcher> | null>(null);
  const prevOrgIdRef = useRef<string | null>(orgId);
  const onChangeRef = useRef(field.onChange);

  useEffect(() => {
    onChangeRef.current = field.onChange;
  }, [field.onChange]);

  useEffect(() => {
    if (prevOrgIdRef.current !== orgId) {
      prevOrgIdRef.current = orgId;
      setOptions([]);
      setTotal(0);
      setLoadError(null);
      setSelected(null);
      setInputValue('');
      setSearchQuery('');
      setHasLoaded(false);
      onChangeRef.current('');
    }

    if (orgId === null) {
      fetcherRef.current = null;
      setLoading(false);
      return;
    }

    const fetcher = createCandidateFetcher(
      (search, limit, offset) =>
        dataProvider.getMemberCandidates(
          search,
          limit,
          offset,
        ) as Promise<MemberCandidatesResponse>,
      {
        onLoading: () => {
          setLoading(true);
          setLoadError(null);
        },
        onSuccess: (items, totalCount) => {
          setOptions(items);
          setTotal(totalCount);
          setHasLoaded(true);
          setLoading(false);
        },
        onError: (message) => {
          setLoadError(message);
          setLoading(false);
        },
      },
    );
    fetcherRef.current = fetcher;
    fetcher.load('', { immediate: true });
    return () => {
      fetcher.dispose();
      fetcherRef.current = null;
    };
  }, [dataProvider, orgId]);

  const handleChange = (next: MemberCandidate | null) => {
    setSelected(next);
    field.onChange(next ? next.id : '');
  };

  const handleInputChange = (nextInput: string, reason: string) => {
    setInputValue(nextInput);
    const action = resolveCandidateInputAction({
      nextInput,
      reason,
      hasSelected: selected !== null,
      currentSearch: searchQuery,
    });
    if (action.clearSelection) {
      setSelected(null);
      field.onChange('');
    }
    if (action.nextSearch !== null) {
      setSearchQuery(action.nextSearch);
      fetcherRef.current?.load(action.nextSearch, { immediate: action.loadImmediate });
    }
  };

  const showEmptyHint = shouldShowEmptyCandidatesAlert({
    loading,
    hasLoaded,
    loadError,
    total,
    search: searchQuery,
  });

  return (
    <MemberCandidateAutocomplete
      options={options}
      value={selected}
      inputValue={inputValue}
      loading={loading}
      loadError={loadError}
      showEmptyHint={showEmptyHint}
      searchActive={searchQuery.trim() !== ''}
      error={fieldState.error?.message}
      onChange={handleChange}
      onInputChange={handleInputChange}
      onBlur={field.onBlur}
    />
  );
};

const MemberAttachFields = () => (
  <>
    <MemberCandidateInput />
    <AccessModeInput mode="create" />
    <ReferenceInput source="role_id" reference="roles">
      <SelectInput label="Кастомная роль" optionText="name" emptyText="— нет —" />
    </ReferenceInput>
    <TextInput
      source="display_name"
      label="Имя в организации"
      helperText="Как сотрудник отображается в организации. Пусто — показываем «Имя»"
      inputProps={{ maxLength: 100 }}
      validate={maxLength(100, 'Не более 100 символов')}
      fullWidth
    />
  </>
);

// Ответ dataProvider.create('members', ...) несёт временные _login/_password (см. комментарий
// там же) — читаем их в onSuccess и сразу открываем окно выдачи доступа (admin.md, п.3:
// «Показывается сразу после успешного создания»). redirect={false} + собственный onSuccess
// отключают штатные notify/redirect Create — на список уходим сами при закрытии диалога.
// Режим «Существующий пользователь» (attach_existing_member/admin.md) вызывает
// dataProvider.attachMember без окна выдачи пароля.
// Право «Сотрудники · управление» проверяет RequireAccess на маршруте (App.tsx).
export const MemberCreate = ({
  initialMode = 'new',
}: {
  initialMode?: MemberCreateMode;
} = {}) => {
  const isReadOnly = useIsReadOnly();
  const redirect = useRedirect();
  const notify = useNotify();
  const refresh = useRefresh();
  const dataProvider = useDataProvider();
  const { isFull } = useOrgAccess();
  const [mode, setMode] = useState<MemberCreateMode>(initialMode);
  const { dialog, show } = useIssuedCredentials(() => redirect('list', 'members'));

  const handleAttachSubmit = useCallback(
    (values: Record<string, unknown>) =>
      submitAttachMember(
        {
          attachMember: (payload: AttachMemberPayload) => dataProvider.attachMember(payload),
          notify,
          refresh,
          redirect,
        },
        values,
        isFull,
      ),
    [dataProvider, isFull, notify, refresh, redirect],
  );

  // isReadOnly гейтит саму форму, не только CreateButton в MemberListActions — маршрут
  // /members/create остаётся доступен по прямой ссылке независимо от того, откуда открыт.
  if (isReadOnly) {
    return <NoAccess text="Организация в режиме только для чтения — добавление недоступно." />;
  }

  return (
    <>
      <Create
        redirect={false}
        mutationOptions={{
          onSuccess: (data: RaRecord) => {
            show('Сотрудник добавлен', data._login ?? null, data._password ?? null);
          },
        }}
      >
        <Box sx={{ px: 2, pt: 2 }}>
          <ToggleButtonGroup
            value={mode}
            exclusive
            size="small"
            aria-label="Способ добавления сотрудника"
            onChange={(_, next: MemberCreateMode | null) => {
              if (next) setMode(next);
            }}
          >
            <ToggleButton value="new">Новый пользователь</ToggleButton>
            <ToggleButton value="existing">Существующий пользователь</ToggleButton>
          </ToggleButtonGroup>
        </Box>
        {mode === 'new' ? (
          <SimpleForm key="new" validate={validateMemberCreate}>
            <MemberCreateFields />
          </SimpleForm>
        ) : (
          <SimpleForm
            key="existing"
            noValidate
            validate={validateMemberAttachValues}
            onSubmit={handleAttachSubmit}
          >
            <MemberAttachFields />
          </SimpleForm>
        )}
      </Create>
      {dialog}
    </>
  );
};

// «Имя в организации» (display_name): необязательное, до 100 символов. Подсказка
// подставляет настоящее имя сотрудника — динамическая, поэтому нужен доступ к record.
// Очистка поля (пустая строка) = сброс на настоящее имя — нормализацию в null делает
// dataProvider (update, ресурс members), сюда её дублировать не нужно.
const DisplayNameInput = ({ disabled }: { disabled?: boolean }) => {
  const record = useRecordContext();
  const realName = typeof record?.user_name === 'string' ? record.user_name : '';
  return (
    <TextInput
      source="display_name"
      label="Имя в организации"
      helperText={`Как этот сотрудник отображается в вашей организации. Пусто — показываем имя из профиля: ${realName}`}
      disabled={disabled}
      inputProps={{ maxLength: 100 }}
      validate={maxLength(100, 'Не более 100 символов')}
      fullWidth
    />
  );
};

// Логин: редактируемый, только если password_managed === true (учётка заведена этой
// организацией — admin.md, п.4); иначе — только для чтения (учётка пришла по инвайту,
// логином управляет сам сотрудник). source="login" — плоское поле из mapMember (алиас
// user_login), которое dataProvider.update сравнивает с previousData и шлёт PATCH при смене.
// Очистка уже заданного логина запрещена клиентской валидацией независимо от наличия email
// (решение аналитика, admin_created_accounts/STATUS.md): бэк трактует login: null в PATCH
// как «поле не передано» и молча не меняет его — без этой проверки форма отрапортовала бы
// успех при фактическом no-op. Логин — способ входа, снимать его незачем; если он уже задан,
// пустое значение — ошибка, а не «выключить логин».
const LoginInput = ({ disabled }: { disabled?: boolean }) => {
  const record = useRecordContext();
  const managed = record?.password_managed === true;
  const hadLogin = typeof record?.login === 'string' && record.login !== '';
  const validateLogin = useCallback(
    (value: unknown): string | undefined => {
      const formatError = validateLoginFormat(value);
      if (formatError) return formatError;
      const isEmpty = value === undefined || value === null || value === '';
      return isEmpty && hadLogin
        ? 'Логин нельзя очистить — это способ входа сотрудника. Задайте другой логин вместо удаления.'
        : undefined;
    },
    [hadLogin],
  );
  return (
    <TextInput
      source="login"
      label="Логин"
      disabled={!managed || disabled}
      helperText={managed ? 'Логин для входа сотрудника' : undefined}
      inputProps={{ maxLength: 32 }}
      validate={validateLogin}
      fullWidth
    />
  );
};

// Секция «Сменить пароль» (admin.md, п.4): кнопка видна только owner/admin и только для
// password_managed === true. Открывает ResetPasswordDialog → по успеху сразу показывает
// окно выдачи доступа (тот же компонент, что и после создания сотрудника).
const ResetPasswordSection = () => {
  const record = useRecordContext();
  const canManage = useCanManageMembers();
  const isReadOnly = useIsReadOnly();
  const [dialogOpen, setDialogOpen] = useState(false);
  const { dialog, show } = useIssuedCredentials();

  const userId = record?.user_id ? String(record.user_id) : null;
  if (!record || !canManage || isReadOnly || record.password_managed !== true || !userId) {
    return null;
  }

  return (
    <Box sx={{ px: 2, pb: 2 }}>
      <Button variant="outlined" startIcon={<LockResetIcon />} onClick={() => setDialogOpen(true)}>
        Сменить пароль
      </Button>
      <ResetPasswordDialog
        userId={userId}
        open={dialogOpen}
        onClose={() => setDialogOpen(false)}
        onIssued={(login, password) => {
          setDialogOpen(false);
          show('Пароль обновлён', login, password);
        }}
      />
      {dialog}
    </Box>
  );
};

// toolbar={<TariffAwareToolbar/>} прячет только Save при read-only; DeleteButton ниже —
// вне тулбара, намеренно НЕ гейтится: «выход/исключение сотрудника» — явное исключение
// из read-only (backend.md «Read-only режим», п.3), уход из организации не блокируем.
//
// Карточка открывается и при «Сотрудники · просмотр» (access_profiles): без права
// «управление» поля заблокированы, тулбар сохранения скрыт, DeleteButton прячет сам
// react-admin (authProvider.canAccess: delete → manage).
const validateMemberEdit = (values: Record<string, any>): Record<string, any> => {
  const errors: Record<string, string> = {};
  validateAccessMode(values, errors);
  return errors;
};

export const MemberEdit = () => {
  const canManage = useCanManageMembers();
  const notify = useNotify();
  const refresh = useRefresh();
  // Свой onError ради частичного успеха смены доступа (dataProvider, body.partial): роль уже
  // сменилась — показываем ошибку и перечитываем запись. Остальное — как по умолчанию у
  // pessimistic Edit: ошибки полей (body.errors) без уведомления, иначе текст ошибки.
  const onError = (error: unknown) => {
    const err = error as { message?: string; body?: { partial?: boolean; errors?: object } };
    if (err?.body?.partial) {
      notify(err.message ?? 'Ошибка сохранения', { type: 'error' });
      refresh();
      return;
    }
    if (err?.body?.errors && Object.keys(err.body.errors).length > 0) return;
    notify(err?.message || 'ra.notification.http_error', { type: 'error' });
  };
  return (
    <Edit mutationMode="pessimistic" redirect="list" mutationOptions={{ onError }}>
      <SimpleForm
        toolbar={canManage ? <TariffAwareToolbar /> : false}
        validate={validateMemberEdit}
      >
        <TextInput source="user_name" label="Имя" disabled />
        <TextInput source="user_email" label="Email" disabled />
        <LoginInput disabled={!canManage} />
        <DisplayNameInput disabled={!canManage} />
        <AccessModeInput mode="edit" />
        <ReferenceInput source="custom_role_id" reference="roles">
          <SelectInput
            label="Кастомная роль"
            optionText="name"
            emptyText="— нет —"
            disabled={!canManage}
          />
        </ReferenceInput>
        <DeleteButton label="Удалить из организации" mutationMode="pessimistic" />
      </SimpleForm>
      <ResetPasswordSection />
      <MemberRatesSection />
      <MemberPenaltiesSection />
    </Edit>
  );
};
