import { useState, type MouseEvent } from 'react';
import {
  List,
  TextField,
  NumberField,
  BooleanField,
  FunctionField,
  Create,
  Edit,
  SimpleForm,
  TopToolbar,
  CreateButton,
  BooleanInput,
  useDataProvider,
  useNotify,
  useRecordContext,
  useRefresh,
  type RaRecord,
} from 'react-admin';
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  Stack,
  Typography,
} from '@mui/material';
import UploadFileIcon from '@mui/icons-material/UploadFile';
import DeleteIcon from '@mui/icons-material/Delete';
import AssignmentIndIcon from '@mui/icons-material/AssignmentInd';
import InboxIcon from '@mui/icons-material/Inbox';
import { useSectionReadOnly } from '../../utils/useOrgAccess';
import { testErrorMessage } from '../../utils/format';
import { RestoreButton } from '../../components/RestoreButton';
import { FeatureLockButton } from '../../subscription/FeatureLock';
import { TariffAwareToolbar } from '../../subscription/TariffAwareToolbar';
import { useHasFeature } from '../../subscription/SubscriptionContext';
import { TestTemplateFields } from './TemplateForm';
import { getTestTemplateDefaultValues, validateTestTemplate } from './validation';
import { ImportTestTemplateDialog } from './ImportDialog';
import { AssignTestDialog } from './AssignDialog';
import { ViewModeAlert } from '../../components/ViewModeAlert';
import { ColumnsDatagrid, TableColumns, TableColumnsButton } from '../../tableColumns/TableColumns';

// Тесты — раздел «Тесты» (access_profiles): просмотр — tests:view, запись — tests:manage;
// маршруты режет RequireAccess (App.tsx). super_admin сюда не допускается даже сквозным
// доступом — исключение учтено в access.can().

// Баннер серверной ошибки создания/сохранения (TEST_TEMPLATE_INVALID/TEST_TEMPLATE_DELETED
// и т.п.) — общий для Create и Edit форм, которые отличаются только текстом фолбэка.
const ServerErrorAlert = ({ error }: { error: string | null }) => {
  if (!error) return null;
  return (
    <Alert severity="error" sx={{ mb: 2 }}>
      {error}
    </Alert>
  );
};

const testTemplateFilters = [
  <BooleanInput
    key="include_deleted"
    source="include_deleted"
    label="Показывать удалённые"
    alwaysOn
  />,
];

// Тулбар списка: «Импорт из JSON» рядом со стандартной кнопкой «Создать» (admin.md,
// «Кнопка «Импорт из JSON» (в тулбаре создания)»). Гейтинг: read-only прячет весь тулбар
// (создание — не из исключений read-only), test_import=false — «Импорт из JSON» под
// замком с диалогом «Доступно на тарифе …» (ручное создание теста работает как обычно —
// «Создать тест» замком не накрывается, admin.md «Гейтинг функций тарифа»).
const TestTemplateListActions = () => {
  const [importOpen, setImportOpen] = useState(false);
  const isReadOnly = useSectionReadOnly('tests');
  const hasImport = useHasFeature('test_import');
  // «Столбцы» (table_column_settings) — всегда, в том числе в read-only.
  return (
    <TopToolbar>
      {!isReadOnly && (
        <>
          <FeatureLockButton
            locked={!hasImport}
            feature="test_import"
            featureLabel="Импорт теста из JSON"
          >
            <Button size="small" startIcon={<UploadFileIcon />} onClick={() => setImportOpen(true)}>
              Импорт из JSON
            </Button>
          </FeatureLockButton>
          <CreateButton label="Создать тест" />
          <ImportTestTemplateDialog open={importOpen} onClose={() => setImportOpen(false)} />
        </>
      )}
      <TableColumnsButton />
    </TopToolbar>
  );
};

