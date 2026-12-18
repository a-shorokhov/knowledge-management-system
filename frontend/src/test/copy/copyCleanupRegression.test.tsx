import { screen, waitFor, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { userEvent } from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';

import { server } from '../server';
import {
  API,
  COPY_LAUNCH_ID,
  businessError,
  expectNoCopySuccess,
  fieldsRoute,
  findRecoveryRegion,
  goToMaterialsStep,
  materialCheckbox,
  materialsRoute,
  recoveryRegion,
  renderCopy,
  serveCopyWizard,
  submitButton,
} from './copyFixtures';

type Controller = ReturnType<typeof serveCopyWizard>;

/** Models "the material row is deleted, the single-file cleanup failed". */
function overrideMaterialDelete(controller: Controller, respond: () => Response): void {
  server.use(
    http.delete(`${API}/materials/:materialId`, async ({ params, request }) => {
      await controller.log.record(request);
      controller.state.destinationMaterials = controller.state.destinationMaterials.filter(
        (material) => material.id !== Number(params.materialId),
      );

      return respond();
    }),
  );
}

async function retryFileCleanup(user: UserEvent): Promise<void> {
  const recovery = await findRecoveryRegion();

  await user.click(within(recovery).getByRole('button', { name: /файл/i }));
}

/**
 * R06: an ordinary connection failure during cleanup must stay resumable for the
 * still-present unselected row, from the journal and a fresh destination read.
 * R08 copy caller: only FILE_IN_USE protects a shared file; FILE_DELETION_CONFLICT
 * keeps an honest warning and the same retryable file.
 */
describe('copy launch — interrupted and conflicting cleanup', () => {
  it('resumes a still-present unselected material after an interrupted DELETE without resending the copy POST', async () => {
    const user = userEvent.setup();
    const controller = serveCopyWizard();
    let deleteAttempts = 0;

    server.use(
      http.delete(`${API}/materials/:materialId`, async ({ params, request }) => {
        await controller.log.record(request);
        deleteAttempts += 1;
        const materialId = Number(params.materialId);

        if (deleteAttempts === 1) {
          // The DELETE never reached the API, so its row is still in the destination.
          return HttpResponse.error();
        }

        controller.state.destinationMaterials = controller.state.destinationMaterials.filter(
          (material) => material.id !== materialId,
        );

        return HttpResponse.json({ success: true, message: 'Материал удалён' });
      }),
    );

    const first = renderCopy(fieldsRoute, controller);
    await goToMaterialsStep(user);

    // 1002 stays unselected, so only its copy (2102) is eligible for pruning.
    await user.click(materialCheckbox(1002));
    await user.click(submitButton());

    await findRecoveryRegion();

    expect(controller.copyPosts()).toBe(1);
    expect(controller.materialDeletes()).toEqual([2102]);
    expectNoCopySuccess();

    first.unmount();
    const reloadMark = controller.log.requests.length;

    renderCopy(materialsRoute, controller);

    await waitFor(() =>
      expect(screen.queryByText('Незавершённых попыток копирования нет.')).toBeNull(),
    );

    const region = screen.queryByTestId('copy-recovery');
    const resumeControls = region
      ? within(region).queryAllByRole('button', { name: /проверить|повтор|продолж/i })
      : [];
    const alreadyFinished = screen.queryByText(/успешно создан/i) !== null;

    expect(alreadyFinished || resumeControls.length > 0).toBe(true);

    if (!alreadyFinished) {
      await user.click(resumeControls[0] as HTMLElement);
    }

    await screen.findByText(/успешно создан/i);

    expect(controller.copyPosts()).toBe(1);
    expect(controller.materialDeletes()).toEqual([2102, 2102]);
    expect(controller.fileDeletes()).toHaveLength(0);

    const afterReload = controller.log.requests.slice(reloadMark);
    const freshReadIndex = afterReload.findIndex(
      (entry) => entry.method === 'GET' && entry.path === `/launches/${COPY_LAUNCH_ID}/materials`,
    );
    const retriedDeleteIndex = afterReload.findIndex(
      (entry) => entry.method === 'DELETE' && entry.path === '/materials/2102',
    );

    expect(freshReadIndex).toBeGreaterThanOrEqual(0);
    expect(retriedDeleteIndex).toBeGreaterThan(freshReadIndex);
  });

  it('keeps the same file retry after a FILE_DELETION_CONFLICT on copy cleanup', async () => {
    const user = userEvent.setup();
    const controller = serveCopyWizard();
    let fileDeleteAttempts = 0;

    overrideMaterialDelete(controller, () =>
      businessError(503, 'DELETED_MATERIAL_CLEANUP_FAILED', 'Материал удалён, но очистка файла не завершена', {
        context: { file_id: 5002 },
      }),
    );
    server.use(
      http.delete(`${API}/stored-files/:fileId`, async ({ params, request }) => {
        await controller.log.record(request);
        fileDeleteAttempts += 1;

        if (fileDeleteAttempts === 1) {
          return businessError(409, 'FILE_DELETION_CONFLICT', 'Конфликт удаления файла', {
            context: { file_id: Number(params.fileId) },
          });
        }

        return HttpResponse.json({ success: true, message: 'Файл удалён' });
      }),
    );

    renderCopy(fieldsRoute, controller);
    await goToMaterialsStep(user);
    await user.click(materialCheckbox(1002));
    await user.click(submitButton());

    await findRecoveryRegion();
    await retryFileCleanup(user);
    await waitFor(() => expect(controller.fileDeletes()).toEqual([5002]));

    const recovery = recoveryRegion();

    expect(recovery).not.toHaveTextContent(/используется/i);
    expect(recovery).toHaveTextContent(/конфликт|очистк/i);
    expect(within(recovery).queryAllByRole('button', { name: /файл/i })).not.toHaveLength(0);

    await user.click(within(recovery).getAllByRole('button', { name: /файл/i })[0] as HTMLElement);
    await waitFor(() => expect(controller.fileDeletes()).toEqual([5002, 5002]));

    await screen.findByText(/успешно создан/i);

    expect(controller.copyPosts()).toBe(1);
    expect(controller.materialDeletes()).toEqual([2102]);
    expect(controller.log.paths('DELETE')).toEqual([
      '/materials/2102',
      '/stored-files/5002',
      '/stored-files/5002',
    ]);
  });
});
