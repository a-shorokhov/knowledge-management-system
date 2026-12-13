import { screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import {
  ENDS_LABEL,
  SEMESTER_LABEL,
  STARTS_LABEL,
  TITLE_LABEL,
  YEAR_LABEL,
  field,
  fieldValue,
  fieldsRoute,
  materialsRoute,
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

function seasonOptions(): SeasonOption[] {
  return within(field(SEMESTER_LABEL) as HTMLSelectElement)
    .getAllByRole('option')
    .map((option) => ({
      value: (option as HTMLOptionElement).value,
      label: (option.textContent ?? '').trim(),
    }))
    .filter((option) => /^(Весна|Осень) \d{4}$/.test(option.label));
}

function encodedYear(option: SeasonOption): string {
  return option.label.split(' ')[1] ?? '';
}

describe('copy launch — year derivation', () => {
  it('fills the year encoded by the selected semester', async () => {
    const user = userEvent.setup();
    const controller = serveCopyWizard();

    renderCopy(fieldsRoute, controller);
    await screen.findByRole('heading', { level: 1, name: 'Скопировать запуск' });

    const options = seasonOptions();
    const distinctYears = options.filter(
      (option, index) => options.findIndex((other) => encodedYear(other) === encodedYear(option)) === index,
    );

    expect(distinctYears.length).toBeGreaterThanOrEqual(2);

    for (const option of distinctYears.slice(0, 2)) {
      await user.selectOptions(field(SEMESTER_LABEL), option.value);
      expect(fieldValue(YEAR_LABEL)).toBe(encodedYear(option));
    }
  });

  it('offers spring and autumn codes backed by their encoded years, not one hard-coded year', async () => {
    const controller = serveCopyWizard();

    renderCopy(fieldsRoute, controller);
    await screen.findByRole('heading', { level: 1, name: 'Скопировать запуск' });

    const options = seasonOptions();

    for (const option of options) {
      const [season, year] = option.label.split(' ');

      expect(option.value).toBe(`${season === 'Весна' ? 'spring' : 'autumn'}-${year}`);
    }

    const labels = options.map((option) => option.value);
    const years = new Set(options.map(encodedYear));

    expect(labels.some((value) => value.startsWith('spring-'))).toBe(true);
    expect(labels.some((value) => value.startsWith('autumn-'))).toBe(true);
    expect(years.size).toBeGreaterThan(1);
  });

  it('derives the year from a sole date year when the semester encodes none', async () => {
    const user = userEvent.setup();
    const controller = serveCopyWizard();

    renderCopy(fieldsRoute, controller);
    await screen.findByRole('heading', { level: 1, name: 'Скопировать запуск' });

    await user.type(field(TITLE_LABEL), 'Копия Запуска 10');
    setFieldValue(STARTS_LABEL, '2026-02-01');
    setFieldValue(ENDS_LABEL, '2026-03-15');

    expect(fieldValue(YEAR_LABEL)).toBe('2026');
  });

  it('requires an explicit year when the semester and cross-year dates disagree', async () => {
    const user = userEvent.setup();
    const controller = serveCopyWizard();

    renderCopy(fieldsRoute, controller);
    await screen.findByRole('heading', { level: 1, name: 'Скопировать запуск' });

    const choice = seasonChoice();

    await user.type(field(TITLE_LABEL), 'Копия Запуска 10');
    await user.selectOptions(field(SEMESTER_LABEL), choice.value);
    setFieldValue(STARTS_LABEL, `${choice.year}-12-20`);
    setFieldValue(ENDS_LABEL, `${Number(choice.year) + 1}-01-15`);

    await user.click(submitButton());

    expect(fieldValue(YEAR_LABEL)).toBe('');
    expect(field(YEAR_LABEL)).toHaveAttribute('aria-invalid', 'true');
    expect(currentLocation()).toBe(fieldsRoute);
    expect(controller.copyPosts()).toBe(0);
  });

  it('sends the wizard on to the materials step once a year is chosen explicitly', async () => {
    const user = userEvent.setup();
    const controller = serveCopyWizard();

    renderCopy(fieldsRoute, controller);
    await screen.findByRole('heading', { level: 1, name: 'Скопировать запуск' });

    const choice = seasonChoice();

    await user.type(field(TITLE_LABEL), 'Копия Запуска 10');
    await user.selectOptions(field(SEMESTER_LABEL), choice.value);
    setFieldValue(STARTS_LABEL, `${choice.year}-12-20`);
    setFieldValue(ENDS_LABEL, `${Number(choice.year) + 1}-01-15`);
    setFieldValue(YEAR_LABEL, String(Number(choice.year) + 1));

    await user.click(submitButton());

    await screen.findByRole('heading', { name: 'Перенос материалов' });
    expect(currentLocation()).toBe(materialsRoute);
    expect(controller.copyPosts()).toBe(0);
  });
});
