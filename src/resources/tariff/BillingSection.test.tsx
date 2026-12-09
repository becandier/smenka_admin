// Карточки апгрейда на «Тарифе» (tariff_start/admin.md, «Проверка»): по карточке на каждый более
// дорогой тариф и фолбэк на одиночный `upgrade`. Рендер в строку (без jsdom) — клик и тело
// checkout проверены в браузере на моках.
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { BillingUpgradeCards } from './BillingSection';
import type { BillingOptions, BillingUpgradeOption } from '../../subscription/billingTypes';
import { buttonLabels, htmlText } from '../../testing/renderListPage';

const upgrade = (raw: Partial<BillingUpgradeOption>): BillingUpgradeOption => ({
  available: true,
  reason: null,
  from_plan_code: 'start',
  months_remaining: 2,
  current_period_end: '2027-02-01T12:00:00Z',
  ...raw,
});

const render = (options: Partial<BillingOptions>): string =>
  renderToStaticMarkup(
    <BillingUpgradeCards
      options={{ currency: 'RUB', current_plan_code: 'start', extend: [], ...options }}
      disabled={false}
      onSelect={() => undefined}
    />,
  );

describe('BillingUpgradeCards', () => {
  it('Старт: две карточки — Стандарт и Премиум с суммой доплаты', () => {
    const html = render({
      upgrades: [
        upgrade({ to_plan_code: 'standard', to_plan_name: 'Стандарт', amount_minor: 500000 }),
        upgrade({ to_plan_code: 'premium', to_plan_name: 'Премиум', amount_minor: 1500000 }),
      ],
    });
    expect(buttonLabels(html)).toEqual([
      'Доплатить и перейти на Стандарт',
      'Доплатить и перейти на Премиум',
    ]);
    const text = htmlText(html);
    expect(text).toContain('Доплатите 5 000 ₽ — Стандарт включится сразу');
    expect(text).toContain('Доплатите 15 000 ₽ — Премиум включится сразу');
  });

  it('Стандарт: одна карточка, Премиум: ни одной', () => {
    expect(
      buttonLabels(
        render({
          current_plan_code: 'standard',
          upgrades: [upgrade({ to_plan_code: 'premium', to_plan_name: 'Премиум' })],
        }),
      ),
    ).toEqual(['Доплатить и перейти на Премиум']);
    expect(
      render({
        current_plan_code: 'premium',
        upgrades: [],
        upgrade: upgrade({ available: false, reason: 'already_premium' }),
      }),
    ).toBe('');
  });

  it('старый бэкенд без upgrades — карточка из одиночного upgrade', () => {
    const html = render({
      current_plan_code: 'standard',
      upgrade: upgrade({ to_plan_code: 'premium', to_plan_name: 'Премиум', amount_minor: 1000000 }),
    });
    expect(buttonLabels(html)).toEqual(['Доплатить и перейти на Премиум']);
    expect(htmlText(html)).toContain('Доплатите 10 000 ₽');
  });
});
