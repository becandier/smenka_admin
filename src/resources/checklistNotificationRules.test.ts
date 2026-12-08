import { describe, expect, it } from 'vitest';
import {
  canSubmitRules,
  composeOffset,
  findDuplicateRuleIndexes,
  MAX_NOTIFICATION_RULES,
  needsScheduleWarning,
  newRuleDraft,
  notificationRuleErrorMessage,
  ruleErrorsFromValidation,
  rowErrorsFromApiError,
  rulesFromApi,
  rulesToApi,
  sameRules,
  splitOffset,
  templateRulesCount,
  validateRules,
  type RuleDraft,
} from './checklistNotificationRules';

const draft = (overrides: Partial<RuleDraft> = {}): RuleDraft => ({
  key: overrides.id ?? `k-${Math.random()}`,
  id: null,
  anchor: 'after_start',
  offset_minutes: 60,
  recipient: 'employee',
  ...overrides,
});

describe('rulesFromApi', () => {
  it('сортирует по position и берёт id сохранённых правил ключом строки', () => {
    const drafts = rulesFromApi([
      { id: 'b', anchor: 'before_end', offset_minutes: 30, recipient: 'managers', position: 1 },
      { id: 'a', anchor: 'after_start', offset_minutes: 60, recipient: 'employee', position: 0 },
    ]);
    expect(drafts.map((d) => d.id)).toEqual(['a', 'b']);
    expect(drafts.map((d) => d.key)).toEqual(['a', 'b']);
    expect(drafts[1]).toMatchObject({
      anchor: 'before_end',
      offset_minutes: 30,
      recipient: 'managers',
    });
  });

  it('отбрасывает битые элементы и не падает на не-массиве', () => {
    expect(rulesFromApi(undefined)).toEqual([]);
    expect(rulesFromApi({})).toEqual([]);
    const drafts = rulesFromApi([
      { id: 'x', anchor: 'whenever', offset_minutes: 10, recipient: 'employee', position: 0 },
      { id: 'y', anchor: 'after_start', offset_minutes: '10', recipient: 'employee', position: 1 },
      { id: 'z', anchor: 'after_start', offset_minutes: 10, recipient: 'boss', position: 2 },
      null,
      { id: 'ok', anchor: 'after_start', offset_minutes: 10, recipient: 'employee', position: 3 },
    ]);
    expect(drafts.map((d) => d.id)).toEqual(['ok']);
  });
});

describe('rulesToApi', () => {
  it('сохраняет порядок (= position), передаёт id существующих и не передаёт id новых', () => {
    const body = rulesToApi([
      draft({ id: 'r1', key: 'r1', offset_minutes: 90 }),
      draft({ anchor: 'before_end', offset_minutes: 15, recipient: 'managers' }),
    ]);
    expect(body).toEqual([
      { id: 'r1', anchor: 'after_start', offset_minutes: 90, recipient: 'employee' },
      { anchor: 'before_end', offset_minutes: 15, recipient: 'managers' },
    ]);
    expect('id' in body[1]).toBe(false);
  });

  it('round-trip API → форма → API не меняет правила', () => {
    const api = [
      { id: 'a', anchor: 'after_start', offset_minutes: 60, recipient: 'employee', position: 0 },
      { id: 'b', anchor: 'after_start', offset_minutes: 120, recipient: 'managers', position: 1 },
    ];
    expect(rulesToApi(rulesFromApi(api))).toEqual(
      api.map(({ id, anchor, offset_minutes, recipient }) => ({
        id,
        anchor,
        offset_minutes,
        recipient,
      })),
    );
  });

  it('sameRules видит перестановку и правку, но не смену React-ключа', () => {
    const a = draft({ id: 'a', key: 'a' });
    const b = draft({ id: 'b', key: 'b', offset_minutes: 30 });
    expect(sameRules([a, b], [{ ...a, key: 'other' }, b])).toBe(true);
    expect(sameRules([a, b], [b, a])).toBe(false);
    expect(sameRules([a], [{ ...a, recipient: 'managers' }])).toBe(false);
  });
});

describe('offset', () => {
  it('часы и минуты собираются в offset_minutes и обратно', () => {
    expect(composeOffset(1, 30)).toBe(90);
    expect(composeOffset('2', '')).toBe(120);
    expect(composeOffset('', 'abc')).toBe(0);
    expect(splitOffset(90)).toEqual({ hours: 1, minutes: 30 });
    expect(splitOffset(1440)).toEqual({ hours: 24, minutes: 0 });
  });
});

