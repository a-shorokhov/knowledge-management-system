import { fireEvent, screen, waitFor, within } from '@testing-library/react';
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

describe('copy launch — canonical year derivation', () => {
  it('keeps year and season independent and updates the canonical semester suffix automatically', async () => {
    const user = userEvent.setup();
    const controller = serveCopyWizard();

    renderCopy(fieldsRoute, controller);
    await screen.findByRole('heading', { level: 1, name: 'Скопировать запуск' });

    const yearInput = field(YEAR_LABEL) as HTMLInputElement;
    const semester = field(SEMESTER_LABEL) as HTMLSelectElement;

    expect(yearInput).toHaveValue('');
    expect(semester).toHaveValue('');

    await user.type(field(TITLE_LABEL), 'Копия Запуска 10');
    await user.selectOptions(semester, 'spring');
    await user.type(yearInput, '2026');
    expect(yearInput).toHaveValue('2026');
    expect(semester).toHaveValue('spring');

    fireEvent.change(yearInput, { target: { value: '2027' } });
    expect(yearInput).toHaveValue('2027');
    expect(semester).toHaveValue('spring');

    await user.click(submitButton());
    await screen.findByRole('heading', { name: 'Перенос материалов' });
    await user.click(submitButton());

    await waitFor(() => expect(controller.copyPosts()).toBe(1));

    const body = controller.log.bodies('POST', '/launches/10/copy')[0]!;

    expect(body).toMatchObject({
      title: 'Копия Запуска 10',
      semester: 'spring-2027',
      year: 2027,
      status: 'draft',
    });
    expect(nonCopyMutations(controller)).toEqual([]);
  });

  it('offers placeholder, spring and autumn season options with year-aware labels and no custom semester', async () => {
    const user = userEvent.setup();
    const controller = serveCopyWizard();

    renderCopy(fieldsRoute, controller);
    await screen.findByRole('heading', { level: 1, name: 'Скопировать запуск' });

    const yearInput = field(YEAR_LABEL) as HTMLInputElement;

    expect(yearInput).toBeRequired();
    expect(yearInput).toHaveValue('');
    expect(yearInput).toHaveAttribute('inputmode', 'numeric');
    expect(yearInput).toHaveAttribute('maxlength', '4');
    expect(yearInput).toHaveAttribute('placeholder', 'ГГГГ');
    expect(field(SEMESTER_LABEL)).toBeRequired();

    expect(allSeasonOptions()).toEqual([
      { value: '', label: 'Выберите семестр...' },
      { value: 'spring', label: 'Весна' },
      { value: 'autumn', label: 'Осень' },
    ]);

    await user.selectOptions(field(SEMESTER_LABEL), 'spring');
    fireEvent.change(yearInput, { target: { value: '20a27' } });
    expect(yearInput).toHaveValue('2027');
    expect(allSeasonOptions()).toEqual([
      { value: '', label: 'Выберите семестр...' },
      { value: 'spring', label: '2027 Весна' },
      { value: 'autumn', label: '2027 Осень' },
    ]);

    expect(allSeasonOptions().some((option) => !['', 'spring', 'autumn'].includes(option.value))).toBe(false);
    expect(screen.queryByRole('option', { name: /Другой семестр/i })).toBeNull();
    expect(screen.queryByLabelText('Свой семестр')).toBeNull();
  });

  it('does not override the semester suffix with date years, including cross-year dates', async () => {
    const user = userEvent.setup();
    const controller = serveCopyWizard();

    renderCopy(fieldsRoute, controller);
    await screen.findByRole('heading', { level: 1, name: 'Скопировать запуск' });

    const year = '2026';

    await user.type(field(TITLE_LABEL), 'Копия Запуска 10');
    await user.selectOptions(field(SEMESTER_LABEL), 'autumn');
    fireEvent.change(field(YEAR_LABEL), { target: { value: year } });
    setFieldValue(STARTS_LABEL, `20-12-${year}`);
    setFieldValue(ENDS_LABEL, `15-01-${String(Number(year) + 1)}`);

    expect(fieldValue(YEAR_LABEL)).toBe(year);
    expect(fieldValue(SEMESTER_LABEL)).toBe('autumn');
    expect(fieldValue(STARTS_LABEL)).toBe(`20-12-${year}`);
    expect(fieldValue(ENDS_LABEL)).toBe(`15-01-${String(Number(year) + 1)}`);
    expect(field(YEAR_LABEL)).not.toHaveAttribute('aria-invalid', 'true');
    expect(field(SEMESTER_LABEL)).not.toHaveAttribute('aria-invalid', 'true');

    await user.click(submitButton());

    await screen.findByRole('heading', { name: 'Перенос материалов' });
    expect(currentLocation()).toBe(materialsRoute);
    expect(controller.copyPosts()).toBe(0);
  });

  it('requires a season and validates the year range locally before submitting', async () => {
    const user = userEvent.setup();
    const controller = serveCopyWizard();

    renderCopy(fieldsRoute, controller);
    await screen.findByRole('heading', { level: 1, name: 'Скопировать запуск' });

    const yearInput = field(YEAR_LABEL) as HTMLInputElement;
    const semester = field(SEMESTER_LABEL) as HTMLSelectElement;

    await user.type(field(TITLE_LABEL), 'Копия Запуска 10');
    await user.click(submitButton());

    expect(currentLocation()).toBe(fieldsRoute);
    expect(controller.copyPosts()).toBe(0);
    expect(controller.log.paths('POST')).toHaveLength(0);
    expect(semester).toHaveAttribute('aria-invalid', 'true');
    expect(yearInput).toHaveAttribute('aria-invalid', 'true');

    await user.selectOptions(semester, 'autumn');
    await user.click(submitButton());
    expect(currentLocation()).toBe(fieldsRoute);
    expect(yearInput).toHaveAttribute('aria-invalid', 'true');
    expect(semester).not.toHaveAttribute('aria-invalid', 'true');

    fireEvent.change(yearInput, { target: { value: '999' } });
    expect(fieldValue(YEAR_LABEL)).toBe('999');
    await user.click(submitButton());

    expect(currentLocation()).toBe(fieldsRoute);
    expect(yearInput).toHaveAttribute('aria-invalid', 'true');
    expect(semester).not.toHaveAttribute('aria-invalid', 'true');
    expect(controller.copyPosts()).toBe(0);

    fireEvent.change(yearInput, { target: { value: '1000' } });
    expect(fieldValue(YEAR_LABEL)).toBe('1000');
    await user.click(submitButton());

    await screen.findByRole('heading', { name: 'Перенос материалов' });
    expect(currentLocation()).toBe(materialsRoute);
    expect(controller.copyPosts()).toBe(0);
  });

  it('reconciles a changed and reloaded canonical semester with its year on the wire', async () => {
    const user = userEvent.setup();
    const controller = serveCopyWizard();

    const first = renderCopy(fieldsRoute, controller);
    await screen.findByRole('heading', { level: 1, name: 'Скопировать запуск' });

    const yearInput = field(YEAR_LABEL) as HTMLInputElement;
    const semester = field(SEMESTER_LABEL) as HTMLSelectElement;

    await user.type(field(TITLE_LABEL), 'Копия Запуска 10');
    await user.selectOptions(semester, 'spring');
    await user.type(yearInput, '2026');
    fireEvent.change(yearInput, { target: { value: '2027' } });
    await user.selectOptions(semester, 'autumn');

    expect(semester).toHaveValue('autumn');
    expect(yearInput).toHaveValue('2027');

    first.unmount();

    renderCopy(fieldsRoute, controller);
    await screen.findByRole('heading', { level: 1, name: 'Скопировать запуск' });

    await waitFor(() => expect(fieldValue(TITLE_LABEL)).toBe('Копия Запуска 10'));
    expect(fieldValue(SEMESTER_LABEL)).toBe('autumn');
    expect(fieldValue(YEAR_LABEL)).toBe('2027');

    await user.click(submitButton());
    await screen.findByRole('heading', { name: 'Перенос материалов' });
    await user.click(submitButton());

    await waitFor(() => expect(controller.copyPosts()).toBe(1));

    const body = controller.log.bodies('POST', '/launches/10/copy')[0]!;

    expect(body).toMatchObject({
      title: 'Копия Запуска 10',
      semester: 'autumn-2027',
      year: 2027,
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
