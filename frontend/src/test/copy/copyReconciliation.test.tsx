import { screen, waitFor, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { userEvent } from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';

import { server } from '../server';
import {
  API,
  COPY_LAUNCH_ID,
  SOURCE_LAUNCH_ID,
  copiedMaterials,
  expectNoCopySuccess,
  fieldsRoute,
  findRecoveryRegion,
  goToMaterialsStep,
  makeMaterial,
  materialCheckbox,
  materialsRoute,
  nonCopyMutations,
  recoveryRegion,
  renderCopy,
  serveCopyWizard,
  sortedMaterialIds,
  submitButton,
  toMaterialMap,
} from './copyFixtures';
import { currentLocation } from './locationProbe';

async function retryRecoveryRead(user: UserEvent): Promise<void> {
  const recovery = screen.queryByTestId('copy-recovery');

  if (!recovery) {
    return;
  }

  const retry = within(recovery).queryByRole('button', { name: /Проверить|Повторить|Продолж/i });

  if (retry) {
    await user.click(retry);
  }
}

describe('copy launch — read-only reconciliation after server selection', () => {
  it('completes the server-selected copy with zero destructive writes', async () => {
    const user = userEvent.setup();
    const controller = serveCopyWizard();

    renderCopy(fieldsRoute, controller);
    await goToMaterialsStep(user);

    await user.click(materialCheckbox(1002));
    await user.click(submitButton());

    await screen.findByText(/успешно создан/i);
    await waitFor(() => expect(controller.copyPosts()).toBe(1));

    const body = controller.log.bodies('POST', `/launches/${SOURCE_LAUNCH_ID}/copy`)[0]!;

    expect(sortedMaterialIds(body)).toEqual([
      1001, 1003,
    ]);
    expect(controller.destinationReads()).toBeGreaterThanOrEqual(1);
    expect(controller.state.destinationMaterials.map((material) => material.id).sort((left, right) => left - right)).toEqual([
      2101, 2103,
    ]);
    expect(controller.state.sourceMaterials.map((material) => material.id)).toEqual([
      1004, 1001, 1003, 1002,
    ]);

    expect(nonCopyMutations(controller)).toEqual([]);
    expect(controller.materialDeletes()).toEqual([]);
    expect(controller.fileDeletes()).toEqual([]);
  });

  it('retries a failed destination read inline without replaying POST or deleting anything', async () => {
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

        return HttpResponse.json(toMaterialMap(controller.state.destinationMaterials));
      }),
    );

    renderCopy(fieldsRoute, controller);
    await goToMaterialsStep(user);
    await user.click(materialCheckbox(1002));
    await user.click(submitButton());

    await findRecoveryRegion();
    expectNoCopySuccess();
    expect(controller.copyPosts()).toBe(1);
    expect(destinationReads).toBeGreaterThanOrEqual(1);
    expect(nonCopyMutations(controller)).toEqual([]);

    await retryRecoveryRead(user);

    await screen.findByText(/успешно создан/i);
    expect(controller.copyPosts()).toBe(1);
    expect(destinationReads).toBeGreaterThanOrEqual(2);

    const body = controller.log.bodies('POST', `/launches/${SOURCE_LAUNCH_ID}/copy`)[0]!;

    expect(sortedMaterialIds(body)).toEqual([
      1001, 1003,
    ]);
    expect(controller.state.destinationMaterials.map((material) => material.id).sort((left, right) => left - right)).toEqual([
      2101, 2103,
    ]);
    expect(nonCopyMutations(controller)).toEqual([]);
  });

  it('resumes from the persisted known new id after reload without resending the POST', async () => {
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

        return HttpResponse.json(toMaterialMap(controller.state.destinationMaterials));
      }),
    );

    const first = renderCopy(fieldsRoute, controller);
    await goToMaterialsStep(user);
    await user.click(materialCheckbox(1002));
    await user.click(materialCheckbox(1003));
    await user.click(submitButton());

    await findRecoveryRegion();
    expect(controller.copyPosts()).toBe(1);
    expect(nonCopyMutations(controller)).toEqual([]);

    first.unmount();

    renderCopy(materialsRoute, controller);

    await waitFor(() => expect(controller.destinationReads()).toBeGreaterThanOrEqual(2));
    await retryRecoveryRead(user);
    await screen.findByText(/успешно создан/i);

    expect(controller.copyPosts()).toBe(1);
    expect(controller.log.paths('POST')).toEqual([`/launches/${SOURCE_LAUNCH_ID}/copy`]);

    const body = controller.log.bodies('POST', `/launches/${SOURCE_LAUNCH_ID}/copy`)[0]!;

    expect(body.material_ids).toEqual([1001]);
    expect(controller.state.destinationMaterials.map((material) => material.id)).toEqual([2101]);
    expect(nonCopyMutations(controller)).toEqual([]);
  });

  const corruptedReadbacks: Array<{
    name: string;
    destination: () => ReturnType<typeof copiedMaterials>;
    deselect?: number[];
  }> = [
    {
      name: 'a selected copy is missing',
      destination: () => copiedMaterials(undefined, COPY_LAUNCH_ID, [1001]),
    },
    {
      name: 'an extra row has unknown provenance',
      destination: () => [
        ...copiedMaterials(),
        makeMaterial(COPY_LAUNCH_ID, 2199, {
          title: 'Без происхождения',
          copied_from_material_id: null,
        }),
      ],
    },
    {
      name: 'provenance is duplicated for one source material',
      destination: () => [
        ...copiedMaterials(),
        makeMaterial(COPY_LAUNCH_ID, 2198, {
          title: 'Дубль',
          kind: 'plan',
          copied_from_material_id: 1001,
        }),
      ],
    },
    {
      name: 'a row for an unselected material appears',
      destination: () => copiedMaterials(),
      deselect: [1002],
    },
    {
      name: 'a row belongs to another launch',
      destination: () => [
        ...copiedMaterials(),
        makeMaterial(COPY_LAUNCH_ID + 40, 2197, {
          title: 'Чужой запуск',
          copied_from_material_id: 1001,
        }),
      ],
    },
  ];

  it.each(corruptedReadbacks)(
    'fails safe without repairs or deletes when readback contains $name',
    async ({ destination, deselect }) => {
      const user = userEvent.setup();
      const controller = serveCopyWizard({ destinationMaterials: destination() });

      renderCopy(fieldsRoute, controller);
      await goToMaterialsStep(user);

      for (const materialId of deselect ?? []) {
        await user.click(materialCheckbox(materialId));
      }

      await user.click(submitButton());

      const recovery = await findRecoveryRegion();

      expectNoCopySuccess();
      expect(controller.copyPosts()).toBe(1);
      expect(controller.destinationReads()).toBeGreaterThanOrEqual(1);
      expect(controller.materialDeletes()).toEqual([]);
      expect(controller.fileDeletes()).toEqual([]);
      expect(nonCopyMutations(controller)).toEqual([]);
      expect(
        within(recovery)
          .queryAllByRole('status')
          .some((node) => (node.textContent ?? '').trim().length > 0),
      ).toBe(true);
      expect(currentLocation()).not.toMatch(/\?view=/);
    },
  );

  it('keeps the destination state untouched when a readback mismatch cannot be verified', async () => {
    const user = userEvent.setup();
    const controller = serveCopyWizard({
      destinationMaterials: copiedMaterials(undefined, COPY_LAUNCH_ID, [1001]),
    });

    renderCopy(fieldsRoute, controller);
    await goToMaterialsStep(user);
    await user.click(submitButton());

    await findRecoveryRegion();

    expect(recoveryRegion()).toBeInTheDocument();
    expect(controller.state.destinationMaterials.map((material) => material.id)).toEqual([2101]);
    expect(controller.state.sourceMaterials.map((material) => material.id)).toEqual([
      1004, 1001, 1003, 1002,
    ]);
    expect(nonCopyMutations(controller)).toEqual([]);
  });
});
