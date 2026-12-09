import { useCallback, useEffect, useState } from 'react';
import {
  BooleanInput,
  DateInput,
  FilterButton,
  FilterContext,
  FunctionField,
  List,
  TextField as RaTextField,
  TextInput,
  TopToolbar,
  useDataProvider,
  useGetList,
  useGetOne,
  useListContext,
  useNotify,
  useRecordContext,
  useRefresh,
  type RaRecord,
  type TextInputProps,
} from 'react-admin';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Checkbox,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControl,
  FormControlLabel,
  FormLabel,
  IconButton,
  MenuItem,
  Radio,
  RadioGroup,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import { Link } from 'react-router-dom';
import AddIcon from '@mui/icons-material/Add';
import EditIcon from '@mui/icons-material/Edit';
import DeleteIcon from '@mui/icons-material/Delete';
import MoneyOffIcon from '@mui/icons-material/MoneyOff';
import { formatMoneyMinor, shiftStatusLabel } from '../utils/format';
import { utcIsoToZonedInput } from '../utils/dates';
import { formatMemberNameFlat } from '../utils/memberName';
import { useOrgAccess, useSectionReadOnly } from '../utils/useOrgAccess';
import { penaltySubmitData, type PenaltyFormErrors } from './penaltyForm';
import { useInvalidateShiftPenalties } from './shiftPenaltiesSummary';
import { MemberNameCell } from '../components/MemberNameCell';
import {
  MemberAutocomplete,
  type MemberAutocompleteOption,
} from '../components/MemberAutocomplete';
import { MemberSelectFilter } from '../components/MemberSelectFilter';
import { DateRangeAlert } from '../components/DateRangeAlert';
import { RestoreButton } from '../components/RestoreButton';
import { FeatureLockButton, LockedIconButton } from '../subscription/FeatureLock';
import { useHasFeature, useIsReadOnly } from '../subscription/SubscriptionContext';
import { OrganizationTimeText } from '../components/TimeText';
import { formatDateTime, resolveOrganizationTime } from '../utils/time';
import { useOrgTimezone } from '../utils/useOrgTimezone';
import { wideDatagridScrollSx } from '../theme';
import { ColumnsDatagrid, TableColumns, TableColumnsButton } from '../tableColumns/TableColumns';

// Penalty (admin-facing) — снимок суммы/причины на момент назначения (см. fines/admin.md).
// display_name — member_display_name/admin.md: рядом с настоящим user_name, null если не задан.
// created_by_name — penalties_list/backend.md; старый бэк поля не отдаёт, в таблице тогда «—».
export interface Penalty {
  id: string;
  member_id: string;
  user_id: string;
  user_name: string;
  display_name: string | null;
  template_id: string | null;
  reason: string;
  amount_minor: number;
  currency: string;
  shift_id: string | null;
  occurred_at: string;
  comment: string | null;
  created_by_user_id: string;
  created_by_name?: string;
  created_at: string;
  updated_at: string;
  organization_timezone?: string | null;
  is_deleted?: boolean;
}

interface PenaltyTemplate {
  id: string;
  reason: string;
  amount_minor: number;
}

interface ShiftOption {
  id: string;
  label: string;
}

interface MemberOption extends MemberAutocompleteOption {
  user_id: string;
}

type AmountSource = 'template' | 'custom';