describe('validateRules', () => {
  it('диапазон 1..1440', () => {
    expect(validateRules([draft({ offset_minutes: 0 })])).toEqual({ 0: 'От 1 минуты до 24 часов' });
    expect(validateRules([draft({ offset_minutes: 1441 })])[0]).toBeDefined();
    expect(validateRules([draft({ offset_minutes: 1 }), draft({ offset_minutes: 1440 })])).toEqual(
      {},
    );
  });

  it('подсвечивает обе строки дубля и не считает дублем разные адресаты', () => {
    const rules = [
      draft({ offset_minutes: 60 }),
      draft({ offset_minutes: 60, recipient: 'managers' }),
      draft({ offset_minutes: 60 }),
    ];
    expect(findDuplicateRuleIndexes(rules)).toEqual([0, 2]);
    expect(Object.keys(validateRules(rules))).toEqual(['0', '2']);
    expect(canSubmitRules(rules)).toBe(false);
  });

  it('лимит 5 правил', () => {
    const five = [15, 30, 60, 120, 180].map((m) => draft({ offset_minutes: m }));
    expect(canSubmitRules(five)).toBe(true);
    expect(canSubmitRules([...five, draft({ offset_minutes: 240 })])).toBe(false);
    expect(five).toHaveLength(MAX_NOTIFICATION_RULES);
  });
});

describe('newRuleDraft', () => {
  it('по умолчанию — через 1 ч после начала сотруднику, без id', () => {
    expect(newRuleDraft([])).toMatchObject({
      id: null,
      anchor: 'after_start',
      offset_minutes: 60,
      recipient: 'employee',
    });
  });

  it('не создаёт дубль уже существующего правила', () => {
    const next = newRuleDraft([draft({ offset_minutes: 60 }), draft({ offset_minutes: 15 })]);
    expect(next.offset_minutes).toBe(30);
    expect(findDuplicateRuleIndexes([draft({ offset_minutes: 60 }), next])).toEqual([]);
  });

  it('каждый новый черновик получает уникальный ключ', () => {
    expect(newRuleDraft([]).key).not.toBe(newRuleDraft([]).key);
  });
});

describe('needsScheduleWarning', () => {
  it('только before_end без графиков', () => {
    expect(needsScheduleWarning([draft({ anchor: 'before_end' })], false)).toBe(true);
    expect(needsScheduleWarning([draft({ anchor: 'before_end' })], true)).toBe(false);
    expect(needsScheduleWarning([draft()], false)).toBe(false);
  });
});

describe('ошибки бэка', () => {
  it('текст по error.code правил; прочие — текст ошибки или fallback', () => {
    const withCode = (code: string, message = 'server text') =>
      Object.assign(new Error(message), { body: { code } });
    expect(
      notificationRuleErrorMessage(withCode('CHECKLIST_NOTIFICATION_RULES_LIMIT'), 'fb'),
    ).toContain('5');
    expect(
      notificationRuleErrorMessage(withCode('CHECKLIST_NOTIFICATION_RULE_DUPLICATE'), 'fb'),
    ).toContain('одинаковых');
    expect(
      notificationRuleErrorMessage(withCode('CHECKLIST_NOTIFICATION_RULE_NOT_FOUND'), 'fb'),
    ).toContain('удалено');
    expect(notificationRuleErrorMessage(withCode('TEMPLATE_NOT_FOUND'), 'fb')).toBe('server text');
    expect(notificationRuleErrorMessage(withCode('X', ''), 'fb')).toBe('fb');
    expect(notificationRuleErrorMessage(null, 'fb')).toBe('fb');
  });

  it('VALIDATION_ERROR по полям правил → ошибки строк', () => {
    expect(
      ruleErrorsFromValidation({
        'notification_rules.2.offset_minutes': 'too big',
        'notification_rules.0': 'bad',
        name: 'required',
      }),
    ).toEqual({ 2: 'too big', 0: 'bad' });
    expect(ruleErrorsFromValidation(undefined)).toEqual({});
  });
});

describe('rowErrorsFromApiError', () => {
  it('дубль от бэка подсвечивает совпадающие строки', () => {
    const rules = [draft(), draft({ recipient: 'managers' }), draft()];
    const errors = rowErrorsFromApiError(
      { body: { code: 'CHECKLIST_NOTIFICATION_RULE_DUPLICATE' } },
      rules,
    );
    expect(Object.keys(errors)).toEqual(['0', '2']);
  });

  it('VALIDATION_ERROR — по индексу, прочие ошибки — без подсветки', () => {
    expect(
      rowErrorsFromApiError(
        {
          body: {
            code: 'VALIDATION_ERROR',
            errors: { 'notification_rules.1.offset_minutes': 'bad' },
          },
        },
        [draft(), draft()],
      ),
    ).toEqual({ 1: 'bad' });
    expect(rowErrorsFromApiError(new Error('network'), [draft()])).toEqual({});
    expect(rowErrorsFromApiError(null, [draft()])).toEqual({});
  });
});

describe('templateRulesCount', () => {
  it('полный список, облегчённый счётчик или 0', () => {
    expect(templateRulesCount({ notification_rules: [{}, {}] })).toBe(2);
    expect(templateRulesCount({ notification_rules_count: 3 })).toBe(3);
    expect(templateRulesCount({ name: 'x' })).toBe(0);
    expect(templateRulesCount(null)).toBe(0);
  });
});
