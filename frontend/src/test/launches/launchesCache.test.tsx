import { screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';

import { useCopyLaunchMutation } from '../../redux/api';
import { AppRoutes } from '../../routes';
import { renderWithProviders } from '../renderWithProviders';
import { server } from '../server';
import { LocationProbe } from './locationProbe';
import {
  API,
  authenticatedState,
  fixtureLaunches,
  fixtureModule,
  launchCard,
  makeLaunch,
  toLaunchMap,
} from './launchFixtures';

const copyOf10 = makeLaunch(1, 13, {
  title: 'Копия Запуска 10',
  copied_from_launch_id: 10,
  semester: 'spring-2026',
  year: 2026,
});

/** Drives the real generated copy hook so the cache tags of the same API are exercised. */
function CopyProbe() {
  const [copyLaunch] = useCopyLaunchMutation();

  return (
    <button
      type="button"
      onClick={() => {
        void copyLaunch({
          launchId: 10,
          launchCopyRequest: {
            title: 'Копия Запуска 10',
            semester: 'spring-2026',
            year: 2026,
            material_ids: [1001, 1002],
          },
        });
      }}
    >
      Скопировать запуск 10
    </button>
  );
}

function renderWithCopyProbe() {
  return renderWithProviders(
    <>
      <LocationProbe />
      <CopyProbe />
      <AppRoutes />
    </>,
    { route: '/modules/1?view=cards', preloadedState: authenticatedState() },
  );
}

describe('launch cache invalidation', () => {
  it('refreshes the launch list after a copy mutation carrying explicit material_ids', async () => {
    const user = userEvent.setup();
    let listCalls = 0;
    const copyBodies: Record<string, unknown>[] = [];

    server.use(
      http.get(`${API}/modules/:moduleId`, () => HttpResponse.json(fixtureModule)),
      http.get(`${API}/modules/:moduleId/launches`, () => {
        listCalls += 1;

        return HttpResponse.json(toLaunchMap(listCalls === 1 ? fixtureLaunches : [copyOf10, ...fixtureLaunches]));
      }),
      http.get(`${API}/launches/:launchId/materials`, () => HttpResponse.json({})),
      http.get(`${API}/launches/:launchId/notes`, () => HttpResponse.json({})),
      http.post(`${API}/launches/:launchId/copy`, async ({ request }) => {
        copyBodies.push(JSON.parse(await request.text()) as Record<string, unknown>);

        return HttpResponse.json(copyOf10, { status: 201 });
      }),
    );

    renderWithCopyProbe();

    expect(await screen.findAllByTestId(/^launch-card-/)).toHaveLength(4);
    expect(listCalls).toBe(1);

    await user.click(screen.getByRole('button', { name: 'Скопировать запуск 10' }));

    expect(await screen.findByTestId('launch-card-13')).toBeInTheDocument();
    await waitFor(() => expect(listCalls).toBe(2));
    expect(launchCard(13)).toHaveTextContent('Из «Запуск 10»');
    expect(copyBodies).toHaveLength(1);
    expect(copyBodies[0]).toMatchObject({
      title: 'Копия Запуска 10',
      semester: 'spring-2026',
      year: 2026,
      material_ids: [1001, 1002],
    });
  });

  it('keeps the last confirmed launches and offers a retry when the refresh fails', async () => {
    const user = userEvent.setup();
    let listCalls = 0;

    server.use(
      http.get(`${API}/modules/:moduleId`, () => HttpResponse.json(fixtureModule)),
      http.get(`${API}/modules/:moduleId/launches`, () => {
        listCalls += 1;

        return listCalls === 1
          ? HttpResponse.json(toLaunchMap(fixtureLaunches))
          : HttpResponse.json({ detail: 'boom' }, { status: 500 });
      }),
      http.get(`${API}/launches/:launchId/materials`, () => HttpResponse.json({})),
      http.get(`${API}/launches/:launchId/notes`, () => HttpResponse.json({})),
      http.post(`${API}/launches/:launchId/copy`, () => HttpResponse.json(copyOf10, { status: 201 })),
    );

    renderWithCopyProbe();

    expect(await screen.findAllByTestId(/^launch-card-/)).toHaveLength(4);

    await user.click(screen.getByRole('button', { name: 'Скопировать запуск 10' }));

    await waitFor(() => expect(listCalls).toBe(2));
    expect(await screen.findByRole('button', { name: 'Повторить' })).toBeInTheDocument();
    expect(launchCard(10)).toHaveTextContent('Запуск 10');
  });
});
