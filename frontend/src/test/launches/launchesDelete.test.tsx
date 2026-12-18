import { screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';

import { server } from '../server';
import {
  API,
  createRequestLog,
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
  log: ReturnType<typeof createRequestLog>;
}

interface DeleteServerOptions {
  response?: { status: number; body: unknown };
}

/** Module, launch collection and DELETE endpoint for the delete confirmation. */
function serveDeleteEndpoint(launchId: number, options: DeleteServerOptions = {}): DeleteServers {
  const response = options.response ?? { status: 200, body: { success: true, message: 'Запуск удалён' } };
  const deletes: string[] = [];
  const log = createRequestLog();
  let removed = false;
  let listCalls = 0;

  server.use(
    http.get(`${API}/modules/:moduleId`, async ({ request }) => {
      await log.record(request);

      return HttpResponse.json(fixtureModule);
    }),
    http.get(`${API}/modules/:moduleId/launches`, async ({ request }) => {
      await log.record(request);
      listCalls += 1;

      return HttpResponse.json(
        toLaunchMap(removed ? fixtureLaunches.filter((launch) => launch.id !== launchId) : fixtureLaunches),
      );
    }),
    http.get(`${API}/launches/:launchId`, async ({ params, request }) => {
      await log.record(request);

      return HttpResponse.json(fixtureLaunch(Number(params.launchId)));
    }),
    http.get(`${API}/launches/:launchId/materials`, async ({ request }) => {
      await log.record(request);

      return HttpResponse.json({});
    }),
    http.get(`${API}/launches/:launchId/notes`, async ({ request }) => {
      await log.record(request);

      return HttpResponse.json({});
    }),
    http.get(`${API}/launches/:launchId/sections`, async ({ request }) => {
      await log.record(request);

      return HttpResponse.json({});
    }),
    http.get(`${API}/launches/:launchId/design`, async ({ params, request }) => {
      await log.record(request);

      return HttpResponse.json({
        launch_id: Number(params.launchId),
        template_version: 1,
        data: {},
        created_at: null,
        updated_at: null,
      });
    }),
    http.get(`${API}/launches/:launchId/reflection`, async ({ params, request }) => {
      await log.record(request);

      return HttpResponse.json({
        launch_id: Number(params.launchId),
        what_went_well: null,
        recurring_problems: null,
        materials_to_update: null,
        decisions_to_keep: null,
        created_at: null,
        updated_at: null,
      });
    }),
    http.get(`${API}/stored-files`, async ({ request }) => {
      await log.record(request);

      return HttpResponse.json({ detail: 'launch deletion must not read stored files' }, { status: 503 });
    }),
    http.delete(`${API}/stored-files/:fileId`, async ({ request }) => {
      await log.record(request);

      return HttpResponse.json({ detail: 'launch deletion must not delete stored files' }, { status: 500 });
    }),
    http.delete(`${API}/launches/:launchId`, async ({ request }) => {
      await log.record(request);
      deletes.push(String(launchId));

      if (response.status === 200) {
        removed = true;
      }

      return HttpResponse.json(response.body as Record<string, unknown>, { status: response.status });
    }),
  );

  return { deletes, listCalls: () => listCalls, log };
}

function storedFileRequests(log: ReturnType<typeof createRequestLog>): string[] {
  return log.requests
    .filter((entry) => entry.path.startsWith('/stored-files'))
    .map((entry) => `${entry.method} ${entry.path}`);
}

describe('delete launch confirmation', () => {
  it('names the launch, explains the cascade of content and notes, and writes nothing on cancel', async () => {
    const user = userEvent.setup();
    const { deletes, log } = serveDeleteEndpoint(12);

    renderLaunches();

    const dialog = await openLaunchDialog(user, 12, 'delete');

    expect(dialog).toHaveAccessibleName(/Удалить/);
    expect(dialog).toHaveTextContent('Запуск 12');
    expect(dialog).toHaveTextContent(/материал/i);
    expect(dialog).toHaveTextContent(/заметк/i);
    expect(dialog).not.toHaveTextContent(/связанные файлы/i);

    await user.click(within(dialog).getByRole('button', { name: 'Отмена' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(deletes).toHaveLength(0);
    expect(launchCard(12)).toBeInTheDocument();
    expect(storedFileRequests(log)).toEqual([]);
  });

  it('deletes the launch, closes the dialog and refreshes the list', async () => {
    const user = userEvent.setup();
    const { deletes, listCalls, log } = serveDeleteEndpoint(12);

    renderLaunches();

    const dialog = await openLaunchDialog(user, 12, 'delete');
    await user.click(within(dialog).getByRole('button', { name: /^Удалить/ }));

    await waitFor(() => expect(screen.queryByTestId('launch-card-12')).toBeNull());
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    expect(deletes).toEqual(['12']);
    expect(listCalls()).toBe(2);
    expect(launchCard(10)).toBeInTheDocument();
    expect(storedFileRequests(log)).toEqual([]);
  });

  it('removes the launch without scheduling stored-file deletion or reporting cleanup', async () => {
    const user = userEvent.setup();
    const { deletes, listCalls, log } = serveDeleteEndpoint(12);

    renderLaunches();

    const dialog = await openLaunchDialog(user, 12, 'delete');
    await user.click(within(dialog).getByRole('button', { name: /^Удалить/ }));

    await waitFor(() => expect(screen.queryByTestId('launch-card-12')).toBeNull());
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    expect(deletes).toEqual(['12']);
    expect(listCalls()).toBe(2);
    expect(storedFileRequests(log)).toEqual([]);
    expect(screen.queryByText(/очистк.*файл|очистка файлов/i)).toBeNull();
    expect(
      log.requests
        .filter((entry) => entry.method !== 'GET')
        .map((entry) => `${entry.method} ${entry.path}`),
    ).toEqual(['DELETE /launches/12']);
  });

  it('keeps the launch visible and reports a genuine failed delete', async () => {
    const user = userEvent.setup();
    const { deletes, log } = serveDeleteEndpoint(10, {
      response: {
        status: 503,
        body: {
          error: {
            ErrorCode: 'CONTENT_DELETION_FAILED',
            ErrorMessage: 'Не удалось удалить ресурс',
            ErrorField: null,
            ErrorContext: null,
          },
        },
      },
    });

    renderLaunches();

    const dialog = await openLaunchDialog(user, 10, 'delete');
    await user.click(within(dialog).getByRole('button', { name: /^Удалить/ }));

    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(await screen.findByText('Не удалось удалить ресурс')).toBeInTheDocument();
    expect(launchCard(10)).toBeInTheDocument();
    expect(deletes).toEqual(['10']);
    expect(storedFileRequests(log)).toEqual([]);
  });
});
