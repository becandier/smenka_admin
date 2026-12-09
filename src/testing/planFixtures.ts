// Витрина тарифов и варианты апгрейда для тестов (tariff_start/backend.md): Старт → Стандарт
// (+штрафы) → Премиум. Одна сетка на все тесты, чтобы смена тарифов правилась в одном месте.
import type { BillingOptions, BillingUpgradeOption } from '../subscription/billingTypes';
import type { PlanRow } from '../subscription/SubscriptionContext';

export const START: PlanRow = {
  code: 'start',
  name: 'Старт',
  price_minor: 250000,
  currency: 'RUB',
  limits: { max_employees: 5, max_locations: 1 },
  features: { fines: false, test_import: false },
  sort_order: 5,
};

export const STANDARD: PlanRow = {
  code: 'standard',
  name: 'Стандарт',
  price_minor: 500000,
  currency: 'RUB',
  limits: { max_employees: 15, max_locations: 3 },
  features: { fines: true, test_import: false },
  sort_order: 10,
};

export const PREMIUM: PlanRow = {
  code: 'premium',
  name: 'Премиум',
  price_minor: 1000000,
  currency: 'RUB',
  limits: { max_employees: null, max_locations: null },
  features: { fines: true, test_import: true },
  sort_order: 20,
};

// Нарочно не по порядку: порядок задают цена и sort_order, а не порядок ответа.
export const PLANS: PlanRow[] = [PREMIUM, START, STANDARD];

export const upgradeOption = (raw: Partial<BillingUpgradeOption>): BillingUpgradeOption => ({
  available: true,
  reason: null,
  from_plan_code: 'start',
  months_remaining: 2,
  current_period_end: '2027-02-01T12:00:00Z',
  ...raw,
});

export const billingOptions = (raw: Partial<BillingOptions>): BillingOptions => ({
  currency: 'RUB',
  current_plan_code: 'start',
  extend: [],
  ...raw,
});
