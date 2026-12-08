// Правила уведомлений шаблона чек-листа (checklist_notifications/admin.md, §1; контракт —
// backend.md, «Шаблоны чек-листов»). Чистый модуль без React: маппинг ответа API в черновики
// формы и обратно, клиентская валидация (лимит, диапазон, дубли) и разбор ошибок бэка.

export type RuleAnchor = 'after_start' | 'before_end';
export type RuleRecipient = 'employee' | 'managers';

// Элемент `notification_rules` в POST/PATCH. Без `id` — новое правило; position = индекс.
interface ChecklistNotificationRuleInput {
  id?: string;
  anchor: RuleAnchor;
  offset_minutes: number;
  recipient: RuleRecipient;
}

// Черновик строки формы. key — стабильный React-ключ (у сохранённых совпадает с id).
export interface RuleDraft {
  key: string;
  id: string | null;
  anchor: RuleAnchor;
  offset_minutes: number;
  recipient: RuleRecipient;
}

export const MAX_NOTIFICATION_RULES = 5;
const MIN_OFFSET_MINUTES = 1;
const MAX_OFFSET_MINUTES = 1440;

export const ANCHOR_CHOICES: { id: RuleAnchor; name: string }[] = [
  { id: 'after_start', name: 'После начала смены' },
  { id: 'before_end', name: 'До конца смены по графику' },
];

export const RECIPIENT_CHOICES: { id: RuleRecipient; name: string }[] = [
  { id: 'employee', name: 'Сотруднику' },
  { id: 'managers', name: 'Руководителям' },
];

// Быстрые значения «через / за», минуты.
export const OFFSET_PRESETS = [15, 30, 60, 120];

const isAnchor = (value: unknown): value is RuleAnchor =>
  value === 'after_start' || value === 'before_end';

const isRecipient = (value: unknown): value is RuleRecipient =>
  value === 'employee' || value === 'managers';

let draftSeq = 0;
const newDraftKey = (): string => {
  draftSeq += 1;
  return `new-${draftSeq}`;
};

// Ответ API → черновики формы, по возрастанию position (sort стабилен: без position — порядок
// ответа). Битые элементы (неизвестный anchor/recipient, нецелый offset) отбрасываются: форма
// не должна падать на неожиданном ответе.
export const rulesFromApi = (raw: unknown): RuleDraft[] => {
  if (!Array.isArray(raw)) return [];
  const parsed: { draft: RuleDraft; position: number }[] = [];
  raw.forEach((item: unknown, index) => {
    if (!item || typeof item !== 'object') return;
    const r = item as Record<string, unknown>;
    if (!isAnchor(r.anchor) || !isRecipient(r.recipient)) return;
    if (typeof r.offset_minutes !== 'number' || !Number.isInteger(r.offset_minutes)) return;
    const id = typeof r.id === 'string' && r.id !== '' ? r.id : null;
    parsed.push({
      draft: {
        key: id ?? newDraftKey(),
        id,
        anchor: r.anchor,
        offset_minutes: r.offset_minutes,
        recipient: r.recipient,
      },
      position: typeof r.position === 'number' ? r.position : index,
    });
  });
  return parsed.sort((a, b) => a.position - b.position).map(({ draft }) => draft);
};

// Черновики → тело `notification_rules`. Порядок массива = position (бэк назначает сам).
export const rulesToApi = (drafts: RuleDraft[]): ChecklistNotificationRuleInput[] =>
  drafts.map((d) => {
    const body: ChecklistNotificationRuleInput = {
      anchor: d.anchor,
      offset_minutes: d.offset_minutes,
      recipient: d.recipient,
    };
    if (d.id) body.id = d.id;
    return body;
  });

// Сравнение по контрактному телу: «есть ли несохранённые изменения».
export const sameRules = (a: RuleDraft[], b: RuleDraft[]): boolean =>
  JSON.stringify(rulesToApi(a)) === JSON.stringify(rulesToApi(b));

const ruleSignature = (d: Pick<RuleDraft, 'anchor' | 'offset_minutes' | 'recipient'>): string =>
  `${d.anchor}|${d.offset_minutes}|${d.recipient}`;

// Новое правило: первый пресет, не дублирующий уже существующие (после начала, сотруднику).
export const newRuleDraft = (existing: RuleDraft[]): RuleDraft => {
  const used = new Set(existing.map(ruleSignature));
  const base = { anchor: 'after_start' as const, recipient: 'employee' as const };
  const preset = [60, ...OFFSET_PRESETS].find(
    (minutes) => !used.has(ruleSignature({ ...base, offset_minutes: minutes })),
  );
  return { key: newDraftKey(), id: null, ...base, offset_minutes: preset ?? 60 };
};

export const splitOffset = (minutes: number): { hours: number; minutes: number } => ({
  hours: Math.floor(minutes / 60),
  minutes: minutes % 60,
});

// Поля «часы» и «минуты» → offset_minutes. Пустое/нечисловое поле — 0.
export const composeOffset = (hours: unknown, minutes: unknown): number => {
  const h = Number(hours);
  const m = Number(minutes);
  return (Number.isFinite(h) ? Math.trunc(h) : 0) * 60 + (Number.isFinite(m) ? Math.trunc(m) : 0);
};