// Пустое состояние списка: react-admin при total===0 и без активных фильтров рендерит
// ТОЛЬКО `empty`, полностью скрывая actions-тулбар (см. ListView.js — shouldRenderEmptyPage
// заменяет renderList() целиком). Поэтому «Импорт из JSON» и «Создать тест» продублированы
// здесь — иначе именно на пустом списке (первый тест в организации) кнопки пропадают.
// Тот же гейтинг, что и в TestTemplateListActions.
const TestTemplateEmpty = () => {
  const [importOpen, setImportOpen] = useState(false);
  const isReadOnly = useSectionReadOnly('tests');
  const hasImport = useHasFeature('test_import');
  return (
    <Box sx={{ textAlign: 'center', mt: 8, mb: 4 }}>
      <InboxIcon sx={{ width: '6em', height: '6em', color: 'text.disabled' }} />
      <Typography variant="h6" color="text.secondary" sx={{ mt: 2, mb: 3 }}>
        Тестов пока нет
      </Typography>
      {!isReadOnly && (
        <Stack direction="row" spacing={2} justifyContent="center">
          <FeatureLockButton
            locked={!hasImport}
            feature="test_import"
            featureLabel="Импорт теста из JSON"
          >
            <Button
              variant="outlined"
              startIcon={<UploadFileIcon />}
              onClick={() => setImportOpen(true)}
            >
              Импорт из JSON
            </Button>
          </FeatureLockButton>
          <CreateButton label="Создать тест" variant="contained" />
        </Stack>
      )}
      <ImportTestTemplateDialog open={importOpen} onClose={() => setImportOpen(false)} />
    </Box>
  );
};

const thresholdField = (r: RaRecord): string => `${r.pass_threshold_percent}%`;

