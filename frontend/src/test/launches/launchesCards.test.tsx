import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { paths } from '../../routes/routes';
import {
  fixtureLaunches,
  launchActionsButton,
  launchCard,
  renderLaunches,
  serveLaunchesPage,
} from './launchFixtures';

describe('launch cards view', () => {
  it('renders the module header, back link, view switch and create action', async () => {
    serveLaunchesPage();

    renderLaunches();

    expect(await screen.findByRole('heading', { level: 1, name: 'UX/UI' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Все модули' })).toHaveAttribute('href', paths.modules());
    expect(screen.getByText('Проектирование интерфейсов')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Действия' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Создать запуск' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: /Запуски/ })).toBeInTheDocument();

    const tableLink = screen.getByRole('link', { name: 'Таблица' });
    const cardsLink = screen.getByRole('link', { name: 'Карточки' });

    expect(tableLink).toHaveAttribute('href', `${paths.module(1)}?view=table`);
    expect(cardsLink).toHaveAttribute('href', `${paths.module(1)}?view=cards`);
    expect(cardsLink.getAttribute('aria-current')).toBeTruthy();
    expect(tableLink.getAttribute('aria-current')).toBeFalsy();
  });

  it('orders cards by decreasing ID and shows status, dates, participants and counts', async () => {
    serveLaunchesPage();

    renderLaunches();

    const cards = await screen.findAllByTestId(/^launch-card-/);

    expect(cards.map((card) => card.getAttribute('data-testid'))).toEqual([
      'launch-card-12',
      'launch-card-11',
      'launch-card-10',
      'launch-card-9',
    ]);

    const launch10 = launchCard(10);
    expect(launch10).toHaveTextContent('Запуск 10');
    expect(launch10).toHaveTextContent('01.02.2026 – 15.03.2026');
    expect(launch10).toHaveTextContent('Участники: 0');
    expect(launch10).toHaveTextContent('В процессе');
    expect(launch10).toHaveTextContent('Добавили проектную работу');
    expect(launch10).toHaveTextContent('Исходный запуск');
    expect(within(launch10).getByRole('link', { name: /Запуск 10/ })).toHaveAttribute(
      'href',
      '/modules/1/launches/10',
    );

    const launch9 = launchCard(9);
    expect(launch9).toHaveTextContent('Завершён');
    expect(launch9).toHaveTextContent('Участники: 12');
    expect(launch9).toHaveTextContent('Из «Запуск 10»');

    await waitFor(() => expect(launchCard(10)).toHaveTextContent('Материалы: 3'));
    expect(launchCard(10)).toHaveTextContent('Заметки: 2');
    await waitFor(() => expect(launchCard(9)).toHaveTextContent('Материалы: 0'));
    expect(launchCard(9)).toHaveTextContent('Заметки: 0');
  });

  it('renders unknown origins, one-sided date ranges and missing participants as spec values', async () => {
    serveLaunchesPage();

    renderLaunches();

    const launch12 = await screen.findByTestId('launch-card-12');
    expect(launch12).toHaveTextContent('Черновик');
    expect(launch12).toHaveTextContent('Из «Запуск #999»');
    expect(launch12).toHaveTextContent('01.09.2026 – —');
    expect(launch12).toHaveTextContent('Участники: —');

    const launch11 = launchCard(11);
    expect(launch11).toHaveTextContent('Из «Запуск 10»');
    expect(launch11).toHaveTextContent('— – 10.05.2026');
    expect(launch11).toHaveTextContent('Участники: 3');
    expect(launch11).not.toHaveTextContent('Добавили проектную работу');
  });

  it('gives every card its own contextually named actions button', async () => {
    serveLaunchesPage();

    renderLaunches();

    await screen.findAllByTestId(/^launch-card-/);

    for (const launch of fixtureLaunches) {
      const button = launchActionsButton(launch.id);

      expect(button).toBeInTheDocument();
      expect(button.getAttribute('aria-label')).toContain(launch.title);
      expect(button).toHaveAttribute('aria-expanded', 'false');
    }
  });
});
