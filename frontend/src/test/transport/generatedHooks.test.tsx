import { screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { useEffect } from 'react';
import { describe, expect, it } from 'vitest';

import {
  useGetMeQuery,
  useListModulesQuery,
  useLoginUserMutation,
  useRegisterUserMutation,
  useUpdateLaunchMutation,
  type LaunchResponse,
  type LaunchUpdateRequest,
  type ModuleMap,
  type ModuleResponse,
} from '../../redux/api';
import { writeSessionToken } from '../../utils/sessionToken';
import { server } from '../server';
import { renderWithProviders } from '../renderWithProviders';

const API = 'http://127.0.0.1:8000';

const teacher = { id: 7, username: 'e2e-teacher', email: 'teacher@example.test' };

const module: ModuleResponse = {
  id: 7,
  owner_id: 1,
  title: 'Модуль 7',
  description: '',
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
};

const launch: LaunchResponse = {
  id: 3,
  module_id: 1,
  title: 'Запуск 3',
  description: '',
  year: 2026,
  semester: 'spring-2026',
  status: 'draft',
  copied_from_launch_id: null,
  starts_on: null,
  ends_on: null,
  participant_count: null,
  changes_summary: null,
  changes_reason: null,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
};

function recordRequests() {
  const requests: Array<{ method: string; path: string; authorization: string | null; body: string }> = [];

  return {
    requests,
    async record(request: Request): Promise<void> {
      requests.push({
        method: request.method,
        path: new URL(request.url).pathname,
        authorization: request.headers.get('authorization'),
        body: await request.text(),
      });
    },
  };
}

function MeProbe() {
  const { data, isError } = useGetMeQuery();

  if (isError) {
    return <p>профиль недоступен</p>;
  }

  return <p>{data ? `${data.id}|${data.username}|${data.email}` : 'загрузка'}</p>;
}

function ModulesProbe({ capture }: { capture: (modules: ModuleMap) => void }) {
  const { data } = useListModulesQuery();

  useEffect(() => {
    if (data) {
      capture(data);
    }
  }, [capture, data]);

  if (!data) {
    return <p>загрузка</p>;
  }

  const keys = Object.keys(data).sort();

  return <p>{`${keys.join('|')}=>${keys.map((key) => data[key]?.title ?? '').join('|')}`}</p>;
}

function LaunchPatchProbe({ patch }: { patch: LaunchUpdateRequest }) {
  const [updateLaunch, state] = useUpdateLaunchMutation();

  return (
    <div>
      <button type="button" onClick={() => void updateLaunch({ launchId: 3, launchUpdateRequest: patch })}>
        сохранить
      </button>
      <p>{state.isSuccess ? 'сохранено' : state.isError ? 'ошибка' : 'ожидание'}</p>
    </div>
  );
}

describe('generated hooks over the real store and HTTP boundary', () => {
  it('maps get_me to the typed profile with a bearer header', async () => {
    const transport = recordRequests();
    writeSessionToken('jwt-token');

    server.use(
      http.get(`${API}/auth/me`, async ({ request }) => {
        await transport.record(request);
        return HttpResponse.json(teacher);
      }),
    );

    renderWithProviders(<MeProbe />, {
      preloadedState: { auth: { status: 'authenticated', token: 'jwt-token', user: teacher } },
    });

    expect(await screen.findByText('7|e2e-teacher|teacher@example.test')).toBeInTheDocument();
    expect(transport.requests).toEqual([
      { method: 'GET', path: '/auth/me', authorization: 'Bearer jwt-token', body: '' },
    ]);
  });

  it('returns the typed token from the login hook', async () => {
    const user = userEvent.setup();
    const transport = recordRequests();

    server.use(
      http.post(`${API}/auth/login`, async ({ request }) => {
        await transport.record(request);
        return HttpResponse.json({ access_token: 'issued-jwt', token_type: 'bearer' });
      }),
    );

    function LoginProbe() {
      const [loginUser, state] = useLoginUserMutation();

      return (
        <div>
          <button type="button" onClick={() => void loginUser({ body: { username: 'teacher', password: 'Secret123' } })}>
            войти
          </button>
          <p>{state.data ? `${state.data.access_token}|${state.data.token_type}` : 'ожидание'}</p>
        </div>
      );
    }

    renderWithProviders(<LoginProbe />);
    await user.click(screen.getByRole('button', { name: 'войти' }));

    expect(await screen.findByText('issued-jwt|bearer')).toBeInTheDocument();
    expect(new URLSearchParams(transport.requests[0]?.body).get('username')).toBe('teacher');
  });

  it('maps registration 201 to UserResponse without issuing a session', async () => {
    const user = userEvent.setup();
    const transport = recordRequests();

    server.use(
      http.post(`${API}/auth/register`, async ({ request }) => {
        await transport.record(request);
        return HttpResponse.json({ id: 12, username: 'new-teacher', email: 'new@example.test' }, { status: 201 });
      }),
    );

    function RegisterProbe() {
      const [registerUser, state] = useRegisterUserMutation();

      return (
        <div>
          <button
            type="button"
            onClick={() =>
              void registerUser({
                userCreateRequest: {
                  username: 'new-teacher',
                  email: 'new@example.test',
                  password: 'Secret123',
                },
              })
            }
          >
            зарегистрировать
          </button>
          <p>{state.data ? `${state.data.id}|${state.data.username}|${state.data.email}` : 'ожидание'}</p>
        </div>
      );
    }

    const { store } = renderWithProviders(<RegisterProbe />);
    await user.click(screen.getByRole('button', { name: 'зарегистрировать' }));

    expect(await screen.findByText('12|new-teacher|new@example.test')).toBeInTheDocument();
    expect(transport.requests[0]?.path).toBe('/auth/register');
    expect(store.getState().auth.token).toBeNull();
    expect(store.getState().auth.status).toBe('anonymous');
  });

  it('omits unedited PATCH fields and keeps an explicit null', async () => {
    const user = userEvent.setup();
    const transport = recordRequests();

    server.use(
      http.patch(`${API}/launches/3`, async ({ request }) => {
        await transport.record(request);
        return HttpResponse.json(launch);
      }),
    );

    const { unmount } = renderWithProviders(<LaunchPatchProbe patch={{ title: 'Новый запуск' }} />);
    await user.click(screen.getByRole('button', { name: 'сохранить' }));
    expect(await screen.findByText('сохранено')).toBeInTheDocument();
    unmount();

    renderWithProviders(<LaunchPatchProbe patch={{ starts_on: null, description: '' }} />);
    await user.click(screen.getByRole('button', { name: 'сохранить' }));
    expect(await screen.findByText('сохранено')).toBeInTheDocument();

    expect(transport.requests.map((request) => request.method)).toEqual(['PATCH', 'PATCH']);
    expect(JSON.parse(transport.requests[0]?.body ?? '')).toEqual({ title: 'Новый запуск' });
    expect(JSON.parse(transport.requests[1]?.body ?? '')).toEqual({
      starts_on: null,
      description: '',
    });
  });

  it('reads ID-keyed maps as objects rather than arrays', async () => {
    const transport = recordRequests();
    const observed: ModuleMap[] = [];
    writeSessionToken('jwt-token');

    server.use(
      http.get(`${API}/modules`, async ({ request }) => {
        await transport.record(request);
        return HttpResponse.json({
          '10': { ...module, id: 10, title: 'Модуль 10' },
          '2': { ...module, id: 2, title: 'Модуль 2' },
        });
      }),
    );

    renderWithProviders(<ModulesProbe capture={(modules) => observed.push(modules)} />);

    expect(await screen.findByText('10|2=>Модуль 10|Модуль 2')).toBeInTheDocument();
    expect(transport.requests).toEqual([
      { method: 'GET', path: '/modules', authorization: 'Bearer jwt-token', body: '' },
    ]);

    const modules = observed[observed.length - 1];

    expect(modules).toBeDefined();
    expect(Array.isArray(modules)).toBe(false);
    expect(Object.keys(modules ?? {}).sort()).toEqual(['10', '2']);
    expect(modules?.['10']).toMatchObject({ id: 10, title: 'Модуль 10' });
    expect(modules?.['2']).toMatchObject({ id: 2, title: 'Модуль 2' });
  });
});