// Диалог «Назначить штраф» (POST) / «Исправить» (PATCH). Используется в карточке участника,
// на детали смены (там смена зафиксирована через lockedShift) и на странице «Штрафы». Без
// memberId сотрудник выбирается в самом диалоге (назначение со страницы «Штрафы»), и селект
// смен строится по выбранному.
const PenaltyFormDialog = ({
  memberId,
  userId,
  memberLabel,
  lockedShift,
  editing,
  onClose,
  onDone,
}: {
  memberId?: string | null; // зафиксированный сотрудник; нет — выбор в диалоге
  userId?: string | null; // для селекта смен зафиксированного сотрудника; null → селект скрыт
  memberLabel?: string; // имя зафиксированного сотрудника — показать в диалоге
  lockedShift?: ShiftOption | null; // фиксированная смена (с экрана «Смены»)
  editing: Penalty | null;
  onClose: () => void;
  onDone: () => void; // успех ИЛИ устаревшая запись (404): закрыть и перезагрузить
}) => {
  const dataProvider = useDataProvider();
  const notify = useNotify();
  const organizationTimezone = useOrgTimezone();

  const pickMember = !memberId;
  const [pickedMember, setPickedMember] = useState<MemberOption | null>(null);
  const [source, setSource] = useState<AmountSource>(editing?.template_id ? 'template' : 'custom');
  const [templateId, setTemplateId] = useState<string>(editing?.template_id ?? '');
  const [reason, setReason] = useState(editing?.reason ?? '');
  const [amount, setAmount] = useState(editing ? String(editing.amount_minor / 100) : '');
  const [shiftId, setShiftId] = useState<string>(lockedShift?.id ?? editing?.shift_id ?? '');
  const editingOccurredAt = editing?.occurred_at;
  const [occurredAt, setOccurredAt] = useState(
    editingOccurredAt ? utcIsoToZonedInput(editingOccurredAt, organizationTimezone) : '',
  );
  const [comment, setComment] = useState(editing?.comment ?? '');
  const [errors, setErrors] = useState<PenaltyFormErrors>({});
  const [saving, setSaving] = useState(false);

  // useOrgTimezone starts with a safe default while the scoped organization is loading. Rebuild
  // an existing API instant once its actual IANA timezone arrives; a new form has no initial
  // timestamp to rewrite.
  useEffect(() => {
    if (editingOccurredAt)
      setOccurredAt(utcIsoToZonedInput(editingOccurredAt, organizationTimezone));
  }, [editingOccurredAt, organizationTimezone]);

  // Сотрудники — только для выбора в диалоге (тот же запрос, что у диалога начисления).
  const { data: members } = useGetList<MemberOption>(
    'members',
    { pagination: { page: 1, perPage: 500 }, sort: { field: 'user_name', order: 'ASC' } },
    { enabled: pickMember },
  );
  // Шаблоны нужны только в режиме создания «Из шаблона».
  const { data: templates } = useGetList<PenaltyTemplate>(
    'penalty-templates',
    { pagination: { page: 1, perPage: 200 }, sort: { field: 'created_at', order: 'DESC' } },
    { enabled: !editing },
  );
  // Смены сотрудника для привязки (если смена не зафиксирована и сотрудник известен).
  const shiftsUserId = pickMember ? (pickedMember?.user_id ?? null) : (userId ?? null);
  const { data: shifts } = useGetList(
    'org-shifts',
    {
      pagination: { page: 1, perPage: 100 },
      sort: { field: 'started_at', order: 'DESC' },
      filter: { user_id: shiftsUserId ?? '' },
    },
    { enabled: Boolean(shiftsUserId) && !lockedShift },
  );

  const shiftOptions: ShiftOption[] = (shifts ?? []).map((s) => ({
    id: String(s.id),
    label: `${formatDateTime(
      s.started_at,
      resolveOrganizationTime(s.organization_timezone, organizationTimezone),
    )} · ${shiftStatusLabel(s.status)}`,
  }));

  const applyTemplate = (id: string): void => {
    setTemplateId(id);
    const tpl = (templates ?? []).find((t) => t.id === id);
    if (tpl) {
      setReason(tpl.reason);
      setAmount(String(tpl.amount_minor / 100));
    }
  };

  const handleSubmit = async (): Promise<void> => {
    const result = penaltySubmitData(
      {
        memberId: memberId ?? pickedMember?.id ?? null,
        templateId: source === 'template' && templateId !== '' ? templateId : null,
        reason,
        amount,
        shiftId: lockedShift?.id ?? (shiftId === '' ? null : shiftId),
        occurredAt,
        comment,
      },
      editing,
      organizationTimezone,
    );
    if ('errors' in result) {
      setErrors(result.errors);
      return;
    }

    setSaving(true);
    try {
      if (editing) {
        await dataProvider.update('penalties', {
          id: editing.id,
          data: result.data,
          previousData: editing,
        });
        notify('Штраф исправлен', { type: 'success' });
      } else {
        await dataProvider.create('penalties', { data: result.data });
        notify('Штраф назначен', { type: 'success' });
      }
      onDone();
    } catch (e: any) {
      const code = e?.body?.code;
      if (code === 'VALIDATION_ERROR') {
        const fieldErrors = (e?.body?.errors ?? {}) as Record<string, string>;
        setErrors({
          member: fieldErrors.member_id,
          reason: fieldErrors.reason,
          amount: fieldErrors.amount_minor,
          occurred: fieldErrors.occurred_at,
          shift: fieldErrors.shift_id,
        });
        if (Object.keys(fieldErrors).length === 0) {
          notify(e?.message ?? 'Некорректные данные', { type: 'error' });
        }
      } else if (code === 'SHIFT_NOT_FOUND') {
        setErrors({ shift: 'Смена не найдена или не принадлежит этому сотруднику' });
      } else if (code === 'PENALTY_TEMPLATE_NOT_FOUND') {
        notify('Шаблон не найден — введите причину и сумму вручную', { type: 'warning' });
      } else if (code === 'MEMBER_NOT_FOUND' && pickMember) {
        // Выбранного в диалоге сотрудника деактивировали — выбрать другого, не теряя форму.
        setErrors({ member: 'Сотрудник не найден или не активен' });
      } else if (code === 'MEMBER_NOT_FOUND') {
        notify('Сотрудник не найден или не активен', { type: 'warning' });
        onDone();
      } else if (code === 'PENALTY_NOT_FOUND') {
        notify('Штраф не найден', { type: 'warning' });
        onDone();
      } else {
        notify(e?.message ?? 'Ошибка сохранения', { type: 'error' });
      }
    } finally {
      setSaving(false);
    }
  };

  const noTemplates = !editing && source === 'template' && (templates ?? []).length === 0;

  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{editing ? 'Исправить штраф' : 'Назначить штраф'}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          {pickMember ? (
            <MemberAutocomplete
              options={members ?? []}
              value={pickedMember}
              error={errors.member}
              onChange={(value) => {
                setPickedMember(value);
                setShiftId('');
                setErrors((prev) => ({ ...prev, member: undefined, shift: undefined }));
              }}
            />
          ) : (
            memberLabel && <TextField label="Сотрудник" value={memberLabel} disabled />
          )}

          {!editing && (
            <FormControl>
              <FormLabel sx={{ fontSize: '0.8rem' }}>Источник суммы</FormLabel>
              <RadioGroup
                row
                value={source}
                onChange={(e) => setSource(e.target.value as AmountSource)}
              >
                <FormControlLabel
                  value="template"
                  control={<Radio size="small" />}
                  label="Из шаблона"
                />
                <FormControlLabel
                  value="custom"
                  control={<Radio size="small" />}
                  label="Кастомный"
                />
              </RadioGroup>
            </FormControl>
          )}

          {!editing && source === 'template' && (
            <TextField
              select
              label="Шаблон"
              value={templateId}
              onChange={(e) => applyTemplate(e.target.value)}
              helperText={
                noTemplates
                  ? 'Шаблонов нет — введите причину и сумму вручную (Кастомный)'
                  : undefined
              }
              disabled={noTemplates}
            >
              {(templates ?? []).map((t) => (
                <MenuItem key={t.id} value={t.id}>
                  {t.reason} — {formatMoneyMinor(t.amount_minor)}
                </MenuItem>
              ))}
            </TextField>
          )}

          <TextField
            label="Причина"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            error={Boolean(errors.reason)}
            helperText={errors.reason}
            inputProps={{ maxLength: 200 }}
          />
          <TextField
            label="Сумма, ₽"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            error={Boolean(errors.amount)}
            helperText={errors.amount}
            inputProps={{ inputMode: 'decimal' }}
          />

          {lockedShift ? (
            <TextField label="Смена" value={lockedShift.label} disabled />
          ) : (
            shiftsUserId && (
              <TextField
                select
                label="Смена (опционально)"
                value={shiftId}
                onChange={(e) => setShiftId(e.target.value)}
                error={Boolean(errors.shift)}
                helperText={errors.shift ?? 'Если выбрать смену, дату можно не указывать'}
              >
                <MenuItem value="">— без смены —</MenuItem>
                {shiftOptions.map((s) => (
                  <MenuItem key={s.id} value={s.id}>
                    {s.label}
                  </MenuItem>
                ))}
              </TextField>
            )
          )}

          <TextField
            type="datetime-local"
            label="Дата штрафа"
            InputLabelProps={{ shrink: true }}
            value={occurredAt}
            onChange={(e) => setOccurredAt(e.target.value)}
            error={Boolean(errors.occurred)}
            helperText={
              errors.occurred ?? (lockedShift ? 'Если не указать — возьмётся из смены' : undefined)
            }
          />
          <TextField
            label="Комментарий"
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            multiline
            inputProps={{ maxLength: 500 }}
          />
          <TextField label="Валюта" value="RUB" disabled />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={saving}>
          Отмена
        </Button>
        <Button variant="contained" onClick={handleSubmit} disabled={saving}>
          {editing ? 'Исправить' : 'Назначить'}
        </Button>
      </DialogActions>
    </Dialog>
  );
};

