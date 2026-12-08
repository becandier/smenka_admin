import { useCallback, useEffect, useState, type MouseEvent } from 'react';
import { useParams, Link as RouterLink } from 'react-router-dom';
import {
  List,
  BooleanField,
  NumberField,
  FunctionField,
  SelectField,
  Create,
  SimpleForm,
  TextInput,
  SelectInput,
  BooleanInput,
  SearchInput,
  Title,
  TopToolbar,
  CreateButton,
  FilterButton,
  required,
  useGetOne,
  useGetList,
  useDataProvider,
  useNotify,
  useRefresh,
  useRedirect,
  type RaRecord,
} from 'react-admin';
import {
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
  DialogContentText,
  DialogTitle,
  FormControlLabel,
  IconButton,
  Link,
  MenuItem,
  Select,
  Stack,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableRow,
  TextField as MuiTextField,
  Tooltip,
  Typography,
} from '@mui/material';
import ArrowUpwardIcon from '@mui/icons-material/ArrowUpward';
import ArrowDownwardIcon from '@mui/icons-material/ArrowDownward';
import DeleteIcon from '@mui/icons-material/Delete';
import EditIcon from '@mui/icons-material/Edit';
import AddIcon from '@mui/icons-material/Add';
import PhotoCameraOutlinedIcon from '@mui/icons-material/PhotoCameraOutlined';
import NotificationsNoneIcon from '@mui/icons-material/NotificationsNone';
import {
  checklistLocationErrorMessage,
  PHOTO_REQUIREMENT_CHOICES,
  PHOTO_REQUIREMENT_SHORT,
  PHOTO_SOURCE_CHOICES,
} from '../utils/format';
import { RestoreButton } from '../components/RestoreButton';
import { useSectionReadOnly } from '../utils/useOrgAccess';
import { OrganizationTimeText } from '../components/TimeText';
import { splitScheduleAssignments } from './checklistSchedule';
import { ViewModeAlert } from '../components/ViewModeAlert';
import { ColumnsDatagrid, TableColumns, TableColumnsButton } from '../tableColumns/TableColumns';
import {
  canSubmitRules,
  notificationRuleErrorMessage,
  rowErrorsFromApiError,
  rulesToApi,
  templateRulesCount,
  type RuleDraft,
} from './checklistNotificationRules';
import {
  NotificationRulesCard,
  NotificationRulesEditor,
  TemplateNotificationRules,
} from './checklistNotificationRulesBlock';

const typeChoices = [
  { id: 'shift_start', name: 'Начало смены' },
  { id: 'shift_end', name: 'Конец смены' },
];

const typeFilters = [
  <SearchInput key="q" source="q" alwaysOn />,
  <SelectInput key="type" source="type" label="Тип" choices={typeChoices} />,
  <BooleanInput
    key="include_deleted"
    source="include_deleted"
    label="Показывать удалённые"
    alwaysOn
  />,
];

