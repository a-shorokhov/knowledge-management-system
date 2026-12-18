import { screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';

import { server } from '../server';
import {
  API,
  fixtureLaunch,
  fixtureLaunches,
  fixtureModule,
  launchCard,
  openLaunchDialog,
  renderLaunches,
  toLaunchMap,
} from './launchFixtures';

interface DeleteServers {
  deletes: string[];
  listCalls: () => number;
}

interface DeleteServerOptions {
  response?: { status: number; body: unknown };
  /** The backend removes the parent even when it reports a post-commit cleanup failure. */
  committed?: boolean;
}

/** Module, launch collection and DELETE endpoint for the delete confirmation. */
function serveDeleteEndpoint(launchId: number, options: DeleteServerOptions = {}): DeleteServers {
  const response = options.response ?? { status: 200, body: { success: true, message: 'Запуск удалён' } };
  const committedOnResponse = options.committed ?? response.status === 200;
  const deletes: string[] = [];
  let removed = false;
  let listCalls = 0;

  server.use(
    http.get(`${API}/modules/:moduleId`, () => HttpResponse.json(fixtureModule)),
    http.get(`${API}/modules/:moduleId/launches`, () => {
      listCalls += 1;

      return HttpResponse.json(
        toLaunchMap(removed ? fixtureLaunches.filter((launch) => launch.id !== launchId) : fixtureLaunches),
      );
    }),
    http.get(`${API}/launches/:launchId`, ({ params }) =>
      HttpResponse.json(fixtureLaunch(Number(params.launchId))),
    ),
    http.get(`${API}/launches/:launchId/materials`, () => HttpResponse.json({})),
    http.get(`${API}/launches/:launchId/notes`, () => HttpResponse.json({})),
    http.delete(`${API}/launches/:launchId`, () => {
      deletes.push(String(launchId));
      removed = committedOnResponse;

      return HttpResponse.json(response.body as Record<string, unknown>, { status: response.status });
    }),
  );

  return { deletes, listCalls: () => listCalls };
}

describe('delete launch confirmation', () => {
  it('names the launch, explains the cascade and writes nothing on cancel', async () => {
    const user = userEvent.setup();
    const { deletes } = serveDeleteEndpoint(12);

    renderLaunches();

    const dialog = await openLaunchDialog(user, 12, 'delete');

    expect(dialog).toHaveAccessibleName(/Удалить/);
    expect(dialog).toHaveTextContent('Запуск 12');
    expect(dialog).toHaveTextContent(/материал/i);

    await user.click(within(dialog).getByRole('button', { name: 'Отмена' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(deletes).toHaveLength(0);
    expect(launchCard(12)).toBeInTheDocument();
  });

  it('deletes the launch, closes the dialog and refreshes the list', async () => {
    const user = userEvent.setup();
    const { deletes, listCalls } = serveDeleteEndpoint(12);

    renderLaunches();

    const dialog = await openLaunchDialog(user, 12, 'delete');
    await user.click(within(dialog).getByRole('button', { name: /^Удалить/ }));

    await waitFor(() => expect(screen.queryByTestId('launch-card-12')).toBeNull());
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    expect(deletes).toEqual(['12']);
    expect(listCalls()).toBe(2);
    expect(launchCard(10)).toBeInTheDocument();
  });

  it('retires the launch from the list when only file cleanup failed after the commit', async () => {
    const user = userEvent.setup();
    const { deletes, listCalls } = serveDeleteEndpoint(12, {
      committed: true,
      response: {
        status: 503,
        body: {
          error: {
            ErrorCode: 'FILE_CLEANUP_FAILED',
            ErrorMessage: 'Ресурс удалён, но очистка файлов не завершена',
            ErrorField: null,
            ErrorContext: { file_ids: [501, 502] },
          },
        },
      },
    });

    renderLaunches();

    const dialog = await openLaunchDialog(user, 12, 'delete');
    await user.click(within(dialog).getByRole('button', { name: /^Удалить/ }));

    await waitFor(() => expect(screen.queryByTestId('launch-card-12')).toBeNull());
    expect(await screen.findByText('Ресурс удалён, но очистка файлов не завершена')).toBeInTheDocument();
    expect(deletes).toEqual(['12']);
    expect(listCalls()).toBe(2);
  });

  it('keeps the launch visible and reports a failed delete', async () => {
    const user = userEvent.setup();
    const { deletes } = serveDeleteEndpoint(10, { response: { status: 500, body: { detail: 'boom' } } });

    renderLaunches();

    const dialog = await openLaunchDialog(user, 10, 'delete');
    await user.click(within(dialog).getByRole('button', { name: /^Удалить/ }));

    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(launchCard(10)).toBeInTheDocument();
    expect(deletes).toEqual(['10']);
  });
});
