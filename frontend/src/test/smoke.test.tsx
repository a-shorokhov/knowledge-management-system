import { screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';

import { useListModulesQuery, type UserResponse } from '../redux/api/kmsApi.generated';
import { AppRoutes } from '../routes';
import { server } from './server';
import { renderWithProviders } from './renderWithProviders';

const API = 'http://127.0.0.1:8000';

const teacher: UserResponse = { id: 7, username: 'e2e-teacher', email: 'teacher@example.test' };

function authenticatedState(user: UserResponse) {
  return { auth: { status: 'authenticated' as const, token: 'test-token', user } };
}

function ModulesProbe() {
  const { data, isError } = useListModulesQuery();

  if (isError) {
    return <p>error</p>;
  }

  return <p>{data?.['1']?.title ?? 'pending'}</p>;
}

describe('harness smoke', () => {
  it('renders the protected module shell through the router and store', async () => {
    renderWithProviders(<AppRoutes />, { route: '/modules', preloadedState: authenticatedState(teacher) });

    expect(await screen.findByRole('heading', { level: 1, name: 'Модули' })).toBeInTheDocument();
    expect(screen.getByRole('searchbox', { name: 'Поиск модулей' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Создать модуль' })).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Основная навигация' })).toBeInTheDocument();
  });

  it('executes a generated endpoint through the store middleware against MSW', async () => {
    server.use(
      http.get(`${API}/modules`, () =>
        HttpResponse.json({
          '1': {
            id: 1,
            owner_id: teacher.id,
            title: 'UX/UI',
            description: '',
            created_at: '2026-01-01T00:00:00Z',
            updated_at: '2026-01-01T00:00:00Z',
          },
        }),
      ),
    );

    renderWithProviders(<ModulesProbe />, { preloadedState: authenticatedState(teacher) });

    expect(await screen.findByText('UX/UI')).toBeInTheDocument();
  });
});