// Подтверждение «Удалить штраф?» и сам DELETE — общие для карточки сотрудника и страницы
// «Штрафы». onDone — после попытки (успех, 404 устаревшей записи, ошибка): закрыть и
// перечитать список.
const PenaltyDeleteDialog = ({
  penalty,
  onClose,
  onDone,
}: {
  penalty: Penalty;
  onClose: () => void;
  onDone: () => void;
}) => {
  const dataProvider = useDataProvider();
  const notify = useNotify();
  const [saving, setSaving] = useState(false);

  const handleDelete = async (): Promise<void> => {
    setSaving(true);
    try {
      await dataProvider.delete('penalties', { id: penalty.id, previousData: penalty });
      notify('Штраф удалён', { type: 'success' });
    } catch (e: any) {
      if (e?.body?.code === 'PENALTY_NOT_FOUND') {
        notify('Штраф не найден', { type: 'warning' });
      } else {
        notify(e?.message ?? 'Ошибка удаления штрафа', { type: 'error' });
      }
    } finally {
      setSaving(false);
    }
    onDone();
  };

  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle>Удалить штраф?</DialogTitle>
      <DialogContent>
        <Typography>
          {formatMoneyMinor(penalty.amount_minor)} — {penalty.reason}. Штраф перестанет учитываться
          в зарплате; восстановить можно через «Показывать удалённые».
        </Typography>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={saving}>
          Отмена
        </Button>
        <Button
          color="error"
          variant="contained"
          onClick={() => void handleDelete()}
          disabled={saving}
        >
          Удалить
        </Button>
      </DialogActions>
    </Dialog>
  );
};

