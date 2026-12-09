// Тексты тарифного замка из витрины GET /plans (tariff_start/admin.md п.3): тултип запертой
// кнопки и заглушка маршрута называют тарифы с фичей, а не всегда «Премиум». Рендер в строку
// (без jsdom) через настоящий usePlans: витрина подставлена в кэш react-query ресурса plans
// (renderListPage). Тултип MUI в закрытом состоянии отдаёт строковый title в aria-label обёртки.
import { describe, expect, it } from 'vitest';
import type { ReactElement } from 'react';
import { Button } from '@mui/material';
import { FeatureLockButton, LockedIconButton, PlanRequiredScreen } from './FeatureLock';
import type { PlanRow } from './SubscriptionContext';
import { PLANS } from '../testing/planFixtures';
import {
  htmlText,
  renderListPage,
  silenceServerLayoutEffectWarnings,
} from '../testing/renderListPage';

silenceServerLayoutEffectWarnings();

// dataProvider маппит план в строку ресурса с id = code (ветка resource === 'plans').
const render = (node: ReactElement, plans: PlanRow[] = PLANS): string =>
  renderListPage(
    'plans',
    node,
    plans.map((p) => ({ ...p, id: p.code })),
  ).html;

const DISABLED_BUTTON = /<button[^>]*disabled=""[^>]*>/;

describe('тарифный замок', () => {
  it('штрафы на Старте: «Стандарт и Премиум» в тултипе, кнопка задизейблена', () => {
    const html = render(
      <FeatureLockButton locked feature="fines">
        <Button>Назначить штраф</Button>
      </FeatureLockButton>,
    );
    expect(html).toContain('aria-label="Доступно на тарифах Стандарт и Премиум"');
    expect(html).toMatch(DISABLED_BUTTON);
  });

  it('импорт теста: только Премиум', () => {
    const html = render(
      <FeatureLockButton locked feature="test_import">
        <Button>Импорт из JSON</Button>
      </FeatureLockButton>,
    );
    expect(html).toContain('aria-label="Доступно на тарифе Премиум"');
  });

  it('незапертая кнопка — как есть, без обёртки и текста замка', () => {
    const html = render(
      <FeatureLockButton locked={false} feature="fines">
        <Button>Назначить штраф</Button>
      </FeatureLockButton>,
    );
    expect(html).not.toContain('aria-label');
    expect(html).not.toMatch(DISABLED_BUTTON);
    expect(html).toMatch(/<button[^>]*>Назначить штраф<\/button>/);
  });

  it('icon-only кнопка и заглушка маршрута — тот же текст из витрины', () => {
    expect(render(<LockedIconButton ariaLabel="Исправить" feature="fines" />)).toContain(
      'aria-label="Доступно на тарифах Стандарт и Премиум"',
    );
    const screen = htmlText(render(<PlanRequiredScreen feature="fines" />));
    expect(screen).toContain('Доступно на тарифах Стандарт и Премиум');
    expect(screen).toContain('Функция «Штрафы» недоступна на вашем текущем тарифе.');
  });

  it('витрина ещё грузится — заглушка с нейтральным заголовком, тултип пустой', () => {
    // Витрина в кэше другого ресурса — запрос plans в состоянии загрузки.
    const pending = (node: ReactElement): string => renderListPage('noop', node, []).html;
    const screen = htmlText(pending(<PlanRequiredScreen feature="fines" />));
    expect(screen).toContain('Недоступно на вашем тарифе');
    const button = pending(
      <FeatureLockButton locked feature="fines">
        <Button>Назначить штраф</Button>
      </FeatureLockButton>,
    );
    expect(button).toMatch(DISABLED_BUTTON);
    expect(button).not.toMatch(/aria-label="[^"]+"/);
  });

  it('витрина пустая — нейтральный текст без названия тарифа', () => {
    const screen = htmlText(render(<PlanRequiredScreen feature="fines" />, []));
    expect(screen).toContain('Недоступно на вашем тарифе');
    expect(screen).not.toContain('Премиум');
  });
});
