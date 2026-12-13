import { screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';

import { AppRoutes } from '../../routes';
import type { UserResponse } from '../../redux/api';
import { readSessionToken, writeSessionToken } from '../../utils/sessionToken';
import { server } from '../server';
import { renderWithProviders } from '../renderWithProviders';

const API = 'http://127.0.0.1:8000';

const teacher: UserResponse = { id: 7, username: 'e2e-teacher', email: 'teacher@example.test' };

function authenticatedState(user: UserResponse) {
  return { auth: { status: 'authenticated' as const, token: 'tab-jwt', user } };
}

describe('profile screen', () => {
  it('shows the signed-in account and the local logout control', async () => {
    server.use(http.get(`${API}/auth/me`, () => HttpResponse.json(teacher)));

    writeSessionToken('tab-jwt');
    renderWithProviders(<AppRoutes />, { route: '/profile', preloadedState: authenticatedState(teacher) });

    expect(await screen.findByRole('heading', { level: 1, name: 'Профиль' })).toBeInTheDocument();

    const page = within(screen.getByRole('main'));
    expect(page.getByText('Имя пользователя')).toBeInTheDocument();
    expect(page.getByText('e2e-teacher')).toBeInTheDocument();
    expect(page.getByText('Электронная почта')).toBeInTheDocument();
    expect(page.getByText('teacher@example.test')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Выйти' })).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'Открыть профиль: e2e-teacher' }),
    ).toBeInTheDocument();
  });

  it('logs out locally and replaces navigation with the login screen', async () => {
    server.use(http.get(`${API}/auth/me`, () => HttpResponse.json(teacher)));

    const user = userEvent.setup();
    writeSessionToken('tab-jwt');
    const { store } = renderWithProviders(<AppRoutes />, {
      route: '/profile',
      preloadedState: authenticatedState(teacher),
    });

    await user.click(await screen.findByRole('button', { name: 'Выйти' }));

    expect(await screen.findByRole('heading', { name: 'С возвращением в Модуль!' })).toBeInTheDocument();
    expect(store.getState().auth).toEqual({ status: 'anonymous', token: null, user: null });
    expect(
      Object.values(store.getState().kmsApi.queries).some((query) => query?.data !== undefined),
    ).toBe(false);
    expect(readSessionToken()).toBeNull();
    expect(screen.queryByRole('button', { name: 'Выйти' })).not.toBeInTheDocument();
  });
});
