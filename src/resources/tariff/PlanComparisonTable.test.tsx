// Таблица «Что входит в тариф» (tariff_start, ревью admin п.2): три тарифа колонками,
// спиннер в загрузке и строка об ошибке вместо пустой карточки. Рендер в строку (без jsdom).
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { PlanComparisonTable } from './index';
import { PREMIUM, STANDARD, START } from '../../testing/planFixtures';
import { htmlText, tableHeaders, tableRows } from '../../testing/renderListPage';

describe('PlanComparisonTable', () => {
  it('три тарифа: колонки и фичи из данных', () => {
    const html = renderToStaticMarkup(
      <PlanComparisonTable plans={[START, STANDARD, PREMIUM]} loading={false} />,
    );
    expect(tableHeaders(html)).toEqual(['Параметр', 'Старт', 'Стандарт', 'Премиум']);
    const rows = tableRows(html);
    expect(rows.find((r) => r[0] === 'Штрафы')).toEqual(['Штрафы', '—', '✓', '✓']);
    expect(rows.find((r) => r[0].startsWith('Импорт'))?.slice(1)).toEqual(['—', '—', '✓']);
  });

  it('загрузка — спиннер, пусто или ошибка — «Не удалось загрузить тарифы»', () => {
    const pending = renderToStaticMarkup(<PlanComparisonTable plans={[]} loading />);
    expect(pending).toContain('role="progressbar"');
    expect(htmlText(pending)).not.toContain('Не удалось');
    const failed = renderToStaticMarkup(<PlanComparisonTable plans={[]} loading={false} />);
    expect(htmlText(failed)).toBe('Не удалось загрузить тарифы.');
  });
});