const isOffsetValid = (minutes: number): boolean =>
  Number.isInteger(minutes) && minutes >= MIN_OFFSET_MINUTES && minutes <= MAX_OFFSET_MINUTES;

// Индексы строк, совпадающих с другой строкой по (anchor, offset_minutes, recipient) — это
// UNIQUE на бэке (CHECKLIST_NOTIFICATION_RULE_DUPLICATE). Подсвечиваются все участники дубля.
export const findDuplicateRuleIndexes = (drafts: RuleDraft[]): number[] => {
  const signatures = drafts.map(ruleSignature);
  const counts = new Map<string, number>();
  for (const s of signatures) counts.set(s, (counts.get(s) ?? 0) + 1);
  return signatures.flatMap((s, i) => ((counts.get(s) ?? 0) > 1 ? [i] : []));
};

const OFFSET_RANGE_MESSAGE = 'От 1 минуты до 24 часов';
const DUPLICATE_RULE_MESSAGE = 'Такое уведомление уже есть';
export const RULES_LIMIT_MESSAGE = `Не больше ${MAX_NOTIFICATION_RULES} уведомлений на шаблон`;

// Ошибки строк по индексу; пустой объект — форму можно отправлять (кроме лимита, см. ниже).
export const validateRules = (drafts: RuleDraft[]): Record<number, string> => {
  const errors: Record<number, string> = {};
  for (const index of findDuplicateRuleIndexes(drafts)) errors[index] = DUPLICATE_RULE_MESSAGE;
  drafts.forEach((d, index) => {
    if (!isOffsetValid(d.offset_minutes)) errors[index] = OFFSET_RANGE_MESSAGE;
  });
  return errors;
};

export const canSubmitRules = (drafts: RuleDraft[]): boolean =>
  drafts.length <= MAX_NOTIFICATION_RULES && Object.keys(validateRules(drafts)).length === 0;

// `before_end` без графиков не сработает (backend.md, R1) — предупреждение, не ошибка.
export const needsScheduleWarning = (drafts: RuleDraft[], hasSchedules: boolean): boolean =>
  !hasSchedules && drafts.some((d) => d.anchor === 'before_end');

// Ошибки VALIDATION_ERROR: dataProvider кладёт их в body.errors с ключом без «body.» —
// "notification_rules.2.offset_minutes" → строка 2.
export const ruleErrorsFromValidation = (errors: unknown): Record<number, string> => {
  const result: Record<number, string> = {};
  if (!errors || typeof errors !== 'object') return result;
  for (const [field, message] of Object.entries(errors as Record<string, unknown>)) {
    const match = /^notification_rules\.(\d+)(?:\.|$)/.exec(field);
    if (match) result[Number(match[1])] = typeof message === 'string' ? message : 'Ошибка';
  }
  return result;
};

const RULE_ERROR_MESSAGES: Record<string, string> = {
  CHECKLIST_NOTIFICATION_RULES_LIMIT: RULES_LIMIT_MESSAGE,
  CHECKLIST_NOTIFICATION_RULE_DUPLICATE:
    'Два одинаковых уведомления: совпадают «Когда», время и «Кому»',
  CHECKLIST_NOTIFICATION_RULE_NOT_FOUND:
    'Одно из уведомлений уже удалено или изменено. Список обновлён — проверьте и сохраните снова',
};

// error.code ошибки запроса (HttpError dataProvider). Модуль без react-admin — по форме.
export const errorCode = (error: unknown): unknown =>
  (error as { body?: { code?: unknown } } | null)?.body?.code;

// Текст ошибки сохранения правил по error.code (ERROR_FORMAT.md); прочие ошибки — текст бэка
// или fallback.
export const notificationRuleErrorMessage = (error: unknown, fallback: string): string => {
  const code = errorCode(error);
  const known = typeof code === 'string' ? RULE_ERROR_MESSAGES[code] : undefined;
  if (known) return known;
  return error instanceof Error && error.message ? error.message : fallback;
};

// Ошибки строк из ошибки запроса: дубль подсвечиваем клиентским поиском дублей (бэк не
// говорит, какие строки совпали), VALIDATION_ERROR — по индексу notification_rules.N.
export const rowErrorsFromApiError = (
  error: unknown,
  rules: RuleDraft[],
): Record<number, string> => {
  if (errorCode(error) === 'CHECKLIST_NOTIFICATION_RULE_DUPLICATE') {
    const message = RULE_ERROR_MESSAGES.CHECKLIST_NOTIFICATION_RULE_DUPLICATE;
    return Object.fromEntries(findDuplicateRuleIndexes(rules).map((i) => [i, message]));
  }
  return ruleErrorsFromValidation((error as { body?: { errors?: unknown } } | null)?.body?.errors);
};

// Число правил у строки списка шаблонов: полный список или облегчённый счётчик
// (backend.md допускает в списке только notification_rules_count).
export const templateRulesCount = (record: unknown): number => {
  if (!record || typeof record !== 'object') return 0;
  const r = record as Record<string, unknown>;
  if (Array.isArray(r.notification_rules)) return r.notification_rules.length;
  return typeof r.notification_rules_count === 'number' ? r.notification_rules_count : 0;
};
