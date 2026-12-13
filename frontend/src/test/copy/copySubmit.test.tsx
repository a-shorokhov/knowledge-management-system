import { screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { delay, http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';

import { server } from '../server';
import {
  API,
  COPY_LAUNCH_ID,
  DRAFT_TITLE,
  SOURCE_LAUNCH_ID,
  expectNoCopySuccess,
  fieldsRoute,
  findRecoveryRegion,
  goToMaterialsStep,
  materialsRoute,
  renderCopy,
  selectionCount,
  serveCopyWizard,
  submitButton,
} from './copyFixtures';
import { currentLocation } from './locationProbe';

describe('copy launch — submission', () => {
  it('dispatches exactly one copy_launch POST for a double click', async () => {
    const user = userEvent.setup();
    const controller = serveCopyWizard();

    server.use(
      http.post(`${API}/launches/:launchId/copy`, async ({ request }) => {
        await controller.log.record(request);
        await delay(120);

        return HttpResponse.json(controller.state.createdLaunch, { status: 201 });
      }),
    );

    renderCopy(fieldsRoute, controller);
    await goToMaterialsStep(user);

    await user.dblClick(submitButton());

    expect(submitButton()).toBeDisabled();
    await waitFor(() => expect(controller.copyPosts()).toBe(1));
  });

  it('sends the canonical create body without selection, provenance or module fields', async () => {
    const user = userEvent.setup();
    const controller = serveCopyWizard();

    renderCopy(fieldsRoute, controller);
    const draft = await goToMaterialsStep(user);
    await user.click(submitButton());

    await waitFor(() => expect(controller.copyPosts()).toBe(1));

    const bodies = controller.log.bodies('POST', `/launches/${SOURCE_LAUNCH_ID}/copy`);

    expect(bodies).toHaveLength(1);
    expect(bodies[0]).toMatchObject({
      title: DRAFT_TITLE,
      semester: draft.semester,
      year: Number(draft.year),
      status: 'draft',
    });

    for (const forbidden of [
      'id',
      'module_id',
      'owner_id',
      'copied_from_launch_id',
      'source_launch_id',
      'selected_material_ids',
      'material_ids',
      'created_at',
      'updated_at',
    ]) {
      expect(bodies[0]).not.toHaveProperty(forbidden);
    }

    expect(controller.log.paths('POST')).toEqual([`/launches/${SOURCE_LAUNCH_ID}/copy`]);
    expect(controller.copyPosts()).toBe(1);
  });

  it('treats repeated Enter on the submit control as one submission', async () => {
    const user = userEvent.setup();
    const controller = serveCopyWizard();

    renderCopy(fieldsRoute, controller);
    await goToMaterialsStep(user);

    submitButton().focus();
    await user.keyboard('{Enter}{Enter}');

    await waitFor(() => expect(controller.copyPosts()).toBe(1));
    expect(controller.log.bodies('POST', `/launches/${SOURCE_LAUNCH_ID}/copy`)).toHaveLength(1);
  });

  it('reads the module launch list before dispatching the copy POST', async () => {
    const user = userEvent.setup();
    const controller = serveCopyWizard();

    renderCopy(fieldsRoute, controller);
    await goToMaterialsStep(user);
    await user.click(submitButton());

    await waitFor(() => expect(controller.copyPosts()).toBe(1));

    const requests = controller.log.requests;
    const postIndex = requests.findIndex(
      (entry) => entry.method === 'POST' && entry.path === `/launches/${SOURCE_LAUNCH_ID}/copy`,
    );
    const listIndexes = requests
      .map((entry, index) => (entry.method === 'GET' && entry.path === '/modules/1/launches' ? index : -1))
      .filter((index) => index >= 0);

    expect(postIndex).toBeGreaterThan(-1);
    expect(listIndexes.some((index) => index < postIndex)).toBe(true);
  });

  it('returns to step 07 without a POST when the draft has no valid fields', async () => {
    const user = userEvent.setup();
    const controller = serveCopyWizard();

    renderCopy(materialsRoute, controller);

    await screen.findByRole('heading', { name: 'Перенос материалов' });
    await user.click(submitButton());

    await waitFor(() => expect(currentLocation()).toBe(fieldsRoute));
    expect(controller.copyPosts()).toBe(0);
  });

  it('rejects a 201 whose id is not a new positive launch id', async () => {
    const user = userEvent.setup();
    const controller = serveCopyWizard();

    server.use(
      http.post(`${API}/launches/:launchId/copy`, async ({ request }) => {
        await controller.log.record(request);

        return HttpResponse.json({ ...controller.state.createdLaunch, id: 0 }, { status: 201 });
      }),
    );

    renderCopy(fieldsRoute, controller);
    await goToMaterialsStep(user);
    await user.click(submitButton());

    await findRecoveryRegion();

    expectNoCopySuccess();
    expect(controller.copyPosts()).toBe(1);
    expect(controller.materialDeletes()).toHaveLength(0);
  });

  it('rejects a 201 that merely repeats the source launch id', async () => {
    const user = userEvent.setup();
    const controller = serveCopyWizard();

    server.use(
      http.post(`${API}/launches/:launchId/copy`, async ({ request }) => {
        await controller.log.record(request);

        return HttpResponse.json(
          { ...controller.state.createdLaunch, id: SOURCE_LAUNCH_ID },
          { status: 201 },
        );
      }),
    );

    renderCopy(fieldsRoute, controller);
    await goToMaterialsStep(user);
    await user.click(submitButton());

    await findRecoveryRegion();

    expectNoCopySuccess();
    expect(controller.copyPosts()).toBe(1);
    expect(controller.materialDeletes()).toHaveLength(0);
  });

  it('allows zero selected materials and deletes every eligible copy', async () => {
    const user = userEvent.setup();
    const controller = serveCopyWizard();

    renderCopy(fieldsRoute, controller);
    await goToMaterialsStep(user);

    await user.click(screen.getByRole('button', { name: /Снять выбор|Очистить выбор|Снять все/i }));
    expect(selectionCount()).toHaveTextContent('Выбрано 0 из 3');

    await user.click(submitButton());

    await waitFor(() => expect(controller.copyPosts()).toBe(1));
    await waitFor(() => expect(controller.materialDeletes().sort()).toEqual([2101, 2102, 2103]));
    expect(controller.log.count('GET', `/launches/${COPY_LAUNCH_ID}/materials`)).toBeGreaterThanOrEqual(2);
  });
});
