import { screen, waitFor, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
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
  field,
  fieldValue,
  fieldsRoute,
  findRecoveryRegion,
  goToMaterialsStep,
  materialCheckbox,
  materialsRoute,
  renderCopy,
  seasonChoice,
  selectionCount,
  serveCopyWizard,
  submitButton,
  toMaterialMap,
} from './copyFixtures';
import { currentLocation } from './locationProbe';

/**
 * Recovery resumes on its own after the reload; an offered «Проверить снова» may
 * be clicked harmlessly while that read is already running.
 */
async function nudgeRecovery(user: UserEvent): Promise<void> {
  for (const region of screen.queryAllByTestId('copy-recovery')) {
    const control = within(region).queryByRole('button', { name: /проверить|повтор|продолж/i });

    if (control) {
      await user.click(control);

      return;
    }
  }
}

/**
 * R07: leaving a committed copy attempt is not a discard, and leaving a dirty
 * pre-submit draft asks first instead of quietly throwing the input away.
 */
describe('copy launch — leaving the wizard', () => {
  it('restores the submitted subset after leaving with «Отмена» and finishes with one copy POST', async () => {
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
    expect(selectionCount()).toHaveTextContent('Выбрано 2 из 3');

    await user.click(submitButton());
    await findRecoveryRegion();
    expect(controller.copyPosts()).toBe(1);

    await user.click(screen.getByRole('link', { name: 'Отмена' }));
    await waitFor(() => expect(currentLocation()).toMatch(/^\/modules\/1(\?view=(cards|table))?$/));

    first.unmount();

    renderCopy(materialsRoute, controller);
    await screen.findByRole('heading', { name: 'Перенос материалов' });

    await waitFor(() => expect(selectionCount()).toHaveTextContent('Выбрано 2 из 3'));

    await nudgeRecovery(user);
    await screen.findByText(/успешно создан/i);

    expect(controller.copyPosts()).toBe(1);
    expect(controller.materialDeletes()).toEqual([2102]);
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

    await user.click(
      within(confirmation as HTMLElement).getByRole('button', { name: 'Отмена' }),
    );

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    expect(currentLocation()).toBe(fieldsRoute);
    expect(fieldValue(TITLE_LABEL)).toBe(DRAFT_TITLE);
    expect(fieldValue(SEMESTER_LABEL)).toBe(choice.value);
    expect(controller.log.paths('POST')).toHaveLength(0);
    expect(controller.log.paths('DELETE')).toHaveLength(0);
  });
});
