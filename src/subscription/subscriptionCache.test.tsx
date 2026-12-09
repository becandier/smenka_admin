// Сброс подписки общего контекста после оплаты (tariff_start, ревью admin п.4): ключ, который
// сбрасывает invalidateOrgSubscription, должен совпасть с настоящим запросом useGetOne в
// SubscriptionProvider, иначе после апгрейда Старт → Стандарт замки штрафов остаются до
// перезагрузки. Рендер в строку (без jsdom): провайдер строит запрос в кэше, effects не идут,
// поэтому сеть не нужна.
import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient } from '@tanstack/react-query';
import { AdminContext, memoryStore, type DataProvider } from 'react-admin';

vi.mock('../orgContext', () => ({
  useCurrentOrg: () => ({ org: { id: 'org-1', name: 'Пекарня' } }),
}));

import { SubscriptionProvider, useSubscription } from './SubscriptionContext';
import { invalidateOrgSubscription } from './subscriptionCache';
import { i18nProvider } from '../i18n';
import { START } from '../testing/planFixtures';
import { silenceServerLayoutEffectWarnings } from '../testing/renderListPage';

silenceServerLayoutEffectWarnings();

const Probe = () => {
  const { subscription } = useSubscription();
  return (
    <span>{`plan=${subscription?.plan_code ?? '-'} fines=${String(subscription?.features.fines)}`}</span>
  );
};

const orgWithSubscription = (id: string) => ({
  id,
  name: 'Пекарня',
  subscription: { plan_code: START.code, plan_name: START.name, features: START.features },
});

describe('invalidateOrgSubscription', () => {
  it('сбрасывает подписку текущей организации в контексте и не трогает другие', async () => {
    const queryClient = new QueryClient();
    queryClient.setQueryDefaults(['organizations', 'getOne'], {
      initialData: orgWithSubscription('org-1'),
    });
    // Кэш другой организации (например, после переключения) — сбрасываться не должен.
    queryClient.setQueryData(
      ['organizations', 'getOne', { id: 'org-2' }],
      orgWithSubscription('org-2'),
    );

    const html = renderToStaticMarkup(
      <MemoryRouter>
        <AdminContext
          dataProvider={{} as DataProvider}
          queryClient={queryClient}
          i18nProvider={i18nProvider}
          store={memoryStore({ locale: 'ru' })}
        >
          <SubscriptionProvider>
            <Probe />
          </SubscriptionProvider>
        </AdminContext>
      </MemoryRouter>,
    );
    // Контекст действительно читает подписку из этого запроса (Старт, штрафов нет).
    expect(html).toContain('plan=start fines=false');

    const state = (id: string) =>
      queryClient
        .getQueryCache()
        .findAll({ queryKey: ['organizations', 'getOne', { id }] })
        .map((q) => q.state.isInvalidated);
    expect(state('org-1')).toEqual([false]);

    await invalidateOrgSubscription(queryClient, 'org-1');

    expect(state('org-1')).toEqual([true]);
    expect(state('org-2')).toEqual([false]);
  });
});
