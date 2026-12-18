import { screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { delay, http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';

import { server } from '../server';
import {
  API,
  COPY_LAUNCH_ID,
  copiedMaterials,
  expectNoCopySuccess,
  fieldsRoute,
  findRecoveryRegion,
  goToMaterialsStep,
  makeMaterial,
  materialCheckbox,
  materialsRoute,
  renderCopy,
  serveCopyWizard,
  submitButton,
} from './copyFixtures';

describe('copy launch — known new_id reconciliation', () => {
  it('deletes only the unselected eligible copy located by copied_from_material_id', async () => {
    const user = userEvent.setup();
    const controller = serveCopyWizard({
      destinationMaterials: [
        ...copiedMaterials(),
        makeMaterial(COPY_LAUNCH_ID, 2104, {
          title: 'Копия: Обратная связь',
          kind: 'feedback',
          position: 3,
          copied_from_material_id: 1004,
        }),
      ],
    });

    renderCopy(fieldsRoute, controller);
    await goToMaterialsStep(user);

    await user.click(materialCheckbox(1002));
    await user.click(submitButton());

    await screen.findByText(/успешно создан/i);

    await waitFor(() => expect(controller.materialDeletes()).toEqual([2102]));
    expect(controller.copyPosts()).toBe(1);

    const deleteIndex = controller.log.requests.findIndex(
      (entry) => entry.method === 'DELETE' && entry.path === '/materials/2102',
    );
    const destinationReadIndexes = controller.log.requests
      .map((entry, index) =>
        entry.method === 'GET' && entry.path === `/launches/${COPY_LAUNCH_ID}/materials` ? index : -1,
      )
      .filter((index) => index >= 0);

    expect(destinationReadIndexes.length).toBeGreaterThanOrEqual(2);
    expect(destinationReadIndexes.some((index) => index > deleteIndex)).toBe(true);
  });

  it('deletes outstanding copies sequentially and never in parallel', async () => {
    const user = userEvent.setup();
    const controller = serveCopyWizard();
    let inFlight = 0;
    let maxInFlight = 0;

    server.use(
      http.delete(`${API}/materials/:materialId`, async ({ params, request }) => {
        await controller.log.record(request);
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await delay(30);
        inFlight -= 1;
        controller.state.destinationMaterials = controller.state.destinationMaterials.filter(
          (material) => material.id !== Number(params.materialId),
        );

        return HttpResponse.json({ success: true, message: 'Материал удалён' });
      }),
    );

    renderCopy(fieldsRoute, controller);
    await goToMaterialsStep(user);

    await user.click(materialCheckbox(1002));
    await user.click(materialCheckbox(1003));
    await user.click(submitButton());

    await waitFor(() => expect(controller.materialDeletes().sort()).toEqual([2102, 2103]));
    expect(maxInFlight).toBe(1);
    expect(controller.copyPosts()).toBe(1);
  });

  it('accepts a repeated 404 MATERIAL_NOT_FOUND after confirming it with a fresh destination read', async () => {
    const user = userEvent.setup();
    const controller = serveCopyWizard();

    server.use(
      http.delete(`${API}/materials/:materialId`, async ({ params, request }) => {
        await controller.log.record(request);
        controller.state.destinationMaterials = controller.state.destinationMaterials.filter(
          (material) => material.id !== Number(params.materialId),
        );

        return HttpResponse.json(
          {
            error: {
              ErrorCode: 'MATERIAL_NOT_FOUND',
              ErrorMessage: 'Материал не найден',
              ErrorField: null,
              ErrorContext: null,
            },
          },
          { status: 404 },
        );
      }),
    );

    renderCopy(fieldsRoute, controller);
    await goToMaterialsStep(user);

    await user.click(materialCheckbox(1002));
    await user.click(submitButton());

    await screen.findByText(/успешно создан/i);

    expect(controller.materialDeletes()).toEqual([2102]);
    expect(controller.destinationReads()).toBeGreaterThanOrEqual(2);
  });

  it('resumes with the persisted new_id after a reload without resending the copy POST', async () => {
    const user = userEvent.setup();
    const controller = serveCopyWizard();
    let destinationReads = 0;

    server.use(
      http.get(`${API}/launches/${COPY_LAUNCH_ID}/materials`, async ({ request }) => {
        await controller.log.record(request);
        destinationReads += 1;

        if (destinationReads === 1) {
          return HttpResponse.json({ detail: 'destination unavailable' }, { status: 503 });
        }

        return HttpResponse.json(
          Object.fromEntries(
            controller.state.destinationMaterials.map((material) => [String(material.id), material]),
          ),
        );
      }),
    );

    const first = renderCopy(fieldsRoute, controller);
    await goToMaterialsStep(user);
    await user.click(submitButton());

    await findRecoveryRegion();
    expect(controller.copyPosts()).toBe(1);
    expect(controller.materialDeletes()).toHaveLength(0);

    first.unmount();

    renderCopy(materialsRoute, controller);

    await waitFor(() => expect(controller.destinationReads()).toBeGreaterThanOrEqual(2));
    expect(controller.copyPosts()).toBe(1);
    expect(controller.log.paths('POST')).toEqual(['/launches/10/copy']);
  });

  it('does not confirm success when a selected source material is missing from the destination', async () => {
    const user = userEvent.setup();
    const controller = serveCopyWizard({
      destinationMaterials: copiedMaterials().filter(
        (material) => material.copied_from_material_id !== 1003,
      ),
    });

    renderCopy(fieldsRoute, controller);
    await goToMaterialsStep(user);
    await user.click(submitButton());

    await findRecoveryRegion();

    expectNoCopySuccess();
    expect(controller.materialDeletes()).toHaveLength(0);
    expect(controller.copyPosts()).toBe(1);
  });

  it('stops safely when a destination row has unknown provenance', async () => {
    const user = userEvent.setup();
    const controller = serveCopyWizard({
      destinationMaterials: [
        ...copiedMaterials(),
        makeMaterial(COPY_LAUNCH_ID, 2199, { title: 'Неизвестная копия', copied_from_material_id: null }),
      ],
    });

    renderCopy(fieldsRoute, controller);
    await goToMaterialsStep(user);
    await user.click(submitButton());

    await findRecoveryRegion();

    expectNoCopySuccess();
    expect(controller.materialDeletes()).toHaveLength(0);
    expect(controller.copyPosts()).toBe(1);
  });

  it('stops safely when provenance is duplicated for one source material', async () => {
    const user = userEvent.setup();
    const controller = serveCopyWizard({
      destinationMaterials: copiedMaterials(),
    });

    controller.state.destinationMaterials.push(
      makeMaterial(COPY_LAUNCH_ID, 2202, {
        title: 'Копия: Презентация (дубль)',
        kind: 'presentation',
        position: 0,
        copied_from_material_id: 1002,
      }),
    );

    renderCopy(fieldsRoute, controller);
    await goToMaterialsStep(user);

    await user.click(materialCheckbox(1002));
    await user.click(submitButton());

    await findRecoveryRegion();

    expectNoCopySuccess();
    expect(controller.materialDeletes()).toHaveLength(0);
  });

  it('never deletes a selected copy, a source material or a feedback row', async () => {
    const user = userEvent.setup();
    const controller = serveCopyWizard({
      destinationMaterials: [
        ...copiedMaterials(),
        makeMaterial(COPY_LAUNCH_ID, 2104, {
          title: 'Копия: Обратная связь',
          kind: 'feedback',
          position: 3,
          copied_from_material_id: 1004,
        }),
      ],
    });

    renderCopy(fieldsRoute, controller);
    await goToMaterialsStep(user);

    await user.click(materialCheckbox(1002));
    await user.click(submitButton());

    await screen.findByText(/успешно создан/i);

    const deletes = controller.log.paths('DELETE');

    for (const forbiddenPath of [
      '/materials/1001',
      '/materials/1002',
      '/materials/1003',
      '/materials/1004',
      '/materials/2101',
      '/materials/2103',
      '/materials/2104',
    ]) {
      expect(deletes).not.toContain(forbiddenPath);
    }

    expect(controller.materialDeletes()).toEqual([2102]);
    expect(controller.state.sourceMaterials.map((material) => material.id)).toEqual([
      1004, 1001, 1003, 1002,
    ]);
  });
});
