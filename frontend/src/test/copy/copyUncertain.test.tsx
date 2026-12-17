import { screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';

import type { LaunchResponse } from '../../redux/api';
import { server } from '../server';
import {
  API,
  COPY_LAUNCH_ID,
  DRAFT_TITLE,
  MODULE_ID,
  SOURCE_LAUNCH_ID,
  addCreatedCandidate,
  addPreexistingLaunch,
  checkAgain,
  copiedMaterials,
  expectNoCopySuccess,
  fieldsRoute,
  findRecoveryRegion,
  goToMaterialsStep,
  materialCheckbox,
  materialsRoute,
  nonCopyMutations,
  recoveryButton,
  recoveryRegion,
  renderCopy,
  selectionCount,
  serveCopyWizard,
  sortedMaterialIds,
  submitButton,
} from './copyFixtures';
import { currentLocation } from './locationProbe';

type Controller = ReturnType<typeof serveCopyWizard>;

const CONFIRM_CANDIDATE = /Подтвердить|Это моя копия|Использовать/i;

async function settleRequests(): Promise<void> {
  for (let turn = 0; turn < 8; turn += 1) {
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    });
  }
}

/**
 * The POST override can add the launch the attempt created. Insertion must happen
 * after the request is recorded, so the row cannot be part of the preflight list.
 */
function overrideCopy(
  controller: Controller,
  respond: () => Response,
  afterDispatch?: () => void,
): void {
  server.use(
    http.post(`${API}/launches/:launchId/copy`, async ({ request }) => {
      await controller.log.record(request);
      afterDispatch?.();

      return respond();
    }),
  );
}

