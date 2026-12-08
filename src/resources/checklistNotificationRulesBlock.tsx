// Блок «Уведомления» шаблона чек-листа (checklist_notifications/admin.md, §1): до 5 правил
// «когда / через сколько / кому». Логика маппинга и валидации — checklistNotificationRules.ts.
//  - NotificationRulesEditor — управляемый редактор (создание шаблона: правила уходят в POST).
//  - TemplateNotificationRules — карточка редактирования со своим «Сохранить» (PATCH с полным
//    списком notification_rules), как остальные секции кастомного экрана шаблона.
import { useState, type ReactNode } from 'react';
import { useDataProvider, useNotify } from 'react-admin';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  FormHelperText,
  IconButton,
  InputAdornment,
  MenuItem,
  Paper,
  Stack,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import DeleteIcon from '@mui/icons-material/Delete';
import { formatDuration } from '../utils/format';
import {
  ANCHOR_CHOICES,
  canSubmitRules,
  composeOffset,
  errorCode,
  MAX_NOTIFICATION_RULES,
  needsScheduleWarning,
  newRuleDraft,
  notificationRuleErrorMessage,
  OFFSET_PRESETS,
  RECIPIENT_CHOICES,
  rowErrorsFromApiError,
  rulesFromApi,
  rulesToApi,
  RULES_LIMIT_MESSAGE,
  sameRules,
  splitOffset,
  validateRules,
  type RuleAnchor,
  type RuleDraft,
  type RuleRecipient,
} from './checklistNotificationRules';

const BLOCK_HINT =
  'Уведомление придёт, только если чек-лист к этому времени не выполнен. Отсчёт — от начала ' +
  'смены по графику; если смена без графика — от фактического старта.';
const BEFORE_END_HINT = 'Срабатывает только в сменах с графиком';
const MANAGERS_HINT = 'Получат владелец, админы и сотрудники с доступом к журналу чек-листов';

const RuleRow = ({
  rule,
  error,
  readOnly,
  onChange,
  onRemove,
}: {
  rule: RuleDraft;
  error: string | undefined;
  readOnly: boolean;
  onChange: (next: RuleDraft) => void;
  onRemove: () => void;
}) => {
  const { hours, minutes } = splitOffset(rule.offset_minutes);
  const setOffset = (h: unknown, m: unknown) =>
    onChange({ ...rule, offset_minutes: composeOffset(h, m) });
  const hint = [
    rule.anchor === 'before_end' ? BEFORE_END_HINT : null,
    rule.recipient === 'managers' ? MANAGERS_HINT : null,
  ].filter((h): h is string => h !== null);

  return (
    <Paper
      variant="outlined"
      sx={{ p: 1.5, borderColor: error ? 'error.main' : undefined }}
      data-testid="notification-rule"
    >
      <Stack direction="row" spacing={1.5} alignItems="center" flexWrap="wrap" useFlexGap>
        <TextField
          select
          size="small"
          label="Когда"
          value={rule.anchor}
          disabled={readOnly}
          onChange={(e) => onChange({ ...rule, anchor: e.target.value as RuleAnchor })}
          sx={{ minWidth: 240 }}
        >
          {ANCHOR_CHOICES.map((c) => (
            <MenuItem key={c.id} value={c.id}>
              {c.name}
            </MenuItem>
          ))}
        </TextField>
        <TextField
          size="small"
          type="number"
          label={rule.anchor === 'before_end' ? 'За' : 'Через'}
          value={hours}
          disabled={readOnly}
          onChange={(e) => setOffset(e.target.value, minutes)}
          inputProps={{ min: 0, max: 24, step: 1 }}
          InputProps={{ endAdornment: <InputAdornment position="end">ч</InputAdornment> }}
          sx={{ width: 100 }}
        />
        <TextField
          size="small"
          type="number"
          value={minutes}
          disabled={readOnly}
          onChange={(e) => setOffset(hours, e.target.value)}
          // step 1: на экране создания поле внутри <form> SimpleForm, и нативная проверка шага
          // заблокировала бы отправку при минутах, не кратных шагу (контракт — любые 1..1440).
          inputProps={{ min: 0, max: 59, step: 1, 'aria-label': 'Минуты' }}
          InputProps={{ endAdornment: <InputAdornment position="end">мин</InputAdornment> }}
          sx={{ width: 110 }}
        />
        {!readOnly && (
          <Stack direction="row" spacing={0.5}>
            {OFFSET_PRESETS.map((minutes) => (
              <Chip
                key={minutes}
                size="small"
                label={formatDuration(minutes * 60)}
                variant={rule.offset_minutes === minutes ? 'filled' : 'outlined'}
                color={rule.offset_minutes === minutes ? 'primary' : 'default'}
                onClick={() => onChange({ ...rule, offset_minutes: minutes })}
              />
            ))}
          </Stack>
        )}
        <TextField
          select
          size="small"
          label="Кому"
          value={rule.recipient}
          disabled={readOnly}
          onChange={(e) => onChange({ ...rule, recipient: e.target.value as RuleRecipient })}
          sx={{ minWidth: 180 }}
        >
          {RECIPIENT_CHOICES.map((c) => (
            <MenuItem key={c.id} value={c.id}>
              {c.name}
            </MenuItem>
          ))}
        </TextField>
        {!readOnly && (
          <Tooltip title="Удалить уведомление">
            <IconButton size="small" aria-label="Удалить уведомление" onClick={onRemove}>
              <DeleteIcon fontSize="small" />
            </IconButton>
          </Tooltip>
        )}
      </Stack>
      {hint.length > 0 && <FormHelperText sx={{ mt: 0.5 }}>{hint.join('. ')}</FormHelperText>}
      {error && <FormHelperText error>{error}</FormHelperText>}
    </Paper>
  );
};

