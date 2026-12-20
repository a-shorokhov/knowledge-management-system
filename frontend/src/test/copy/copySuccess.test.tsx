import { screen, waitFor, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { userEvent } from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';

import { paths } from '../../routes/routes';
import { server } from '../server';
import {
  API,
  COPY_LAUNCH_ID,
  DRAFT_TITLE,
  MODULE_ID,
  fieldsRoute,
  goToMaterialsStep,
  nonCopyMutations,
  renderCopy,
  serveCopyWizard,
  submitButton,
  toLaunchMap,
} from './copyFixtures';
import { currentLocation } from './locationProbe';

const launchTableRoute = paths.launches(MODULE_ID, 'table');

async function openCopyFromTable(
  user: UserEvent,
  controller: ReturnType<typeof serveCopyWizard>,
): Promise<void> {
  renderCopy(launchTableRoute, controller);
  await screen.findByTestId('launch-row-10');
  await user.click(screen.getByTestId('launch-actions-10'));
  const menu = await screen.findByRole('menu');

  await user.click(within(menu).getByRole('menuitem', { name: 'Скопировать запуск' }));
  await waitFor(() => expect(currentLocation()).toBe(fieldsRoute));
}

describe('copy launch — verified success', () => {
  it('announces the created copy once, returns to the origin table and refreshes read-only', async () => {
    const user = userEvent.setup();
    const controller = serveCopyWizard();

    await openCopyFromTable(user, controller);
    await goToMaterialsStep(user);

    const listReadsBefore = controller.log.count('GET', `/modules/${MODULE_ID}/launches`);

    await user.click(submitButton());

    const toast = await screen.findByText(new RegExp(`«${DRAFT_TITLE}» успешно создан`));

    expect(toast).toBeInTheDocument();
    expect(screen.getAllByText(/успешно создан/i)).toHaveLength(1);
    await waitFor(() => expect(currentLocation()).toBe(launchTableRoute));

    expect(controller.copyPosts()).toBe(1);
    expect(controller.materialDeletes()).toHaveLength(0);
    expect(nonCopyMutations(controller)).toEqual([]);
    expect(controller.destinationReads()).toBeGreaterThanOrEqual(1);
    expect(controller.log.count('GET', `/modules/${MODULE_ID}/launches`)).toBeGreaterThan(
      listReadsBefore,
    );

    const destinationReadIndex = controller.log.requests.findIndex(
      (entry) => entry.method === 'GET' && entry.path === `/launches/${COPY_LAUNCH_ID}/materials`,
    );
    const lastListReadIndex = controller.log.requests.reduce(
      (last, entry, index) =>
        entry.method === 'GET' && entry.path === `/modules/${MODULE_ID}/launches` ? index : last,
      -1,
    );

    expect(destinationReadIndex).toBeGreaterThan(-1);
    expect(lastListReadIndex).toBeGreaterThan(destinationReadIndex);
    expect(controller.state.destinationMaterials.map((material) => material.id).sort((left, right) => left - right)).toEqual([
      2101, 2102, 2103,
    ]);
  });

  it('does not replay the toast or submit again after a reload of the table', async () => {
    const user = userEvent.setup();
    const controller = serveCopyWizard();

    const first = renderCopy(fieldsRoute, controller);
    await goToMaterialsStep(user);
    await user.click(submitButton());

    await screen.findByText(new RegExp(`«${DRAFT_TITLE}» успешно создан`));
    await waitFor(() => expect(currentLocation()).toBe(paths.launches(MODULE_ID, 'cards')));

    first.unmount();

    renderCopy(paths.launches(MODULE_ID, 'cards'), controller);

    await screen.findByTestId(`launch-card-${COPY_LAUNCH_ID}`);
    expect(screen.queryByText(/успешно создан/i)).toBeNull();
    expect(controller.copyPosts()).toBe(1);
    expect(controller.materialDeletes()).toHaveLength(0);
    expect(nonCopyMutations(controller)).toEqual([]);
  });

  it('offers a refresh-only retry when only the post-copy launch refresh fails', async () => {
    const user = userEvent.setup();
    const controller = serveCopyWizard();
    let listReads = 0;
    let failPostCopyRefresh = true;

    server.use(
      http.get(`${API}/modules/${MODULE_ID}/launches`, async ({ request }) => {
        await controller.log.record(request);
        listReads += 1;

        if (controller.state.created && failPostCopyRefresh) {
          return HttpResponse.json({ detail: 'launch list unavailable' }, { status: 503 });
        }

        const visible = controller.state.created
          ? [...controller.state.launches, controller.state.createdLaunch]
          : controller.state.launches;

        return HttpResponse.json(toLaunchMap(visible));
      }),
    );

    await openCopyFromTable(user, controller);
    await goToMaterialsStep(user);
    await user.click(submitButton());

    const retry = await screen.findByRole('button', { name: /Повторить/i });

    expect(retry).toBeInTheDocument();
    await waitFor(() => expect(controller.copyPosts()).toBe(1));
    const readsBeforeRetry = listReads;

    expect(readsBeforeRetry).toBeGreaterThanOrEqual(2);
    expect(screen.queryByText(/успешно создан/i)).not.toBeNull();

    failPostCopyRefresh = false;
    await user.click(retry);

    await waitFor(() => expect(listReads).toBeGreaterThan(readsBeforeRetry));
    expect(await screen.findByTestId(`launch-row-${COPY_LAUNCH_ID}`)).toBeInTheDocument();
    expect(controller.copyPosts()).toBe(1);
    expect(controller.materialDeletes()).toHaveLength(0);
    expect(nonCopyMutations(controller)).toEqual([]);
  });
});