// Восстановление удалённого штрафа; onDone — после попытки (перечитать список).
const usePenaltyRestore = (onDone: () => void) => {
  const dataProvider = useDataProvider();
  const notify = useNotify();
  return async (penalty: Penalty): Promise<void> => {
    try {
      await dataProvider.restorePenalty(penalty.id);
      notify('Штраф восстановлен', { type: 'success' });
    } catch (e: any) {
      notify(e?.message ?? 'Не удалось восстановить штраф', { type: 'error' });
    }
    onDone();
  };
};

// Кнопки строки штрафа (карточка сотрудника и страница «Штрафы»); видимость по правам и
// read-only решает вызывающий. Восстановление и исправление гейтятся fines (backend.md,
// «Энфорсмент фич»: POST .../restore, PATCH); удаление (DELETE) — нет («Остаются доступными
// на Стандарте … DELETE шаблона/штрафа»): уже выписанный штраф можно снять и без Премиума.
const PenaltyActionButtons = ({
  penalty,
  hasFines,
  onEdit,
  onDelete,
  onRestore,
}: {
  penalty: Penalty;
  hasFines: boolean;
  onEdit: () => void;
  onDelete: () => void;
  onRestore: () => Promise<void>;
}) =>
  penalty.is_deleted ? (
    <FeatureLockButton locked={!hasFines} featureLabel="Штрафы">
      <RestoreButton onRestore={onRestore} />
    </FeatureLockButton>
  ) : (
    <>
      {hasFines ? (
        <IconButton size="small" aria-label="Исправить" onClick={onEdit}>
          <EditIcon fontSize="small" />
        </IconButton>
      ) : (
        <LockedIconButton ariaLabel="Исправить" featureLabel="Штрафы" />
      )}
      <IconButton size="small" aria-label="Удалить штраф" onClick={onDelete}>
        <DeleteIcon fontSize="small" />
      </IconButton>
    </>
  );