// Управляемый редактор списка правил. serverErrors — ошибки строк из последнего ответа бэка,
// показываются вместе с клиентскими (диапазон, дубли).
export const NotificationRulesEditor = ({
  rules,
  onChange,
  hasSchedules,
  readOnly,
  serverErrors = {},
}: {
  rules: RuleDraft[];
  onChange: (rules: RuleDraft[]) => void;
  hasSchedules: boolean;
  readOnly: boolean;
  serverErrors?: Record<number, string>;
}) => {
  const errors = { ...serverErrors, ...validateRules(rules) };
  const atLimit = rules.length >= MAX_NOTIFICATION_RULES;

  const update = (index: number, next: RuleDraft) =>
    onChange(rules.map((r, i) => (i === index ? next : r)));
  const remove = (index: number) => onChange(rules.filter((_, i) => i !== index));
  const add = () => {
    if (!atLimit) onChange([...rules, newRuleDraft(rules)]);
  };

  return (
    <Stack spacing={1.5}>
      <Typography variant="body2" color="text.secondary">
        {BLOCK_HINT}
      </Typography>
      {rules.length === 0 && <Typography color="text.secondary">Уведомлений нет.</Typography>}
      {rules.map((rule, index) => (
        <RuleRow
          key={rule.key}
          rule={rule}
          error={errors[index]}
          readOnly={readOnly}
          onChange={(next) => update(index, next)}
          onRemove={() => remove(index)}
        />
      ))}
      {needsScheduleWarning(rules, hasSchedules) && (
        <Alert severity="warning">
          У шаблона нет привязанных графиков — уведомления «до конца смены по графику» не сработают.
          Привяжите график или выберите «После начала смены».
        </Alert>
      )}
      {rules.length > MAX_NOTIFICATION_RULES && (
        <Alert severity="error">{RULES_LIMIT_MESSAGE}</Alert>
      )}
      {!readOnly && (
        <Box>
          <Button startIcon={<AddIcon />} onClick={add} disabled={atLimit}>
            Добавить уведомление
          </Button>
          {atLimit && (
            <Typography variant="caption" color="text.secondary" sx={{ ml: 1 }}>
              Максимум {MAX_NOTIFICATION_RULES} уведомлений
            </Typography>
          )}
        </Box>
      )}
    </Stack>
  );
};

