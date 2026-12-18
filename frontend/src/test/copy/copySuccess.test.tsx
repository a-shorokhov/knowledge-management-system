import { screen, waitFor } from '@testing-library/react';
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
  renderCopy,
  serveCopyWizard,
  submitButton,
  toLaunchMap,
} from './copyFixtures';
import { currentLocation } from './locationProbe';

const launchTableRoute = paths.launches(MODULE_ID, 'table');

describe('copy launch — verified success', () => {
  it('announces the created copy once and returns to the launch table', async () => {
    const user = userEvent.setup();
    const controller = serveCopyWizard();

    renderCopy(fieldsRoute, controller);
    await goToMaterialsStep(user);

    const listReadsBefore = controller.log.count('GET', `/modules/${MODULE_ID}/launches`);

    await user.click(submitButton());

    const toast = await screen.findByText(new RegExp(`«${DRAFT_TITLE}» успешно создан`));

    expect(toast).toBeInTheDocument();
    expect(screen.getAllByText(/успешно создан/i)).toHaveLength(1);
    await waitFor(() => expect(currentLocation()).toBe(launchTableRoute));

    expect(controller.copyPosts()).toBe(1);
    expect(controller.materialDeletes()).toHaveLength(0);
    expect(controller.log.count('GET', `/modules/${MODULE_ID}/launches`)).toBeGreaterThan(listReadsBefore);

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
  });

  it('does not replay the toast or submit again after a reload of the table', async () => {
    const user = userEvent.setup();
    const controller = serveCopyWizard();

    const first = renderCopy(fieldsRoute, controller);
    await goToMaterialsStep(user);
    await user.click(submitButton());

    await screen.findByText(new RegExp(`«${DRAFT_TITLE}» успешно создан`));
    await waitFor(() => expect(currentLocation()).toBe(launchTableRoute));

    first.unmount();

    renderCopy(launchTableRoute, controller);

    await waitFor(() => expect(currentLocation()).toBe(launchTableRoute));

    expect(screen.queryByText(/успешно создан/i)).toBeNull();
    expect(controller.copyPosts()).toBe(1);
    expect(controller.materialDeletes()).toHaveLength(0);
  });

  it('offers a list retry when only the post-copy launch refresh fails', async () => {
    const user = userEvent.setup();
    const controller = serveCopyWizard();
    let listReads = 0;

    server.use(
      http.get(`${API}/modules/${MODULE_ID}/launches`, async ({ request }) => {
        await controller.log.record(request);
        listReads += 1;

        if (listReads === 1) {
          return HttpResponse.json(toLaunchMap(controller.state.launches));
        }

        return HttpResponse.json({ detail: 'launch list unavailable' }, { status: 503 });
      }),
    );

    renderCopy(fieldsRoute, controller);
    await goToMaterialsStep(user);
    await user.click(submitButton());

    const retry = await screen.findByRole('button', { name: /Повторить/i });

    expect(retry).toBeInTheDocument();
    expect(controller.copyPosts()).toBe(1);

    const readsBeforeRetry = listReads;

    await user.click(retry);

    await waitFor(() => expect(listReads).toBeGreaterThan(readsBeforeRetry));
    expect(controller.copyPosts()).toBe(1);
    expect(controller.materialDeletes()).toHaveLength(0);
  });
});
