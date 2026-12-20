import { screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { paths } from '../../routes/routes';
import {
  DRAFT_TITLE,
  ENDS_LABEL,
  SEMESTER_LABEL,
  STARTS_LABEL,
  TITLE_LABEL,
  YEAR_LABEL,
  field,
  fieldValue,
  fieldsRoute,
  makeLaunch,
  makeModule,
  otherTeacher,
  renderCopy,
  seasonChoice,
  selectSeasonChoice,
  serveCopyWizard,
  setFieldValue,
} from './copyFixtures';

describe('copy launch — draft persistence', () => {
  it('keeps the entered values when switching between the wizard steps', async () => {
    const user = userEvent.setup();
    const controller = serveCopyWizard();

    renderCopy(fieldsRoute, controller);
    await screen.findByRole('heading', { level: 1, name: 'Скопировать запуск' });

    const choice = seasonChoice();

    await user.type(field(TITLE_LABEL), DRAFT_TITLE);
    await selectSeasonChoice(user, choice);
    await user.click(screen.getByRole('link', { name: 'Материалы' }));
    await screen.findByRole('heading', { name: 'Перенос материалов' });
    await user.click(screen.getByRole('link', { name: 'Основные сведения' }));
    await screen.findByRole('heading', { level: 1, name: 'Скопировать запуск' });

    await waitFor(() => expect(fieldValue(TITLE_LABEL)).toBe(DRAFT_TITLE));
    expect(fieldValue(SEMESTER_LABEL)).toBe(choice.season);
    expect(fieldValue(YEAR_LABEL)).toBe(choice.year);
    expect(fieldValue(STARTS_LABEL)).toBe('');
    expect(fieldValue(ENDS_LABEL)).toBe('');
  });

  it('restores the draft after a reload of the tab', async () => {
    const user = userEvent.setup();
    const controller = serveCopyWizard();

    const firstRender = renderCopy(fieldsRoute, controller);
    await screen.findByRole('heading', { level: 1, name: 'Скопировать запуск' });

    const choice = seasonChoice();

    await user.type(field(TITLE_LABEL), DRAFT_TITLE);
    await selectSeasonChoice(user, choice);
    setFieldValue(STARTS_LABEL, '01-02-2026');
    setFieldValue(ENDS_LABEL, '15-03-2026');

    firstRender.unmount();

    renderCopy(fieldsRoute, controller);
    await screen.findByRole('heading', { level: 1, name: 'Скопировать запуск' });

    await waitFor(() => expect(fieldValue(TITLE_LABEL)).toBe(DRAFT_TITLE));
    expect(fieldValue(SEMESTER_LABEL)).toBe(choice.season);
    expect(fieldValue(YEAR_LABEL)).toBe(choice.year);
    expect(fieldValue(STARTS_LABEL)).toBe('01-02-2026');
    expect(fieldValue(ENDS_LABEL)).toBe('15-03-2026');
  });

  it('never restores a draft for another account, module or source', async () => {
    const user = userEvent.setup();
    const controller = serveCopyWizard();

    const firstRender = renderCopy(fieldsRoute, controller);
    await screen.findByRole('heading', { level: 1, name: 'Скопировать запуск' });
    await user.type(field(TITLE_LABEL), DRAFT_TITLE);
    await selectSeasonChoice(user, seasonChoice());

    firstRender.unmount();

    controller.state.modules.push(makeModule(2, { owner_id: otherTeacher.id, title: 'Другой модуль' }));
    controller.state.launches.push(makeLaunch(2, 11, { title: 'Запуск 11' }));

    renderCopy(paths.copyFields(2, 11), controller, otherTeacher);

    await screen.findByRole('heading', { level: 1, name: 'Скопировать запуск' });

    expect(fieldValue(TITLE_LABEL)).toBe('');
    expect(fieldValue(SEMESTER_LABEL)).toBe('');
    expect(fieldValue(YEAR_LABEL)).toBe('');
  });
});
