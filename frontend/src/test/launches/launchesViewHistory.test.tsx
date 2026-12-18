import { screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { useNavigate } from 'react-router-dom';

import { AppRoutes } from '../../routes';
import { paths } from '../../routes/routes';
import { renderWithProviders } from '../renderWithProviders';
import {
  MODULE_ID,
  authenticatedState,
  createRequestLog,
  currentLocation,
  renderLaunches,
  serveLaunchesPage,
} from './launchFixtures';
import { LocationProbe } from './locationProbe';

/** Memory-router history controls: navigate(-1)/navigate(1) are Back/Forward. */
function HistoryControls() {
  const navigate = useNavigate();

  return (
    <div>
      <button type="button" onClick={() => void navigate(-1)}>
        Назад
      </button>
      <button type="button" onClick={() => void navigate(1)}>
        Вперёд
      </button>
    </div>
  );
}

function renderRouted(route: string) {
  return renderWithProviders(
    <>
      <LocationProbe />
      <HistoryControls />
      <AppRoutes />
    </>,
    { route, preloadedState: authenticatedState() },
  );
}

describe('launch view URL and history', () => {
  it('loads a deep-linked table view with a single read of the shared launch list', async () => {
    const log = createRequestLog();

    serveLaunchesPage({ log });
    renderLaunches(paths.launches(MODULE_ID, 'table'));

    expect(await screen.findByRole('table')).toBeInTheDocument();
    expect(log.count('GET', `/modules/${MODULE_ID}/launches`)).toBe(1);
    expect(log.count('GET', `/modules/${MODULE_ID}`)).toBe(1);
  });

  it('switches view through links without refetching the collection', async () => {
    const user = userEvent.setup();
    const log = createRequestLog();

    serveLaunchesPage({ log });
    renderLaunches(paths.launches(MODULE_ID, 'cards'));

    expect(await screen.findAllByTestId(/^launch-card-/)).toHaveLength(4);
    expect(log.count('GET', `/modules/${MODULE_ID}/launches`)).toBe(1);

    await user.click(screen.getByRole('link', { name: 'Таблица' }));

    expect(await screen.findByRole('table')).toBeInTheDocument();
    expect(screen.queryByTestId(/^launch-card-/)).toBeNull();
    expect(currentLocation()).toBe(`/modules/${MODULE_ID}?view=table`);
    expect(log.count('GET', `/modules/${MODULE_ID}/launches`)).toBe(1);
    expect(log.count('GET', `/modules/${MODULE_ID}`)).toBe(1);

    await user.click(screen.getByRole('link', { name: 'Карточки' }));

    expect(await screen.findAllByTestId(/^launch-card-/)).toHaveLength(4);
    expect(currentLocation()).toBe(`/modules/${MODULE_ID}?view=cards`);
    expect(log.count('GET', `/modules/${MODULE_ID}/launches`)).toBe(1);
  });

  it('responds to Back and Forward without refetching launches', async () => {
    const user = userEvent.setup();
    const log = createRequestLog();

    serveLaunchesPage({ log });
    renderRouted(paths.launches(MODULE_ID, 'cards'));

    expect(await screen.findAllByTestId(/^launch-card-/)).toHaveLength(4);

    await user.click(screen.getByRole('link', { name: 'Таблица' }));
    expect(await screen.findByRole('table')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Назад' }));

    expect(await screen.findAllByTestId(/^launch-card-/)).toHaveLength(4);
    expect(screen.queryByRole('table')).toBeNull();
    expect(currentLocation()).toBe(`/modules/${MODULE_ID}?view=cards`);

    await user.click(screen.getByRole('button', { name: 'Вперёд' }));

    expect(await screen.findByRole('table')).toBeInTheDocument();
    expect(currentLocation()).toBe(`/modules/${MODULE_ID}?view=table`);
    expect(log.count('GET', `/modules/${MODULE_ID}/launches`)).toBe(1);
    expect(log.count('GET', `/modules/${MODULE_ID}`)).toBe(1);
  });

  it('restores the view encoded in the URL after a reload', async () => {
    const log = createRequestLog();

    serveLaunchesPage({ log });
    const first = renderLaunches(paths.launches(MODULE_ID, 'table'));

    expect(await screen.findByRole('table')).toBeInTheDocument();
    first.unmount();

    renderLaunches(paths.launches(MODULE_ID, 'table'));

    expect(await screen.findByRole('table')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Таблица' }).getAttribute('aria-current')).toBeTruthy();
    expect(log.count('GET', `/modules/${MODULE_ID}/launches`)).toBe(2);
  });

  it('falls back to the cards view for an unknown view parameter', async () => {
    const log = createRequestLog();

    serveLaunchesPage({ log });
    renderLaunches(`/modules/${MODULE_ID}?view=unknown`);

    expect(await screen.findAllByTestId(/^launch-card-/)).toHaveLength(4);
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.getByRole('link', { name: 'Карточки' }).getAttribute('aria-current')).toBeTruthy();
    expect(log.count('GET', `/modules/${MODULE_ID}/launches`)).toBe(1);
  });
});
