import { screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';

import { paths } from '../../routes/routes';
import type { MaterialResponse } from '../../redux/api';
import { server } from '../server';
import {
  API,
  COPY_LAUNCH_ID,
  DRAFT_TITLE,
  MODULE_ID,
  SOURCE_LAUNCH_ID,
  expectNoCopySuccess,
  fieldsRoute,
  findRecoveryRegion,
  goToMaterialsStep,
  makeMaterial,
  materialsRoute,
  nonCopyMutations,
  renderCopy,
  selectionCount,
  serveCopyWizard,
  sortedMaterialIds,
  sourceMaterialsOnlyFeedback,
  submitButton,
  toMaterialMap,
} from './copyFixtures';
import { currentLocation } from './locationProbe';

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((resolvePromise) => {
    resolve = resolvePromise;
  });

  return { promise, resolve };
}

/** Records each destination materials read as the mock server actually answered it. */
function observeDestinationReads(controller: ReturnType<typeof serveCopyWizard>) {
  const reads: MaterialResponse[][] = [];

  server.use(
    http.get(`${API}/launches/${COPY_LAUNCH_ID}/materials`, async ({ request }) => {
      await controller.log.record(request);
      reads.push(controller.state.destinationMaterials.map((material) => ({ ...material })));

      return HttpResponse.json(toMaterialMap(controller.state.destinationMaterials));
    }),
  );

  return reads;
}

