// Тексты апсейла и варианты апгрейда из данных (tariff_start/admin.md, «Проверка»).
import { describe, expect, it } from 'vitest';
import { PLAN_CODE_LABELS, planCodeLabel, planCountsLabel, planNameOf } from '../utils/format';
import type { BillingOptions, BillingUpgradeOption } from './billingTypes';
import {
  featureAvailabilityTitle,
  limitReachedHint,
  plansByPrice,
  upgradeOffers,
} from './planOffers';
import type { PlanRow } from './SubscriptionContext';

// Витрина после tariff_start/backend.md: Старт → Стандарт (+штрафы) → Премиум.
const START: PlanRow = {
  code: 'start',
  name: 'Старт',
  price_minor: 250000,
  currency: 'RUB',
  limits: { max_employees: 5, max_locations: 1 },
  features: { fines: false, test_import: false },
  sort_order: 5,
};
const STANDARD: PlanRow = {
  code: 'standard',
  name: 'Стандарт',
  price_minor: 500000,
  currency: 'RUB',
  limits: { max_employees: 15, max_locations: 3 },
  features: { fines: true, test_import: false },
  sort_order: 10,
};
const PREMIUM: PlanRow = {
  code: 'premium',
  name: 'Премиум',
  price_minor: 1000000,
  currency: 'RUB',
  limits: { max_employees: null, max_locations: null },
  features: { fines: true, test_import: true },
  sort_order: 20,
};
// Нарочно не по порядку: порядок задают цена и sort_order, а не порядок ответа.
const PLANS = [PREMIUM, START, STANDARD];

const upgrade = (raw: Partial<BillingUpgradeOption>): BillingUpgradeOption => ({
  available: true,
  reason: null,
  from_plan_code: 'start',
  months_remaining: 2,
  current_period_end: '2027-02-01T00:00:00Z',
  ...raw,
});

const options = (raw: Partial<BillingOptions>): BillingOptions => ({
  currency: 'RUB',
  current_plan_code: 'start',
  extend: [],
  ...raw,
});

describe('названия тарифов', () => {
  it('карта-фолбэк знает Старт', () => {
    expect(PLAN_CODE_LABELS.start).toBe('Старт');
    expect(planCodeLabel('start')).toBe('Старт');
    expect(planCodeLabel('unknown')).toBe('unknown');
    expect(planCodeLabel(null)).toBe('—');
  });

  it('planNameOf берёт name из витрины, карта — только фолбэк', () => {
    const renamed = { ...START, name: 'Старт+' };
    expect(planNameOf('start', [renamed])).toBe('Старт+');
    expect(planNameOf('start', [])).toBe('Старт');
    expect(planNameOf('archived', [renamed])).toBe('archived');
    expect(planNameOf(null, [renamed])).toBe('—');
  });

  it('сводка «По тарифам» — по-русски и в порядке витрины, неизвестные коды в конце', () => {
    const ordered = [START, STANDARD, PREMIUM];
    expect(planCountsLabel({ premium: 2, legacy: 1, start: 3, standard: 0 }, ordered)).toBe(
      'Старт: 3 · Стандарт: 0 · Премиум: 2 · legacy: 1',
    );
    // Витрина не загрузилась — коды переводит карта-фолбэк.
    expect(planCountsLabel({ start: 1 }, [])).toBe('Старт: 1');
    expect(planCountsLabel({}, ordered)).toBe('—');
  });
});

describe('plansByPrice', () => {
  it('по цене, при равной цене — по sort_order', () => {
    expect(plansByPrice(PLANS).map((p) => p.code)).toEqual(['start', 'standard', 'premium']);
    const twin = { ...STANDARD, code: 'standard_b', sort_order: 1 };
    expect(plansByPrice([STANDARD, twin]).map((p) => p.code)).toEqual(['standard_b', 'standard']);
  });
});

describe('featureAvailabilityTitle', () => {
  it('штрафы — Стандарт и Премиум, импорт — только Премиум', () => {
    expect(featureAvailabilityTitle(PLANS, 'fines')).toBe('Доступно на тарифах Стандарт и Премиум');
    expect(featureAvailabilityTitle(PLANS, 'test_import')).toBe('Доступно на тарифе Премиум');
  });

  it('три тарифа с фичей — через запятую и «и»', () => {
    const all = PLANS.map((p) => ({ ...p, features: { fines: true, test_import: true } }));
    expect(featureAvailabilityTitle(all, 'fines')).toBe(
      'Доступно на тарифах Старт, Стандарт и Премиум',
    );
  });

  it('витрина не загрузилась или фичи нет ни в одном тарифе — без выдуманного тарифа', () => {
    expect(featureAvailabilityTitle([], 'fines')).toBe('Недоступно на вашем тарифе');
    expect(featureAvailabilityTitle([START], 'fines')).toBe('Недоступно на вашем тарифе');
  });
});

