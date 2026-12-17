import { screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import {
  fieldsRoute,
  goToMaterialsStep,
  makeMaterial,
  materialCheckbox,
  materialRow,
  materialsRoute,
  nonCopyMutations,
  renderCopy,
  selectionCount,
  serveCopyWizard,
  sortedMaterialIds,
  SOURCE_LAUNCH_ID,
  submitButton,
} from './copyFixtures';

describe('copy launch — material selection for a draft', () => {
  it('default-selects every eligible material once for a new draft', async () => {
    const user = userEvent.setup();
    const controller = serveCopyWizard();

    renderCopy(fieldsRoute, controller);
    await goToMaterialsStep(user);

    expect(selectionCount()).toHaveTextContent('Выбрано 3 из 3');
    expect(materialCheckbox(1001)).toBeChecked();
    expect(materialCheckbox(1002)).toBeChecked();
    expect(materialCheckbox(1003)).toBeChecked();
    expect(materialCheckbox(1004)).not.toBeChecked();
  });

  it('keeps the saved selection after a reload of the tab', async () => {
    const user = userEvent.setup();
    const controller = serveCopyWizard();

    const first = renderCopy(fieldsRoute, controller);
    await goToMaterialsStep(user);

    await user.click(materialCheckbox(1002));

    expect(selectionCount()).toHaveTextContent('Выбрано 2 из 3');

    first.unmount();

    renderCopy(materialsRoute, controller);

    await screen.findByRole('heading', { name: 'Перенос материалов' });
    await waitFor(() => expect(selectionCount()).toHaveTextContent('Выбрано 2 из 3'));

    expect(materialCheckbox(1002)).not.toBeChecked();
    expect(materialCheckbox(1001)).toBeChecked();
    expect(materialCheckbox(1003)).toBeChecked();
  });

  it('never auto-selects or counts rows added after the draft was saved', async () => {
    const user = userEvent.setup();
    const controller = serveCopyWizard();

    const first = renderCopy(fieldsRoute, controller);
    await goToMaterialsStep(user);

    await user.click(materialCheckbox(1002));
    expect(selectionCount()).toHaveTextContent('Выбрано 2 из 3');

    first.unmount();

    controller.state.sourceMaterials.push(
      makeMaterial(SOURCE_LAUNCH_ID, 1005, { title: 'Новый материал', kind: 'reading', position: 4 }),
    );

    renderCopy(materialsRoute, controller);

    await screen.findByRole('heading', { name: 'Перенос материалов' });
    await waitFor(() => expect(selectionCount()).toHaveTextContent('Выбрано 2 из 4'));

    expect(materialCheckbox(1005)).not.toBeChecked();
    expect(materialCheckbox(1002)).not.toBeChecked();

    await user.click(submitButton());
    await waitFor(() => expect(controller.copyPosts()).toBe(1));
    const body = controller.log.bodies('POST', `/launches/${SOURCE_LAUNCH_ID}/copy`)[0]!;
    expect(sortedMaterialIds(body)).toEqual([
      1001, 1003,
    ]);
    expect(nonCopyMutations(controller)).toEqual([]);
  });

  it('drops saved choices that are no longer eligible', async () => {
    const user = userEvent.setup();
    const controller = serveCopyWizard();

    const first = renderCopy(fieldsRoute, controller);
    await goToMaterialsStep(user);

    await user.click(materialCheckbox(1002));

    first.unmount();

    controller.state.sourceMaterials = controller.state.sourceMaterials.filter(
      (material) => material.id !== 1003,
    );

    renderCopy(materialsRoute, controller);

    await screen.findByRole('heading', { name: 'Перенос материалов' });
    await waitFor(() => expect(selectionCount()).toHaveTextContent('Выбрано 1 из 3'));

    expect(screen.queryByTestId('copy-material-1003')).toBeNull();
    expect(materialCheckbox(1001)).toBeChecked();
    expect(materialCheckbox(1002)).not.toBeChecked();

    await user.click(submitButton());
    await waitFor(() => expect(controller.copyPosts()).toBe(1));
    const body = controller.log.bodies('POST', `/launches/${SOURCE_LAUNCH_ID}/copy`)[0]!;
    expect(body.material_ids).toEqual([1001]);
    expect(nonCopyMutations(controller)).toEqual([]);
  });

  it('keeps the feedback row out of selection even after select all', async () => {
    const user = userEvent.setup();
    const controller = serveCopyWizard();

    renderCopy(fieldsRoute, controller);
    await goToMaterialsStep(user);

    await user.click(screen.getByRole('button', { name: /Выбрать все/i }));

    expect(selectionCount()).toHaveTextContent('Выбрано 3 из 3');
    expect(materialRow(1004)).toHaveTextContent('Не копируется');
    expect(materialCheckbox(1004)).toBeDisabled();
    expect(materialCheckbox(1004)).not.toBeChecked();
  });
});
