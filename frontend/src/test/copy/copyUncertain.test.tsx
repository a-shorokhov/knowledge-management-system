import { screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';

import { server } from '../server';
import {
  API,
  COPY_LAUNCH_ID,
  DRAFT_TITLE,
  MODULE_ID,
  SOURCE_LAUNCH_ID,
  checkAgain,
  expectNoCopySuccess,
  fieldsRoute,
  findRecoveryRegion,
  goToMaterialsStep,
  makeLaunch,
  recoveryButton,
  recoveryRegion,
  renderCopy,
  serveCopyWizard,
  submitButton,
} from './copyFixtures';

type CopyOverride = () => Response;

function overrideCopy(controller: ReturnType<typeof serveCopyWizard>, respond: CopyOverride): void {
  server.use(
    http.post(`${API}/launches/:launchId/copy`, async ({ request }) => {
      await controller.log.record(request);

      return respond();
    }),
  );
}

function addCandidate(
  controller: ReturnType<typeof serveCopyWizard>,
  launchId: number,
  createdAt: string,
): void {
  controller.state.launches.push(
    makeLaunch(MODULE_ID, launchId, {
      title: DRAFT_TITLE,
      copied_from_launch_id: SOURCE_LAUNCH_ID,
      created_at: createdAt,
      updated_at: createdAt,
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

  it('shows a single candidate with its title, id and creation time and waits for confirmation', async () => {
    const user = userEvent.setup();
    const controller = serveCopyWizard();

    addCandidate(controller, COPY_LAUNCH_ID, '2026-01-01T00:05:00Z');
    overrideCopy(controller, () => HttpResponse.error());

    renderCopy(fieldsRoute, controller);
    await goToMaterialsStep(user);
    await user.click(submitButton());

    await findRecoveryRegion();

    expect(controller.copyPosts()).toBe(1);
    expect(controller.destinationReads()).toBe(0);
    expect(controller.materialDeletes()).toHaveLength(0);

    await checkAgain(user);

    const recovery = recoveryRegion();

    expect(recovery).toHaveTextContent(String(COPY_LAUNCH_ID));
    expect(recovery).toHaveTextContent(DRAFT_TITLE);
    expect(recovery).toHaveTextContent(/2026/);
    expect(
      within(recovery).getByRole('button', { name: /Подтвердить|Это моя копия|Использовать/i }),
    ).toBeInTheDocument();
    expect(controller.destinationReads()).toBe(0);
    expect(controller.materialDeletes()).toHaveLength(0);
    expect(controller.copyPosts()).toBe(1);
  });

  it('continues with the confirmed candidate without sending a second POST', async () => {
    const user = userEvent.setup();
    const controller = serveCopyWizard();

    addCandidate(controller, COPY_LAUNCH_ID, '2026-01-01T00:05:00Z');
    overrideCopy(controller, () => HttpResponse.error());

    renderCopy(fieldsRoute, controller);
    await goToMaterialsStep(user);
    await user.click(submitButton());
    await findRecoveryRegion();
    await checkAgain(user);

    await user.click(recoveryButton(/Подтвердить|Это моя копия|Использовать/i));

    await waitFor(() => expect(controller.destinationReads()).toBeGreaterThanOrEqual(1));
    expect(controller.copyPosts()).toBe(1);
  });

  it('keeps multiple candidates in manual reconciliation without deleting anything', async () => {
    const user = userEvent.setup();
    const controller = serveCopyWizard();

    addCandidate(controller, COPY_LAUNCH_ID, '2026-01-01T00:05:00Z');
    addCandidate(controller, COPY_LAUNCH_ID + 1, '2026-01-01T00:06:00Z');
    overrideCopy(controller, () => HttpResponse.error());

    renderCopy(fieldsRoute, controller);
    await goToMaterialsStep(user);
    await user.click(submitButton());
    await findRecoveryRegion();
    await checkAgain(user);

    const recovery = recoveryRegion();

    expect(recovery).toHaveTextContent(String(COPY_LAUNCH_ID));
    expect(recovery).toHaveTextContent(String(COPY_LAUNCH_ID + 1));
    expect(within(recovery).queryByRole('button', { name: /Подтвердить|Это моя копия|Использовать/i })).toBeNull();
    expect(controller.destinationReads()).toBe(0);
    expect(controller.materialDeletes()).toHaveLength(0);
    expect(controller.copyPosts()).toBe(1);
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