describe('limitReachedHint', () => {
  it('Старт: лимит точек и сотрудников открывает Стандарт', () => {
    expect(limitReachedHint(PLANS, 'max_locations', 1, 'Добавить новую точку')).toBe(
      'Добавить новую точку можно на тарифе Стандарт',
    );
    expect(limitReachedHint(PLANS, 'max_employees', 5, 'Добавить нового сотрудника')).toBe(
      'Добавить нового сотрудника можно на тарифе Стандарт',
    );
  });

  it('Стандарт: следующий шаг — Премиум без лимита', () => {
    expect(limitReachedHint(PLANS, 'max_locations', 3, 'Добавить новую точку')).toBe(
      'Добавить новую точку можно на тарифе Премиум',
    );
    expect(limitReachedHint(PLANS, 'max_employees', 15, 'Добавить нового сотрудника')).toBe(
      'Добавить нового сотрудника можно на тарифе Премиум',
    );
  });

  it('Старт сверх лимита после даунгрейда: тариф выбирается по фактическому использованию', () => {
    // 2 точки и 7 сотрудников (grandfathering) — Стандарт ещё вмещает ещё одну/одного.
    expect(limitReachedHint(PLANS, 'max_locations', 2, 'Добавить новую точку')).toBe(
      'Добавить новую точку можно на тарифе Стандарт',
    );
    expect(limitReachedHint(PLANS, 'max_employees', 7, 'Добавить нового сотрудника')).toBe(
      'Добавить нового сотрудника можно на тарифе Стандарт',
    );
    // 3 точки — у Стандарта лимит 3, «больше использования» не выполняется.
    expect(limitReachedHint([START, STANDARD], 'max_locations', 3, 'Добавить новую точку')).toBe(
      'Добавить новую точку на текущем тарифе нельзя — лимит исчерпан',
    );
  });

  it('подходящего тарифа нет — без названия тарифа', () => {
    expect(limitReachedHint([], 'max_locations', 1, 'Добавить новую точку')).toBe(
      'Добавить новую точку на текущем тарифе нельзя — лимит исчерпан',
    );
  });
});

describe('upgradeOffers', () => {
  it('Старт: две карточки — Стандарт и Премиум, в порядке сервера, с доплатой', () => {
    const offers = upgradeOffers(
      options({
        upgrades: [
          upgrade({ to_plan_code: 'standard', to_plan_name: 'Стандарт', amount_minor: 500000 }),
          upgrade({ to_plan_code: 'premium', to_plan_name: 'Премиум', amount_minor: 1500000 }),
        ],
        // Старый одиночный upgrade при наличии upgrades игнорируется.
        upgrade: upgrade({ to_plan_code: 'premium', to_plan_name: 'Премиум', amount_minor: 1 }),
      }),
    );
    expect(offers).toEqual([
      {
        planCode: 'standard',
        planName: 'Стандарт',
        amountMinor: 500000,
        currentPeriodEnd: '2027-02-01T00:00:00Z',
      },
      {
        planCode: 'premium',
        planName: 'Премиум',
        amountMinor: 1500000,
        currentPeriodEnd: '2027-02-01T00:00:00Z',
      },
    ]);
  });

  it('Стандарт: одна карточка — Премиум', () => {
    const offers = upgradeOffers(
      options({
        current_plan_code: 'standard',
        upgrades: [
          upgrade({
            from_plan_code: 'standard',
            to_plan_code: 'premium',
            to_plan_name: 'Премиум',
            amount_minor: 1000000,
          }),
        ],
      }),
    );
    expect(offers.map((o) => o.planCode)).toEqual(['premium']);
  });

  it('Премиум: пустой upgrades — карточек нет, даже при одиночном already_premium', () => {
    const offers = upgradeOffers(
      options({
        current_plan_code: 'premium',
        upgrades: [],
        upgrade: upgrade({ available: false, reason: 'already_premium' }),
      }),
    );
    expect(offers).toEqual([]);
  });

  it('недоступные варианты (нет оплаченного периода) не показываются', () => {
    const offers = upgradeOffers(
      options({
        upgrades: [
          upgrade({ available: false, reason: 'no_paid_period', to_plan_code: 'standard' }),
          upgrade({ available: false, reason: 'no_paid_period', to_plan_code: 'premium' }),
        ],
      }),
    );
    expect(offers).toEqual([]);
  });

  it('старый бэкенд без upgrades — фолбэк на одиночный upgrade', () => {
    const offers = upgradeOffers(
      options({
        current_plan_code: 'standard',
        upgrade: upgrade({
          to_plan_code: 'premium',
          to_plan_name: null,
          amount_minor: 1000000,
        }),
      }),
    );
    // Без to_plan_name имя — из карты-фолбэка, а не пустая строка.
    expect(offers).toEqual([
      {
        planCode: 'premium',
        planName: 'Премиум',
        amountMinor: 1000000,
        currentPeriodEnd: '2027-02-01T00:00:00Z',
      },
    ]);
    expect(upgradeOffers(options({ upgrade: upgrade({ available: false }) }))).toEqual([]);
    expect(upgradeOffers(options({}))).toEqual([]);
  });

  it('вариант без кода целевого тарифа отбрасывается — checkout отправить нечего', () => {
    expect(upgradeOffers(options({ upgrades: [upgrade({ to_plan_code: null })] }))).toEqual([]);
  });
});
