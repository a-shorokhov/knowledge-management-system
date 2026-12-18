import { screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';

import { paths } from '../../routes/routes';
import { server } from '../server';
import {
  API,
  MODULE_ID,
  createRequestLog,
  fixtureLaunches,
  fixtureModule,
  launchActionsButton,
  openLaunchDialog,
  renderLaunches,
  toLaunchMap,
  toModuleMap,
} from './launchFixtures';

const DELETED_LAUNCH_ID = 12;

const remainingLaunches = fixtureLaunches.filter((launch) => launch.id !== DELETED_LAUNCH_ID);

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((resolvePromise) => {
    resolve = resolvePromise;
  });

  return { promise, resolve };
}

describe('launch integration across pages', () => {
  it('shows the module action with its visible label and keeps per-launch triggers contextual', async () => {
    const user = userEvent.setup();

    server.use(
      http.get(`${API}/modules/:moduleId`, () => HttpResponse.json(fixtureModule)),
      http.get(`${API}/modules/:moduleId/launches`, () => HttpResponse.json(toLaunchMap(fixtureLaunches))),
      http.get(`${API}/launches/:launchId/materials`, () => HttpResponse.json({})),
      http.get(`${API}/launches/:launchId/notes`, () => HttpResponse.json({})),
    );

    renderLaunches(paths.launches(MODULE_ID, 'table'));

    const moduleTrigger = await screen.findByTestId('module-launch-actions');

    expect(within(moduleTrigger).getByText('Действия')).toBeVisible();
    expect(moduleTrigger).toHaveAccessibleName('Действия');

    for (const launch of fixtureLaunches) {
      const trigger = launchActionsButton(launch.id);

      expect(trigger).toHaveAccessibleName(`Меню ${launch.title}`);
      expect(within(trigger).queryByText('Действия')).toBeNull();
    }

    // The labelled module trigger still opens the module menu.
    await user.click(moduleTrigger);

    expect(await screen.findByRole('menu', { name: 'Действия' })).toBeInTheDocument();
  });

  it('keeps the module count and launch collection consistent when a delete resolves after leaving', async () => {
    const user = userEvent.setup();
    const log = createRequestLog();
    const deleted = deferred();
    let committed = false;

    server.use(
      http.get(`${API}/modules`, async ({ request }) => {
        await log.record(request);

        return HttpResponse.json(toModuleMap([fixtureModule]));
      }),
      http.get(`${API}/modules/:moduleId`, async ({ request }) => {
        await log.record(request);

        return HttpResponse.json(fixtureModule);
      }),
      http.get(`${API}/modules/:moduleId/launches`, async ({ request }) => {
        await log.record(request);

        return HttpResponse.json(toLaunchMap(committed ? remainingLaunches : fixtureLaunches));
      }),
      http.get(`${API}/launches/:launchId/materials`, () => HttpResponse.json({})),
      http.get(`${API}/launches/:launchId/notes`, () => HttpResponse.json({})),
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
        await deleted.promise;
        committed = true;

        return HttpResponse.json({ success: true, message: 'Запуск удалён' });
      }),
    );

    try {
      renderLaunches(paths.launches(MODULE_ID, 'table'));

      expect(await screen.findByTestId(`launch-row-${DELETED_LAUNCH_ID}`)).toBeInTheDocument();

      const dialog = await openLaunchDialog(user, DELETED_LAUNCH_ID, 'delete');

      await user.click(within(dialog).getByRole('button', { name: /^Удалить/ }));
      await waitFor(() => expect(log.count('DELETE', `/launches/${DELETED_LAUNCH_ID}`)).toBe(1));

      // Leave the launch screen while its DELETE is still outstanding.
      await user.click(screen.getByRole('link', { name: /Все модули/ }));
      const moduleCard = await screen.findByTestId(`module-card-${MODULE_ID}`);

      deleted.resolve();

      // Revisit: the committed deletion is no longer part of the collection.
      await user.click(within(moduleCard).getByRole('link', { name: fixtureModule.title }));
      await user.click(await screen.findByRole('link', { name: 'Таблица' }));

      expect(await screen.findByTestId('launch-row-11')).toBeInTheDocument();
      await waitFor(() => expect(screen.queryByTestId(`launch-row-${DELETED_LAUNCH_ID}`)).toBeNull());
      expect(screen.getAllByTestId(/^launch-row-/)).toHaveLength(remainingLaunches.length);

      // The module count agrees with the committed deletion on a fresh mount.
      await user.click(screen.getByRole('link', { name: /Все модули/ }));

      const refreshedCard = await screen.findByTestId(`module-card-${MODULE_ID}`);

      await waitFor(() =>
        expect(within(refreshedCard).getByText(`Запуски: ${remainingLaunches.length}`)).toBeInTheDocument(),
      );
      expect(log.count('DELETE', `/launches/${DELETED_LAUNCH_ID}`)).toBe(1);
      expect(log.requests.some((entry) => entry.path.startsWith('/stored-files'))).toBe(false);
    } finally {
      deleted.resolve();
    }
  });
});