describe('copy launch — submission', () => {
  it('sends exactly one server-selected copy request and reads only the selected copy first', async () => {
    const user = userEvent.setup();
    const sourceMaterials = [
      makeMaterial(SOURCE_LAUNCH_ID, 1002, {
        title: 'Презентация',
        kind: 'presentation',
        position: 1,
        stored_file_id: 5002,
      }),
      makeMaterial(SOURCE_LAUNCH_ID, 1001, {
        title: 'Программа',
        kind: 'plan',
        position: 0,
        stored_file_id: 5001,
      }),
      makeMaterial(SOURCE_LAUNCH_ID, 1003, {
        title: 'Обратная связь',
        kind: 'feedback',
        position: 2,
        stored_file_id: 5003,
      }),
    ];
    const controller = serveCopyWizard({ sourceMaterials });
    const destinationReads = observeDestinationReads(controller);

    renderCopy(fieldsRoute, controller);
    await goToMaterialsStep(user);

    expect(selectionCount()).toHaveTextContent('Выбрано 2 из 2');
    expect(destinationReads).toHaveLength(0);

    await user.click(screen.getByRole('checkbox', { name: /Презентация/ }));
    expect(selectionCount()).toHaveTextContent('Выбрано 1 из 2');

    await user.click(submitButton());

    await waitFor(() => expect(controller.copyPosts()).toBe(1));
    const body = controller.log.bodies('POST', `/launches/${SOURCE_LAUNCH_ID}/copy`)[0]!;

    expect(body).toMatchObject({ title: DRAFT_TITLE, status: 'draft' });
    expect(Number(body.year)).toBeGreaterThanOrEqual(1000);
    expect(body.semester).toMatch(/^(spring|autumn)-\d{4}$/);
    expect(body.semester).toBe(`spring-${String(body.year)}`);
    expect(body.material_ids).toEqual([1001]);

    for (const forbidden of [
      'id',
      'module_id',
      'owner_id',
      'copied_from_launch_id',
      'source_launch_id',
      'selected_material_ids',
      'created_at',
      'updated_at',
    ]) {
      expect(body).not.toHaveProperty(forbidden);
    }

    await waitFor(() => expect(destinationReads.length).toBeGreaterThanOrEqual(1));
    expect(destinationReads[0]?.map((material) => material.id)).toEqual([2101]);
    expect(destinationReads[0]?.[0]).toMatchObject({
      launch_id: COPY_LAUNCH_ID,
      copied_from_material_id: 1001,
      stored_file_id: 5001,
      file: { id: 5001 },
    });
    expect(controller.state.destinationMaterials.map((material) => material.id)).toEqual([2101]);
    expect(controller.state.sourceMaterials.map((material) => material.id)).toEqual([1002, 1001, 1003]);

    expect(await screen.findByText(new RegExp(`«${DRAFT_TITLE}» успешно создан`))).toBeInTheDocument();
    await waitFor(() => expect(currentLocation()).toBe(paths.launches(MODULE_ID, 'cards')));

    expect(nonCopyMutations(controller)).toEqual([]);
    expect(controller.log.requests.some((entry) => entry.path.startsWith('/stored-files'))).toBe(false);
  });

  it('sends every eligible id when all are selected and excludes feedback', async () => {
    const user = userEvent.setup();
    const controller = serveCopyWizard();
    const destinationReads = observeDestinationReads(controller);

    renderCopy(fieldsRoute, controller);
    await goToMaterialsStep(user);

    expect(selectionCount()).toHaveTextContent('Выбрано 3 из 3');
    await user.click(submitButton());

    await waitFor(() => expect(controller.copyPosts()).toBe(1));
    const body = controller.log.bodies('POST', `/launches/${SOURCE_LAUNCH_ID}/copy`)[0]!;

    expect(sortedMaterialIds(body)).toEqual([
      1001, 1002, 1003,
    ]);
    await waitFor(() => expect(destinationReads.length).toBeGreaterThanOrEqual(1));
    expect([...(destinationReads[0] ?? [])].map((material) => material.id).sort((left, right) => left - right)).toEqual([
      2101, 2102, 2103,
    ]);
    expect(nonCopyMutations(controller)).toEqual([]);
  });

  it('sends an explicit empty array for zero selected materials and reads an empty destination', async () => {
    const user = userEvent.setup();
    const controller = serveCopyWizard();
    const destinationReads = observeDestinationReads(controller);

    renderCopy(fieldsRoute, controller);
    await goToMaterialsStep(user);

    await user.click(screen.getByRole('button', { name: /Снять выбор|Очистить выбор|Снять все/i }));
    expect(selectionCount()).toHaveTextContent('Выбрано 0 из 3');

    await user.click(submitButton());

    await waitFor(() => expect(controller.copyPosts()).toBe(1));
    const body = controller.log.bodies('POST', `/launches/${SOURCE_LAUNCH_ID}/copy`)[0]!;

    expect(body.material_ids).toEqual([]);
    await waitFor(() => expect(destinationReads.length).toBeGreaterThanOrEqual(1));
    expect(destinationReads[0]).toEqual([]);
    expect(controller.state.destinationMaterials).toEqual([]);
    expect(await screen.findByText(new RegExp(`«${DRAFT_TITLE}» успешно создан`))).toBeInTheDocument();
    expect(nonCopyMutations(controller)).toEqual([]);
  });

  it('sends an explicit empty array when the source has no eligible materials', async () => {
    const user = userEvent.setup();
    const controller = serveCopyWizard({ sourceMaterials: sourceMaterialsOnlyFeedback() });
    const destinationReads = observeDestinationReads(controller);

    renderCopy(fieldsRoute, controller);
    await goToMaterialsStep(user);

    expect(selectionCount()).toHaveTextContent('Выбрано 0 из 0');
    await user.click(submitButton());

    await waitFor(() => expect(controller.copyPosts()).toBe(1));
    expect(controller.log.bodies('POST', `/launches/${SOURCE_LAUNCH_ID}/copy`)[0]?.material_ids).toEqual([]);
    await waitFor(() => expect(destinationReads.length).toBeGreaterThanOrEqual(1));
    expect(destinationReads[0]).toEqual([]);
    expect(nonCopyMutations(controller)).toEqual([]);
  });

  it('dispatches exactly one copy_launch POST while a double click is held pending', async () => {
    const user = userEvent.setup();
    const gate = deferred();
    const controller = serveCopyWizard({
      beforeCopyResponse: async () => {
        await gate.promise;
      },
    });

    renderCopy(fieldsRoute, controller);
    await goToMaterialsStep(user);

    await user.dblClick(submitButton());

    await waitFor(() => expect(controller.copyPosts()).toBe(1));
    expect(submitButton()).toBeDisabled();

    await user.keyboard('{Enter}');
    expect(controller.copyPosts()).toBe(1);

    gate.resolve();
    await screen.findByText(new RegExp(`«${DRAFT_TITLE}» успешно создан`));
    expect(controller.copyPosts()).toBe(1);
    expect(nonCopyMutations(controller)).toEqual([]);
  });

  it('treats repeated Enter on the pending submit control as one submission', async () => {
    const user = userEvent.setup();
    const gate = deferred();
    const controller = serveCopyWizard({
      beforeCopyResponse: async () => {
        await gate.promise;
      },
    });

    renderCopy(fieldsRoute, controller);
    await goToMaterialsStep(user);

    submitButton().focus();
    await user.keyboard('{Enter}{Enter}');

    await waitFor(() => expect(controller.copyPosts()).toBe(1));
    expect(controller.log.bodies('POST', `/launches/${SOURCE_LAUNCH_ID}/copy`)).toHaveLength(1);

    gate.resolve();
    await screen.findByText(new RegExp(`«${DRAFT_TITLE}» успешно создан`));
    expect(controller.copyPosts()).toBe(1);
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
    expect(nonCopyMutations(controller)).toEqual([]);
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
    expect(nonCopyMutations(controller)).toEqual([]);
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
    expect(nonCopyMutations(controller)).toEqual([]);
  });
});
