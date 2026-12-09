// Тексты апсейла и варианты апгрейда, построенные из данных (tariff_start/admin.md): какой
// тариф открывает фичу или лимит, решает витрина GET /plans, а не коды в админке. GET /plans
// отдаёт только активные тарифы (backend: list_active_plans), поэтому фильтр по is_active
// здесь не нужен.
import { planCodeLabel } from '../utils/format';
import type { BillingOptions } from './billingTypes';
import type { PlanFeatures, PlanLimits, PlanRow } from './SubscriptionContext';

// Порядок тарифов — по цене, при равной цене по sort_order (как на бэке, tariff_start/backend.md
// «Порядок тарифов определяется данными»).
export const plansByPrice = (plans: readonly PlanRow[]): PlanRow[] =>
  [...plans].sort((a, b) => a.price_minor - b.price_minor || a.sort_order - b.sort_order);

// Подпись платной фичи в тексте замка: «Функция «Штрафы» недоступна…».
export const FEATURE_LABELS: Record<keyof PlanFeatures, string> = {
  fines: 'Штрафы',
  test_import: 'Импорт теста из JSON',
};

// Заголовок замка (тултип, диалог, заглушка): «Доступно на тарифе Премиум», «Доступно на
// тарифах Стандарт и Премиум», «… Старт, Стандарт и Премиум» —
// активные тарифы с фичей по возрастанию цены. Витрина не загрузилась (ошибка) или ни один
// тариф фичу не даёт — нейтральный текст без названия тарифа, а не выдуманный «Премиум».
export const featureAvailabilityTitle = (
  plans: readonly PlanRow[],
  feature: keyof PlanFeatures,
): string => {
  const names = plansByPrice(plans)
    .filter((p) => p.features[feature])
    .map((p) => p.name);
  if (names.length === 0) return 'Недоступно на вашем тарифе';
  return names.length === 1
    ? `Доступно на тарифе ${names[0]}`
    : `Доступно на тарифах ${names.slice(0, -1).join(', ')} и ${names[names.length - 1]}`;
};

// Подсказка под исчерпанным лимитом: самый дешёвый тариф, где лимит больше текущего
// использования (нужно добавить ещё одного) или лимита нет вовсе — то же правило, что у текста
// PLAN_LIMIT_REACHED на бэке (tariff_start/backend.md), поэтому по цене текущего тарифа не
// фильтруем. `action` — «Добавить новую точку», «Добавить нового сотрудника».
export const limitReachedHint = (
  plans: readonly PlanRow[],
  limit: keyof PlanLimits,
  usage: number,
  action: string,
): string => {
  const target = plansByPrice(plans).find((p) => {
    const max = p.limits[limit];
    return max === null || max > usage;
  });
  return target
    ? `${action} можно на тарифе ${target.name}`
    : `${action} на текущем тарифе нельзя — лимит исчерпан`;
};

export interface UpgradeOffer {
  planCode: string;
  planName: string;
  amountMinor: number | null;
  currentPeriodEnd: string | null;
}

// Карточки «Перейти на …»: новый массив `upgrades` (по элементу на каждый более дорогой тариф,
// порядок — как прислал сервер, по возрастанию цены); без него — старый бэкенд во время
// выкатки, фолбэк на одиночный `upgrade`. Показываем только доступные варианты с кодом
// целевого тарифа: без кода checkout отправить нечего.
export const upgradeOffers = (options: BillingOptions): UpgradeOffer[] => {
  const source = options.upgrades ?? (options.upgrade ? [options.upgrade] : []);
  return source.flatMap((u) =>
    u.available && u.to_plan_code
      ? [
          {
            planCode: u.to_plan_code,
            planName: u.to_plan_name ?? planCodeLabel(u.to_plan_code),
            amountMinor: u.amount_minor ?? null,
            currentPeriodEnd: u.current_period_end ?? null,
          },
        ]
      : [],
  );
};
