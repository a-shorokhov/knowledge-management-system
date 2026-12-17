import { screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';

import { server } from '../server';
import {
  API,
  COPY_LAUNCH_ID,
  DRAFT_TITLE,
  SEMESTER_LABEL,
  TITLE_LABEL,
  YEAR_LABEL,
  field,
  fieldValue,
  fieldsRoute,
  goToMaterialsStep,
  materialCheckbox,
  materialsRoute,
  nonCopyMutations,
  renderCopy,
  seasonChoice,
  selectionCount,
  serveCopyWizard,
  sortedMaterialIds,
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

/**
 * R07: leaving a committed copy attempt is not a discard, and leaving a dirty
 * pre-submit draft asks first instead of quietly throwing the input away.
 */
describe('copy launch — leaving the wizard', () => {
  it('resumes only the existing submission after leaving while destination readback is pending', async () => {
    const user = userEvent.setup();
    const controller = serveCopyWizard();
    const gate = deferred();
    let destinationReads = 0;

    server.use(
      http.get(`${API}/launches/${COPY_LAUNCH_ID}/materials`, async ({ request }) => {
        await controller.log.record(request);
        destinationReads += 1;
        await gate.promise;

        return HttpResponse.json(toMaterialMap(controller.state.destinationMaterials));
      }),
    );

    const first = renderCopy(fieldsRoute, controller);
    await goToMaterialsStep(user);

    await user.click(materialCheckbox(1002));
    expect(selectionCount()).toHaveTextContent('Выбрано 2 из 3');

    await user.click(submitButton());

    await waitFor(() => expect(controller.copyPosts()).toBe(1));
    await waitFor(() => expect(destinationReads).toBeGreaterThanOrEqual(1));

    await user.click(screen.getByRole('link', { name: 'Отмена' }));
    await waitFor(() => expect(currentLocation()).toMatch(/^\/modules\/1(\?view=(cards|table))?$/));

    first.unmount();

    renderCopy(materialsRoute, controller);
    await screen.findByRole('heading', { name: 'Перенос материалов' });

    await waitFor(() => expect(selectionCount()).toHaveTextContent('Выбрано 2 из 3'));
    expect(materialCheckbox(1001)).toBeChecked();
    expect(materialCheckbox(1002)).not.toBeChecked();
    expect(materialCheckbox(1003)).toBeChecked();

    gate.resolve();

    await screen.findByText(/успешно создан/i);
    expect(controller.copyPosts()).toBe(1);

    const body = controller.log.bodies('POST', '/launches/10/copy')[0]!;

    expect(sortedMaterialIds(body)).toEqual([
      1001, 1003,
    ]);
    expect(controller.state.destinationMaterials.map((material) => material.id).sort((left, right) => left - right)).toEqual([
      2101, 2103,
    ]);
    expect(nonCopyMutations(controller)).toEqual([]);
  });

  it('asks before discarding a dirty draft and keeps the values when the confirmation is dismissed', async () => {
    const user = userEvent.setup();
    const controller = serveCopyWizard();

    renderCopy(fieldsRoute, controller);
    await screen.findByRole('heading', { level: 1, name: 'Скопировать запуск' });

    const choice = seasonChoice();

    await user.type(field(TITLE_LABEL), DRAFT_TITLE);
    await user.selectOptions(field(SEMESTER_LABEL), choice.value);

    await user.click(screen.getByRole('link', { name: 'Отмена' }));

    const confirmation = screen.queryByRole('dialog');

    expect(confirmation).not.toBeNull();
    expect(currentLocation()).toBe(fieldsRoute);

    await user.click(within(confirmation as HTMLElement).getByRole('button', { name: 'Отмена' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    expect(currentLocation()).toBe(fieldsRoute);
    expect(fieldValue(TITLE_LABEL)).toBe(DRAFT_TITLE);
    expect(fieldValue(SEMESTER_LABEL)).toBe(choice.value);
    expect(fieldValue(YEAR_LABEL)).toBe(choice.year);
    expect(controller.copyPosts()).toBe(0);
    expect(nonCopyMutations(controller)).toEqual([]);
  });
});
