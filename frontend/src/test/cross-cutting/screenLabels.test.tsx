import { screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { CopyMaterials } from '../../components/CopyMaterials';
import { LoginPage } from '../../pages/LoginPage';
import { paths } from '../../routes/routes';
import { renderWithProviders } from '../renderWithProviders';
import {
  makeMaterial,
  MODULE_ID,
  renderApp,
  serveModuleArea,
  SOURCE_LAUNCH_ID,
  toMaterialMap,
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

  it('names the module search field and keeps the disabled sidebar entries unusable', async () => {
    serveModuleArea();
    renderApp(paths.modules());

    expect(await screen.findByRole('searchbox', { name: 'Поиск модулей' })).toHaveAttribute(
      'placeholder',
      'Поиск...',
    );
    expect(screen.getByRole('button', { name: 'Создать модуль' })).toBeInTheDocument();

    const navigation = screen.getByRole('navigation', { name: 'Основная навигация' });
    expect(within(navigation).getByRole('link', { name: 'Модули' })).toBeInTheDocument();
    expect(within(navigation).getByRole('button', { name: 'Библиотека' })).toBeDisabled();
    expect(within(navigation).getByRole('button', { name: 'Ассистент' })).toBeDisabled();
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

  it('names material checkboxes by title and filename and disables feedback rows', () => {
    const materials = [
      makeMaterial(SOURCE_LAUNCH_ID, 1001, { title: 'Программа', position: 0 }),
      makeMaterial(SOURCE_LAUNCH_ID, 1002, { title: 'Чтение', kind: 'reading', position: 1 }),
      makeMaterial(SOURCE_LAUNCH_ID, 1003, { title: 'Обратная связь', kind: 'feedback', position: 2 }),
    ];

    renderWithProviders(
      <CopyMaterials
        materials={toMaterialMap(materials)}
        selectedMaterialIds={[1001]}
        originalFilenames={new Map([[1001, 'plan.txt']])}
        onToggle={() => undefined}
      />,
    );

    expect(screen.getByRole('checkbox', { name: 'Программа (plan.txt)' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Чтение' })).not.toBeChecked();

    const feedback = screen.getByRole('checkbox', { name: /Обратная связь/ });
    expect(feedback).toBeDisabled();
    expect(feedback).not.toBeChecked();
    expect(screen.getByText('Не копируется')).toBeInTheDocument();
    expect(screen.getByText('Выбрано 1 из 2')).toBeInTheDocument();
  });
});
