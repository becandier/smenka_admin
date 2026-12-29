import { HttpError } from 'react-admin';
import { describe, expect, it } from 'vitest';
import { manualShiftErrorMessage, restoreErrorMessage } from '../utils/format';
import { buildEditOverlapError, clearEditOverlapError } from './manualShiftErrors';

describe('manualShiftErrorMessage', () => {
  it('returns detailed backend message on SHIFT_OVERLAP', () => {
    const err = new HttpError('У сотрудника уже есть смена 29.12 10:24–10:28', 409, {
      code: 'SHIFT_OVERLAP',
      message: '  У сотрудника уже есть смена 29.12 10:24–10:28  ',
    });
    expect(manualShiftErrorMessage(err)).toBe('У сотрудника уже есть смена 29.12 10:24–10:28');
  });

  it('falls back to default Russian string when SHIFT_OVERLAP message is empty, whitespace, missing, or non-string', () => {
    const empty = new HttpError('fallback', 409, { code: 'SHIFT_OVERLAP', message: '' });
    const whitespace = new HttpError('fallback', 409, { code: 'SHIFT_OVERLAP', message: '   ' });
    const missing = new HttpError('fallback', 409, { code: 'SHIFT_OVERLAP' });
    const nullMsg = new HttpError('fallback', 409, { code: 'SHIFT_OVERLAP', message: null });
    const numberMsg = new HttpError('fallback', 409, { code: 'SHIFT_OVERLAP', message: 123 });

    expect(manualShiftErrorMessage(empty)).toBe('У сотрудника уже есть смена в это время');
    expect(manualShiftErrorMessage(whitespace)).toBe('У сотрудника уже есть смена в это время');
    expect(manualShiftErrorMessage(missing)).toBe('У сотрудника уже есть смена в это время');
    expect(manualShiftErrorMessage(nullMsg)).toBe('У сотрудника уже есть смена в это время');
    expect(manualShiftErrorMessage(numberMsg)).toBe('У сотрудника уже есть смена в это время');
  });

  it('keeps static Russian mapping for other error codes', () => {
    const notFound = new HttpError('Shift not found', 404, {
      code: 'SHIFT_NOT_FOUND',
      message: 'Shift not found',
    });
    const forbidden = new HttpError('Access denied', 403, {
      code: 'FORBIDDEN',
      message: 'Access denied',
    });
    const memberNotFound = new HttpError('No member', 404, {
      code: 'MEMBER_NOT_FOUND',
      message: 'No member',
    });

    expect(manualShiftErrorMessage(notFound)).toBe('Смена не найдена');
    expect(manualShiftErrorMessage(forbidden)).toBe('Нет прав на это действие');
    expect(manualShiftErrorMessage(memberNotFound)).toBe('Сотрудник не найден в организации');
  });
});

describe('restoreErrorMessage', () => {
  it('returns detailed backend message on SHIFT_OVERLAP', () => {
    const err = new HttpError('У сотрудника уже есть смена 29.12 10:24–10:28', 409, {
      code: 'SHIFT_OVERLAP',
      message: 'У сотрудника уже есть смена 29.12 10:24–10:28',
    });
    expect(restoreErrorMessage(err)).toBe('У сотрудника уже есть смена 29.12 10:24–10:28');
  });

  it('falls back to restore-specific Russian string when SHIFT_OVERLAP message is empty, whitespace, missing, or non-string', () => {
    const empty = new HttpError('fallback', 409, { code: 'SHIFT_OVERLAP', message: '' });
    const whitespace = new HttpError('fallback', 409, { code: 'SHIFT_OVERLAP', message: '  \n ' });
    const missing = new HttpError('fallback', 409, { code: 'SHIFT_OVERLAP' });
    const nullMsg = new HttpError('fallback', 409, { code: 'SHIFT_OVERLAP', message: null });
    const numberMsg = new HttpError('fallback', 409, { code: 'SHIFT_OVERLAP', message: 123 });

    expect(restoreErrorMessage(empty)).toBe('На это время уже заведена другая смена');
    expect(restoreErrorMessage(whitespace)).toBe('На это время уже заведена другая смена');
    expect(restoreErrorMessage(missing)).toBe('На это время уже заведена другая смена');
    expect(restoreErrorMessage(nullMsg)).toBe('На это время уже заведена другая смена');
    expect(restoreErrorMessage(numberMsg)).toBe('На это время уже заведена другая смена');
  });

  it('delegates other error codes to manualShiftErrorMessage', () => {
    const notFound = new HttpError('Shift not found', 404, {
      code: 'SHIFT_NOT_FOUND',
      message: 'Shift not found',
    });
    const forbidden = new HttpError('Forbidden', 403, {
      code: 'FORBIDDEN',
      message: 'Forbidden',
    });

    expect(restoreErrorMessage(notFound)).toBe('Смена не найдена');
    expect(restoreErrorMessage(forbidden)).toBe('Нет прав на это действие');
  });
});

describe('buildEditOverlapError', () => {
  const msg = 'У сотрудника уже есть смена 29.12 10:24–10:28';

  it('highlights only start when editing only start of an open shift', () => {
    expect(buildEditOverlapError(msg, { startedChanged: true, finishedChanged: false })).toEqual({
      overlap: msg,
      highlightStart: true,
      highlightEnd: false,
    });
  });

  it('highlights only end when editing only finish time', () => {
    expect(buildEditOverlapError(msg, { startedChanged: false, finishedChanged: true })).toEqual({
      overlap: msg,
      highlightStart: false,
      highlightEnd: true,
    });
  });

  it('highlights both start and end when both changed', () => {
    expect(buildEditOverlapError(msg, { startedChanged: true, finishedChanged: true })).toEqual({
      overlap: msg,
      highlightStart: true,
      highlightEnd: true,
    });
  });

  it('falls back to highlighting start defensively when neither changed', () => {
    expect(buildEditOverlapError(msg, { startedChanged: false, finishedChanged: false })).toEqual({
      overlap: msg,
      highlightStart: true,
      highlightEnd: false,
    });
  });
});

describe('clearEditOverlapError', () => {
  it('clears overlap and highlight flags while keeping unrelated field errors', () => {
    expect(
      clearEditOverlapError({
        start: 'Неверное время',
        overlap: 'Конфликт',
        highlightStart: true,
        highlightEnd: false,
      }),
    ).toEqual({ start: 'Неверное время' });
  });

  it('returns the same reference when no overlap state is present', () => {
    const prev = { end: 'Ошибка' };
    expect(clearEditOverlapError(prev)).toBe(prev);
  });
});