// Секция «Штрафы» в карточке участника (members Edit). Список активных штрафов
// (occurred_at DESC) + назначение/удаление/восстановление/исправление (unified_soft_delete:
// «снять» → «Удалить», единая терминология с остальными ресурсами фичи). Доступ — раздел
// «Штрафы» (access_profiles): просмотр — penalties:view, правка — penalties:manage;
// super_admin сквозным доступом штрафы не видит (исключение в access.can()).
export const MemberPenaltiesSection = () => {
  const record = useRecordContext();
  const { can } = useOrgAccess();
  const dataProvider = useDataProvider();
  const isReadOnly = useIsReadOnly();
  const hasFines = useHasFeature('fines');
  const [penalties, setPenalties] = useState<Penalty[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [showDeleted, setShowDeleted] = useState(false);
  const [dialog, setDialog] = useState<{ open: boolean; editing: Penalty | null }>({
    open: false,
    editing: null,
  });
  const [deleting, setDeleting] = useState<Penalty | null>(null);

  const memberId = record?.id ? String(record.id) : null;
  const userId = record?.user_id ? String(record.user_id) : null;
  const canView = can('penalties');
  const canEdit = can('penalties', 'manage');

  const load = useCallback(async () => {
    if (!memberId) return;
    setLoadError(false);
    try {
      const res = await dataProvider.getList('penalties', {
        pagination: { page: 1, perPage: 100 },
        sort: { field: 'occurred_at', order: 'DESC' },
        filter: { member_id: memberId, include_deleted: showDeleted },
      });
      setPenalties(res.data as Penalty[]);
    } catch {
      setLoadError(true);
      setPenalties([]);
    }
  }, [dataProvider, memberId, showDeleted]);
  const restore = usePenaltyRestore(() => void load());

  useEffect(() => {
    if (canView && memberId) void load();
  }, [canView, memberId, load]);

  if (!record || !canView) return null;

  const reloadAll = (): void => {
    setDialog({ open: false, editing: null });
    setDeleting(null);
    void load();
  };

  return (
    <Box sx={{ px: 2, pb: 2 }}>
      <Stack direction="row" spacing={2} alignItems="center" sx={{ mb: 1.5 }} flexWrap="wrap">
        <Typography variant="h6">Штрафы</Typography>
        <MemberNameCell user_name={record.user_name} display_name={record.display_name} />
        {/* Read-only прячет кнопку целиком (создание — не из исключений read-only,
            backend.md «Read-only режим»); на fines — замок с диалогом (admin.md, «Гейтинг
            функций тарифа»), а не скрытие: это апсейл, а не запрет. */}
        {canEdit && !isReadOnly && (
          <FeatureLockButton locked={!hasFines} featureLabel="Штрафы">
            <Button
              size="small"
              startIcon={<AddIcon />}
              onClick={() => setDialog({ open: true, editing: null })}
            >
              Назначить штраф
            </Button>
          </FeatureLockButton>
        )}
        <FormControlLabel
          control={
            <Checkbox
              size="small"
              checked={showDeleted}
              onChange={(e) => setShowDeleted(e.target.checked)}
            />
          }
          label="Показывать удалённые"
        />
      </Stack>

      {loadError && <Alert severity="error">Не удалось загрузить штрафы</Alert>}
      {!penalties && !loadError && <CircularProgress size={20} />}

      {penalties && penalties.length === 0 && !loadError && (
        <Typography color="text.secondary">У сотрудника нет активных штрафов.</Typography>
      )}

      {penalties && penalties.length > 0 && (
        <Table size="small">
          <TableHead>
            <TableRow>
              <TableCell>Дата</TableCell>
              <TableCell>Причина</TableCell>
              <TableCell align="right">Сумма</TableCell>
              <TableCell>Смена</TableCell>
              <TableCell>Комментарий</TableCell>
              {showDeleted && <TableCell>Удалён</TableCell>}
              {canEdit && !isReadOnly && <TableCell align="right" />}
            </TableRow>
          </TableHead>
          <TableBody>
            {penalties.map((p) => (
              <TableRow key={p.id} sx={p.is_deleted ? { opacity: 0.55 } : undefined}>
                <TableCell>
                  <OrganizationTimeText value={p.occurred_at} timeZone={p.organization_timezone} />
                </TableCell>
                <TableCell>{p.reason}</TableCell>
                <TableCell align="right">{formatMoneyMinor(p.amount_minor)}</TableCell>
                <TableCell>
                  {p.shift_id ? <Chip size="small" variant="outlined" label="К смене" /> : '—'}
                </TableCell>
                <TableCell>{p.comment ?? '—'}</TableCell>
                {showDeleted && <TableCell>{p.is_deleted ? 'Да' : 'Нет'}</TableCell>}
                {/* Read-only (backend.md «Read-only режим»): ни исправить, ни снять, ни
                    восстановить штраф нельзя — прячем колонку целиком, а не по одной кнопке. */}
                {canEdit && !isReadOnly && (
                  <TableCell align="right">
                    <PenaltyActionButtons
                      penalty={p}
                      hasFines={hasFines}
                      onEdit={() => setDialog({ open: true, editing: p })}
                      onDelete={() => setDeleting(p)}
                      onRestore={() => restore(p)}
                    />
                  </TableCell>
                )}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}

      {dialog.open && memberId && (
        <PenaltyFormDialog
          memberId={memberId}
          userId={userId}
          editing={dialog.editing}
          onClose={() => setDialog({ open: false, editing: null })}
          onDone={reloadAll}
        />
      )}

      {deleting && (
        <PenaltyDeleteDialog
          penalty={deleting}
          onClose={() => setDeleting(null)}
          onDone={reloadAll}
        />
      )}
    </Box>
  );
};

// Блок «Штраф» на детали орг-смены (org-shifts Show): кнопка «Оштрафовать за смену»
// с зафиксированными member_id/shift_id. member_id выводим из shift.user_id через members.
// Доступ — penalties:manage (access_profiles); super_admin (видит чужие смены, но штрафы не
// ведёт) → ничего: исключение в access.can().
export const ShiftPenaltySection = () => {
  const record = useRecordContext();
  const { can } = useOrgAccess();
  const isReadOnly = useIsReadOnly();
  const hasFines = useHasFeature('fines');
  const organizationTimezone = useOrgTimezone();
  const invalidateShiftPenalties = useInvalidateShiftPenalties();
  const [open, setOpen] = useState(false);
  const canManage = can('penalties', 'manage');

  const { data: members, isPending } = useGetList(
    'members',
    { pagination: { page: 1, perPage: 500 }, sort: { field: 'user_name', order: 'ASC' } },
    { enabled: canManage && Boolean(record) },
  );

  if (!record || !canManage) return null;

  const userId = record.user_id ? String(record.user_id) : null;
  const shiftId = record.id ? String(record.id) : null;
  const member = (members ?? []).find((m) => String(m.user_id) === userId);
  const memberId = member?.id ? String(member.id) : null;
  const lockedLabel = `Смена от ${formatDateTime(
    record.started_at,
    resolveOrganizationTime(record.organization_timezone, organizationTimezone),
  )}`;

  return (
    <Card sx={{ mb: 2 }}>
      <CardContent>
        <Typography variant="h6" gutterBottom>
          Штраф
        </Typography>
        <Box sx={{ mb: 1.5 }}>
          <MemberNameCell user_name={record.user_name} display_name={record.display_name} />
        </Box>
        {isPending ? (
          <CircularProgress size={20} />
        ) : !memberId ? (
          <Typography color="text.secondary">
            Сотрудник не активен в организации — штраф недоступен.
          </Typography>
        ) : isReadOnly ? (
          <Typography color="text.secondary">
            Организация в режиме только для чтения — оштрафовать нельзя.
          </Typography>
        ) : (
          <FeatureLockButton locked={!hasFines} featureLabel="Штрафы">
            <Button
              variant="contained"
              color="error"
              startIcon={<MoneyOffIcon />}
              onClick={() => setOpen(true)}
            >
              Оштрафовать за смену
            </Button>
          </FeatureLockButton>
        )}
        {open && memberId && shiftId && (
          <PenaltyFormDialog
            memberId={memberId}
            userId={userId}
            lockedShift={{ id: shiftId, label: lockedLabel }}
            editing={null}
            onClose={() => setOpen(false)}
            onDone={() => {
              setOpen(false);
              // Строка «Штрафы» карточки «Смена» — из getOne смены (shift_penalties_column).
              void invalidateShiftPenalties(shiftId);
            }}
          />
        )}
      </CardContent>
    </Card>
  );
};

// --- Страница «Штрафы» (penalties_list/admin.md): список штрафов организации по образцу
// «Начислений». Доступ — раздел «Штрафы» (access_profiles): просмотр — penalties:view,
// действия — penalties:manage; super_admin — «нет доступа» (исключение в access.can()). ---

const memberNameField = (r: RaRecord) => (
  <MemberNameCell user_name={r.user_name} display_name={r.display_name} />
);
const shiftLinkField = (r: RaRecord) =>
  r.shift_id ? <Link to={`/org-shifts/${r.shift_id}/show`}>Смена</Link> : '—';

// Действия строки: те же диалоги, тексты и тарифные замки, что в карточке сотрудника.
// Read-only (подписка или нет penalties:manage) — без действий.
const PenaltyRowActions = ({ record }: { record: Penalty }) => {
  const refresh = useRefresh();
  const isReadOnly = useSectionReadOnly('penalties');
  const hasFines = useHasFeature('fines');
  const restore = usePenaltyRestore(refresh);
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);

  if (isReadOnly) return null;

  const done = (): void => {
    setEditing(false);
    setDeleting(false);
    refresh();
  };

  return (
    <Stack direction="row" spacing={0.5} alignItems="center">
      <PenaltyActionButtons
        penalty={record}
        hasFines={hasFines}
        onEdit={() => setEditing(true)}
        onDelete={() => setDeleting(true)}
        onRestore={() => restore(record)}
      />
      {editing && (
        <PenaltyFormDialog
          memberId={record.member_id}
          userId={record.user_id}
          memberLabel={formatMemberNameFlat(record)}
          editing={record}
          onClose={() => setEditing(false)}
          onDone={done}
        />
      )}
      {deleting && (
        <PenaltyDeleteDialog penalty={record} onClose={() => setDeleting(false)} onDone={done} />
      )}
    </Stack>
  );
};

// Столбцы штрафов (table_column_settings): key — идентификатор столбца, без key — служебный.
const penaltyFields = [
  <FunctionField key="employee" label="Сотрудник" render={memberNameField} sortable={false} />,
  <FunctionField
    key="amount"
    label="Сумма"
    render={(r: RaRecord) => formatMoneyMinor(r.amount_minor)}
    sortable={false}
  />,
  <RaTextField key="reason" source="reason" label="Причина" sortable={false} />,
  <FunctionField
    key="occurred_at"
    label="Дата"
    render={(r: RaRecord) => (
      <OrganizationTimeText value={r.occurred_at} timeZone={r.organization_timezone} kind="date" />
    )}
    sortable={false}
  />,
  <FunctionField key="shift" label="Смена" render={shiftLinkField} sortable={false} />,
  <RaTextField
    key="created_by"
    source="created_by_name"
    label="Кто назначил"
    emptyText="—"
    sortable={false}
  />,
  <RaTextField key="comment" source="comment" label="Комментарий" emptyText="—" sortable={false} />,
  <FunctionField
    label=""
    render={(r: RaRecord) => <PenaltyRowActions record={r as Penalty} />}
    sortable={false}
  />,
];

// Фильтр «Смена» (shift_penalties_column): задаётся только ссылкой «Штрафы» из журнала смен —
// UUID смены руками не вводят, поэтому в меню «Фильтр» его нет (PenaltyListActions). Поле
// видно, пока значение задано (FilterForm показывает непустые фильтры), и снимается штатной
// кнопкой фильтра. Показывает сотрудника и начало смены; без доступа к журналу смен (или если
// смена не загрузилась) — «Выбранная смена». readOnly через InputProps: проп readOnly у
// TextInput делает поле disabled (серым).
const ShiftFilterInput = (props: Omit<TextInputProps, 'format'>) => {
  const { filterValues } = useListContext();
  const { can } = useOrgAccess();
  const organizationTimezone = useOrgTimezone();
  const shiftId = typeof filterValues.shift_id === 'string' ? filterValues.shift_id : '';
  const enabled = shiftId !== '' && can('shifts', 'view');
  // Имя и начало смены не меняются: без staleTime каждый монтаж и фокус вкладки перезапрашивал
  // бы смену, хотя после журнала она уже в кэше getOne (useGetList его заполняет).
  // retry: false — чужая или удалённая смена (404/403) сразу даёт «Выбранная смена», а не
  // ~7 с «Загрузка…» на повторах react-query.
  const { data: shift, isPending } = useGetOne(
    'org-shifts',
    { id: shiftId },
    { enabled, staleTime: 5 * 60 * 1000, retry: false },
  );
  const shiftText = shift
    ? `${formatMemberNameFlat(shift)} · ${formatDateTime(
        shift.started_at,
        resolveOrganizationTime(shift.organization_timezone, organizationTimezone),
      )}`
    : enabled && isPending
      ? 'Загрузка…'
      : 'Выбранная смена';
  // Ширина — под «Имя Фамилия · 08.12.2026, 09:00» без обрезки.
  return (
    <TextInput
      {...props}
      format={() => shiftText}
      InputProps={{ readOnly: true }}
      sx={{ minWidth: 300 }}
    />
  );
};

// Источники фильтров — ровно параметры GET .../penalties (dataProvider.getList, filterKeys).
const penaltyFilters = [
  <MemberSelectFilter key="member_id" source="member_id" label="Сотрудник" idField="id" alwaysOn />,
  <ShiftFilterInput key="shift_id" source="shift_id" label="Смена" />,
  <DateInput key="date_from" source="date_from" label="С даты" />,
  <DateInput key="date_to" source="date_to" label="По дату" />,
  <BooleanInput
    key="include_deleted"
    source="include_deleted"
    label="Показывать удалённые"
    alwaysOn
  />,
];

// Меню «Фильтр» — без «Смены» (см. ShiftFilterInput).
const penaltyMenuFilters = penaltyFilters.filter((filter) => filter.key !== 'shift_id');

const PenaltiesEmpty = () => (
  <Box sx={{ textAlign: 'center', m: 6, color: 'text.secondary' }}>
    <Typography variant="h6">Штрафов пока нет</Typography>
  </Box>
);

// «Назначить штраф» — тот же диалог, сотрудник выбирается в нём. Без fines — замок с
// диалогом апсейла, в read-only — скрыта. «Столбцы» — всегда.
export const PenaltyListActions = () => {
  const refresh = useRefresh();
  const isReadOnly = useSectionReadOnly('penalties');
  const hasFines = useHasFeature('fines');
  const [open, setOpen] = useState(false);
  return (
    <TopToolbar>
      <FilterContext.Provider value={penaltyMenuFilters}>
        <FilterButton />
      </FilterContext.Provider>
      {!isReadOnly && (
        <FeatureLockButton locked={!hasFines} featureLabel="Штрафы">
          <Button startIcon={<AddIcon />} onClick={() => setOpen(true)}>
            Назначить штраф
          </Button>
        </FeatureLockButton>
      )}
      {!isReadOnly && open && (
        <PenaltyFormDialog
          editing={null}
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

export const PenaltyList = () => {
  const timeZone = useOrgTimezone();
  return (
    <TableColumns tableId="penalties" fields={penaltyFields}>
      <List
        filters={penaltyFilters}
        filter={{ __organization_timezone: timeZone }}
        sort={{ field: 'occurred_at', order: 'DESC' }}
        exporter={false}
        empty={false}
        actions={<PenaltyListActions />}
      >
        <DateRangeAlert />
        <ColumnsDatagrid
          bulkActionButtons={false}
          empty={<PenaltiesEmpty />}
          // Удалённые строки (include_deleted=true) погашены, как у начислений.
          rowSx={(record) => (record.is_deleted ? { opacity: 0.55 } : {})}
          sx={wideDatagridScrollSx}
        />
      </List>
    </TableColumns>
  );
};
