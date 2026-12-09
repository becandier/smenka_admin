// Карточки апгрейда на «Тарифе» (tariff_start/admin.md, «Проверка»): рендер списка из
// upgradeOffers — какие варианты попадают в список (три тарифа, фолбэк на одиночный upgrade),
// проверено в planOffers.test.ts. Рендер в строку (без jsdom) — клик и тело checkout
// проверены в браузере на моках.
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { BillingUpgradeCards } from './BillingSection';
import type { BillingOptions } from '../../subscription/billingTypes';
import { billingOptions, upgradeOption } from '../../testing/planFixtures';
import { buttonLabels, htmlText } from '../../testing/renderListPage';

const render = (options: BillingOptions): string =>
  renderToStaticMarkup(
    <BillingUpgradeCards options={options} disabled={false} onSelect={() => undefined} />,
  );

describe('BillingUpgradeCards', () => {
  it('Старт: по карточке на Стандарт и Премиум с суммой доплаты', () => {
    const html = render(
      billingOptions({
        upgrades: [
          upgradeOption({
            to_plan_code: 'standard',
            to_plan_name: 'Стандарт',
            amount_minor: 500000,
          }),
          upgradeOption({
            to_plan_code: 'premium',
            to_plan_name: 'Премиум',
            amount_minor: 1500000,
          }),
        ],
      }),
    );
    expect(buttonLabels(html)).toEqual([
      'Доплатить и перейти на Стандарт',
      'Доплатить и перейти на Премиум',
    ]);
    const text = htmlText(html);
    expect(text).toContain('Перейти на Стандарт Доплатите 5 000 ₽ — Стандарт включится сразу');
    expect(text).toContain('Перейти на Премиум Доплатите 15 000 ₽ — Премиум включится сразу');
  });

  it('вариантов нет (Премиум) — блок не рендерится', () => {
    expect(render(billingOptions({ current_plan_code: 'premium', upgrades: [] }))).toBe('');
  });
});
