import { screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { paths } from '../../routes/routes';
import {
  DRAFT_TITLE,
  MODULE_ID,
  SOURCE_LAUNCH_ID,
  TITLE_LABEL,
  SEMESTER_LABEL,
  SOURCE_LABEL,
  YEAR_LABEL,
  field,
  fieldValue,
  fillCopyFields,
  fieldsRoute,
  goToMaterialsStep,
  materialsRoute,
  nonCopyMutations,
  renderCopy,
  seasonChoice,
  selectSeasonChoice,
  serveCopyWizard,
  submitButton,
} from './copyFixtures';
import { currentLocation } from './locationProbe';

describe('copy launch — fields step (07)', () => {
  it('renders the copy heading, the subtitle and the read-only copy source', async () => {
    const controller = serveCopyWizard();

    renderCopy(fieldsRoute, controller);

    expect(await screen.findByRole('heading', { level: 1, name: 'Скопировать запуск' })).toBeInTheDocument();
    expect(
      screen.getByText('Перед созданием копии проверьте перенос данных и исключите устаревшие материалы'),
    ).toBeInTheDocument();

    await waitFor(() => expect(field(SOURCE_LABEL)).toHaveValue('Запуск 10'));
    expect(field(SOURCE_LABEL)).toHaveAttribute('readonly');
  });

  it('marks the active step and keeps the copied-as-is tabs disabled', async () => {
    const controller = serveCopyWizard();

    renderCopy(fieldsRoute, controller);

    const nav = await screen.findByRole('navigation', { name: 'Разделы формы' });
    const activeTab = within(nav).getByRole('link', { name: 'Основные сведения' });

    expect(activeTab).toHaveAttribute('aria-current', 'step');
    expect(within(nav).getByRole('link', { name: 'Материалы' })).toHaveAttribute(
      'href',
      paths.copyMaterials(MODULE_ID, SOURCE_LAUNCH_ID),
    );

    for (const copiedAsIs of ['Паспорт', 'Образовательный замысел', 'Проект']) {
      expect(within(nav).queryByRole('link', { name: copiedAsIs })).toBeNull();
      expect(within(nav).getByText(copiedAsIs).closest('[aria-disabled="true"]')).not.toBeNull();
    }
  });

  it('requires title, year and semester, keeps the draft default and starts with an empty year', async () => {
    const user = userEvent.setup();
    const controller = serveCopyWizard();

    renderCopy(fieldsRoute, controller);

    await screen.findByRole('heading', { level: 1, name: 'Скопировать запуск' });

    expect(field(TITLE_LABEL)).toBeRequired();
    expect(field(YEAR_LABEL)).toBeRequired();
    expect(field(SEMESTER_LABEL)).toBeRequired();
    expect(field(YEAR_LABEL)).toHaveValue('');
    expect(field(SEMESTER_LABEL)).toHaveValue('');
    expect(field('Статус')).toHaveValue('draft');
    expect(screen.getByRole('link', { name: 'Отмена' })).toHaveAttribute(
      'href',
      expect.stringMatching(/^\/modules\/1\?view=(cards|table)$/),
    );

    const choice = seasonChoice();

    await selectSeasonChoice(user, choice);
    expect(fieldValue(YEAR_LABEL)).toBe(choice.year);
    expect(fieldValue(SEMESTER_LABEL)).toBe(choice.season);
  });

  it('explains beside the submit action that the next step reviews materials', async () => {
    const controller = serveCopyWizard();

    renderCopy(fieldsRoute, controller);

    await screen.findByRole('heading', { level: 1, name: 'Скопировать запуск' });

    expect(submitButton()).toHaveTextContent('Создать копию');
    expect(screen.getByText(/следующ.*шаг/i)).toBeInTheDocument();
  });

  it('rejects a blank title locally and stays on step 07 without a request', async () => {
    const user = userEvent.setup();
    const controller = serveCopyWizard();

    renderCopy(fieldsRoute, controller);
    await screen.findByRole('heading', { level: 1, name: 'Скопировать запуск' });

    await selectSeasonChoice(user, seasonChoice());
    await user.click(submitButton());

    expect(field(TITLE_LABEL)).toHaveAttribute('aria-invalid', 'true');
    expect(currentLocation()).toBe(fieldsRoute);
    expect(controller.log.paths('POST')).toHaveLength(0);
    expect(nonCopyMutations(controller)).toEqual([]);
  });

  it('moves to the materials step without sending the copy POST', async () => {
    const user = userEvent.setup();
    const controller = serveCopyWizard();

    renderCopy(fieldsRoute, controller);

    await goToMaterialsStep(user);

    expect(currentLocation()).toBe(materialsRoute);
    expect(controller.copyPosts()).toBe(0);
    expect(controller.log.paths('POST')).toHaveLength(0);
    expect(nonCopyMutations(controller)).toEqual([]);
    expect(controller.log.requests.some((entry) => entry.path.startsWith('/stored-files'))).toBe(false);
  });

  it('cancel returns to the launch list of the module without writing to the API', async () => {
    const user = userEvent.setup();
    const controller = serveCopyWizard();

    renderCopy(fieldsRoute, controller);
    await screen.findByRole('heading', { level: 1, name: 'Скопировать запуск' });

    await user.click(screen.getByRole('link', { name: 'Отмена' }));

    await waitFor(() => expect(currentLocation()).toMatch(/^\/modules\/1(\?view=(cards|table))?$/));
    expect(controller.log.paths('POST')).toHaveLength(0);
    expect(nonCopyMutations(controller)).toEqual([]);
    expect(controller.log.requests.some((entry) => entry.path.startsWith('/stored-files'))).toBe(false);
  });

  it('keeps the typed title in the draft for the next step', async () => {
    const user = userEvent.setup();
    const controller = serveCopyWizard();

    renderCopy(fieldsRoute, controller);
    await screen.findByRole('heading', { level: 1, name: 'Скопировать запуск' });

    await fillCopyFields(user, { title: DRAFT_TITLE });
    await user.click(screen.getByRole('link', { name: 'Материалы' }));

    await screen.findByRole('heading', { name: 'Перенос материалов' });
    expect(currentLocation()).toBe(materialsRoute);
    expect(controller.copyPosts()).toBe(0);
  });
});
