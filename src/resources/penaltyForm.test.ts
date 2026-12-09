import { describe, expect, it } from 'vitest';
import { penaltySubmitData, type PenaltyFormValues } from './penaltyForm';

const TZ = 'Europe/Moscow';
const values = (patch: Partial<PenaltyFormValues> = {}): PenaltyFormValues => ({
  memberId: 'm1',
  templateId: null,
  reason: ' Опоздание ',
  amount: '500,50',
  shiftId: null,
  occurredAt: '2026-12-08T09:00',
  comment: '  ',
  ...patch,
});

describe('penaltySubmitData', () => {
  it('назначение: тело POST с выбранным сотрудником, дата в UTC по поясу организации', () => {
    expect(penaltySubmitData(values({ memberId: 'm2', templateId: 't1' }), null, TZ)).toEqual({
      data: {
        member_id: 'm2',
        template_id: 't1',
        reason: 'Опоздание',
        amount_minor: 50050,
        currency: 'RUB',
        shift_id: null,
        comment: null,
        occurred_at: '2026-12-08T06:00:00.000Z',
      },
    });
  });

  it('назначение без сотрудника — ошибка поля «Сотрудник»', () => {
    expect(penaltySubmitData(values({ memberId: null }), null, TZ)).toEqual({
      errors: { member: 'Выберите сотрудника' },
    });
  });

  it('со сменой дату можно не указывать', () => {
    const result = penaltySubmitData(values({ shiftId: 's1', occurredAt: '' }), null, TZ);
    expect(result).toMatchObject({ data: { shift_id: 's1', occurred_at: null } });
  });

  it('ошибки причины, суммы и даты — все сразу', () => {
    expect(
      penaltySubmitData(values({ reason: ' ', amount: '0', occurredAt: '' }), null, TZ),
    ).toEqual({
      errors: {
        reason: 'Укажите причину',
        amount: 'Сумма больше нуля, не более 2 знаков',
        occurred: 'Укажите дату (или выберите смену)',
      },
    });
  });

  it('исправление: PATCH без member_id/template_id, без даты — прежняя', () => {
    const editing = { occurred_at: '2026-12-01T10:00:00Z' };
    const result = penaltySubmitData(
      values({ memberId: null, occurredAt: '', shiftId: 's1', comment: 'ok' }),
      editing,
      TZ,
    );
    expect(result).toEqual({
      data: {
        reason: 'Опоздание',
        amount_minor: 50050,
        currency: 'RUB',
        shift_id: 's1',
        comment: 'ok',
        occurred_at: '2026-12-01T10:00:00Z',
      },
    });
  });
});
