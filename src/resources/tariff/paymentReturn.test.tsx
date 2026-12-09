// Неприменённая оплата (tariff_start, правка координатора): status=succeeded при пустом
// applied_at — не успех, а предупреждение на «Тарифе» и «Не применён» в истории платежей.
// Рендер в строку (без jsdom); поллинг целиком проверен в браузере на моках.
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { PaymentReturnBanner } from './PaymentReturnBanner';
import { paymentPollOutcome, type PaymentReturnState } from './usePaymentReturn';
import { isPaymentNotApplied, paymentStatusView } from '../../utils/format';
import { htmlText } from '../../testing/renderListPage';

const APPLIED = '2026-12-09T10:00:01Z';

describe('неприменённая оплата', () => {
  it('исход опроса: succeeded без applied_at — not_applied, с applied_at — succeeded', () => {
    expect(paymentPollOutcome({ status: 'succeeded', applied_at: APPLIED })).toBe('succeeded');
    expect(paymentPollOutcome({ status: 'succeeded', applied_at: null })).toBe('not_applied');
    expect(paymentPollOutcome({ status: 'canceled', applied_at: null })).toBe('canceled');
    expect(paymentPollOutcome({ status: 'refunded', applied_at: null })).toBe('canceled');
    expect(paymentPollOutcome({ status: 'pending', applied_at: null })).toBe('pending');
  });

  it('история платежей: «Не применён» (warning) вместо «Оплачен»', () => {
    expect(paymentStatusView({ status: 'succeeded', applied_at: null })).toEqual({
      label: 'Не применён',
      color: 'warning',
    });
    expect(paymentStatusView({ status: 'succeeded', applied_at: APPLIED })).toEqual({
      label: 'Оплачен',
      color: 'success',
    });
    expect(paymentStatusView({ status: 'pending', applied_at: null })).toEqual({
      label: 'В обработке',
      color: 'warning',
    });
    // Поле может не прийти вовсе — считается пустым.
    expect(isPaymentNotApplied({ status: 'succeeded' })).toBe(true);
  });

  it('плашка возврата с оплаты: предупреждение, а не успех', () => {
    const state: PaymentReturnState = {
      paymentId: 'pay-1',
      phase: 'not_applied',
      payment: null,
      errorMessage: null,
      blocksNewCheckout: false,
      recheck: () => undefined,
    };
    const html = renderToStaticMarkup(
      <PaymentReturnBanner state={state} onRetryCheckout={() => undefined} />,
    );
    expect(html).toContain('MuiAlert-standardWarning');
    expect(htmlText(html)).toBe(
      'Оплата получена, но не применена к подписке автоматически. Мы проверим платёж и свяжемся с вами.',
    );
    // Применённая оплата — одноразовое уведомление, не плашка.
    expect(
      renderToStaticMarkup(
        <PaymentReturnBanner
          state={{ ...state, phase: 'succeeded' }}
          onRetryCheckout={() => undefined}
        />,
      ),
    ).toBe('');
  });
});