describe('copy launch — uncertain creation outcome', () => {
  it('enters create_uncertain after a network failure and never replays the POST', async () => {
    const user = userEvent.setup();
    const controller = serveCopyWizard();

    overrideCopy(controller, () => HttpResponse.error());

    renderCopy(fieldsRoute, controller);
    await goToMaterialsStep(user);
    await user.click(submitButton());

    const recovery = await findRecoveryRegion();

    expect(recovery).toBeInTheDocument();
    expectNoCopySuccess();
    expect(controller.copyPosts()).toBe(1);
    expect(controller.materialDeletes()).toHaveLength(0);
    expect(nonCopyMutations(controller)).toEqual([]);

    await checkAgain(user);

    expect(controller.copyPosts()).toBe(1);
    expect(controller.materialDeletes()).toHaveLength(0);
  });

  it('enters create_uncertain after a timeout response', async () => {
    const user = userEvent.setup();
    const controller = serveCopyWizard();

    overrideCopy(controller, () => HttpResponse.json({ detail: 'Gateway Timeout' }, { status: 504 }));

    renderCopy(fieldsRoute, controller);
    await goToMaterialsStep(user);
    await user.click(submitButton());

    await findRecoveryRegion();

    expectNoCopySuccess();
    expect(controller.copyPosts()).toBe(1);
    expect(controller.materialDeletes()).toHaveLength(0);
    expect(nonCopyMutations(controller)).toEqual([]);
  });

  it('enters create_uncertain when the 201 body is malformed', async () => {
    const user = userEvent.setup();
    const controller = serveCopyWizard();

    overrideCopy(controller, () => HttpResponse.json({}, { status: 201 }));

    renderCopy(fieldsRoute, controller);
    await goToMaterialsStep(user);
    await user.click(submitButton());

    await findRecoveryRegion();

    expectNoCopySuccess();
    expect(controller.copyPosts()).toBe(1);
    expect(controller.materialDeletes()).toHaveLength(0);
    expect(nonCopyMutations(controller)).toEqual([]);
  });

  it('enters create_uncertain when the 201 body is lost', async () => {
    const user = userEvent.setup();
    const controller = serveCopyWizard();

    overrideCopy(controller, () => HttpResponse.text('', { status: 201 }));

    renderCopy(fieldsRoute, controller);
    await goToMaterialsStep(user);
    await user.click(submitButton());

    await findRecoveryRegion();

    expectNoCopySuccess();
    expect(controller.copyPosts()).toBe(1);
    expect(nonCopyMutations(controller)).toEqual([]);
  });

  it('shows a single post-dispatch candidate with its title, id and creation time and waits for confirmation', async () => {
    const user = userEvent.setup();
    const controller = serveCopyWizard();
    const created: { launch: LaunchResponse | null } = { launch: null };
    const attemptStart = new Date().toISOString();

    overrideCopy(controller, () => HttpResponse.error(), () => {
      created.launch = addCreatedCandidate(controller, COPY_LAUNCH_ID);
    });

    renderCopy(fieldsRoute, controller);
    await goToMaterialsStep(user);
    await user.click(submitButton());

    await findRecoveryRegion();

    const candidate = created.launch;

    if (!candidate) {
      throw new Error('the attempt did not create a candidate');
    }

    expect(controller.copyPosts()).toBe(1);
    expect(controller.destinationReads()).toBe(0);
    expect(controller.materialDeletes()).toHaveLength(0);
    expect(nonCopyMutations(controller)).toEqual([]);

    await checkAgain(user);

    const recovery = recoveryRegion();

    expect(recovery).toHaveTextContent(String(COPY_LAUNCH_ID));
    expect(recovery).toHaveTextContent(DRAFT_TITLE);
    expect(recovery).toHaveTextContent(/2026/);
    expect(within(recovery).getByRole('button', { name: CONFIRM_CANDIDATE })).toBeInTheDocument();
    expect(controller.destinationReads()).toBe(0);
    expect(controller.materialDeletes()).toHaveLength(0);
    expect(controller.copyPosts()).toBe(1);

    const requests = controller.log.requests;
    const postIndex = requests.findIndex(
      (entry) => entry.method === 'POST' && entry.path === `/launches/${controller.state.sourceLaunchId}/copy`,
    );

    expect(postIndex).toBeGreaterThan(-1);
    expect(
      requests
        .slice(0, postIndex)
        .some((entry) => entry.method === 'GET' && entry.path === `/modules/${MODULE_ID}/launches`),
    ).toBe(true);
    expect(candidate.created_at >= attemptStart).toBe(true);
  });

  it('continues with the confirmed candidate without sending a second POST and verifies only the selected copies read-only', async () => {
    const user = userEvent.setup();
    const controller = serveCopyWizard();

    overrideCopy(controller, () => HttpResponse.error(), () => {
      addCreatedCandidate(controller, COPY_LAUNCH_ID);
    });

    renderCopy(fieldsRoute, controller);
    await goToMaterialsStep(user);

    await user.click(materialCheckbox(1002));
    await user.click(submitButton());

    await findRecoveryRegion();
    await checkAgain(user);

    controller.state.destinationMaterials = copiedMaterials(undefined, COPY_LAUNCH_ID, [
      1001, 1003,
    ]);
    controller.state.created = true;

    await user.click(recoveryButton(CONFIRM_CANDIDATE));

    await screen.findByText(/успешно создан/i);
    expect(controller.destinationReads()).toBeGreaterThanOrEqual(1);
    expect(controller.copyPosts()).toBe(1);

    const body = controller.log.bodies('POST', `/launches/${SOURCE_LAUNCH_ID}/copy`)[0]!;

    expect(sortedMaterialIds(body)).toEqual([
      1001, 1003,
    ]);
    expect(controller.state.destinationMaterials.map((material) => material.id).sort((left, right) => left - right)).toEqual([
      2101, 2103,
    ]);
    expect(nonCopyMutations(controller)).toEqual([]);
  });

  it('fails safe on confirmation when readback contains an unselected copy and never deletes it', async () => {
    const user = userEvent.setup();
    const controller = serveCopyWizard();

    overrideCopy(controller, () => HttpResponse.error(), () => {
      addCreatedCandidate(controller, COPY_LAUNCH_ID);
    });

    renderCopy(fieldsRoute, controller);
    await goToMaterialsStep(user);
    await user.click(materialCheckbox(1002));
    await user.click(submitButton());

    await findRecoveryRegion();
    await checkAgain(user);

    controller.state.destinationMaterials = copiedMaterials(undefined, COPY_LAUNCH_ID, [
      1001, 1002, 1003,
    ]);
    controller.state.created = true;

    await user.click(recoveryButton(CONFIRM_CANDIDATE));

    await waitFor(() => expect(controller.destinationReads()).toBeGreaterThanOrEqual(1));

    expectNoCopySuccess();
    expect(controller.copyPosts()).toBe(1);
    expect(controller.materialDeletes()).toEqual([]);
    expect(controller.fileDeletes()).toEqual([]);
    expect(nonCopyMutations(controller)).toEqual([]);
    expect(currentLocation()).not.toMatch(/\?view=/);
  });

  it('keeps multiple post-dispatch candidates in manual reconciliation without deleting anything', async () => {
    const user = userEvent.setup();
    const controller = serveCopyWizard();

    overrideCopy(controller, () => HttpResponse.error(), () => {
      addCreatedCandidate(controller, COPY_LAUNCH_ID);
      addCreatedCandidate(controller, COPY_LAUNCH_ID + 1);
    });

    renderCopy(fieldsRoute, controller);
    await goToMaterialsStep(user);
    await user.click(submitButton());
    await findRecoveryRegion();
    await checkAgain(user);

    const recovery = recoveryRegion();

    expect(recovery).toHaveTextContent(String(COPY_LAUNCH_ID));
    expect(recovery).toHaveTextContent(String(COPY_LAUNCH_ID + 1));
    expect(within(recovery).queryByRole('button', { name: CONFIRM_CANDIDATE })).toBeNull();
    expect(controller.destinationReads()).toBe(0);
    expect(controller.materialDeletes()).toHaveLength(0);
    expect(controller.copyPosts()).toBe(1);
    expect(nonCopyMutations(controller)).toEqual([]);
  });

  it('keeps a pre-existing look-alike launch inconclusive instead of a confirmable candidate', async () => {
    const user = userEvent.setup();
    const controller = serveCopyWizard();

    addPreexistingLaunch(controller, COPY_LAUNCH_ID, {
      created_at: '2026-01-01T00:05:00Z',
      updated_at: '2026-01-01T00:05:00Z',
    });
    overrideCopy(controller, () => HttpResponse.error());

    renderCopy(fieldsRoute, controller);
    await goToMaterialsStep(user);
    await user.click(submitButton());
    await findRecoveryRegion();
    await checkAgain(user);

    const recovery = recoveryRegion();

    expect(within(recovery).queryByRole('button', { name: CONFIRM_CANDIDATE })).toBeNull();
    expect(controller.copyPosts()).toBe(1);
    expect(controller.destinationReads()).toBe(0);
    expect(controller.materialDeletes()).toHaveLength(0);
    expect(nonCopyMutations(controller)).toEqual([]);
    expectNoCopySuccess();
  });

  it('does not retry an empty fresh list automatically and warns about duplicates on an explicit retry', async () => {
    const user = userEvent.setup();
    const controller = serveCopyWizard();

    overrideCopy(controller, () => HttpResponse.error());

    renderCopy(fieldsRoute, controller);
    await goToMaterialsStep(user);
    await user.click(submitButton());
    await findRecoveryRegion();
    await checkAgain(user);

    const recovery = recoveryRegion();

    expect(recovery).toHaveTextContent(/дубл/i);
    expect(controller.copyPosts()).toBe(1);
    expect(controller.materialDeletes()).toHaveLength(0);
    expect(nonCopyMutations(controller)).toEqual([]);

    await user.click(recoveryButton(/повтор/i));

    const confirmation = screen.queryByRole('dialog');

    if (confirmation) {
      await user.click(within(confirmation).getByRole('button', { name: /Создать|Повторить|Продолжить|Да/i }));
    }

    await waitFor(() => expect(controller.copyPosts()).toBe(2));
  });

  it.each([
    {
      status: 404,
      code: 'MATERIAL_NOT_FOUND_IN_LAUNCH',
      message: 'Выбранный материал не найден в исходном запуске',
    },
    {
      status: 400,
      code: 'MATERIAL_NOT_COPYABLE',
      message: 'Материал обратной связи нельзя скопировать',
    },
  ])(
    'treats a $code stale-selection business rejection as a definite error and retries only explicitly with valid ids',
    async ({ status, code, message }) => {
      const user = userEvent.setup();
      const controller = serveCopyWizard({
        copyFailures: [{ status, code, message }],
      });

      const first = renderCopy(fieldsRoute, controller);
      await goToMaterialsStep(user);
      await user.click(submitButton());

      await waitFor(() => expect(controller.copyPosts()).toBe(1));
      await settleRequests();

      expectNoCopySuccess();
      expect(controller.copyPosts()).toBe(1);
      expect(controller.destinationReads()).toBe(0);
      expect(nonCopyMutations(controller)).toEqual([]);
      expect(currentLocation()).not.toMatch(/\?view=/);

      const notices = [...screen.queryAllByRole('alert'), ...screen.queryAllByRole('status')];

      expect(
        notices.some((node) => /материал|выбор|обнов|повтор|ошибк/i.test(node.textContent ?? '')),
      ).toBe(true);
      expect(screen.queryByRole('button', { name: CONFIRM_CANDIDATE })).toBeNull();

      controller.state.sourceMaterials = controller.state.sourceMaterials.map((material) =>
        material.id === 1003 ? { ...material, kind: 'feedback' } : material,
      );
      first.unmount();

      renderCopy(materialsRoute, controller);
      await screen.findByRole('heading', { name: 'Перенос материалов' });
      await waitFor(() => expect(materialCheckbox(1003)).toBeDisabled());

      expect(materialCheckbox(1001)).toBeChecked();
      expect(materialCheckbox(1002)).toBeChecked();
      expect(materialCheckbox(1003)).not.toBeChecked();
      expect(selectionCount()).toHaveTextContent(/^Выбрано 2 из \d+$/);
      expect(controller.copyPosts()).toBe(1);
      expect(controller.destinationReads()).toBe(0);

      await user.click(submitButton());

      await waitFor(() => expect(controller.copyPosts()).toBe(2));
      await screen.findByText(/успешно создан/i);

      const bodies = controller.log.bodies('POST', `/launches/${SOURCE_LAUNCH_ID}/copy`);

      expect(bodies).toHaveLength(2);
      expect(sortedMaterialIds(bodies[0] ?? {})).toEqual([
        1001, 1002, 1003,
      ]);
      expect(sortedMaterialIds(bodies[1] ?? {})).toEqual([
        1001, 1002,
      ]);
      expect(controller.state.destinationMaterials.map((material) => material.id).sort((left, right) => left - right)).toEqual([
        2101, 2102,
      ]);
      expect(nonCopyMutations(controller)).toEqual([]);
    },
  );
});
