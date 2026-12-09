// Форма штрафа (fines, penalties_list): проверка и тело запроса. Чистый модуль без React —
// тестовый контур без DOM (см. knowledgeImageCompression.ts), ветвления формы проверяются
// напрямую; диалог — PenaltyFormDialog в penalties.tsx.
import { parseRublesToMinor } from '../utils/format';
import { zonedInputToUtcIso } from '../utils/dates';

export interface PenaltyFormErrors {
  member?: string;
  reason?: string;
  amount?: string;
  occurred?: string;
  shift?: string;
}

// Значения формы штрафа — уже приведённые к выбору пользователя: сотрудник и смена — итоговые
// (зафиксированные или выбранные), occurredAt — значение datetime-local в поясе организации.
export interface PenaltyFormValues {
  memberId: string | null;
  templateId: string | null;
  reason: string;
  amount: string;
  shiftId: string | null;
  occurredAt: string;
  comment: string;
}

// Проверка формы и тело POST (назначение) / PATCH (исправление). editing — исправляемый
// штраф (PATCH без member_id/template_id; без новой даты — прежняя occurred_at).
export const penaltySubmitData = (
  values: PenaltyFormValues,
  editing: { occurred_at: string } | null,
  organizationTimezone: string,
): { errors: PenaltyFormErrors } | { data: Record<string, unknown> } => {
  const errors: PenaltyFormErrors = {};
  const minor = parseRublesToMinor(values.amount);
  if (!editing && !values.memberId) errors.member = 'Выберите сотрудника';
  if (values.reason.trim() === '') errors.reason = 'Укажите причину';
  if (minor === null) errors.amount = 'Сумма больше нуля, не более 2 знаков';

  const occurredIso =
    values.occurredAt === '' ? null : zonedInputToUtcIso(values.occurredAt, organizationTimezone);
  // Дата обязательна, только если смена не выбрана (иначе бэк подставит shift.started_at).
  if (!values.shiftId && !occurredIso) errors.occurred = 'Укажите дату (или выберите смену)';
  if (values.occurredAt !== '' && !occurredIso) errors.occurred = 'Некорректная дата';

  if (Object.keys(errors).length > 0 || minor === null) return { errors };

  const common = {
    reason: values.reason.trim(),
    amount_minor: minor,
    currency: 'RUB',
    shift_id: values.shiftId,
    comment: values.comment.trim() === '' ? null : values.comment.trim(),
  };
  if (editing) return { data: { ...common, occurred_at: occurredIso ?? editing.occurred_at } };
  return {
    data: {
      member_id: values.memberId,
      template_id: values.templateId,
      ...common,
      occurred_at: occurredIso,
    },
  };
};
