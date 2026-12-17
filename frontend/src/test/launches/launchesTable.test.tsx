import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { paths } from '../../routes/routes';
import { launchActionsButton, launchRow, renderLaunches, serveLaunchesPage } from './launchFixtures';

function cellAt(row: HTMLElement, index: number): HTMLElement {
  const cells = within(row).getAllByRole('cell');
  const cell = cells[index];

  if (!cell) {
    throw new Error(`row ${row.getAttribute('data-testid')} has no cell ${index}`);
  }

  return cell;
}

function tableHeaders(): string[] {
  const table = screen.getByRole('table');

  return within(table)
    .getAllByRole('columnheader')
    .map((header) => (header.textContent ?? '').trim());
}

describe('launch table view', () => {
  it('renders the same header and data as a table with the spec columns', async () => {
    serveLaunchesPage();

    renderLaunches(paths.launches(1, 'table'));

    expect(await screen.findByRole('heading', { level: 1, name: 'UX/UI' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Все модули' })).toHaveAttribute('href', paths.modules());
    expect(screen.getByRole('button', { name: 'Создать запуск' })).toBeInTheDocument();

    const cardsLink = screen.getByRole('link', { name: 'Карточки' });
    const tableLink = screen.getByRole('link', { name: 'Таблица' });

    expect(tableLink.getAttribute('aria-current')).toBeTruthy();
    expect(cardsLink.getAttribute('aria-current')).toBeFalsy();
    expect(cardsLink).toHaveAttribute('href', `${paths.module(1)}?view=cards`);

    const region = await screen.findByRole('region', { name: /Запуски/ });
    expect(within(region).getByRole('table')).toBeInTheDocument();

    const headers = tableHeaders();

    expect(headers.slice(0, 4)).toEqual(['Название', 'Даты', 'Статус', 'Участники']);
    expect(headers.slice(4).every((header) => header === '' || header === 'Действия')).toBe(true);
    expect(headers.join(' ')).not.toMatch(/Материалы|Заметки/);
    expect(screen.queryByTestId(/^launch-card-/)).toBeNull();
  });

  it('sorts rows by decreasing ID with origin as secondary title text', async () => {
    serveLaunchesPage();

    renderLaunches(paths.launches(1, 'table'));

    await screen.findByRole('table');

    const rows = screen.getAllByTestId(/^launch-row-/);

    expect(rows.map((row) => row.getAttribute('data-testid'))).toEqual([
      'launch-row-12',
      'launch-row-11',
      'launch-row-10',
      'launch-row-9',
    ]);

    const launch10 = launchRow(10);
    expect(within(cellAt(launch10, 0)).getByText('Запуск 10')).toBeInTheDocument();
    expect(within(cellAt(launch10, 0)).getByRole('link', { name: /Запуск 10/ })).toHaveAttribute(
      'href',
      '/modules/1/launches/10',
    );
    expect(cellAt(launch10, 0)).toHaveTextContent('Исходный запуск');
    expect(cellAt(launch10, 1)).toHaveTextContent('01.02.2026 – 15.03.2026');
    expect(cellAt(launch10, 2)).toHaveTextContent('В процессе');
    expect(cellAt(launch10, 3)).toHaveTextContent('0');
    expect(within(cellAt(launch10, 4)).getByRole('button')).toHaveAccessibleName(/Запуск 10/);
  });

  it('renders unresolved origins, absent date parts and zero participants in cells', async () => {
    serveLaunchesPage();

    renderLaunches(paths.launches(1, 'table'));

    await screen.findByRole('table');

    const launch12 = launchRow(12);
    expect(cellAt(launch12, 0)).toHaveTextContent('Из «Запуск #999»');
    expect(cellAt(launch12, 1)).toHaveTextContent('01.09.2026 – —');
    expect(cellAt(launch12, 2)).toHaveTextContent('Черновик');
    expect(cellAt(launch12, 3)).toHaveTextContent('—');

    const launch11 = launchRow(11);
    expect(cellAt(launch11, 0)).toHaveTextContent('Из «Запуск 10»');
    expect(cellAt(launch11, 1)).toHaveTextContent('— – 10.05.2026');

    const launch9 = launchRow(9);
    expect(cellAt(launch9, 2)).toHaveTextContent('Завершён');
    expect(cellAt(launch9, 3)).toHaveTextContent('12');
  });

  it('provides a row-anchored actions button for every row', async () => {
    serveLaunchesPage();

    renderLaunches(paths.launches(1, 'table'));

    await screen.findByRole('table');

    for (const launchId of [12, 11, 10, 9]) {
      const button = within(launchRow(launchId)).getByRole('button');

      expect(button).toBe(launchActionsButton(launchId));
      expect(button).toHaveAttribute('aria-expanded', 'false');
    }
  });
});