// Действия строки: «Удалить»/«Восстановить» (unified_soft_delete, ADR-003). Клик по строке
// ведёт на редактирование (rowClick="edit") — stopPropagation, чтобы клик по кнопке/диалогу
// не открывал форму.
const ChecklistTemplateRowActions = ({ record }: { record: RaRecord }) => {
  const dataProvider = useDataProvider();
  const notify = useNotify();
  const refresh = useRefresh();
  const isReadOnly = useSectionReadOnly('checklist_templates');
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);

  const handleDelete = async (): Promise<void> => {
    setBusy(true);
    try {
      await dataProvider.delete('checklist-templates', { id: record.id, previousData: record });
      notify('Чек-лист удалён', { type: 'success' });
      setConfirming(false);
      refresh();
    } catch (e: any) {
      notify(e?.message ?? 'Не удалось удалить чек-лист', { type: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const handleRestore = async (): Promise<void> => {
    try {
      await dataProvider.restoreChecklistTemplate(String(record.id));
      notify('Чек-лист восстановлен', { type: 'success' });
      refresh();
    } catch (e: any) {
      notify(e?.message ?? 'Не удалось восстановить чек-лист', { type: 'error' });
    }
  };

  // Read-only (backend.md «Read-only режим»): удаление/восстановление шаблона —
  // не из исключений.
  if (isReadOnly) return null;

  return (
    <Stack direction="row" spacing={0.5} onClick={(e) => e.stopPropagation()}>
      {record.is_deleted ? (
        <RestoreButton onRestore={handleRestore} />
      ) : (
        <Button
          size="small"
          color="error"
          startIcon={<DeleteIcon />}
          onClick={(e: MouseEvent) => {
            e.stopPropagation();
            setConfirming(true);
          }}
        >
          Удалить
        </Button>
      )}
      {confirming && (
        <Dialog open onClose={() => setConfirming(false)} maxWidth="xs" fullWidth>
          <DialogTitle>Удалить чек-лист «{String(record.name ?? '')}»?</DialogTitle>
          <DialogContent>
            <DialogContentText>
              Он исчезнет из списка и не будет выдаваться в новых сменах. Уже созданные экземпляры в
              сменах сохранятся.
            </DialogContentText>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setConfirming(false)} disabled={busy}>
              Отмена
            </Button>
            <Button
              color="error"
              variant="contained"
              onClick={() => void handleDelete()}
              disabled={busy}
            >
              Удалить
            </Button>
          </DialogActions>
        </Dialog>
      )}
    </Stack>
  );
};

// Read-only (backend.md «Read-only режим») прячет создание шаблона — не входит
// в список исключений. FilterButton остаётся всегда: до фичи «Тарифы» тулбар был
// дефолтным (FilterButton+CreateButton), и фильтр «Тип» (не alwaysOn — см. typeFilters)
// был доступен всем; просмотр/фильтрация не мутация и read-only её не гейтит.
const ChecklistTemplateListActions = () => {
  const isReadOnly = useSectionReadOnly('checklist_templates');
  return (
    <TopToolbar>
      <FilterButton />
      {!isReadOnly && <CreateButton />}
      <TableColumnsButton />
    </TopToolbar>
  );
};

// Название + индикатор «🔔 N» у шаблонов с правилами уведомлений (checklist_notifications).
// Индикатор — пометка рядом с названием, а не отдельный, почти всегда пустой столбец.
const TemplateNameCell = ({ record }: { record: RaRecord }) => {
  const rulesCount = templateRulesCount(record);
  return (
    <Stack direction="row" spacing={1} alignItems="center">
      <span>{String(record.name ?? '')}</span>
      {rulesCount > 0 && (
        <Tooltip title={`Уведомлений: ${rulesCount}`}>
          <Chip
            size="small"
            variant="outlined"
            icon={<NotificationsNoneIcon />}
            label={rulesCount}
            aria-label={`Уведомлений: ${rulesCount}`}
          />
        </Tooltip>
      )}
    </Stack>
  );
};

// Столбцы списка (table_column_settings): key — идентификатор столбца, без key — служебный.
const templateFields = [
  <FunctionField
    key="name"
    source="name"
    label="Название"
    render={(record: RaRecord) => <TemplateNameCell record={record} />}
  />,
  <SelectField key="type" source="type" label="Тип" choices={typeChoices} />,
  <BooleanField key="is_required" source="is_required" label="Обязательный" />,
  <NumberField key="items_count" source="items_count" label="Пунктов" />,
  <BooleanField key="is_deleted" source="is_deleted" label="Удалён" />,
  <FunctionField
    key="created_at"
    label="Создан"
    render={(record: RaRecord) => <OrganizationTimeText value={record.created_at} />}
  />,
  <FunctionField
    label=""
    render={(r: RaRecord) => <ChecklistTemplateRowActions record={r} />}
    sortable={false}
  />,
];

export const ChecklistTemplateList = () => (
  <TableColumns tableId="checklist-templates" fields={templateFields}>
    <List
      filters={typeFilters}
      sort={{ field: 'created_at', order: 'DESC' }}
      exporter={false}
      actions={<ChecklistTemplateListActions />}
    >
      <ColumnsDatagrid rowClick="edit" bulkActionButtons={false} />
    </List>
  </TableColumns>
);

export const ChecklistTemplateCreate = () => {
  const dataProvider = useDataProvider();
  const notify = useNotify();
  const redirect = useRedirect();
  const [scheduleIds, setScheduleIds] = useState<string[]>([]);
  const [rules, setRules] = useState<RuleDraft[]>([]);
  const [rulesErrors, setRulesErrors] = useState<Record<number, string>>({});

  const changeRules = (next: RuleDraft[]) => {
    setRules(next);
    setRulesErrors({});
  };

  const save = async (data: Record<string, unknown>) => {
    // Невалидные правила (дубль, диапазон, лимит) уже подсвечены в блоке «Уведомления».
    if (!canSubmitRules(rules)) {
      notify('Исправьте ошибки в блоке «Уведомления»', { type: 'error' });
      return;
    }
    try {
      const result = await dataProvider.create('checklist-templates', {
        data: { ...data, notification_rules: rulesToApi(rules) },
      });
      const createdId = String(result.data.id);
      if (scheduleIds.length > 0) {
        try {
          await dataProvider.setTemplateSchedules(createdId, scheduleIds);
        } catch (e: any) {
          const code = e?.body?.code;
          notify(
            code === 'SCHEDULE_NOT_FOUND'
              ? 'Шаблон создан, но один из графиков больше недоступен. Проверьте назначения.'
              : `Шаблон создан, но графики не сохранены: ${e?.message ?? 'ошибка сервера'}`,
            { type: 'warning' },
          );
          redirect('edit', 'checklist-templates', createdId);
          return;
        }
      }
      notify('Шаблон создан', { type: 'success' });
      redirect('edit', 'checklist-templates', createdId);
    } catch (e: any) {
      const code = e?.body?.code;
      setRulesErrors(rowErrorsFromApiError(e, rules));
      notify(
        code === 'SCHEDULE_NOT_FOUND'
          ? 'Один из выбранных графиков больше недоступен'
          : notificationRuleErrorMessage(e, 'Ошибка создания'),
        { type: 'error' },
      );
      throw e;
    }
  };

  return (
    <Create>
      <SimpleForm onSubmit={save}>
        <TextInput source="name" label="Название" validate={required()} />
        <SelectInput source="type" label="Тип" choices={typeChoices} validate={required()} />
        <BooleanInput source="is_required" label="Обязательный" defaultValue={false} />
        <ScheduleAssignment
          selectedIds={scheduleIds}
          onSelectedChange={setScheduleIds}
          readOnly={false}
          createMode
        />
        <Box sx={{ width: '100%' }}>
          <NotificationRulesCard>
            <NotificationRulesEditor
              rules={rules}
              onChange={changeRules}
              hasSchedules={scheduleIds.length > 0}
              readOnly={false}
              serverErrors={rulesErrors}
            />
          </NotificationRulesCard>
        </Box>
      </SimpleForm>
    </Create>
  );
};

// ---- Кастомный экран редактирования шаблона (пункты + назначения) ----

const TemplateMetaForm = ({ template, onSaved }: { template: any; onSaved: () => void }) => {
  const dataProvider = useDataProvider();
  const notify = useNotify();
  const isReadOnly = useSectionReadOnly('checklist_templates');
  const [name, setName] = useState<string>(template.name ?? '');
  const [type, setType] = useState<string>(template.type ?? 'shift_start');
  const [isRequired, setIsRequired] = useState<boolean>(Boolean(template.is_required));
  const [saving, setSaving] = useState(false);

  const save = async () => {
    setSaving(true);
    try {
      await dataProvider.update('checklist-templates', {
        id: template.id,
        data: { name, type, is_required: isRequired },
        previousData: template,
      });
      notify('Шаблон сохранён', { type: 'success' });
      onSaved();
    } catch (e: any) {
      notify(e?.message ?? 'Ошибка сохранения', { type: 'error' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card sx={{ mb: 2 }}>
      <CardContent>
        <Typography variant="subtitle1" sx={{ mb: 2 }}>
          Шаблон
        </Typography>
        <Stack spacing={2} sx={{ maxWidth: 420 }}>
          <MuiTextField label="Название" value={name} onChange={(e) => setName(e.target.value)} />
          <Select value={type} onChange={(e) => setType(e.target.value)} size="small">
            {typeChoices.map((c) => (
              <MenuItem key={c.id} value={c.id}>
                {c.name}
              </MenuItem>
            ))}
          </Select>
          <FormControlLabel
            control={
              <Switch checked={isRequired} onChange={(e) => setIsRequired(e.target.checked)} />
            }
            label="Обязательный"
          />
          {/* Read-only (backend.md «Read-only режим»): правка метаданных шаблона —
              не из исключений. */}
          {!isReadOnly && (
            <Box>
              <Button variant="contained" onClick={save} disabled={saving || !name.trim()}>
                Сохранить
              </Button>
            </Box>
          )}
        </Stack>
      </CardContent>
    </Card>
  );
};

// Поля настройки фото в форме пункта (add/edit). photo_source показывается и редактируется
// только при photo_requirement !== 'none' (при none бэк нормализует source к camera).
const PhotoFields = ({
  requirement,
  source,
  onRequirement,
  onSource,
  disabled,
}: {
  requirement: string;
  source: string;
  onRequirement: (value: string) => void;
  onSource: (value: string) => void;
  disabled?: boolean;
}) => (
  <Stack spacing={0.5}>
    <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap">
      <Select
        size="small"
        value={requirement}
        disabled={disabled}
        onChange={(e) => onRequirement(e.target.value)}
        sx={{ minWidth: 150 }}
      >
        {PHOTO_REQUIREMENT_CHOICES.map((c) => (
          <MenuItem key={c.id} value={c.id}>
            Фото: {c.name}
          </MenuItem>
        ))}
      </Select>
      {requirement !== 'none' && (
        <Select
          size="small"
          value={source}
          disabled={disabled}
          onChange={(e) => onSource(e.target.value)}
          sx={{ minWidth: 180 }}
        >
          {PHOTO_SOURCE_CHOICES.map((c) => (
            <MenuItem key={c.id} value={c.id}>
              {c.name}
            </MenuItem>
          ))}
        </Select>
      )}
    </Stack>
    {requirement === 'required' && (
      <Typography variant="caption" color="text.secondary">
        Нужно ≥1 фото, иначе пункт не завершён (мягко, смену не блокирует)
      </Typography>
    )}
  </Stack>
);

// Компактный индикатор требования к фото в превью пункта (для requirement !== 'none').
const PhotoRequirementChip = ({ requirement }: { requirement: string }) => {
  if (requirement === 'none') return null;
  return (
    <Chip
      size="small"
      variant="outlined"
      color={requirement === 'required' ? 'warning' : 'default'}
      icon={<PhotoCameraOutlinedIcon />}
      label={`Фото: ${PHOTO_REQUIREMENT_SHORT[requirement] ?? requirement}`}
    />
  );
};

const ItemsEditor = ({
  templateId,
  items,
  onChanged,
  readOnly,
}: {
  templateId: string;
  items: any[];
  onChanged: () => void;
  readOnly: boolean;
}) => {
  const dataProvider = useDataProvider();
  const notify = useNotify();
  const [newText, setNewText] = useState('');
  const [newRequired, setNewRequired] = useState(false);
  const [newPhotoReq, setNewPhotoReq] = useState('none');
  const [newPhotoSource, setNewPhotoSource] = useState('camera');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editText, setEditText] = useState('');
  const [editRequired, setEditRequired] = useState(false);
  const [editPhotoReq, setEditPhotoReq] = useState('none');
  const [editPhotoSource, setEditPhotoSource] = useState('camera');
  const [busy, setBusy] = useState(false);

  const sorted = [...items].sort((a, b) => (a.position ?? 0) - (b.position ?? 0));

  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    try {
      await fn();
      notify(ok, { type: 'success' });
      onChanged();
    } catch (e: any) {
      notify(e?.message ?? 'Ошибка', { type: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const add = () =>
    run(async () => {
      const body: {
        text: string;
        is_required: boolean;
        photo_requirement: string;
        photo_source?: string;
      } = { text: newText.trim(), is_required: newRequired, photo_requirement: newPhotoReq };
      // source отправляем только при requirement !== none (иначе бэк его игнорирует).
      if (newPhotoReq !== 'none') body.photo_source = newPhotoSource;
      await dataProvider.addTemplateItem(templateId, body);
      setNewText('');
      setNewRequired(false);
      setNewPhotoReq('none');
      setNewPhotoSource('camera');
    }, 'Пункт добавлен');

  const saveEdit = (itemId: string) =>
    run(async () => {
      const body: Record<string, unknown> = {
        text: editText.trim(),
        is_required: editRequired,
        photo_requirement: editPhotoReq,
      };
      if (editPhotoReq !== 'none') body.photo_source = editPhotoSource;
      await dataProvider.updateTemplateItem(templateId, itemId, body);
      setEditingId(null);
    }, 'Пункт обновлён');

  const remove = (itemId: string) =>
    run(() => dataProvider.deleteTemplateItem(templateId, itemId), 'Пункт удалён');

  const move = (index: number, delta: number) => {
    const target = index + delta;
    if (target < 0 || target >= sorted.length) return;
    const ids = sorted.map((it) => it.id);
    [ids[index], ids[target]] = [ids[target], ids[index]];
    void run(() => dataProvider.reorderTemplateItems(templateId, ids), 'Порядок обновлён');
  };

  return (
    <Card sx={{ mb: 2 }}>
      <CardContent>
        <Typography variant="subtitle1" sx={{ mb: 1 }}>
          Пункты
        </Typography>
        <Table size="small">
          <TableBody>
            {sorted.map((it, index) => (
              <TableRow key={it.id}>
                <TableCell sx={{ width: 80 }}>
                  <IconButton
                    size="small"
                    disabled={readOnly || busy || index === 0}
                    onClick={() => move(index, -1)}
                  >
                    <ArrowUpwardIcon fontSize="small" />
                  </IconButton>
                  <IconButton
                    size="small"
                    disabled={readOnly || busy || index === sorted.length - 1}
                    onClick={() => move(index, 1)}
                  >
                    <ArrowDownwardIcon fontSize="small" />
                  </IconButton>
                </TableCell>
                <TableCell>
                  {editingId === it.id ? (
                    <Stack
                      direction="row"
                      spacing={1}
                      alignItems="center"
                      flexWrap="wrap"
                      useFlexGap
                    >
                      <MuiTextField
                        size="small"
                        value={editText}
                        onChange={(e) => setEditText(e.target.value)}
                        sx={{ minWidth: 280 }}
                      />
                      <FormControlLabel
                        control={
                          <Checkbox
                            checked={editRequired}
                            onChange={(e) => setEditRequired(e.target.checked)}
                          />
                        }
                        label="Обяз."
                      />
                      <PhotoFields
                        requirement={editPhotoReq}
                        source={editPhotoSource}
                        onRequirement={setEditPhotoReq}
                        onSource={setEditPhotoSource}
                        disabled={busy}
                      />
                    </Stack>
                  ) : (
                    <Stack
                      direction="row"
                      spacing={1}
                      alignItems="center"
                      flexWrap="wrap"
                      useFlexGap
                    >
                      <Typography>{it.text}</Typography>
                      {it.is_required && <Chip size="small" color="warning" label="Обязательный" />}
                      <PhotoRequirementChip requirement={it.photo_requirement ?? 'none'} />
                    </Stack>
                  )}
                </TableCell>
                <TableCell sx={{ width: 140, textAlign: 'right' }}>
                  {editingId === it.id ? (
                    <>
                      <Button size="small" disabled={busy} onClick={() => saveEdit(it.id)}>
                        Сохранить
                      </Button>
                      <Button size="small" onClick={() => setEditingId(null)}>
                        Отмена
                      </Button>
                    </>
                  ) : (
                    !readOnly && (
                      <>
                        <IconButton
                          size="small"
                          onClick={() => {
                            setEditingId(it.id);
                            setEditText(it.text ?? '');
                            setEditRequired(Boolean(it.is_required));
                            setEditPhotoReq(it.photo_requirement ?? 'none');
                            setEditPhotoSource(it.photo_source ?? 'camera');
                          }}
                        >
                          <EditIcon fontSize="small" />
                        </IconButton>
                        <IconButton size="small" disabled={busy} onClick={() => remove(it.id)}>
                          <DeleteIcon fontSize="small" />
                        </IconButton>
                      </>
                    )
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>

        {!readOnly && (
          <Stack
            direction="row"
            spacing={1}
            alignItems="center"
            flexWrap="wrap"
            useFlexGap
            sx={{ mt: 2 }}
          >
            <MuiTextField
              size="small"
              label="Новый пункт"
              value={newText}
              onChange={(e) => setNewText(e.target.value)}
              sx={{ minWidth: 280 }}
            />
            <FormControlLabel
              control={
                <Checkbox
                  checked={newRequired}
                  onChange={(e) => setNewRequired(e.target.checked)}
                />
              }
              label="Обяз."
            />
            <PhotoFields
              requirement={newPhotoReq}
              source={newPhotoSource}
              onRequirement={setNewPhotoReq}
              onSource={setNewPhotoSource}
              disabled={busy}
            />
            <Button startIcon={<AddIcon />} disabled={busy || !newText.trim()} onClick={add}>
              Добавить
            </Button>
          </Stack>
        )}
      </CardContent>
    </Card>
  );
};

const RolesAssignment = ({
  templateId,
  roleIds,
  onChanged,
  readOnly,
}: {
  templateId: string;
  roleIds: string[];
  onChanged: () => void;
  readOnly: boolean;
}) => {
  const dataProvider = useDataProvider();
  const notify = useNotify();
  const { data: roles } = useGetList('roles', {
    pagination: { page: 1, perPage: 200 },
    sort: { field: 'name', order: 'ASC' },
  });
  const [selected, setSelected] = useState<string[]>(roleIds);
  const [busy, setBusy] = useState(false);

  useEffect(() => setSelected(roleIds), [roleIds]);

  const toggle = (id: string) =>
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  const save = async () => {
    setBusy(true);
    try {
      await dataProvider.setTemplateRoles(templateId, selected);
      notify('Назначения ролей сохранены', { type: 'success' });
      onChanged();
    } catch (e: any) {
      notify(e?.message ?? 'Ошибка', { type: 'error' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card sx={{ mb: 2 }}>
      <CardContent>
        <Typography variant="subtitle1" sx={{ mb: 1 }}>
          Назначение ролям
        </Typography>
        {(roles ?? []).length === 0 ? (
          <Typography color="text.secondary">Нет кастомных ролей в организации</Typography>
        ) : (
          <Stack>
            {(roles ?? []).map((r) => (
              <FormControlLabel
                key={r.id}
                control={
                  <Checkbox
                    checked={selected.includes(r.id)}
                    onChange={() => toggle(r.id)}
                    disabled={readOnly}
                  />
                }
                label={r.name}
              />
            ))}
            {!readOnly && (
              <Box sx={{ mt: 1 }}>
                <Button variant="contained" disabled={busy} onClick={save}>
                  Сохранить роли
                </Button>
              </Box>
            )}
          </Stack>
        )}
      </CardContent>
    </Card>
  );
};

// Секция «Точки» — по образцу RolesAssignment. Точки сужают ролевое назначение (см. STATUS.md,
// «Ключевые решения аналитика», п.1), поэтому в карточке идут сразу за секцией ролей.
const LocationsAssignment = ({
  templateId,
  locationIds,
  onChanged,
  readOnly,
}: {
  templateId: string;
  locationIds: string[];
  onChanged: () => void;
  readOnly: boolean;
}) => {
  const dataProvider = useDataProvider();
  const notify = useNotify();
  const { data: locations } = useGetList('work-locations', {
    pagination: { page: 1, perPage: 200 },
    sort: { field: 'name', order: 'ASC' },
  });
  const [selected, setSelected] = useState<string[]>(locationIds);
  const [busy, setBusy] = useState(false);

  useEffect(() => setSelected(locationIds), [locationIds]);

  const toggle = (id: string) =>
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  const save = async () => {
    setBusy(true);
    try {
      await dataProvider.setTemplateLocations(templateId, selected);
      notify('Точки сохранены', { type: 'success' });
      onChanged();
    } catch (e: any) {
      notify(checklistLocationErrorMessage(e, 'Ошибка'), { type: 'error' });
      // Шаблон исчез (удалён параллельно) — обновить карточку, а не оставлять устаревшие данные.
      if (e?.body?.code === 'TEMPLATE_NOT_FOUND') onChanged();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card sx={{ mb: 2 }}>
      <CardContent>
        <Typography variant="subtitle1" sx={{ mb: 0.5 }}>
          Точки
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
          Ничего не выбрано — чек-лист действует на всех точках. Выберите точки, чтобы ограничить
          его только ими.
        </Typography>
        {(locations ?? []).length === 0 ? (
          <Typography color="text.secondary">
            В организации нет ни одной рабочей точки.{' '}
            <Link component={RouterLink} to="/work-locations">
              Перейти к разделу точек
            </Link>
          </Typography>
        ) : (
          <Stack>
            {(locations ?? []).map((l) => (
              <FormControlLabel
                key={l.id}
                control={
                  <Checkbox
                    checked={selected.includes(l.id)}
                    onChange={() => toggle(l.id)}
                    disabled={readOnly}
                  />
                }
                label={l.name}
              />
            ))}
            {!readOnly && (
              <Box sx={{ mt: 1 }}>
                <Button variant="contained" disabled={busy} onClick={save}>
                  Сохранить точки
                </Button>
              </Box>
            )}
          </Stack>
        )}
      </CardContent>
    </Card>
  );
};

const ScheduleAssignment = ({
  templateId,
  selectedIds,
  onSelectedChange,
  onSaved,
  readOnly,
  createMode = false,
}: {
  templateId?: string;
  selectedIds: string[];
  onSelectedChange: (ids: string[]) => void;
  onSaved?: () => void;
  readOnly: boolean;
  createMode?: boolean;
}) => {
  const dataProvider = useDataProvider();
  const notify = useNotify();
  const [schedules, setSchedules] = useState<RaRecord[]>([]);
  const [selected, setSelected] = useState<string[]>(selectedIds);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => setSelected(selectedIds), [selectedIds]);

  useEffect(() => {
    let mounted = true;
    setLoading(true);
    dataProvider
      .getList('work-schedules', {
        pagination: { page: 1, perPage: 200 },
        sort: { field: 'name', order: 'ASC' },
        filter: { include_paused: true },
      })
      .then((result: any) => {
        if (mounted) setSchedules(result.data ?? []);
      })
      .catch((e: any) => {
        if (mounted) {
          setSchedules([]);
          notify(e?.message ?? 'Не удалось загрузить графики', { type: 'error' });
        }
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, [dataProvider, notify]);

  const toggle = (id: string) => {
    setSelected((previous) => {
      const next = previous.includes(id) ? previous.filter((x) => x !== id) : [...previous, id];
      onSelectedChange(next);
      return next;
    });
  };

  const save = async () => {
    if (!templateId) return;
    setSaving(true);
    try {
      await dataProvider.setTemplateSchedules(templateId, selected);
      notify('Графики сохранены', { type: 'success' });
      onSaved?.();
    } catch (e: any) {
      const code = e?.body?.code;
      notify(
        code === 'SCHEDULE_NOT_FOUND'
          ? 'Один из выбранных графиков больше недоступен'
          : code === 'TEMPLATE_NOT_FOUND'
            ? 'Шаблон чек-листа больше не существует'
            : (e?.message ?? 'Ошибка сохранения графиков'),
        { type: 'error' },
      );
    } finally {
      setSaving(false);
    }
  };

  const { active: activeSchedules, stale: staleSchedules } = splitScheduleAssignments(
    schedules,
    selected,
  );

  return (
    <Card sx={{ mb: 2 }}>
      <CardContent>
        <Typography variant="subtitle1" sx={{ mb: 0.5 }}>
          Графики
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
          Выбранные графики ограничивают выдачу чек-листа. Пустой список не задаёт ограничение по
          графику.
        </Typography>
        {loading ? (
          <CircularProgress size={22} />
        ) : activeSchedules.length === 0 && staleSchedules.length === 0 ? (
          <Typography color="text.secondary">В организации нет активных графиков.</Typography>
        ) : (
          <Stack>
            {activeSchedules.map((schedule) => (
              <FormControlLabel
                key={schedule.id}
                control={
                  <Checkbox
                    checked={selected.includes(String(schedule.id))}
                    onChange={() => toggle(String(schedule.id))}
                    disabled={readOnly || saving}
                  />
                }
                label={String(schedule.name ?? schedule.id)}
              />
            ))}
            {staleSchedules.map((schedule) => (
              <FormControlLabel
                key={schedule.id}
                control={
                  <Checkbox
                    checked
                    onChange={() => toggle(String(schedule.id))}
                    disabled={readOnly || saving}
                  />
                }
                label={`${String(schedule.name ?? schedule.id)} (приостановленный график)`}
              />
            ))}
          </Stack>
        )}
        {!createMode && !readOnly && (
          <Box sx={{ mt: 1 }}>
            <Button variant="contained" disabled={saving} onClick={save}>
              Сохранить графики
            </Button>
          </Box>
        )}
      </CardContent>
    </Card>
  );
};

const PersonalOverrides = ({
  templateId,
  personalAdd,
  personalRemove,
  onChanged,
  readOnly,
}: {
  templateId: string;
  personalAdd: any[];
  personalRemove: any[];
  onChanged: () => void;
  readOnly: boolean;
}) => {
  const dataProvider = useDataProvider();
  const notify = useNotify();
  const { data: members } = useGetList('members', {
    pagination: { page: 1, perPage: 200 },
    sort: { field: 'user_name', order: 'ASC' },
  });
  const [busy, setBusy] = useState(false);

  const addIds = new Set(personalAdd.map((m) => m.user_id));
  const removeIds = new Set(personalRemove.map((m) => m.user_id));
  const current = (userId: string): string =>
    addIds.has(userId) ? 'add' : removeIds.has(userId) ? 'remove' : 'none';

  const change = async (userId: string, value: string) => {
    setBusy(true);
    try {
      if (value === 'none') await dataProvider.deleteTemplatePersonal(templateId, userId);
      else await dataProvider.setTemplatePersonal(templateId, userId, value);
      notify('Переопределение сохранено', { type: 'success' });
      onChanged();
    } catch (e: any) {
      notify(e?.message ?? 'Ошибка', { type: 'error' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardContent>
        <Typography variant="subtitle1" sx={{ mb: 1 }}>
          Личные переопределения
        </Typography>
        <Table size="small">
          <TableBody>
            {(members ?? []).map((m) => (
              <TableRow key={m.user_id}>
                <TableCell>{m.user_name}</TableCell>
                <TableCell sx={{ width: 220 }}>
                  <Select
                    size="small"
                    fullWidth
                    disabled={busy || readOnly}
                    value={current(m.user_id)}
                    onChange={(e) => change(m.user_id, e.target.value)}
                  >
                    <MenuItem value="none">— по роли —</MenuItem>
                    <MenuItem value="add">Добавить</MenuItem>
                    <MenuItem value="remove">Исключить</MenuItem>
                  </Select>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
};

export const ChecklistTemplateEdit = () => {
  const { id } = useParams();
  const dataProvider = useDataProvider();
  // TemplateMetaForm уже гейтит свой Save (см. её собственный useIsReadOnly выше) — здесь тот
  // же флаг для пунктов/назначений ролей/точек/личных переопределений ниже: их мутирующие
  // контролы раньше не гейтились вовсе, хотя карточка «Шаблон» над ними уже была защищена.
  const isReadOnly = useSectionReadOnly('checklist_templates');
  const { data: template, isLoading, refetch } = useGetOne('checklist-templates', { id: id ?? '' });
  const [assignments, setAssignments] = useState<any>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const reloadAssignments = useCallback(() => {
    if (!id) return;
    dataProvider
      .getTemplateAssignments(id)
      .then((res: any) => setAssignments(res))
      .catch(() =>
        setAssignments({
          role_ids: [],
          personal_add: [],
          personal_remove: [],
          location_ids: [],
          // schedule_ids не подменяем пустым списком: ниже сработает запасной
          // template.schedule_ids, иначе блок «Уведомления» ложно предупредит, что графиков нет.
        }),
      );
  }, [id, dataProvider]);

  useEffect(() => {
    reloadAssignments();
  }, [reloadAssignments, reloadKey]);

  const onChanged = () => {
    setReloadKey((k) => k + 1);
    void refetch();
  };

  if (isLoading || !template) {
    return (
      <Box sx={{ p: 3 }}>
        <Title title="Чек-лист" />
        <CircularProgress />
      </Box>
    );
  }

  const scheduleIds: string[] = assignments?.schedule_ids ?? template.schedule_ids ?? [];

  return (
    <Box sx={{ p: 2, maxWidth: 800 }}>
      <Title title={`Чек-лист — ${template.name}`} />
      <ViewModeAlert section="checklist_templates" />
      <TemplateMetaForm template={template} onSaved={onChanged} />
      <ItemsEditor
        templateId={template.id}
        items={template.items ?? []}
        onChanged={onChanged}
        readOnly={isReadOnly}
      />
      <RolesAssignment
        templateId={template.id}
        roleIds={assignments?.role_ids ?? []}
        onChanged={onChanged}
        readOnly={isReadOnly}
      />
      <LocationsAssignment
        templateId={template.id}
        locationIds={assignments?.location_ids ?? []}
        onChanged={onChanged}
        readOnly={isReadOnly}
      />
      <ScheduleAssignment
        templateId={template.id}
        selectedIds={scheduleIds}
        onSelectedChange={() => undefined}
        onSaved={onChanged}
        readOnly={isReadOnly}
      />
      {/* checklist_notifications: под привязками (роли, точки, графики). Предупреждение о
          before_end — по сохранённым графикам шаблона. */}
      <TemplateNotificationRules
        template={template}
        hasSchedules={scheduleIds.length > 0}
        readOnly={isReadOnly}
        // Правила не меняют привязки — перечитываем только шаблон.
        onSaved={() => void refetch()}
      />
      <PersonalOverrides
        templateId={template.id}
        personalAdd={assignments?.personal_add ?? []}
        personalRemove={assignments?.personal_remove ?? []}
        onChanged={onChanged}
        readOnly={isReadOnly}
      />
    </Box>
  );
};
