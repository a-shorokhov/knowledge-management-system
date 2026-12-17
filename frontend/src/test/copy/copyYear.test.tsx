import { screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { paths } from '../../routes/routes';
import {
  ENDS_LABEL,
  SEMESTER_LABEL,
  STARTS_LABEL,
  TITLE_LABEL,
  YEAR_LABEL,
  expectNoCopySuccess,
  field,
  fieldValue,
  fieldsRoute,
  goToMaterialsStep,
  materialsRoute,
  nonCopyMutations,
  renderCopy,
  seasonChoice,
  serveCopyWizard,
  setFieldValue,
  submitButton,
} from './copyFixtures';
import { currentLocation } from './locationProbe';

interface SeasonOption {
  value: string;
  label: string;
}

function allSeasonOptions(): SeasonOption[] {
  return within(field(SEMESTER_LABEL) as HTMLSelectElement)
    .getAllByRole('option')
    .map((option) => ({
      value: (option as HTMLOptionElement).value,
      label: (option.textContent ?? '').trim(),
    }));
}

function canonicalSeasonOptions(): SeasonOption[] {
  return allSeasonOptions().filter((option) => option.value !== '');
}

function encodedYear(option: SeasonOption): string {
  return option.value.split('-')[1] ?? '';
}

describe('copy launch — canonical year derivation', () => {
  it('fills the year encoded by the selected canonical semester', async () => {
    const user = userEvent.setup();
    const controller = serveCopyWizard();

    renderCopy(fieldsRoute, controller);
    await screen.findByRole('heading', { level: 1, name: 'Скопировать запуск' });

    const options = canonicalSeasonOptions();
    const distinctYears = options.filter(
      (option, index) => options.findIndex((other) => encodedYear(other) === encodedYear(option)) === index,
    );

    expect(distinctYears.length).toBeGreaterThanOrEqual(2);

    for (const option of distinctYears.slice(0, 2)) {
      await user.selectOptions(field(SEMESTER_LABEL), option.value);
      expect(fieldValue(YEAR_LABEL)).toBe(encodedYear(option));
    }
  });

  it('offers spring and autumn canonical codes without a custom semester option', async () => {
    const controller = serveCopyWizard();

    renderCopy(fieldsRoute, controller);
    await screen.findByRole('heading', { level: 1, name: 'Скопировать запуск' });

    const options = canonicalSeasonOptions();

    expect(options.length).toBeGreaterThanOrEqual(2);

    for (const option of options) {
      expect(option.value).toMatch(/^(spring|autumn)-\d{4}$/);
      expect(option.label).toMatch(/^(Весна|Осень) \d{4}$/);

      const [season, year] = option.label.split(' ');

      expect(option.value).toBe(`${season === 'Весна' ? 'spring' : 'autumn'}-${year}`);
    }

    expect(options.some((option) => option.value.startsWith('spring-'))).toBe(true);
    expect(options.some((option) => option.value.startsWith('autumn-'))).toBe(true);
    expect(new Set(options.map(encodedYear)).size).toBeGreaterThan(1);

    expect(allSeasonOptions().some((option) => option.value === 'custom')).toBe(false);
    expect(screen.queryByRole('option', { name: /Другой семестр/i })).toBeNull();
    expect(screen.queryByLabelText('Свой семестр')).toBeNull();
  });

  it('does not override the semester suffix with date years, including cross-year dates', async () => {
    const user = userEvent.setup();
    const controller = serveCopyWizard();

    renderCopy(fieldsRoute, controller);
    await screen.findByRole('heading', { level: 1, name: 'Скопировать запуск' });

    const choice = seasonChoice();

    await user.type(field(TITLE_LABEL), 'Копия Запуска 10');
    await user.selectOptions(field(SEMESTER_LABEL), choice.value);
    setFieldValue(STARTS_LABEL, `${choice.year}-12-20`);
    setFieldValue(ENDS_LABEL, `${String(Number(choice.year) + 1)}-01-15`);

    expect(fieldValue(YEAR_LABEL)).toBe(choice.year);
    expect(field(YEAR_LABEL)).not.toHaveAttribute('aria-invalid', 'true');

    await user.click(submitButton());

    await screen.findByRole('heading', { name: 'Перенос материалов' });
    expect(currentLocation()).toBe(materialsRoute);
    expect(controller.copyPosts()).toBe(0);
  });

  it('cannot submit a semester/year mismatch', async () => {
    const user = userEvent.setup();
    const controller = serveCopyWizard();

    renderCopy(fieldsRoute, controller);
    await screen.findByRole('heading', { level: 1, name: 'Скопировать запуск' });

    const choice = seasonChoice();
    const yearInput = field(YEAR_LABEL) as HTMLInputElement;

    await user.type(field(TITLE_LABEL), 'Копия Запуска 10');
    await user.selectOptions(field(SEMESTER_LABEL), choice.value);
    expect(fieldValue(YEAR_LABEL)).toBe(choice.year);

    const editable = !yearInput.readOnly && !yearInput.disabled;

    if (editable) {
      setFieldValue(YEAR_LABEL, String(Number(choice.year) + 1));
    }

    await user.click(submitButton());

    if (currentLocation() === fieldsRoute) {
      expect(controller.copyPosts()).toBe(0);
      expect(fieldValue(YEAR_LABEL)).not.toBe('');

      const currentYear = fieldValue(YEAR_LABEL);

      if (currentYear !== choice.year) {
        expect(field(YEAR_LABEL)).toHaveAttribute('aria-invalid', 'true');
      }

      return;
    }

    expect(currentLocation()).toBe(materialsRoute);

    await user.click(submitButton());
    await waitFor(() => expect(controller.copyPosts()).toBe(1));

    const body = controller.log.bodies('POST', '/launches/10/copy')[0]!;

    expect(body.semester).toBe(choice.value);
    expect(body.year).toBe(Number(choice.year));
    expect(nonCopyMutations(controller)).toEqual([]);
  });

  it('reconciles a changed and reloaded canonical semester with its year on the wire', async () => {
    const user = userEvent.setup();
    const controller = serveCopyWizard();

    const first = renderCopy(fieldsRoute, controller);
    await screen.findByRole('heading', { level: 1, name: 'Скопировать запуск' });

    const initial = seasonChoice();
    const changed =
      canonicalSeasonOptions().find(
        (option) => option.value.startsWith('autumn-') && encodedYear(option) !== initial.year,
      ) ?? canonicalSeasonOptions().find((option) => option.value.startsWith('autumn-'));

    if (!changed) {
      throw new Error('no autumn semester option is available');
    }

    await user.type(field(TITLE_LABEL), 'Копия Запуска 10');
    await user.selectOptions(field(SEMESTER_LABEL), changed.value);

    expect(fieldValue(SEMESTER_LABEL)).toBe(changed.value);
    expect(fieldValue(YEAR_LABEL)).toBe(encodedYear(changed));

    first.unmount();

    renderCopy(fieldsRoute, controller);
    await screen.findByRole('heading', { level: 1, name: 'Скопировать запуск' });

    await waitFor(() => expect(fieldValue(TITLE_LABEL)).toBe('Копия Запуска 10'));
    expect(fieldValue(SEMESTER_LABEL)).toBe(changed.value);
    expect(fieldValue(YEAR_LABEL)).toBe(encodedYear(changed));

    await user.click(submitButton());
    await screen.findByRole('heading', { name: 'Перенос материалов' });
    await user.click(submitButton());

    await waitFor(() => expect(controller.copyPosts()).toBe(1));

    const body = controller.log.bodies('POST', '/launches/10/copy')[0]!;

    expect(body).toMatchObject({
      title: 'Копия Запуска 10',
      semester: changed.value,
      year: Number(encodedYear(changed)),
      status: 'draft',
    });
    expect(nonCopyMutations(controller)).toEqual([]);
  });

  it('displays a server INVALID_LAUNCH_SEMESTER business error inline without success or mutations', async () => {
    const user = userEvent.setup();
    const controller = serveCopyWizard({
      copyFailures: [
        {
          status: 422,
          code: 'INVALID_LAUNCH_SEMESTER',
          message: 'Семестр не соответствует году запуска',
          field: 'semester',
        },
      ],
    });

    renderCopy(fieldsRoute, controller);
    await goToMaterialsStep(user);
    await user.click(submitButton());

    await waitFor(() => expect(controller.copyPosts()).toBe(1));

    expect(
      await screen.findByText(/Семестр не соответствует году запуска|семестр.*год запуска/i),
    ).toBeInTheDocument();
    expectNoCopySuccess();
    expect(currentLocation()).not.toBe(paths.launches(1, 'table'));
    expect(controller.destinationReads()).toBe(0);
    expect(nonCopyMutations(controller)).toEqual([]);

    const semesterField = screen.queryByLabelText(SEMESTER_LABEL);

    if (semesterField) {
      expect(semesterField).toHaveAttribute('aria-invalid', 'true');
    }
  });
});
