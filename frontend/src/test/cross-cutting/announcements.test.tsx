import { act, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';

import { ToastRegion } from '../../components/AppShell/ToastRegion';
import { LoginPage } from '../../pages/LoginPage';
import { toastShown } from '../../redux/slices/uiSlice';
import { paths } from '../../routes/routes';
import { renderWithProviders } from '../renderWithProviders';
import { server } from '../server';
import { API, fixtureModule, renderApp, serveModuleArea, toModuleMap } from './a11yFixtures';

describe('error and progress announcements', () => {
  it('announces a failed read urgently and offers a working retry', async () => {
    let reads = 0;

    server.use(
      http.get(`${API}/modules`, () => {
        reads += 1;

        return reads === 1
          ? HttpResponse.json({ detail: 'Сервер временно недоступен' }, { status: 500 })
          : HttpResponse.json(toModuleMap([fixtureModule]));
      }),
      http.get(`${API}/modules/:moduleId/launches`, () => HttpResponse.json({})),
    );

    const user = userEvent.setup();
    renderApp(paths.modules());

    const alert = await screen.findByRole('alert');
    expect(alert.textContent?.trim()).not.toBe('');

    await user.click(screen.getByRole('button', { name: 'Повторить' }));

    expect(await screen.findByRole('link', { name: 'UX/UI' })).toBeInTheDocument();
    expect(reads).toBe(2);
  });

  it('associates login validation errors with their fields and focuses the first invalid one', async () => {
    let loginAttempts = 0;

    server.use(
      http.post(`${API}/auth/login`, () => {
        loginAttempts += 1;

        return HttpResponse.json({ detail: 'Не должно произойти' }, { status: 500 });
      }),
    );

    const user = userEvent.setup();
    renderWithProviders(<LoginPage />, { route: paths.login() });

    await user.click(screen.getByRole('button', { name: 'Войти' }));

    const username = screen.getByLabelText('Имя пользователя');
    expect(username).toHaveFocus();
    expect(username).toHaveAttribute('aria-invalid', 'true');

    const describedBy = username.getAttribute('aria-describedby');
    expect(describedBy).toBeTruthy();
    const message = document.getElementById(describedBy ?? '');
    expect(message?.textContent?.trim()).not.toBe('');
    expect(loginAttempts).toBe(0);
  });

  it('keeps a failed module creation inline, retains the values and leaves the dialog open', async () => {
    serveModuleArea();
    server.use(
      http.post(`${API}/modules`, () =>
        HttpResponse.json({ detail: 'Сервер временно недоступен' }, { status: 500 }),
      ),
    );

    const user = userEvent.setup();
    renderApp(paths.modules());

    await user.click(await screen.findByRole('button', { name: 'Создать модуль' }));
    const dialog = await screen.findByRole('dialog');

    await user.type(within(dialog).getByLabelText('Название модуля'), 'Новый модуль');
    await user.click(within(dialog).getByRole('button', { name: /^Создать/ }));

    const reopened = await screen.findByRole('dialog');
    const alert = await within(reopened).findByRole('alert');
    expect(alert.textContent?.trim()).not.toBe('');
    expect(within(reopened).getByLabelText('Название модуля')).toHaveValue('Новый модуль');
  });

  it('shows success toasts in a polite live region without stealing focus', () => {
    const { store } = renderWithProviders(
      <div>
        <button type="button">Фокус остаётся здесь</button>
        <ToastRegion />
      </div>,
    );

    const anchoredButton = screen.getByRole('button', { name: 'Фокус остаётся здесь' });
    anchoredButton.focus();

    const region = screen.getByRole('status');
    expect(region).toHaveAttribute('aria-live', 'polite');

    act(() => {
      store.dispatch(toastShown({ message: '«Копия Запуска 10» успешно создан!', tone: 'success' }));
    });

    expect(screen.getByRole('status')).toHaveTextContent('«Копия Запуска 10» успешно создан!');
    expect(anchoredButton).toHaveFocus();
  });
});
