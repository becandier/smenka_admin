// Тексты тарифного замка из витрины GET /plans (tariff_start/admin.md п.3): тултип запертой
// кнопки и заглушка маршрута называют тарифы с фичей, а не всегда «Премиум». Рендер в строку
// (без jsdom): тултип MUI в закрытом состоянии отдаёт строковый title в aria-label обёртки.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { Button } from '@mui/material';
import type { PlanRow } from './SubscriptionContext';

const plansMock = vi.hoisted(() => ({ plans: [] as PlanRow[] }));
vi.mock('./usePlans', () => ({ usePlans: () => ({ plans: plansMock.plans, loading: false }) }));

import { FeatureLockButton, LockedIconButton, PlanRequiredScreen } from './FeatureLock';
import { htmlText } from '../testing/renderListPage';

const plan = (
  code: string,
  name: string,
  price: number,
  features: PlanRow['features'],
): PlanRow => ({
  code,
  name,
  price_minor: price,
  currency: 'RUB',
  limits: { max_employees: null, max_locations: null },
  features,
  sort_order: price,
});

const PLANS: PlanRow[] = [
  plan('premium', 'Премиум', 1000000, { fines: true, test_import: true }),
  plan('start', 'Старт', 250000, { fines: false, test_import: false }),
  plan('standard', 'Стандарт', 500000, { fines: true, test_import: false }),
];

const render = (node: JSX.Element): string =>
  renderToStaticMarkup(<MemoryRouter>{node}</MemoryRouter>);

describe('тарифный замок', () => {
  beforeEach(() => {
    plansMock.plans = PLANS;
  });

  it('штрафы на Старте: «Стандарт и Премиум» в тултипе, кнопка задизейблена', () => {
    const html = render(
      <FeatureLockButton locked feature="fines" featureLabel="Штрафы">
        <Button>Назначить штраф</Button>
      </FeatureLockButton>,
    );
    expect(html).toContain('aria-label="Доступно на тарифах Стандарт и Премиум"');
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>/);
    expect(html).not.toContain('тарифе Премиум');
  });

  it('импорт теста: только Премиум', () => {
    const html = render(
      <FeatureLockButton locked feature="test_import" featureLabel="Импорт теста из JSON">
        <Button>Импорт из JSON</Button>
      </FeatureLockButton>,
    );
    expect(html).toContain('aria-label="Доступно на тарифе Премиум"');
  });

  it('незапертая кнопка — как есть, без обёртки и текста замка', () => {
    const html = render(
      <FeatureLockButton locked={false} feature="fines" featureLabel="Штрафы">
        <Button>Назначить штраф</Button>
      </FeatureLockButton>,
    );
    expect(html).not.toContain('aria-label');
    expect(html).not.toMatch(/<button[^>]*disabled=""[^>]*>/);
    expect(html).toMatch(/<button[^>]*>Назначить штраф<\/button>/);
  });

  it('icon-only кнопка и заглушка маршрута — тот же текст из витрины', () => {
    expect(
      render(<LockedIconButton ariaLabel="Исправить" feature="fines" featureLabel="Штрафы" />),
    ).toContain('aria-label="Доступно на тарифах Стандарт и Премиум"');
    const screen = htmlText(render(<PlanRequiredScreen feature="fines" featureLabel="Штрафы" />));
    expect(screen).toContain('Доступно на тарифах Стандарт и Премиум');
    expect(screen).toContain('Функция «Штрафы» недоступна на вашем текущем тарифе.');
  });

  it('витрина не загрузилась — нейтральный текст без названия тарифа', () => {
    plansMock.plans = [];
    const screen = htmlText(render(<PlanRequiredScreen feature="fines" featureLabel="Штрафы" />));
    expect(screen).toContain('Недоступно на вашем тарифе');
    expect(screen).not.toContain('Премиум');
  });
});
