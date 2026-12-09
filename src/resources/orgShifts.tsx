import { useState, type ReactNode } from 'react';
import {
  ListBase,
  ListView,
  Loading,
  TextField,
  EmailField,
  FunctionField,
  SelectInput,
  BooleanInput,
  DateInput,
  NullableBooleanInput,
  Show,
  TopToolbar,
  useListContext,
  useDataProvider,
  useGetList,
  useNotify,
  useRecordContext,
  useRefresh,
  type RaRecord,
} from 'react-admin';
import {
  Accordion,
  AccordionDetails,
  AccordionSummary,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  MenuItem,
  Select,
  Stack,
  Tooltip,
  Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import DeleteForeverIcon from '@mui/icons-material/DeleteForever';
import EventBusyIcon from '@mui/icons-material/EventBusy';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import PhotoCameraOutlinedIcon from '@mui/icons-material/PhotoCameraOutlined';
import EditCalendarIcon from '@mui/icons-material/EditCalendar';
import EditIcon from '@mui/icons-material/Edit';
import PaidIcon from '@mui/icons-material/Paid';
import {
  checklistStatusLabel,
  finishReasonLabel,
  formatDuration,
  memberRoleLabel,
  overtimeStatusLabel,
  scheduleErrorMessage,
  shiftStatusLabel,
  workLocationLabel,
} from '../utils/format';
import { formatMemberNameFlat } from '../utils/memberName';
import { useAsync } from '../utils/useAsync';
import { useOrgTimezone } from '../utils/useOrgTimezone';
import { useOrgAccess } from '../utils/useOrgAccess';
import { useIsReadOnly } from '../subscription/SubscriptionContext';
import { isDayRangeInvalid, utcIsoToZonedParts } from '../utils/dates';
import { formatDateTime, resolveOrganizationTime } from '../utils/time';
import { MemberSelectFilter } from '../components/MemberSelectFilter';
import { MemberNameCell } from '../components/MemberNameCell';
import { DateRangeAlert } from '../components/DateRangeAlert';
import { InfoRow } from '../components/InfoRow';
import { ChecklistItemPhotos } from '../components/ChecklistItemPhotos';
import { OrganizationTimeText } from '../components/TimeText';
import { ShiftPenaltySection } from './penalties';
import {
  ManualShiftCreateDialog,
  ManualShiftDeleteDialog,
  ManualShiftEditDialog,
  ManualShiftFinishDialog,
  RestoreShiftButton,
  ShiftManualChips,
  type ManualShiftCreateInitial,
} from './manualShifts';
import { AdjustmentFormDialog } from './adjustments';
import { GeoFallbackChip, ShiftGeoFallbackSection } from './shiftGeoFallback';
import { wideDatagridScrollSx } from '../theme';
import { ColumnsDatagrid, TableColumns, TableColumnsButton } from '../tableColumns/TableColumns';
import { unavailableColumn } from '../tableColumns/fields';
import { ShiftPenaltiesRow, ShiftPenaltiesValue } from './shiftPenalties';
import { useShowShiftPenalties } from './shiftPenaltiesSummary';

const statusChoices = [
  { id: 'active', name: 'Активна' },
  { id: 'paused', name: 'На паузе' },
  { id: 'finished', name: 'Завершена' },
];

// Состояние чек-листов смены (checklist_reports/backend.md): считается на лету по
// checklist_instances смены, в отличие от has_incomplete_required_checklists (ставится только
// при завершении и врёт для активных/паузных смен).
const checklistsFilterChoices = [
  { id: 'none', name: 'Без чек-листов' },
  { id: 'all_completed', name: 'Все заполнены' },
  { id: 'has_incomplete', name: 'Есть незаполненные' },
  { id: 'required_incomplete', name: 'Есть незаполненные обязательные' },
];

// work_schedules: состояние заявки на переработку у смены (has_overtime, backend.md).
const overtimeFilterChoices = [
  { id: 'pending', name: 'На согласовании' },
  { id: 'approved', name: 'Согласована' },
  { id: 'any', name: 'Есть заявка (любой статус)' },
];

// Фильтр по графику: выбор — по названиям графиков организации (приостановленные тоже видны,
// на них могли идти смены до приостановки). useGetList — тот же приём, что MemberSelectFilter.
const WorkScheduleSelectFilter = (props: { source: string; label: string }) => {
  const { data } = useGetList('work-schedules', {
    pagination: { page: 1, perPage: 200 },
    sort: { field: 'name', order: 'ASC' },
    filter: { include_paused: true },
  });
  const choices = (data ?? []).map((s) => ({ id: s.id, name: s.name }));
  return <SelectInput {...props} choices={choices} emptyText="Любой" />;
};

const shiftFilters = [
  <MemberSelectFilter key="user_id" source="user_id" label="Сотрудник" alwaysOn />,
  <SelectInput key="status" source="status" label="Статус" choices={statusChoices} alwaysOn />,
  // Окно по started_at, обе границы включительно; день → UTC-границы конвертирует dataProvider.
  <DateInput key="date_from" source="date_from" label="С даты" />,
  <DateInput key="date_to" source="date_to" label="По дату" />,
  <SelectInput
    key="checklists"
    source="checklists"
    label="Чек-листы"
    choices={checklistsFilterChoices}
  />,
  // work_schedules: только опоздавшие / по графику / по состоянию переработки.
  <BooleanInput key="only_late" source="only_late" label="Только опоздавшие" />,
  <WorkScheduleSelectFilter key="work_schedule_id" source="work_schedule_id" label="График" />,
  <SelectInput
    key="has_overtime"
    source="has_overtime"
    label="Переработка"
    choices={overtimeFilterChoices}
  />,
  // shift_geo_photo_fallback: смены, стартовавшие по фото вместо координат. Tri-state (как
  // «Обязательный» в реестре чек-листов, не голый BooleanInput): контракт понимает и
  // geo_fallback=false («только обычные»), поэтому «без фильтра» и «только обычные» обязаны
  // быть разными состояниями UI, а не одним снятым тумблером.
  <NullableBooleanInput
    key="geo_fallback"
    source="geo_fallback"
    label="Старт без гео"
    nullLabel="Все"
    falseLabel="Только обычные"
    trueLabel="Только без гео"
  />,
  // manual_time_entry (A5): только ручные/правленые смены и/или показ удалённых.
  <BooleanInput key="only_manual" source="only_manual" label="Только ручные" />,
  <BooleanInput key="include_deleted" source="include_deleted" label="Показывать удалённые" />,
];

// Empty-state для пустого/отфильтрованного результата. Текст зависит от наличия
// активных фильтров (для отфильтрованного — формулировка из ТЗ).
const ShiftsEmpty = () => {
  const { filterValues } = useListContext();
  const filtered = Object.keys(filterValues ?? {}).length > 0;
  return (
    <Box sx={{ textAlign: 'center', m: 6, color: 'text.secondary' }}>
      <Typography variant="h6">
        {filtered ? 'Смен по выбранным фильтрам нет' : 'Смен пока нет'}
      </Typography>
    </Box>
  );
};

// Render-хелперы колонок (вынесены из JSX — стабильны и единообразны).
// Колонка «Сотрудник» — единое правило отображения (member_display_name/admin.md).
const nameField = (r: RaRecord) => (
  <MemberNameCell user_name={r.user_name} display_name={r.display_name} />
);
const roleField = (r: RaRecord) => memberRoleLabel(r.role);
const statusField = (r: RaRecord) => shiftStatusLabel(r.status);
const durationField = (r: RaRecord) => formatDuration(r.worked_seconds);
// Точка смены: денормализованный work_location { name, address } | null (см. backend.md).
// Полная подпись «название · адрес» — общий workLocationLabel из utils/format (её же
// показывает карточка «Старт без геопроверки»).
const workLocationName = (r: RaRecord) => r.work_location?.name ?? '—';
// Сводка чек-листов смены (checklists_summary, checklist_reports/backend.md): считается на
// лету, в отличие от has_incomplete_required_checklists (только на завершении, врёт для
// активных/паузных смен — колонка на него больше не опирается).
interface ChecklistsSummary {
  total: number;
  completed: number;
  required_total: number;
  required_incomplete: number;
}

const checklistsSummaryCell = (r: RaRecord) => {
  const summary = (r.checklists_summary ?? null) as ChecklistsSummary | null;
  if (!summary || summary.total === 0) return '—';
  const { total, completed, required_incomplete } = summary;
  const label =
    required_incomplete > 0 ? `${completed}/${total} · есть обязательные` : `${completed}/${total}`;
  const color: 'success' | 'warning' | 'default' =
    required_incomplete > 0 ? 'warning' : completed < total ? 'default' : 'success';
  return (
    <Tooltip title={`Заполнено чек-листов: ${completed} из ${total}`}>
      <Chip size="small" color={color} label={label} />
    </Tooltip>
  );
};

// work_schedules: колонка «График» — название или «—» (смена без графика).
const scheduleField = (r: RaRecord) => r.schedule_name ?? '—';

// «Опоздание» — только если поздно; поздно и графика нет → «—» (не путать с «опоздания нет»).
const lateField = (r: RaRecord) => {
  const seconds = typeof r.late_seconds === 'number' ? r.late_seconds : null;
  if (!seconds || seconds <= 0) return '—';
  return <Chip size="small" color="warning" label={formatDuration(seconds)} />;
};

// Заявка на переработку смены (ShiftResponse.overtime, backend.md): «30 мин · на согласовании».
interface OvertimeSummary {
  minutes: number;
  status: string;
}
const overtimeField = (r: RaRecord) => {
  const overtime = (r.overtime ?? null) as OvertimeSummary | null;
  if (!overtime) return '—';
  const color: 'warning' | 'success' | 'default' =
    overtime.status === 'pending'
      ? 'warning'
      : overtime.status === 'approved'
        ? 'success'
        : 'default';
  return (
    <Chip
      size="small"
      color={color}
      label={`${overtime.minutes} мин · ${overtimeStatusLabel(overtime.status)}`}
    />
  );
};

// Восстановление прямо из списка (include_deleted=true), а не только с детали: единичный
// GET .../shifts/{id} на бэке безусловно фильтрует is_deleted=false (в отличие от списка,
// который честно поддерживает include_deleted, A5) — деталь удалённой смены поэтому не
// всегда открывается, а «Показывать удалённые» без работающего восстановления бесполезен.
// Ручные правки/создание/удаление/восстановление смен — «Журнал смен · управление»
// (access_profiles). super_admin исключён, как и раньше (бэк: manual_shifts
// allow_super_admin=False) — пускаем его, только если он сам owner/admin организации.
const useCanManualShiftEdit = (): boolean => {
  const { can, isSuper, isOrgManager } = useOrgAccess();
  return can('shifts', 'manage') && (!isSuper || isOrgManager);
};

const RestoreRowAction = ({ shift }: { shift: RaRecord }) => {
  const canManualEdit = useCanManualShiftEdit();
  const refresh = useRefresh();
  const isReadOnly = useIsReadOnly();
  // Read-only (backend.md «Read-only режим»): восстановление смены — не из исключений.
  if (!shift.is_deleted || !canManualEdit || isReadOnly) return null;
  return <RestoreShiftButton shift={shift} onDone={refresh} size="small" />;
};

// Тело списка. Пустоту обрабатываем сами через useListContext: проп <List empty>
// в react-admin v5 НЕ рендерится при активных фильтрах, а ТЗ требует кастомный
// empty-state и для отфильтрованного результата (фильтр по сотруднику без смен).
// Столбцы журнала смен (table_column_settings): key — идентификатор столбца в раскладке,
// без key — служебный столбец (всегда в конце).
const shiftFields = (showPenalties: boolean) => [
  <FunctionField key="employee" label="Сотрудник" render={nameField} sortable={false} />,
  <EmailField key="email" source="user_email" label="Email" emptyText="—" sortable={false} />,
  <FunctionField key="role" label="Роль" render={roleField} />,
  <TextField
    key="custom_role"
    source="custom_role_name"
    label="Кастомная роль"
    emptyText="—"
    sortable={false}
  />,
  <FunctionField key="status" label="Статус" render={statusField} />,
  // manual_time_entry §1.3: чипы «Ручная»/«Изменена»/«Удалена» — Tooltip с manual_note
  // и кто правил.
  <FunctionField key="marks" label="Пометки" render={ShiftManualChips} sortable={false} />,
  // shift_geo_photo_fallback: бейдж «Без гео» с причиной в tooltip; у обычных смен
  // колонка пустая.
  <FunctionField key="geo" label="Гео" render={GeoFallbackChip} sortable={false} />,
  <FunctionField
    key="started_at"
    label="Начало"
    render={(record: RaRecord) => (
      <OrganizationTimeText value={record.started_at} timeZone={record.organization_timezone} />
    )}
  />,
  <FunctionField
    key="finished_at"
    label="Конец"
    render={(record: RaRecord) => (
      <OrganizationTimeText value={record.finished_at} timeZone={record.organization_timezone} />
    )}
  />,
  <FunctionField key="worked" label="Отработано" render={durationField} />,
  <FunctionField key="work_location" label="Точка" render={workLocationName} sortable={false} />,
  <FunctionField key="checklists" label="Чек-листы" render={checklistsSummaryCell} />,
  <FunctionField key="schedule" label="График" render={scheduleField} sortable={false} />,
  <FunctionField key="late" label="Опоздание" render={lateField} sortable={false} />,
  <FunctionField key="overtime" label="Переработка" render={overtimeField} sortable={false} />,
  // shift_penalties_column: сумма штрафов смены со ссылкой на отфильтрованные «Штрафы». Когда
  // штрафы не показываем (см. showShiftPenalties) — unavailableColumn: ни в таблице, ни в меню,
  // но место в раскладке хранит. Сохранённые раньше наборы получают столбец включённым сразу
  // за «Переработкой» (правило 3 раскладки).
  showPenalties ? (
    <FunctionField
      key="penalties"
      label="Штрафы"
      render={(r: RaRecord) => <ShiftPenaltiesValue record={r} />}
      sortable={false}
    />
  ) : (
    unavailableColumn('penalties')
  ),
  <FunctionField
    label=""
    render={(r: RaRecord) => <RestoreRowAction shift={r} />}
    sortable={false}
  />,
];

const OrgShiftDatagrid = () => {
  const { isPending, data, filterValues } = useListContext();
  // При невалидном диапазоне запрос заблокирован (см. DateRangeAlert) — не показываем
  // вводящий в заблуждение empty-state/устаревшие данные под баннером ошибки.
  if (isDayRangeInvalid(filterValues?.date_from, filterValues?.date_to)) return null;
  if (!isPending && (data ?? []).length === 0) return <ShiftsEmpty />;
  return (
    <ColumnsDatagrid
      bulkActionButtons={false}
      rowClick="show"
      // manual_time_entry §1.3: удалённые строки (include_deleted=true) визуально погашены.
      rowSx={(record) => (record.is_deleted ? { opacity: 0.55 } : {})}
      // Точечная правка (admin_table_styles/admin.md, критерий 3): единственная таблица
      // админки реально шире контейнера (13 колонок) — без контейнмента растягивает всю
      // страницу по горизонтали. Не в теме: почему это нельзя сделать глобально для всех
      // Datagrid (ломает sticky-шапку) и что делает wideDatagridScrollSx — см. комментарий
      // у RaDatagrid в theme.ts.
      sx={wideDatagridScrollSx}
    />
  );
};

// Тулбар списка: «Добавить смену» (manual_time_entry §1.1) — основное действие, диалог
// поверх списка (админ не теряет контекст фильтров). Видно только owner/admin — то же
// правило доступа, что у всех пишущих действий этой фичи (R8 backend.md).
const OrgShiftListActions = () => {
  const canManualEdit = useCanManualShiftEdit();
  const refresh = useRefresh();
  const isReadOnly = useIsReadOnly();
  const [open, setOpen] = useState(false);
  // Read-only (backend.md «Read-only режим»): создание ручной смены — не из исключений.
  // «Столбцы» (table_column_settings) — всегда, даже когда добавлять смену нельзя.
  const canAdd = canManualEdit && !isReadOnly;
  return (
    <TopToolbar>
      {canAdd && (
        <Button startIcon={<AddIcon />} onClick={() => setOpen(true)}>
          Добавить смену
        </Button>
      )}
      {canAdd && open && (
        <ManualShiftCreateDialog
          onClose={() => setOpen(false)}
          onDone={() => {
            setOpen(false);
            refresh();
          }}
        />
      )}
      <TableColumnsButton />
    </TopToolbar>
  );
};

// Набор столбцов зависит от смен на странице (пришла ли сводка штрафов), поэтому TableColumns —
// внутри ListContext, но выше ListView: «Столбцы» в тулбаре работают и при пустом списке.
// Два готовых набора, а не shiftFields() в рендере: OrgShiftColumns перерисовывается с каждым
// изменением ListContext, и новые элементы полей заставили бы перерисоваться все ячейки.
const SHIFT_FIELDS_WITH_PENALTIES = shiftFields(true);
const SHIFT_FIELDS_WITHOUT_PENALTIES = shiftFields(false);

const OrgShiftColumns = ({ children }: { children: ReactNode }) => {
  const { data } = useListContext();
  const showPenalties = useShowShiftPenalties(data ?? []);
  const fields = showPenalties ? SHIFT_FIELDS_WITH_PENALTIES : SHIFT_FIELDS_WITHOUT_PENALTIES;
  return (
    <TableColumns tableId="org-shifts" fields={fields}>
      {children}
    </TableColumns>
  );
};

// Список орг-смен: серверная пагинация, колонки сотрудника из ShiftResponse,
// строка кликабельна → деталь чужой смены (Show). Сортировка только по датам.
// empty={false} — отключаем встроенную empty-страницу, рендерим свою в любом случае.
// ListBase + ListView — это <List> в разборе (ради OrgShiftColumns между ними): authLoading
// и offline={false} — те же, что <List> 5.14 передаёт в ListBase.
export const OrgShiftList = () => {
  const timeZone = useOrgTimezone();
  return (
    <ListBase
      filter={{ __organization_timezone: timeZone }}
      sort={{ field: 'started_at', order: 'DESC' }}
      exporter={false}
      authLoading={<Loading />}
      offline={false}
    >
      <OrgShiftColumns>
        <ListView filters={shiftFilters} empty={false} actions={<OrgShiftListActions />}>
          <DateRangeAlert />
          <OrgShiftDatagrid />
        </ListView>
      </OrgShiftColumns>
    </ListBase>
  );
};

// Шапка детали смены: данные сотрудника (nullable → «—») + тайминги.
const ShiftHeader = () => {
  const record = useRecordContext();
  if (!record) return null;
  return (
    <Stack spacing={0.5}>
      <InfoRow label="Сотрудник">
        {formatMemberNameFlat({ user_name: record.user_name, display_name: record.display_name })}
      </InfoRow>
      <InfoRow label="Email">{record.user_email ?? '—'}</InfoRow>
      <InfoRow label="Роль">{memberRoleLabel(record.role)}</InfoRow>
      <InfoRow label="Кастомная роль">{record.custom_role_name ?? '—'}</InfoRow>
      <InfoRow label="Статус">{shiftStatusLabel(record.status)}</InfoRow>
      <InfoRow label="Точка">{workLocationLabel(record.work_location ?? null)}</InfoRow>
      <InfoRow label="Начало">
        <OrganizationTimeText value={record.started_at} timeZone={record.organization_timezone} />
      </InfoRow>
      <InfoRow label="Конец">
        <OrganizationTimeText value={record.finished_at} timeZone={record.organization_timezone} />
      </InfoRow>
      <InfoRow label="Отработано">{formatDuration(record.worked_seconds)}</InfoRow>
      <ShiftPenaltiesRow />
      <ShiftManualActionsBar />
    </Stack>
  );
};

// manual_time_entry §3.1: действия в карточке «Смена» — изменить время, быстро завершить
// зависшую смену, удалить/восстановить, скопировать (§2.2, «желательно»). Видно только
// owner/admin (R8 backend.md) — то же правило, что у штрафа/зарплаты.
type ShiftDialogKind = 'edit' | 'finish' | 'delete' | 'copy' | null;

const ShiftManualActionsBar = () => {
  const record = useRecordContext();
  const canManualEdit = useCanManualShiftEdit();
  const refresh = useRefresh();
  const tz = useOrgTimezone();
  const isReadOnly = useIsReadOnly();
  const [dialog, setDialog] = useState<ShiftDialogKind>(null);
  // Read-only (backend.md «Read-only режим»): изменить/завершить/скопировать/удалить/
  // восстановить смену вручную — не из исключений (в отличие от employee-эндпоинта
  // POST /shifts/{id}/finish — здесь PATCH .../organizations/{org}/shifts/{id}, другой
  // маршрут, под общее правило read-only).
  if (!record || !canManualEdit || isReadOnly) return null;

  const isOpenShift = record.status === 'active' || record.status === 'paused';
  const done = (): void => {
    setDialog(null);
    refresh();
  };

  // §2.2: предзаполняет форму создания сотрудником/временем/точкой/паузами исходной смены,
  // дата — пустая (новая смена, не дубль той же даты).
  const buildCopyInitial = (): ManualShiftCreateInitial => {
    const startParts = utcIsoToZonedParts(record.started_at ?? null, tz);
    const finishParts = utcIsoToZonedParts(record.finished_at ?? null, tz);
    const pauses = (
      (record.pauses ?? []) as { id?: string; started_at: string; finished_at: string | null }[]
    )
      .filter((p) => p.finished_at)
      .map((p) => ({
        key: String(p.id ?? Math.random()),
        startTime: utcIsoToZonedParts(p.started_at, tz)?.time ?? '',
        endTime: utcIsoToZonedParts(p.finished_at, tz)?.time ?? '',
      }));
    return {
      userIds: record.user_id ? [String(record.user_id)] : [],
      date: '',
      startTime: startParts?.time ?? '',
      endTime: finishParts?.time ?? '',
      workLocationId: record.work_location_id ?? null,
      pauses,
    };
  };

  return (
    <Box sx={{ mt: 1.5, display: 'flex', gap: 1, flexWrap: 'wrap' }}>
      {!record.is_deleted && (
        <>
          <Button size="small" startIcon={<EditIcon />} onClick={() => setDialog('edit')}>
            Изменить время
          </Button>
          {isOpenShift && (
            <Button
              size="small"
              color="warning"
              startIcon={<EventBusyIcon />}
              onClick={() => setDialog('finish')}
            >
              Завершить смену
            </Button>
          )}
          <Button size="small" startIcon={<ContentCopyIcon />} onClick={() => setDialog('copy')}>
            Скопировать
          </Button>
          <Button
            size="small"
            color="error"
            startIcon={<DeleteForeverIcon />}
            onClick={() => setDialog('delete')}
          >
            Удалить смену
          </Button>
        </>
      )}
      {record.is_deleted && <RestoreShiftButton shift={record} onDone={done} />}

      {dialog === 'edit' && (
        <ManualShiftEditDialog shift={record} onClose={() => setDialog(null)} onDone={done} />
      )}
      {dialog === 'finish' && (
        <ManualShiftFinishDialog shift={record} onClose={() => setDialog(null)} onDone={done} />
      )}
      {dialog === 'delete' && (
        <ManualShiftDeleteDialog shift={record} onClose={() => setDialog(null)} onDone={done} />
      )}
      {dialog === 'copy' && (
        <ManualShiftCreateDialog
          initial={buildCopyInitial()}
          onClose={() => setDialog(null)}
          onDone={done}
        />
      )}
    </Box>
  );
};

// manual_time_entry §3.2: карточка «Ручные правки» — только если смена заведена/правлена
// вручную (is_manual/is_edited).
const ManualEditsCard = () => {
  const record = useRecordContext();
  if (!record || !(record.is_manual || record.is_edited)) return null;
  return (
    <SectionCard title="Ручные правки">
      <Stack spacing={0.5}>
        {record.is_manual && (
          <Typography>Добавлена вручную: {record.created_by_name ?? '—'}</Typography>
        )}
        {record.is_edited && (
          <Typography>
            Изменена: {record.edited_by_name ?? '—'}
            {record.edited_at ? (
              <>, <OrganizationTimeText value={record.edited_at} timeZone={record.organization_timezone} /></>
            ) : null}
          </Typography>
        )}
        <Typography color="text.secondary">Комментарий: {record.manual_note ?? '—'}</Typography>
      </Stack>
    </SectionCard>
  );
};

// manual_time_entry §3.4: «Начислить / удержать» рядом со штрафом — отдельная карточка,
// не трогает penalties.tsx (ТЗ §6 «не меняется»). member_id выводим из shift.user_id, как
// в ShiftPenaltySection.
const ShiftAdjustmentAction = () => {
  const record = useRecordContext();
  const { can } = useOrgAccess();
  const refresh = useRefresh();
  const organizationTimezone = useOrgTimezone();
  const [open, setOpen] = useState(false);
  // Начисление — payroll:manage (super_admin исключён в access.can(), бэк ему запрещает).
  const canManage = can('payroll', 'manage');
  const { data: members, isPending } = useGetList(
    'members',
    { pagination: { page: 1, perPage: 500 }, sort: { field: 'user_name', order: 'ASC' } },
    { enabled: canManage && Boolean(record) },
  );

  if (!record || !canManage) return null;

  const userId = record.user_id ? String(record.user_id) : null;
  const member = (members ?? []).find((m) => String(m.user_id) === userId);
  const memberId = member?.id ? String(member.id) : null;

  return (
    <Card sx={{ mb: 2 }}>
      <CardContent>
        <Typography variant="h6" gutterBottom>
          Начисление
        </Typography>
        {isPending ? (
          <CircularProgress size={20} />
        ) : !memberId ? (
          <Typography color="text.secondary">
            Сотрудник не активен в организации — начисление недоступно.
          </Typography>
        ) : (
          <Button variant="contained" startIcon={<PaidIcon />} onClick={() => setOpen(true)}>
            Начислить / удержать
          </Button>
        )}
        {open && memberId && userId && (
          <AdjustmentFormDialog
            lockedMember={{
              id: memberId,
              userId,
              label: formatMemberNameFlat({
                user_name: record.user_name,
                display_name: record.display_name,
              }),
            }}
            lockedShift={{
              id: String(record.id),
              label: `Смена от ${formatDateTime(
                record.started_at,
                resolveOrganizationTime(record.organization_timezone, organizationTimezone),
              )}`,
            }}
            defaultOccurredAt={record.started_at ?? null}
            editing={null}
            onClose={() => setOpen(false)}
            onDone={() => {
              setOpen(false);
              refresh();
            }}
          />
        )}
      </CardContent>
    </Card>
  );
};

const pauseSeconds = (started: string, finished: string | null): number | null => {
  if (!finished) return null;
  const ms = new Date(finished).getTime() - new Date(started).getTime();
  return Number.isNaN(ms) ? null : Math.max(0, ms / 1000);
};

// Блок пауз смены.
const PausesBlock = () => {
  const record = useRecordContext();
  const pauses: any[] = record?.pauses ?? [];
  if (pauses.length === 0) return <Typography color="text.secondary">Пауз не было</Typography>;
  return (
    <Stack spacing={1}>
      {pauses.map((p) => {
        const secs = pauseSeconds(p.started_at, p.finished_at ?? null);
        return (
          <Box key={p.id} sx={{ display: 'flex', gap: 2, alignItems: 'center', flexWrap: 'wrap' }}>
            <Typography>
              <OrganizationTimeText value={p.started_at} timeZone={record?.organization_timezone} />
            </Typography>
            <Typography color="text.secondary">→</Typography>
            <Typography>
              {p.finished_at ? (
                <OrganizationTimeText value={p.finished_at} timeZone={record?.organization_timezone} />
              ) : (
                'активна'
              )}
            </Typography>
            <Chip size="small" label={secs === null ? '—' : formatDuration(secs)} />
          </Box>
        );
      })}
    </Stack>
  );
};

// Пункты конкретного чек-листа (ленивая подгрузка при раскрытии).
const ChecklistInstanceItems = ({
  shiftId,
  instanceId,
  timeZone,
}: {
  shiftId: string;
  instanceId: string;
  timeZone?: string | null;
}) => {
  const dataProvider = useDataProvider();
  const { data, error } = useAsync<any>(
    () => dataProvider.getShiftChecklistInstance(shiftId, instanceId),
    [shiftId, instanceId],
  );

  if (error) return <Typography color="error">Не удалось загрузить пункты</Typography>;
  if (!data) return <CircularProgress size={18} />;
  const items: any[] = data.items ?? [];
  if (items.length === 0) return <Typography color="text.secondary">Пунктов нет</Typography>;

  return (
    <Stack spacing={1}>
      {items.map((it) => {
        const photos: any[] = it.photos ?? [];
        // photos_count/photo_requirement — optional (старый бэк): дефолты-фолбэки.
        const photosCount: number = it.photos_count ?? photos.length;
        const requirement: string = it.photo_requirement ?? 'none';
        // Бейдж «фото отсутствует» только для required без фото. Градация по is_required:
        // обязательный пункт без фото → incomplete (критичный); необязательный → информативный.
        const missingRequired = requirement === 'required' && photosCount === 0;
        return (
          <Box key={it.id}>
            <Box sx={{ display: 'flex', gap: 1, alignItems: 'baseline', flexWrap: 'wrap' }}>
              <Typography sx={{ width: 16 }}>{it.is_completed ? '✓' : '○'}</Typography>
              <Typography sx={{ flex: 1, minWidth: 200 }}>
                {it.text}
                {it.is_required ? ' *' : ''}
              </Typography>
              {photosCount > 0 && (
                <Chip
                  size="small"
                  variant="outlined"
                  icon={<PhotoCameraOutlinedIcon />}
                  label={`Фото: ${photosCount}`}
                />
              )}
              {missingRequired && (
                <Chip
                  size="small"
                  color={it.is_required ? 'error' : 'default'}
                  variant={it.is_required ? 'filled' : 'outlined'}
                  label={it.is_required ? 'Нет обязательного фото' : 'Нет фото'}
                />
              )}
              {it.comment && (
                <Typography variant="body2" color="text.secondary">
                  {it.comment}
                </Typography>
              )}
            </Box>
            {photos.length > 0 && (
              <Box sx={{ pl: 3 }}>
                <ChecklistItemPhotos
                  photos={photos}
                  photoSource={it.photo_source}
                  timeZone={timeZone}
                />
              </Box>
            )}
          </Box>
        );
      })}
    </Stack>
  );
};

// Чек-листы смены: список из GET /shifts/{id}/checklists, пункты — по раскрытию.
const ShiftChecklists = () => {
  const record = useRecordContext();
  const dataProvider = useDataProvider();
  const shiftId = record?.id ? String(record.id) : null;
  const { data: items, error } = useAsync<any[] | null>(
    () => (shiftId ? dataProvider.getShiftChecklists(shiftId) : Promise.resolve(null)),
    [shiftId],
  );

  if (error) return <Typography color="error">Не удалось загрузить чек-листы</Typography>;
  if (!items) return <CircularProgress size={20} />;
  if (items.length === 0) return <Typography color="text.secondary">Чек-листов нет</Typography>;

  return (
    <Box>
      {items.map((it) => {
        const summary = it.items_summary ?? {};
        const total: number = summary.total ?? 0;
        // Честный прогресс по satisfied_count (учитывает обязательное фото); фолбэк на
        // completed для старого бэка без поля.
        const progress: number = summary.satisfied_count ?? summary.completed ?? 0;
        const photosMissing: number = summary.photos_required_missing ?? 0;
        return (
          <Accordion key={it.id} disableGutters TransitionProps={{ unmountOnExit: true }}>
            <AccordionSummary expandIcon={<ExpandMoreIcon />}>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
                <Typography sx={{ minWidth: 200 }}>{it.name}</Typography>
                <Chip size="small" label={it.type === 'shift_start' ? 'Начало' : 'Конец'} />
                <Chip size="small" label={checklistStatusLabel(it.status)} />
                <Typography variant="body2" color="text.secondary">
                  {progress}/{total}
                </Typography>
                {it.is_required && <Chip size="small" color="warning" label="Обязательный" />}
                {photosMissing > 0 && (
                  <Chip
                    size="small"
                    color="warning"
                    variant="outlined"
                    icon={<PhotoCameraOutlinedIcon />}
                    label={`Без обязательного фото: ${photosMissing}`}
                  />
                )}
              </Box>
            </AccordionSummary>
            <AccordionDetails>
              {shiftId && (
                <ChecklistInstanceItems
                  shiftId={shiftId}
                  instanceId={String(it.id)}
                  timeZone={record?.organization_timezone}
                />
              )}
            </AccordionDetails>
          </Accordion>
        );
      })}
    </Box>
  );
};

export const SectionCard = ({ title, children }: { title: string; children: ReactNode }) => (
  <Card sx={{ mb: 2 }}>
    <CardContent>
      <Typography variant="h6" gutterBottom>
        {title}
      </Typography>
      {children}
    </CardContent>
  </Card>
);

// Диалог смены графика администратором (work_schedules R7): селект графиков организации
// (приостановленные тоже доступны — исправление задним числом) + «Без графика». PATCH .../shifts/{id}/schedule
// пересчитывает scheduled_*/late_seconds от НЕИЗМЕННОГО started_at; фактическое время не меняется.
const ChangeScheduleDialog = ({
  shiftId,
  currentScheduleId,
  onClose,
  onDone,
}: {
  shiftId: string;
  currentScheduleId: string | null;
  onClose: () => void;
  onDone: () => void;
}) => {
  const dataProvider = useDataProvider();
  const notify = useNotify();
  const [scheduleId, setScheduleId] = useState<string>(currentScheduleId ?? '');
  const [saving, setSaving] = useState(false);
  const { data: schedules } = useGetList('work-schedules', {
    pagination: { page: 1, perPage: 200 },
    sort: { field: 'name', order: 'ASC' },
    filter: { include_paused: true },
  });

  const submit = async () => {
    setSaving(true);
    try {
      await dataProvider.changeShiftSchedule(shiftId, scheduleId === '' ? null : scheduleId);
      notify('График смены обновлён', { type: 'success' });
      onDone();
    } catch (e) {
      notify(scheduleErrorMessage(e, 'Не удалось изменить график'), { type: 'error' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle>Изменить график смены</DialogTitle>
      <DialogContent>
        <DialogContentText sx={{ mb: 2 }}>
          Плановое время и опоздание будут пересчитаны; фактическое время смены не изменится.
        </DialogContentText>
        <Select
          fullWidth
          size="small"
          value={scheduleId}
          onChange={(e) => setScheduleId(e.target.value)}
        >
          <MenuItem value="">— без графика —</MenuItem>
          {(schedules ?? []).map((s) => (
            <MenuItem key={s.id} value={s.id}>
              {s.name}
              {s.is_paused ? ' (приостановлен)' : ''}
            </MenuItem>
          ))}
        </Select>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={saving}>
          Отмена
        </Button>
        <Button variant="contained" onClick={() => void submit()} disabled={saving}>
          Сохранить
        </Button>
      </DialogActions>
    </Dialog>
  );
};

// Блок «План»: плановое окно графика в таймзоне организации, факт, опоздание, причина
// завершения (work_schedules, admin.md §3) + действие «Изменить график» (R7).
const ShiftPlanSection = () => {
  const record = useRecordContext();
  const refresh = useRefresh();
  const tz = useOrgTimezone();
  // «Изменить график» у смены — раздел «Графики работы» (schedules:manage, access_profiles).
  const { can } = useOrgAccess();
  const isReadOnly = useIsReadOnly() || !can('schedules', 'manage');
  const [dialogOpen, setDialogOpen] = useState(false);
  if (!record) return null;

  const hasSchedule = Boolean(record.work_schedule_id) || Boolean(record.scheduled_start_at);

  return (
    <SectionCard title="План">
      <Stack spacing={0.5}>
        <InfoRow label="График">{record.schedule_name ?? '—'}</InfoRow>
        <InfoRow label="Плановое начало">
          <OrganizationTimeText
            value={record.scheduled_start_at}
            timeZone={record.organization_timezone ?? tz}
          />
        </InfoRow>
        <InfoRow label="Плановый конец">
          <OrganizationTimeText
            value={record.scheduled_end_at}
            timeZone={record.organization_timezone ?? tz}
          />
        </InfoRow>
        <InfoRow label="Опоздание">
          {typeof record.late_seconds === 'number' && record.late_seconds > 0
            ? formatDuration(record.late_seconds)
            : '—'}
        </InfoRow>
        <InfoRow label="Причина завершения">{finishReasonLabel(record.finish_reason)}</InfoRow>
      </Stack>
      {/* Read-only (backend.md «Read-only режим»): смена графика смены — не из исключений. */}
      {!isReadOnly && (
        <Box sx={{ mt: 1.5 }}>
          <Button size="small" startIcon={<EditCalendarIcon />} onClick={() => setDialogOpen(true)}>
            Изменить график
          </Button>
        </Box>
      )}
      {!hasSchedule && (
        <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1 }}>
          У смены нет графика — плановое время не рассчитывается, опоздание не показывается.
        </Typography>
      )}
      {/* manual_time_entry §3.3/R5: PATCH .../schedule пересчитывает scheduled_* от
          НЕИЗМЕННОГО started_at — ручная правка начала смены план сама не пересчитывает. */}
      {hasSchedule && record.is_edited && (
        <Typography variant="caption" color="warning.main" display="block" sx={{ mt: 1 }}>
          Плановое время рассчитано от прежнего начала смены. Чтобы пересчитать — примените график
          заново («Изменить график»).
        </Typography>
      )}
      {dialogOpen && (
        <ChangeScheduleDialog
          shiftId={String(record.id)}
          currentScheduleId={record.work_schedule_id ?? null}
          onClose={() => setDialogOpen(false)}
          onDone={() => {
            setDialogOpen(false);
            refresh();
          }}
        />
      )}
    </SectionCard>
  );
};

// Чек-листы чужой смены на бэке — раздел «Заполненные чек-листы» (access_profiles): обладатель
// только «Журнала смен» видит деталь без этого блока (иначе каждый заход давал бы 403).
// Полному администратору блок показываем как раньше.
const ShiftChecklistsSection = () => {
  const { isFull, can } = useOrgAccess();
  if (!isFull && !can('checklist_instances')) return null;
  return (
    <SectionCard title="Чек-листы">
      <ShiftChecklists />
    </SectionCard>
  );
};

// Деталь чужой орг-смены: шапка (+ ручные действия §3.1) + ручные правки (§3.2) + старт без
// гео (shift_geo_photo_fallback) + план + штраф + начисление (§3.4) + паузы + чек-листы.
export const OrgShiftShow = () => (
  <Show component="div" title="Смена сотрудника">
    <Box sx={{ pt: 2 }}>
      <SectionCard title="Смена">
        <ShiftHeader />
      </SectionCard>
      <ManualEditsCard />
      {/* shift_geo_photo_fallback: причина гео-сбоя + фото старта — только у fallback-смен. */}
      <ShiftGeoFallbackSection />
      <ShiftPlanSection />
      {/* Штраф за смену — пишущее действие owner/admin (super_admin не ведёт штрафы). */}
      <ShiftPenaltySection />
      <ShiftAdjustmentAction />
      <SectionCard title="Паузы">
        <PausesBlock />
      </SectionCard>
      <ShiftChecklistsSection />
    </Box>
  </Show>
);
