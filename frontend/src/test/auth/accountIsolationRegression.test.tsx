import { screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';

import type { LaunchResponse, ModuleMap, ModuleResponse, UserResponse } from '../../redux/api';
import { AppRoutes } from '../../routes';
import { readSessionToken, writeSessionToken } from '../../utils/sessionToken';
import { renderWithProviders } from '../renderWithProviders';
import { server } from '../server';

const API = 'http://127.0.0.1:8000';

const TOKEN_A = 'tab-token-account-a';
const TOKEN_B = 'tab-token-account-b';

const accountA: UserResponse = { id: 7, username: 'e2e-teacher-a', email: 'teacher-a@example.test' };
const accountB: UserResponse = { id: 8, username: 'e2e-teacher-b', email: 'teacher-b@example.test' };

function makeModule(id: number, title: string, ownerId: number): ModuleResponse {
  return {
    id,
    owner_id: ownerId,
    title,
    description: `Описание ${title}`,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  };
}

function makeLaunch(moduleId: number, id: number): LaunchResponse {
  return {
    id,
    module_id: moduleId,
    title: `Запуск ${id}`,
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
}

/** Account A owns two launches; account B owns one, in the same cache-key shape. */
const moduleA = makeModule(1, 'Модуль Альфа', accountA.id);
const moduleB = makeModule(1, 'Модуль Бета', accountB.id);
const launchesA = [makeLaunch(1, 1), makeLaunch(1, 2)];
const launchesB = [makeLaunch(1, 3)];

function toModuleMap(modules: readonly ModuleResponse[]): ModuleMap {
  return Object.fromEntries(modules.map((module) => [String(module.id), module]));
}

interface RecordedRequest {
  method: string;
  path: string;
  authorization: string | null;
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((resolvePromise) => {
    resolve = resolvePromise;
  });

  return { promise, resolve };
}

/**
 * R01: two successful sessions share one store and one RTK Query cache. A slow
 * secondary count read from account A must not keep A's cached account data alive
 * for the account B that signed in afterwards, and its late completion must not
 * repopulate B's screens or end B's session.
 */
describe('account switch on a shared cache', () => {
  it('shows only the new account data after logout and login while the previous account read is held', async () => {
    const user = userEvent.setup();
    const requests: RecordedRequest[] = [];
    const heldCount = deferred();

    async function record(request: Request): Promise<string | null> {
      const authorization = request.headers.get('authorization');

      requests.push({ method: request.method, path: new URL(request.url).pathname, authorization });

      return authorization;
    }

    server.use(
      http.post(`${API}/auth/login`, async ({ request }) => {
        await record(request);

        return HttpResponse.json({ access_token: TOKEN_B, token_type: 'bearer' });
      }),
      http.get(`${API}/auth/me`, async ({ request }) => {
        const authorization = await record(request);

        return HttpResponse.json(authorization === `Bearer ${TOKEN_A}` ? accountA : accountB);
      }),
      http.get(`${API}/modules`, async ({ request }) => {
        const authorization = await record(request);

        return HttpResponse.json(toModuleMap([authorization === `Bearer ${TOKEN_A}` ? moduleA : moduleB]));
      }),
      http.get(`${API}/modules/:moduleId/launches`, async ({ request }) => {
        const authorization = await record(request);

        if (authorization === `Bearer ${TOKEN_A}`) {
          // Account A's count read is still outstanding across the account switch.
          await heldCount.promise;

          return HttpResponse.json(
            Object.fromEntries(launchesA.map((launch) => [String(launch.id), launch])),
          );
        }

        return HttpResponse.json(
          Object.fromEntries(launchesB.map((launch) => [String(launch.id), launch])),
        );
      }),
    );

    writeSessionToken(TOKEN_A);
    renderWithProviders(<AppRoutes />, {
      route: '/modules',
      preloadedState: { auth: { status: 'authenticated', token: TOKEN_A, user: accountA } },
    });

    try {
      // Account A: its collection renders and its secondary count read never settles.
      expect(await screen.findByText(moduleA.title)).toBeInTheDocument();
      expect(screen.getByText('Запуски: …')).toBeInTheDocument();

      await user.click(screen.getByTestId('account-control'));
      await user.click(await screen.findByRole('button', { name: 'Выйти' }));
      await screen.findByRole('heading', { name: 'С возвращением в Модуль!' });

      // Account B signs in through the visible form, in the same store.
      await user.type(screen.getByLabelText('Имя пользователя'), accountB.username);
      await user.type(screen.getByLabelText('Пароль'), 'E2ePassword1');
      await user.click(screen.getByRole('button', { name: 'Войти' }));

      await user.click(await screen.findByTestId('account-control'));
      await screen.findByRole('heading', { name: 'Профиль' });

      const profile = within(screen.getByRole('main'));

      expect(profile.queryByText(accountA.email)).toBeNull();
      expect(profile.queryByText(accountA.username)).toBeNull();
      expect(profile.getByText(accountB.email)).toBeInTheDocument();
      expect(profile.getByText(accountB.username)).toBeInTheDocument();
      expect(
        screen.getByRole('link', { name: `Открыть профиль: ${accountB.username}` }),
      ).toBeInTheDocument();

      await user.click(screen.getByRole('link', { name: 'Модуль — к списку модулей' }));

      expect(await screen.findByText(moduleB.title)).toBeInTheDocument();
      expect(screen.queryByText(moduleA.title)).toBeNull();

      // The held account A response is released while account B is signed in.
      heldCount.resolve();

      await waitFor(() => expect(screen.queryByText('Запуски: …')).toBeNull());

      expect(screen.getByText('Запуски: 1')).toBeInTheDocument();
      expect(screen.queryByText('Запуски: 2')).toBeNull();
      expect(screen.queryByText(moduleA.title)).toBeNull();
      expect(screen.getByText(moduleB.title)).toBeInTheDocument();

      // B's own reads were made and A's late completion did not end the session.
      expect(
        requests.some(
          (entry) =>
            entry.method === 'GET' &&
            entry.path === '/modules' &&
            entry.authorization === `Bearer ${TOKEN_B}`,
        ),
      ).toBe(true);
      expect(
        requests.some(
          (entry) =>
            entry.path === '/modules/1/launches' && entry.authorization === `Bearer ${TOKEN_A}`,
        ),
      ).toBe(true);
      expect(
        screen.getByRole('link', { name: `Открыть профиль: ${accountB.username}` }),
      ).toBeInTheDocument();
      expect(readSessionToken()).toBe(TOKEN_B);
    } finally {
      heldCount.resolve();
    }
  });
});