export const NotificationRulesCard = ({ children }: { children: ReactNode }) => (
  <Card sx={{ mb: 2 }}>
    <CardContent>
      <Typography variant="subtitle1" sx={{ mb: 1 }}>
        Уведомления
      </Typography>
      {children}
    </CardContent>
  </Card>
);

// Карточка экрана редактирования: черновик правил + «Сохранить уведомления» (PATCH).
// Черновик сбрасывается перемонтированием по ключу — контрактному виду серверных правил:
// только когда правила на сервере реально изменились. Перезапрос шаблона после сохранения
// других секций ключ не меняет, и несохранённые правки уведомлений не теряются.
export const TemplateNotificationRules = ({
  template,
  hasSchedules,
  readOnly,
  onSaved,
}: {
  template: { id: string | number; notification_rules?: unknown } & Record<string, unknown>;
  hasSchedules: boolean;
  readOnly: boolean;
  onSaved: () => void;
}) => {
  const saved = rulesFromApi(template.notification_rules);
  return (
    <TemplateNotificationRulesForm
      key={JSON.stringify(rulesToApi(saved))}
      template={template}
      saved={saved}
      hasSchedules={hasSchedules}
      readOnly={readOnly}
      onSaved={onSaved}
    />
  );
};

const TemplateNotificationRulesForm = ({
  template,
  saved,
  hasSchedules,
  readOnly,
  onSaved,
}: {
  template: { id: string | number } & Record<string, unknown>;
  saved: RuleDraft[];
  hasSchedules: boolean;
  readOnly: boolean;
  onSaved: () => void;
}) => {
  const dataProvider = useDataProvider();
  const notify = useNotify();
  const [drafts, setDrafts] = useState<RuleDraft[]>(saved);
  const [serverErrors, setServerErrors] = useState<Record<number, string>>({});
  const [saving, setSaving] = useState(false);

  const dirty = !sameRules(drafts, saved);

  const change = (next: RuleDraft[]) => {
    setDrafts(next);
    setServerErrors({});
  };

  const save = async () => {
    if (!canSubmitRules(drafts)) return;
    setSaving(true);
    try {
      await dataProvider.update('checklist-templates', {
        id: template.id,
        data: { notification_rules: rulesToApi(drafts) },
        previousData: template,
      });
      notify('Уведомления сохранены', { type: 'success' });
      onSaved();
    } catch (e) {
      setServerErrors(rowErrorsFromApiError(e, drafts));
      notify(notificationRuleErrorMessage(e, 'Не удалось сохранить уведомления'), {
        type: 'error',
      });
      // Правило удалено параллельно / шаблон исчез — перечитываем шаблон.
      const code = errorCode(e);
      if (code === 'CHECKLIST_NOTIFICATION_RULE_NOT_FOUND' || code === 'TEMPLATE_NOT_FOUND') {
        onSaved();
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <NotificationRulesCard>
      <NotificationRulesEditor
        rules={drafts}
        onChange={change}
        hasSchedules={hasSchedules}
        readOnly={readOnly}
        serverErrors={serverErrors}
      />
      {!readOnly && (
        <Stack direction="row" spacing={1} sx={{ mt: 2 }}>
          <Button
            variant="contained"
            disabled={saving || !dirty || !canSubmitRules(drafts)}
            onClick={() => void save()}
          >
            Сохранить уведомления
          </Button>
          {dirty && (
            <Button disabled={saving} onClick={() => change(saved)}>
              Отменить изменения
            </Button>
          )}
        </Stack>
      )}
    </NotificationRulesCard>
  );
};
