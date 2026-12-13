import { screen, waitFor, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { userEvent } from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';

import { server } from '../server';
import {
  API,
  businessError,
  expectNoCopySuccess,
  fieldsRoute,
  findRecoveryRegion,
  goToMaterialsStep,
  materialCheckbox,
  recoveryRegion,
  renderCopy,
  serveCopyWizard,
  submitButton,
} from './copyFixtures';

type Controller = ReturnType<typeof serveCopyWizard>;

/** Models "material row is gone, the file cleanup outcome is not". */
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

/**
 * Only the file cleanup is offered after a material cleanup failure. The run may
 * be offered or already started; either way it must stay one cleanup per file.
 */
async function retryFileCleanup(user: UserEvent): Promise<void> {
  const recovery = await findRecoveryRegion();
  const buttons = within(recovery).queryAllByRole('button', { name: /файл/i });

  if (buttons.length > 0) {
    await user.click(buttons[0] as HTMLElement);
  }
}

describe('copy launch — cleanup recovery', () => {
  it('retries only the file after DELETED_MATERIAL_CLEANUP_FAILED and never repeats the material delete', async () => {
    const user = userEvent.setup();
    const controller = serveCopyWizard();

    overrideMaterialDelete(controller, () =>
      businessError(503, 'DELETED_MATERIAL_CLEANUP_FAILED', 'Материал удалён, но очистка файла не завершена', {
        context: { file_id: 5002 },
      }),
    );

    renderCopy(fieldsRoute, controller);
    await goToMaterialsStep(user);
    await user.click(materialCheckbox(1002));
    await user.click(submitButton());

    await findRecoveryRegion();

    expect(controller.materialDeletes()).toEqual([2102]);

    await retryFileCleanup(user);

    await waitFor(() => expect(controller.fileDeletes()).toEqual([5002]));
    expect(controller.materialDeletes()).toEqual([2102]);
    expect(controller.copyPosts()).toBe(1);
  });

  it('keeps retryable file ids from FILE_CLEANUP_FAILED without repeating material deletes', async () => {
    const user = userEvent.setup();
    const controller = serveCopyWizard();

    overrideMaterialDelete(controller, () =>
      businessError(503, 'FILE_CLEANUP_FAILED', 'Материал удалён, но очистка файлов не завершена', {
        context: { file_ids: [5002, 5003] },
      }),
    );

    renderCopy(fieldsRoute, controller);
    await goToMaterialsStep(user);
    await user.click(materialCheckbox(1002));
    await user.click(submitButton());

    const recovery = await findRecoveryRegion();

    expect(recovery).toHaveTextContent('5002');
    expect(recovery).toHaveTextContent('5003');
    expect(controller.materialDeletes()).toEqual([2102]);

    await retryFileCleanup(user);

    await waitFor(() => expect(controller.fileDeletes().sort()).toEqual([5002, 5003]));
    expect(controller.materialDeletes()).toEqual([2102]);
    expect(controller.copyPosts()).toBe(1);
    await screen.findByText(/успешно создан/i);
  });

  it('protects a FILE_IN_USE file, reports it and stops retrying it', async () => {
    const user = userEvent.setup();
    const controller = serveCopyWizard();

    overrideMaterialDelete(controller, () =>
      businessError(503, 'DELETED_MATERIAL_CLEANUP_FAILED', 'Материал удалён, но очистка файла не завершена', {
        context: { file_id: 5002 },
      }),
    );
    server.use(
      http.delete(`${API}/stored-files/:fileId`, async ({ request }) => {
        await controller.log.record(request);

        return businessError(409, 'FILE_IN_USE', 'Файл используется другой записью', {
          context: { file_id: 5002 },
        });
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

    expect(recovery).toHaveTextContent(/используется/i);
    expect(controller.fileDeletes()).toEqual([5002]);
    expect(controller.materialDeletes()).toEqual([2102]);
  });

  it('never guesses a file id when the cleanup error context is missing', async () => {
    const user = userEvent.setup();
    const controller = serveCopyWizard();

    overrideMaterialDelete(controller, () =>
      businessError(503, 'DELETED_MATERIAL_CLEANUP_FAILED', 'Материал удалён, но очистка файла не завершена'),
    );

    renderCopy(fieldsRoute, controller);
    await goToMaterialsStep(user);
    await user.click(materialCheckbox(1002));
    await user.click(submitButton());

    await findRecoveryRegion();

    expectNoCopySuccess();
    expect(controller.fileDeletes()).toHaveLength(0);
    expect(controller.materialDeletes()).toEqual([2102]);
    expect(controller.copyPosts()).toBe(1);
  });

  it('keeps the warning for an unknown cleanup failure instead of declaring success', async () => {
    const user = userEvent.setup();
    const controller = serveCopyWizard();

    overrideMaterialDelete(controller, () =>
      businessError(503, 'STORAGE_DELETION_PENDING', 'S3 delete_object не удался', {
        context: { file_id: 5002 },
      }),
    );

    renderCopy(fieldsRoute, controller);
    await goToMaterialsStep(user);
    await user.click(materialCheckbox(1002));
    await user.click(submitButton());

    await findRecoveryRegion();

    expectNoCopySuccess();
    expect(controller.materialDeletes()).toEqual([2102]);
    expect(controller.copyPosts()).toBe(1);
  });

  it('reconciles an unknown material-delete outcome from a fresh destination read', async () => {
    const user = userEvent.setup();
    const controller = serveCopyWizard();

    overrideMaterialDelete(controller, () => HttpResponse.error());

    renderCopy(fieldsRoute, controller);
    await goToMaterialsStep(user);
    await user.click(materialCheckbox(1002));
    await user.click(submitButton());

    await findRecoveryRegion();
    expect(controller.destinationReads()).toBeGreaterThanOrEqual(2);
    expect(controller.copyPosts()).toBe(1);
    expect(controller.materialDeletes()).toEqual([2102]);
    expectNoCopySuccess();
  });
});