// Действия строки: «Назначить» (открывает диалог управления назначениями, поднятый на
// уровень списка — см. TestTemplateListInner: один <AssignTestDialog>, а не по экземпляру на
// каждую строку) и «Удалить»/«Восстановить» (unified_soft_delete, ADR-003 — единая
// терминология без слова «архив»). «Назначить» больше не дизейблится для удалённого теста
// (test_assignment_unassign/admin.md, «Изменение 3»): диалог должен открываться и для
// удалённого теста — там «уже назначены» + «Снять» остаются доступны, а форма назначения
// внутри диалога дизейблится по templateDeleted. Клик по строке уже ведёт на редактирование
// (rowClick="edit") — stopPropagation, чтобы клик по кнопке не открывал форму.
const RowActions = ({
  record,
  onAssign,
}: {
  record: RaRecord;
  onAssign: (record: RaRecord) => void;
}) => {
  const dataProvider = useDataProvider();
  const notify = useNotify();
  const refresh = useRefresh();
  const isReadOnly = useSectionReadOnly('tests');
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);

  const handleDelete = async (): Promise<void> => {
    setBusy(true);
    try {
      await dataProvider.delete('test-templates', { id: record.id, previousData: record });
      notify('Тест удалён', { type: 'success' });
      setConfirming(false);
      refresh();
    } catch (err) {
      notify(testErrorMessage(err, 'Не удалось удалить тест'), { type: 'error' });
    } finally {
      setBusy(false);
    }
  };

  // Восстановление — без подтверждения (admin.md, «Тесты»).
  const handleRestore = async (): Promise<void> => {
    try {
      await dataProvider.restoreTestTemplate(String(record.id));
      notify('Тест восстановлен', { type: 'success' });
      refresh();
    } catch (err) {
      notify(testErrorMessage(err, 'Не удалось восстановить тест'), { type: 'error' });
    }
  };

  // Read-only (backend.md «Read-only режим»): назначение/удаление/восстановление —
  // мутации в скоупе организации, ни одна не входит в список исключений. Просмотр уже
  // назначенных тестов остаётся доступен отдельно, в реестре «Результаты тестов»
  // (test-assignments) — он read-only и read-only-режимом не гейтится.
  if (isReadOnly) return null;

  return (
    <Stack direction="row" spacing={0.5} onClick={(e) => e.stopPropagation()}>
      <Button
        size="small"
        startIcon={<AssignmentIndIcon />}
        onClick={(e) => {
          e.stopPropagation();
          onAssign(record);
        }}
      >
        Назначить
      </Button>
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
          <DialogTitle>Удалить тест «{String(record.title ?? '')}»?</DialogTitle>
          <DialogContent>
            <DialogContentText>
              Он исчезнет из списка и его нельзя будет назначить. Уже назначенные тесты и результаты
              сотрудников сохранятся.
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

// Столбцы списка (table_column_settings): key — идентификатор столбца, без key — служебный.
const testTemplateFields = (onAssign: (record: RaRecord) => void) => [
  <TextField key="title" source="title" label="Название" />,
  <NumberField key="question_count" source="question_count" label="Вопросов" sortable={false} />,
  <NumberField key="total_points" source="total_points" label="Баллов" sortable={false} />,
  <NumberField key="max_attempts" source="max_attempts" label="Попыток" sortable={false} />,
  <FunctionField key="threshold" label="Порог" render={thresholdField} sortable={false} />,
  <BooleanField key="is_deleted" source="is_deleted" label="Удалён" sortable={false} />,
  <FunctionField
    label=""
    render={(r: RaRecord) => <RowActions record={r} onAssign={onAssign} />}
    sortable={false}
  />,
];

// Один экземпляр AssignTestDialog на весь список (не по одному на строку — иначе каждая
// видимая строка держала бы собственный useGetList('members', ...) диалога вхолостую).
// Диалог больше не закрывается сам после назначения/снятия (admin.md, «Изменение 3») —
// поэтому здесь ему не нужен onDone/refresh внешнего списка тестов, только onClose.
const TestTemplateListInner = () => {
  const [assignTarget, setAssignTarget] = useState<RaRecord | null>(null);

  return (
    <>
      <TableColumns tableId="test-templates" fields={testTemplateFields(setAssignTarget)}>
        <List
          filters={testTemplateFilters}
          sort={{ field: 'created_at', order: 'DESC' }}
          exporter={false}
          actions={<TestTemplateListActions />}
          empty={<TestTemplateEmpty />}
        >
          <ColumnsDatagrid rowClick="edit" bulkActionButtons={false} />
        </List>
      </TableColumns>
      {assignTarget && (
        <AssignTestDialog
          templateId={String(assignTarget.id)}
          templateTitle={String(assignTarget.title ?? '')}
          templateDeleted={Boolean(assignTarget.is_deleted)}
          open
          onClose={() => setAssignTarget(null)}
        />
      )}
    </>
  );
};

export const TestTemplateList = TestTemplateListInner;

// Предупреждение в форме редактирования удалённого шаблона: PATCH метаданных/вопросов
// вернёт TEST_TEMPLATE_DELETED (backend.md) — предупреждаем до попытки сохранить.
const DeletedNotice = () => {
  const record = useRecordContext();
  if (!record?.is_deleted) return null;
  return (
    <Alert severity="warning" sx={{ mb: 2 }}>
      Тест удалён — восстановите его, чтобы редактировать (кнопка «Восстановить» в списке тестов).
    </Alert>
  );
};

const TestTemplateCreateForm = () => {
  const [serverError, setServerError] = useState<string | null>(null);
  return (
    <Create
      redirect="edit"
      mutationOptions={{
        onError: (e: unknown) => setServerError(testErrorMessage(e, 'Не удалось создать тест')),
      }}
    >
      <SimpleForm
        validate={validateTestTemplate}
        defaultValues={getTestTemplateDefaultValues()}
        toolbar={<TariffAwareToolbar />}
      >
        <ServerErrorAlert error={serverError} />
        <TestTemplateFields />
      </SimpleForm>
    </Create>
  );
};

export const TestTemplateCreate = TestTemplateCreateForm;

const TestTemplateEditForm = () => {
  const [serverError, setServerError] = useState<string | null>(null);
  return (
    <Edit
      mutationMode="pessimistic"
      redirect={false}
      mutationOptions={{
        onError: (e: unknown) => setServerError(testErrorMessage(e, 'Не удалось сохранить тест')),
      }}
    >
      <ViewModeAlert section="tests" />
      <SimpleForm validate={validateTestTemplate} toolbar={<TariffAwareToolbar section="tests" />}>
        <DeletedNotice />
        <ServerErrorAlert error={serverError} />
        <TestTemplateFields />
      </SimpleForm>
    </Edit>
  );
};

export const TestTemplateEdit = TestTemplateEditForm;
