import { screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';

import { paths } from '../../routes/routes';
import { server } from '../server';
import {
  API,
  MODULE_ID,
  SOURCE_LAUNCH_ID,
  currentLocation,
  fixtureLaunches,
  renderApp,
  serveModuleArea,
} from './a11yFixtures';

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((resolvePromise) => {
    resolve = resolvePromise;
  });

  return { promise, resolve };
}

/**
 * R11: the copy route renders its heading only after the source read resolves, so
 * focus has to follow the heading that appears instead of the route change alone.
 */
describe('async route focus', () => {
  it('moves focus to the copy heading that appears after the delayed source read', async () => {
    const user = userEvent.setup();
    serveModuleArea();

    const gate = deferred();
    const sourceLaunch = fixtureLaunches.find((launch) => launch.id === SOURCE_LAUNCH_ID);

    if (!sourceLaunch) {
      throw new Error('the module area fixture has no copy source launch');
    }

    server.use(
      http.get(`${API}/launches/${SOURCE_LAUNCH_ID}`, async () => {
        await gate.promise;

        return HttpResponse.json(sourceLaunch);
      }),
    );

    renderApp(paths.launches(MODULE_ID, 'table'));

    const trigger = await screen.findByRole('button', { name: 'Меню Запуск 10' });

    trigger.focus();
    await user.keyboard('{Enter}');

    const menu = await screen.findByRole('menu', { name: 'Меню Запуск 10' });
    const copyItem = within(menu).getByRole('menuitem', { name: 'Скопировать запуск' });

    copyItem.focus();
    await user.keyboard('{Enter}');

    await waitFor(() =>
      expect(currentLocation()).toBe(paths.copyFields(MODULE_ID, SOURCE_LAUNCH_ID)),
    );
    expect(screen.queryByRole('heading', { level: 1, name: 'Скопировать запуск' })).toBeNull();

    gate.resolve();

    const heading = await screen.findByRole('heading', { level: 1, name: 'Скопировать запуск' });

    await waitFor(() => expect(heading).toHaveFocus());
    expect(document.activeElement).not.toBe(document.body);
  });
});
