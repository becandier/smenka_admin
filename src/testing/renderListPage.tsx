// Тесты экранов-списков react-admin без jsdom: страница рендерится в строку. Данные списка и
// проверка входа подставлены в кэш react-query по префиксам ключей ra-core
// ([resource, 'getList'], ['auth', 'checkAuth']) — сеть не нужна, при смене ключей в ra-core
// тесты упадут явно (пустая страница), а не пройдут молча.
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient } from '@tanstack/react-query';
import { AdminContext, ResourceContextProvider, memoryStore, type DataProvider } from 'react-admin';
import { vi } from 'vitest';
import { i18nProvider } from '../i18n';

export const renderListPage = (
  resource: string,
  page: ReactElement,
  rows: unknown[],
  url = `/${resource}`,
  // Доп. данные в кэш до рендера (например, getOne связанной записи).
  seed?: (queryClient: QueryClient) => void,
): { html: string; queryClient: QueryClient } => {
  const queryClient = new QueryClient();
  queryClient.setQueryDefaults(['auth', 'checkAuth'], { initialData: true });
  queryClient.setQueryDefaults([resource, 'getList'], {
    initialData: { data: rows, total: rows.length },
  });
  seed?.(queryClient);
  const html = renderToStaticMarkup(
    <MemoryRouter initialEntries={[url]}>
      <AdminContext
        dataProvider={{} as DataProvider}
        queryClient={queryClient}
        i18nProvider={i18nProvider}
        store={memoryStore({ locale: 'ru' })}
      >
        <ResourceContextProvider value={resource}>{page}</ResourceContextProvider>
      </AdminContext>
    </MemoryRouter>,
  );
  return { html, queryClient };
};

// Видимый текст разметки: без тегов и стилей emotion, пробелы схлопнуты.
export const htmlText = (html: string): string =>
  html
    .replace(/<style[^>]*>.*?<\/style>/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

export const tableHeaders = (html: string): string[] =>
  [...html.matchAll(/<th[^>]*>(.*?)<\/th>/g)].map((m) => htmlText(m[1])).filter((t) => t !== '');

export const tableRows = (html: string): string[][] => {
  const body = html.slice(html.indexOf('<tbody'));
  return [...body.matchAll(/<tr[^>]*>(.*?)<\/tr>/g)].map((row) =>
    [...row[1].matchAll(/<td[^>]*>(.*?)<\/td>/g)].map((cell) => htmlText(cell[1])),
  );
};

// Подписи кнопок с текстом в порядке разметки (кнопки-иконки без текста пропускаются):
// панель действий списка идёт раньше таблицы.
export const buttonLabels = (html: string): string[] =>
  [...html.matchAll(/<button[^>]*>(.*?)<\/button>/g)].map((m) => htmlText(m[1])).filter(Boolean);

// Рендер в строку предупреждает о каждом useLayoutEffect (роутер, MUI) — шум, а не дефект;
// прочие ошибки консоли проходят как есть. Вызывать на уровне модуля теста.
export const silenceServerLayoutEffectWarnings = (): void => {
  const consoleError = console.error.bind(console);
  vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
    if (
      typeof args[0] === 'string' &&
      args[0].includes('useLayoutEffect does nothing on the server')
    )
      return;
    consoleError(...args);
  });
};
