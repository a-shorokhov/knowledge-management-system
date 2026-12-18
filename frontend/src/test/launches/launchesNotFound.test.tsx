import { screen } from '@testing-library/react';
import { http, HttpResponse, type HttpResponseResolver } from 'msw';
import { describe, expect, it } from 'vitest';

import { paths } from '../../routes/routes';
import { server } from '../server';
import {
  API,
  MODULE_ID,
  createRequestLog,
  fixtureLaunches,
  fixtureModule,
  renderLaunches,
  serveLaunchesPage,
  toLaunchMap,
} from './launchFixtures';

const notFound: HttpResponseResolver = () =>
  HttpResponse.json(
    {
      error: {
        ErrorCode: 'MODULE_NOT_FOUND',
        ErrorMessage: 'Модуль не найден',
        ErrorField: null,
        ErrorContext: null,
      },
    },
    { status: 404 },
  );

function expectNeutralMissingState(): void {
  expect(screen.getByText('Не найдено')).toBeInTheDocument();

  const returnLinks = screen
    .getAllByRole('link')
    .filter((link) => link.getAttribute('href') === paths.modules());

  expect(returnLinks.length).toBeGreaterThan(0);
  expect(screen.queryByRole('button', { name: 'Создать запуск' })).toBeNull();
  expect(screen.queryByText(/нет доступа|не принадлежит|чужим аккаунтом|forbidden/i)).toBeNull();
}

describe('launch screens for missing or foreign modules', () => {
  it('shows a neutral not-found state when the module read returns 404', async () => {
    serveLaunchesPage();
    server.use(http.get(`${API}/modules/:moduleId`, notFound));

    renderLaunches();

    await screen.findByText('Не найдено');
    expectNeutralMissingState();
    expect(screen.queryByTestId(/^launch-card-/)).toBeNull();
  });

  it('shows the same neutral state when the launch collection returns 404', async () => {
    server.use(
      http.get(`${API}/modules/:moduleId`, () => HttpResponse.json(fixtureModule)),
      http.get(`${API}/modules/:moduleId/launches`, notFound),
    );

    renderLaunches();

    await screen.findByText('Не найдено');
    expectNeutralMissingState();
  });

  it('renders a foreign module without leaking its ownership or launch data', async () => {
    server.use(
      http.get(`${API}/modules/:moduleId`, notFound),
      http.get(`${API}/modules/:moduleId/launches`, () => HttpResponse.json(toLaunchMap(fixtureLaunches))),
    );

    renderLaunches();

    await screen.findByText('Не найдено');
    expectNeutralMissingState();

    for (const launch of fixtureLaunches) {
      expect(screen.queryByText(launch.title)).toBeNull();
    }
  });

  it('issues no API request for route IDs that are not positive safe integers', async () => {
    const log = createRequestLog();
    const record: HttpResponseResolver = async ({ request }) => {
      await log.record(request);

      return HttpResponse.json({ detail: 'not found' }, { status: 404 });
    };

    server.use(
      http.get(`${API}/modules`, record),
      http.get(`${API}/modules/:moduleId`, record),
      http.get(`${API}/modules/:moduleId/launches`, record),
      http.get(`${API}/launches/:launchId`, record),
      http.get(`${API}/launches/:launchId/materials`, record),
      http.get(`${API}/launches/:launchId/notes`, record),
    );

    for (const route of [
      '/modules/abc?view=cards',
      '/modules/0?view=cards',
      '/modules/-3?view=cards',
      '/modules/1.5?view=cards',
      '/modules/99999999999999999999?view=cards',
    ]) {
      const view = renderLaunches(route);

      await screen.findByText('Не найдено');
      expectNeutralMissingState();
      view.unmount();
    }

    expect(log.requests).toEqual([]);
  });

  it('still renders the module screen for a valid positive ID', async () => {
    serveLaunchesPage();

    renderLaunches(paths.launches(MODULE_ID, 'cards'));

    expect(await screen.findByRole('heading', { level: 1, name: 'UX/UI' })).toBeInTheDocument();
    expect(screen.queryByText('Не найдено')).toBeNull();
  });
});
