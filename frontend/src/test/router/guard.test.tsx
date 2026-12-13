import { render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { Provider } from 'react-redux';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';

import type { UserResponse } from '../../redux/api';
import { createAppStore } from '../../redux/store';
import { AppRoutes } from '../../routes';
import { server } from '../server';
import { renderWithProviders } from '../renderWithProviders';

const API = 'http://127.0.0.1:8000';

const teacher: UserResponse = { id: 7, username: 'e2e-teacher', email: 'teacher@example.test' };

function authenticatedState(user: UserResponse) {
  return { auth: { status: 'authenticated' as const, token: 'tab-jwt', user } };
}

const loginHeading = { name: 'С возвращением в Модуль!' } as const;

describe('route guard', () => {
  it('redirects a signed-out visit to the login screen without protected reads', async () => {
    const requests: string[] = [];

    server.use(
      http.get(`${API}/modules`, () => {
        requests.push('/modules');
        return HttpResponse.json({});
      }),
    );

    renderWithProviders(<AppRoutes />, { route: '/modules' });

    expect(await screen.findByRole('heading', loginHeading)).toBeInTheDocument();
    expect(requests).toEqual([]);
    expect(screen.queryByRole('navigation', { name: 'Основная навигация' })).not.toBeInTheDocument();
  });

  it('renders the protected shell for an authenticated session', async () => {
    renderWithProviders(<AppRoutes />, {
      route: '/modules',
      preloadedState: authenticatedState(teacher),
    });

    expect(await screen.findByRole('heading', { level: 1, name: 'Модули' })).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Основная навигация' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Модуль — к списку модулей' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Открыть профиль: e2e-teacher' })).toBeInTheDocument();
  });

  it('redirects an authenticated visit to /login back to the module area', async () => {
    renderWithProviders(<AppRoutes />, {
      route: '/login',
      preloadedState: authenticatedState(teacher),
    });

    expect(await screen.findByRole('heading', { level: 1, name: 'Модули' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', loginHeading)).not.toBeInTheDocument();
  });

  it('sends the root route to the module area', async () => {
    const authenticated = renderWithProviders(<AppRoutes />, {
      route: '/',
      preloadedState: authenticatedState(teacher),
    });
    expect(await screen.findByRole('heading', { level: 1, name: 'Модули' })).toBeInTheDocument();
    authenticated.unmount();

    renderWithProviders(<AppRoutes />, { route: '/' });
    expect(await screen.findByRole('heading', loginHeading)).toBeInTheDocument();
  });

  it('renders a local not-found state for unknown routes', async () => {
    renderWithProviders(<AppRoutes />, {
      route: '/does-not-exist',
      preloadedState: authenticatedState(teacher),
    });

    expect(await screen.findByText('Не найдено')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'К списку модулей' })).toBeInTheDocument();
  });

  it('returns to the protected location that triggered the login redirect', async () => {
    server.use(
      http.post(`${API}/auth/login`, () =>
        HttpResponse.json({ access_token: 'tab-jwt', token_type: 'bearer' }),
      ),
      http.get(`${API}/auth/me`, () => HttpResponse.json(teacher)),
    );

    const user = userEvent.setup();
    renderWithProviders(<AppRoutes />, { route: '/profile' });

    expect(await screen.findByRole('heading', loginHeading)).toBeInTheDocument();

    await user.type(screen.getByLabelText('Имя пользователя'), 'e2e-teacher');
    await user.type(screen.getByLabelText('Пароль'), 'Secret123');
    await user.click(screen.getByRole('button', { name: 'Войти' }));

    expect(await screen.findByRole('heading', { level: 1, name: 'Профиль' })).toBeInTheDocument();
  });

  it('ignores a non-internal return location after login', async () => {
    server.use(
      http.post(`${API}/auth/login`, () =>
        HttpResponse.json({ access_token: 'tab-jwt', token_type: 'bearer' }),
      ),
      http.get(`${API}/auth/me`, () => HttpResponse.json(teacher)),
    );

    const user = userEvent.setup();
    const store = createAppStore();

    render(
      <Provider store={store}>
        <MemoryRouter
          initialEntries={[
            { pathname: '/login', state: { from: { pathname: '//evil.example.test/steal' } } },
          ]}
        >
          <AppRoutes />
        </MemoryRouter>
      </Provider>,
    );

    await user.type(screen.getByLabelText('Имя пользователя'), 'e2e-teacher');
    await user.type(screen.getByLabelText('Пароль'), 'Secret123');
    await user.click(screen.getByRole('button', { name: 'Войти' }));

    expect(await screen.findByRole('heading', { level: 1, name: 'Модули' })).toBeInTheDocument();
  });
});
