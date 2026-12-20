import { screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { LoginPage } from '../../pages/LoginPage';
import { paths } from '../../routes/routes';
import { renderWithProviders } from '../renderWithProviders';
import {
  makeMaterial,
  MODULE_ID,
  renderApp,
  serveModuleArea,
  SOURCE_LAUNCH_ID,
  WORKSPACE_LAUNCH_ID,
  workspacePaths,
} from './a11yFixtures';

describe('accessible labels', () => {
  it('labels the login fields with the username wording and browser hints', () => {
    renderWithProviders(<LoginPage />, { route: paths.login() });

    const username = screen.getByLabelText('Имя пользователя');
    const password = screen.getByLabelText('Пароль');

    expect(username).toHaveAttribute('autocomplete', 'username');
    expect(password).toHaveAttribute('autocomplete', 'current-password');
    expect(screen.getByRole('button', { name: 'Войти' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Электронная почта')).not.toBeInTheDocument();
  });

  it('switches the password visibility control name instead of using an icon-only name', async () => {
    const user = userEvent.setup();
    renderWithProviders(<LoginPage />, { route: paths.login() });

    const password = screen.getByLabelText('Пароль');
    const toggle = screen.getByRole('button', { name: 'Показать пароль' });

    expect(password).toHaveAttribute('type', 'password');
    await user.click(toggle);

    expect(password).toHaveAttribute('type', 'text');
    expect(screen.getByRole('button', { name: 'Скрыть пароль' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('names the module search field and exposes Library and Assistant links', async () => {
    serveModuleArea();
    renderApp(paths.modules());

    expect(await screen.findByRole('searchbox', { name: 'Поиск модулей' })).toHaveAttribute(
      'placeholder',
      'Поиск...',
    );
    expect(screen.getByRole('button', { name: 'Создать модуль' })).toBeInTheDocument();

    const navigation = screen.getByRole('navigation', { name: 'Основная навигация' });
    expect(within(navigation).getByRole('link', { name: 'Модули' })).toBeInTheDocument();
    expect(within(navigation).getByRole('link', { name: 'Библиотека' })).toHaveAttribute('href', '/library');
    expect(within(navigation).getByRole('link', { name: 'Ассистент' })).toHaveAttribute('href', '/assistant');
  });

  it('labels every copy form control and marks the non-editable tabs disabled', async () => {
    serveModuleArea();
    renderApp(paths.copyFields(MODULE_ID, SOURCE_LAUNCH_ID));

    for (const label of [
      'Название запуска',
      'Семестр',
      'Год',
      'Дата начала',
      'Дата окончания',
      'Статус',
      'Участники',
      'Описание запуска',
      'Что изменилось',
      'Причина изменений',
    ]) {
      expect(await screen.findByLabelText(label)).toBeInTheDocument();
    }

    expect(screen.getByLabelText('Источник копирования')).toHaveAttribute('readonly');
    expect(screen.getByRole('link', { name: 'Основные сведения' })).toHaveAttribute('aria-current', 'step');

    for (const disabledTab of ['Паспорт', 'Образовательный замысел', 'Проект']) {
      expect(screen.queryByRole('link', { name: disabledTab })).not.toBeInTheDocument();
      expect(screen.getByText(disabledTab)).toHaveAttribute('aria-disabled', 'true');
    }
  });

  it('prefills the read-only copy source with the source launch title', async () => {
    serveModuleArea();
    renderApp(paths.copyFields(MODULE_ID, SOURCE_LAUNCH_ID));

    expect(await screen.findByLabelText('Источник копирования')).toHaveValue('Запуск 10');
  });

  it('names material checkboxes by title and filename and disables feedback rows', async () => {
    const user = userEvent.setup();
    const materials = [
      makeMaterial(SOURCE_LAUNCH_ID, 1001, {
        title: 'Программа',
        position: 0,
        file: { original_filename: 'plan.txt' },
      }),
      makeMaterial(SOURCE_LAUNCH_ID, 1002, {
        title: 'Чтение',
        kind: 'reading',
        position: 1,
        stored_file_id: 9102,
      }),
      makeMaterial(SOURCE_LAUNCH_ID, 1003, {
        title: 'Обратная связь',
        kind: 'feedback',
        position: 2,
        stored_file_id: 9103,
      }),
    ];

    serveModuleArea({ materials: { [SOURCE_LAUNCH_ID]: materials } });
    renderApp(paths.copyFields(MODULE_ID, SOURCE_LAUNCH_ID));

    await screen.findByRole('heading', { level: 1, name: 'Скопировать запуск' });
    await user.click(screen.getByRole('link', { name: 'Материалы' }));

    const program = await screen.findByRole('checkbox', { name: 'Программа (plan.txt)' });
    await user.click(screen.getByRole('button', { name: 'Снять выбор' }));
    await user.click(program);

    expect(program).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Чтение (file-9102.txt)' })).not.toBeChecked();

    const feedback = screen.getByRole('checkbox', { name: /Обратная связь/ });
    expect(feedback).toBeDisabled();
    expect(feedback).not.toBeChecked();
    expect(screen.getByText('Не копируется')).toBeInTheDocument();
    expect(screen.getByText('Выбрано 1 из 2')).toBeInTheDocument();
  });

  it('exposes Library and Assistant and labels the workspace tabs on a launch route', async () => {
    serveModuleArea();
    renderApp(workspacePaths.overview(MODULE_ID, WORKSPACE_LAUNCH_ID));

    expect(
      await screen.findByRole('heading', { level: 1, name: `Запуск ${WORKSPACE_LAUNCH_ID}` }),
    ).toBeInTheDocument();

    const navigation = screen.getByRole('navigation', { name: 'Основная навигация' });
    expect(within(navigation).getByRole('link', { name: 'Модули' })).toBeInTheDocument();
    expect(within(navigation).getByRole('link', { name: 'Библиотека' })).toHaveAttribute('href', '/library');
    expect(within(navigation).getByRole('link', { name: 'Ассистент' })).toHaveAttribute('href', '/assistant');

    const tabs =
      screen.queryByRole('navigation', { name: 'Разделы запуска' }) ??
      screen.queryByRole('tablist', { name: 'Разделы запуска' });
    expect(tabs).not.toBeNull();

    for (const label of [
      'Основные сведения',
      'Форма запуска',
      'Разделы и материалы',
      'Заметки',
      'Рефлексия',
    ]) {
      const group = tabs as unknown as HTMLElement;
      const link = within(group).queryByRole('link', { name: label });
      const tab = link ?? within(group).getByRole('tab', { name: label });
      expect(tab).toBeInTheDocument();
    }

    const tabsGroup = tabs as unknown as HTMLElement;
    expect(within(tabsGroup).queryByRole('tab', { name: /Библиотек/i })).not.toBeInTheDocument();
    expect(within(tabsGroup).queryByRole('link', { name: /Библиотек/i })).not.toBeInTheDocument();
    expect(within(tabsGroup).queryByRole('tab', { name: /Ассистент/i })).not.toBeInTheDocument();
  });
});
