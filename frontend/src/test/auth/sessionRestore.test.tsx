import { screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';

import { AppRoutes } from '../../routes';
import { readSessionToken, writeSessionToken } from '../../utils/sessionToken';
import { server } from '../server';
import { renderWithProviders } from '../renderWithProviders';

const API = 'http://127.0.0.1:8000';

const teacher = { id: 7, username: 'e2e-teacher', email: 'teacher@example.test' };

const storedSession = { auth: { status: 'unknown' as const, token: 'stored-jwt', user: null } };

/**
 * A reloaded tab holds a token but no verified account. The guard must verify it
 * with `get_me` before any protected data is presented (SPEC "Session").
 */
describe('JWT session restore', () => {
  it('verifies a stored token with get_me before presenting protected data', async () => {
    let getMeCalls = 0;

    server.use(
      http.get(`${API}/auth/me`, ({ request }) => {
        getMeCalls += 1;
        expect(request.headers.get('authorization')).toBe('Bearer stored-jwt');
        return HttpResponse.json(teacher);
      }),
    );

    writeSessionToken('stored-jwt');
    const { store } = renderWithProviders(<AppRoutes />, {
      route: '/modules',
      preloadedState: storedSession,
    });

    expect(await screen.findByRole('heading', { level: 1, name: 'Модули' })).toBeInTheDocument();
    expect(getMeCalls).toBe(1);
    expect(store.getState().auth.status).toBe('authenticated');
    expect(store.getState().auth.user).toEqual(teacher);
    expect(readSessionToken()).toBe('stored-jwt');
  });

  it('asks to retry a transient verification failure instead of claiming bad credentials', async () => {
    server.use(http.get(`${API}/auth/me`, () => HttpResponse.error()));

    writeSessionToken('stored-jwt');
    const { store } = renderWithProviders(<AppRoutes />, {
      route: '/modules',
      preloadedState: storedSession,
    });

    expect(await screen.findByRole('button', { name: 'Повторить' })).toBeInTheDocument();
    expect(screen.queryByText('Неверный логин или пароль')).not.toBeInTheDocument();
    expect(readSessionToken()).toBe('stored-jwt');
    expect(store.getState().auth.status).not.toBe('anonymous');
  });

  it('ends a rejected stored session and returns to the login screen', async () => {
    let getMeCalls = 0;

    server.use(
      http.get(`${API}/auth/me`, () => {
        getMeCalls += 1;
        return HttpResponse.json(
          { error: { ErrorCode: 'INVALID_TOKEN', ErrorMessage: 'Invalid token', ErrorField: null, ErrorContext: null } },
          { status: 401 },
        );
      }),
    );

    writeSessionToken('stored-jwt');
    const { store } = renderWithProviders(<AppRoutes />, {
      route: '/modules',
      preloadedState: storedSession,
    });

    expect(await screen.findByRole('heading', { name: 'С возвращением в Модуль!' })).toBeInTheDocument();
    expect(getMeCalls).toBe(1);
    expect(readSessionToken()).toBeNull();
    expect(store.getState().auth).toEqual({ status: 'anonymous', token: null, user: null });
  });
});
