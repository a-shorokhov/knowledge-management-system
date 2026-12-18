import { screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';

import { server } from '../server';
import { API, fixtureLaunches, fixtureModule, renderLaunches, toLaunchMap } from './launchFixtures';

describe('launch read states', () => {
  it('shows a labelled loading state instead of an empty collection while the list is pending', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });

    server.use(
      http.get(`${API}/modules/:moduleId`, () => HttpResponse.json(fixtureModule)),
      http.get(`${API}/modules/:moduleId/launches`, async () => {
        await gate;

        return HttpResponse.json(toLaunchMap(fixtureLaunches));
      }),
      http.get(`${API}/launches/:launchId/materials`, () => HttpResponse.json({})),
      http.get(`${API}/launches/:launchId/notes`, () => HttpResponse.json({})),
    );

    renderLaunches();

    expect(await screen.findByText(/загрузк/i)).toBeInTheDocument();
    expect(screen.queryByTestId(/^launch-card-/)).toBeNull();

    release();

    expect(await screen.findAllByTestId(/^launch-card-/)).toHaveLength(4);
  });

  it('reports a failed launch read inline and retries it on demand', async () => {
    const user = userEvent.setup();
    let listCalls = 0;

    server.use(
      http.get(`${API}/modules/:moduleId`, () => HttpResponse.json(fixtureModule)),
      http.get(`${API}/modules/:moduleId/launches`, () => {
        listCalls += 1;

        return listCalls === 1
          ? HttpResponse.json({ detail: 'boom' }, { status: 500 })
          : HttpResponse.json(toLaunchMap(fixtureLaunches));
      }),
      http.get(`${API}/launches/:launchId/materials`, () => HttpResponse.json({})),
      http.get(`${API}/launches/:launchId/notes`, () => HttpResponse.json({})),
    );

    renderLaunches();

    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.queryByTestId(/^launch-card-/)).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Повторить' }));

    expect(await screen.findAllByTestId(/^launch-card-/)).toHaveLength(4);
    expect(listCalls).toBe(2);
  });
});
