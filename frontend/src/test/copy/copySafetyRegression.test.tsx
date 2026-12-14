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
  addCreatedCandidate,
  checkAgain,
  copiedMaterials,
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

/** The control that would adopt a post-dispatch launch as the created copy. */
const CONFIRM_CANDIDATE = /Подтвердить|Это моя копия|Использовать/i;

/**
 * Adds a row belonging to a different launch while the attempt itself is
 * unresolved, so the row cannot be part of the preflight launch list.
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

/**
 * R02: a launch is only the created copy when the submitted fields match. Neither
 * a same-source look-alike nor a destination row of another launch may ever be
 * adopted, pruned or followed by a success state.
 */
describe('copy launch — wrong-copy and wrong-row safety', () => {
  it('refuses a post-dispatch candidate whose semester and dates differ from the submitted copy', async () => {
    const user = userEvent.setup();
    const controller = serveCopyWizard();
    const created: { launch: LaunchResponse | null } = { launch: null };

    renderCopy(fieldsRoute, controller);
    const draft = await goToMaterialsStep(user);
    const otherSemester = draft.semester.startsWith('spring')
      ? `autumn-${draft.year}`
      : `spring-${draft.year}`;

    overrideCopy(
      controller,
      () => HttpResponse.error(),
      () => {
        created.launch = addCreatedCandidate(controller, COPY_LAUNCH_ID, {
          title: DRAFT_TITLE,
          year: Number(draft.year),
          semester: otherSemester,
          starts_on: `${draft.year}-09-01`,
          ends_on: `${draft.year}-12-20`,
        });
      },
    );

    await user.click(submitButton());
    await findRecoveryRegion();
    await checkAgain(user);

    expect(created.launch?.id).toBe(COPY_LAUNCH_ID);

    const recovery = recoveryRegion();

    expect(within(recovery).queryByRole('button', { name: CONFIRM_CANDIDATE })).toBeNull();
    expect(controller.copyPosts()).toBe(1);
    expect(controller.destinationReads()).toBe(0);
    expect(controller.log.paths('DELETE')).toHaveLength(0);
    expectNoCopySuccess();
  });

  it('stops before deleting a matching unselected row that belongs to another launch', async () => {
    const user = userEvent.setup();
    const destination = copiedMaterials().map((material) =>
      material.copied_from_material_id === 1002
        ? { ...material, launch_id: COPY_LAUNCH_ID + 40 }
        : material,
    );
    const controller = serveCopyWizard({ destinationMaterials: destination });

    renderCopy(fieldsRoute, controller);
    await goToMaterialsStep(user);

    // 1002 stays unselected, so its copy is the row the wizard would prune.
    await user.click(materialCheckbox(1002));
    await user.click(submitButton());

    await waitFor(() => {
      expect(
        screen.queryByTestId('copy-recovery') !== null ||
          screen.queryByText(/успешно создан/i) !== null,
      ).toBe(true);
    });

    expect(controller.copyPosts()).toBe(1);
    expect(controller.log.paths('DELETE')).toEqual([]);
    expectNoCopySuccess();

    const recovery = await findRecoveryRegion();

    expect(controller.materialDeletes()).toHaveLength(0);

    const reports = within(recovery).getAllByRole('status');

    expect(reports.some((node) => (node.textContent ?? '').trim().length > 0)).toBe(true);
  });
});
