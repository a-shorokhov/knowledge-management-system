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
  addCreatedCandidate,
  addPreexistingLaunch,
  checkAgain,
  expectNoCopySuccess,
  fieldsRoute,
  findRecoveryRegion,
  goToMaterialsStep,
  recoveryButton,
  recoveryRegion,
  renderCopy,
  serveCopyWizard,
  submitButton,
} from './copyFixtures';

type Controller = ReturnType<typeof serveCopyWizard>;

const CONFIRM_CANDIDATE = /Подтвердить|Это моя копия|Использовать/i;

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

    await checkAgain(user);

    const recovery = recoveryRegion();

    expect(recovery).toHaveTextContent(String(COPY_LAUNCH_ID));
    expect(recovery).toHaveTextContent(DRAFT_TITLE);
    expect(recovery).toHaveTextContent(/2026/);
    expect(within(recovery).getByRole('button', { name: CONFIRM_CANDIDATE })).toBeInTheDocument();
    expect(controller.destinationReads()).toBe(0);
    expect(controller.materialDeletes()).toHaveLength(0);
    expect(controller.copyPosts()).toBe(1);

    // The row is only a candidate because it appeared after the dispatched attempt.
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

  it('continues with the confirmed candidate without sending a second POST', async () => {
    const user = userEvent.setup();
    const controller = serveCopyWizard();

    overrideCopy(controller, () => HttpResponse.error(), () => {
      addCreatedCandidate(controller, COPY_LAUNCH_ID);
    });

    renderCopy(fieldsRoute, controller);
    await goToMaterialsStep(user);
    await user.click(submitButton());
    await findRecoveryRegion();
    await checkAgain(user);

    await user.click(recoveryButton(CONFIRM_CANDIDATE));

    await waitFor(() => expect(controller.destinationReads()).toBeGreaterThanOrEqual(1));
    expect(controller.copyPosts()).toBe(1);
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
    expect(controller.log.paths('DELETE')).toHaveLength(0);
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

    await user.click(recoveryButton(/повтор/i));

    const confirmation = screen.queryByRole('dialog');

    if (confirmation) {
      await user.click(within(confirmation).getByRole('button', { name: /Создать|Повторить|Продолжить|Да/i }));
    }

    await waitFor(() => expect(controller.copyPosts()).toBe(2));
  });
});
