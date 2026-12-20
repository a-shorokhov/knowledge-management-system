import { render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { Provider } from 'react-redux';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { describe, expect, it } from 'vitest';

import type { UserResponse } from '../../redux/api';
import { createAppStore } from '../../redux/store';
import { AppRoutes } from '../../routes';
import { paths } from '../../routes/routes';
import { server } from '../server';
import { renderWithProviders } from '../renderWithProviders';
import {
  FOREIGN_LAUNCH_ID,
  LAUNCH_ID,
  MISSING_ID,
  MODULE_ID,
  fixtureLaunch,
  serveWorkspace,
  authenticatedState as workspaceAuthenticatedState,
} from '../workspace/workspaceFixtures';

const API = 'http://127.0.0.1:8000';

const teacher: UserResponse = { id: 7, username: 'e2e-teacher', email: 'teacher@example.test' };

function authenticatedState(user: UserResponse) {
  return { auth: { status: 'authenticated' as const, token: 'tab-jwt', user } };
}

const loginHeading = { name: 'С возвращением в Модуль!' } as const;

function RouterLocation() {
  const location = useLocation();

  return (
    <output data-testid="location-probe" hidden>
      {location.pathname}
      {location.search}
    </output>
  );
}

function currentRouterLocation(): string {
  return screen.getByTestId('location-probe').textContent ?? '';
}

function renderGuarded(route: string, signedIn = true) {
  return renderWithProviders(
    <>
      <RouterLocation />
      <AppRoutes />
    </>,
    {
      route,
      ...(signedIn ? { preloadedState: workspaceAuthenticatedState(teacher) } : {}),
    },
  );
}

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

  it('redirects an anonymous workspace deep link to login and returns to the same launch/tab', async () => {
    const target = paths.launchForm(MODULE_ID, LAUNCH_ID);
    const controller = serveWorkspace();

    server.use(
      http.post(`${API}/auth/login`, () =>
        HttpResponse.json({ access_token: 'tab-jwt', token_type: 'bearer' }),
      ),
      http.get(`${API}/auth/me`, () => HttpResponse.json(teacher)),
    );

    const user = userEvent.setup();

    renderGuarded(target, false);

    expect(await screen.findByRole('heading', loginHeading)).toBeInTheDocument();
    expect(controller.log.requests.some((entry) => entry.path.startsWith('/launches/'))).toBe(false);

    await user.type(screen.getByLabelText('Имя пользователя'), 'e2e-teacher');
    await user.type(screen.getByLabelText('Пароль'), 'Secret123');
    await user.click(screen.getByRole('button', { name: 'Войти' }));

    expect(await screen.findByRole('button', { name: 'Редактировать' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /1\. Паспорт/ })).toBeInTheDocument();
    expect(currentRouterLocation()).toBe(target);
    expect(currentRouterLocation()).toBe(paths.launchForm(MODULE_ID, LAUNCH_ID));
  });

  it('keeps an authenticated workspace deep link on the requested launch tab after reload', async () => {
    const controller = serveWorkspace();
    const routes = [
      paths.launchOverview(MODULE_ID, LAUNCH_ID),
      paths.launchForm(MODULE_ID, LAUNCH_ID),
      paths.launchMaterials(MODULE_ID, LAUNCH_ID),
      paths.launchNotes(MODULE_ID, LAUNCH_ID),
      paths.launchReflection(MODULE_ID, LAUNCH_ID),
      paths.launchEdit(MODULE_ID, LAUNCH_ID),
    ];

    for (const route of routes) {
      const view = renderGuarded(route);

      await waitFor(() => expect(currentRouterLocation()).toBe(route));
      expect(await screen.findAllByText(fixtureLaunch.title)).not.toHaveLength(0);
      expect(screen.queryByText('Не найдено')).not.toBeInTheDocument();
      view.unmount();
    }

    const create = paths.launchCreate(MODULE_ID);

    renderGuarded(create);
    await waitFor(() => expect(currentRouterLocation()).toBe(create));
    expect(screen.queryByText('Не найдено')).not.toBeInTheDocument();
    expect(controller.log.paths('PATCH')).toEqual([]);
  });

  it('fails safe on wrong module/launch IDs and unknown workspace views without leaking content', async () => {
    serveWorkspace();

    const wrongLaunch = renderGuarded(paths.launchOverview(MODULE_ID, FOREIGN_LAUNCH_ID));

    expect(await screen.findByText('Не найдено')).toBeInTheDocument();
    expect(screen.queryByText('Чужой запуск 202')).not.toBeInTheDocument();
    expect(screen.queryByText(/Аналитика данных/)).not.toBeInTheDocument();
    wrongLaunch.unmount();

    const wrongModule = renderGuarded(paths.launchOverview(MISSING_ID, LAUNCH_ID));

    expect(await screen.findByText('Не найдено')).toBeInTheDocument();
    expect(screen.queryByText(fixtureLaunch.title)).not.toBeInTheDocument();
    wrongModule.unmount();

    const unknownTab = renderGuarded(
      `${paths.launchOverview(MODULE_ID, LAUNCH_ID)}/unknown-tab`,
    );

    expect(await screen.findByText('Не найдено')).toBeInTheDocument();
    expect(screen.queryByText(fixtureLaunch.title)).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /К списку модулей|Все запуски/ })).toBeInTheDocument();
    unknownTab.unmount();

    renderGuarded(`${paths.module(MODULE_ID)}?view=unknown`);

    expect(await screen.findByRole('heading', { level: 1, name: /UX\/UI/ })).toBeInTheDocument();
    const cards = await screen.findByRole('link', { name: 'Карточки' });
    expect(cards).toHaveAttribute('aria-current', 'true');
    expect(currentRouterLocation()).toBe(`${paths.module(MODULE_ID)}?view=unknown`);
  });

  it('keeps Library disabled and routes Assistant as a protected screen without library requests', async () => {
    const controller = serveWorkspace();

    const libraryView = renderGuarded('/library');

    expect(await screen.findByText('Не найдено')).toBeInTheDocument();
    expect(currentRouterLocation()).toBe('/library');
    expect(screen.queryByRole('tab', { name: /Библиотека/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/Прикрепить из библиотеки/i)).not.toBeInTheDocument();
    expect(
      controller.log.requests.some((entry) => /^\/(library|stored-files)/.test(entry.path)),
    ).toBe(false);
    libraryView.unmount();

    renderGuarded(paths.assistant());

    expect(
      await screen.findByRole('heading', { level: 1, name: `Чем могу помочь, ${teacher.username}?` }),
    ).toBeInTheDocument();
    expect(currentRouterLocation()).toBe(paths.assistant());
    expect(controller.log.paths('GET')).toContain('/modules');
    expect(
      controller.log.requests.some((entry) => /^\/(library|stored-files)/.test(entry.path)),
    ).toBe(false);
  });

  it('keeps Library disabled in the sidebar and navigates to Assistant through its enabled link', async () => {
    const user = userEvent.setup();
    const controller = serveWorkspace();

    renderGuarded(paths.modules());

    const navigation = await screen.findByRole('navigation', { name: 'Основная навигация' });
    const library = within(navigation).getByRole('button', { name: 'Библиотека' });
    const assistant = within(navigation).getByRole('link', { name: 'Ассистент' });

    expect(library).toBeDisabled();
    expect(library).toHaveAttribute('aria-disabled', 'true');
    expect(assistant).toHaveAttribute('href', paths.assistant());
    expect(assistant).not.toHaveAttribute('aria-disabled');

    await user.click(library);
    library.focus();
    await user.keyboard('{Enter}');

    expect(currentRouterLocation()).toBe(paths.modules());
    expect(
      controller.log.requests.some((entry) => /^\/(library|stored-files)/.test(entry.path)),
    ).toBe(false);

    await user.click(assistant);

    expect(
      await screen.findByRole('heading', { level: 1, name: `Чем могу помочь, ${teacher.username}?` }),
    ).toBeInTheDocument();
    expect(currentRouterLocation()).toBe(paths.assistant());
    expect(assistant).toHaveAttribute('aria-current', 'page');
  });

  it('keeps the phase 1 copy routes stable and protected', async () => {
    const controller = serveWorkspace();
    const copyFields = paths.copyFields(MODULE_ID, LAUNCH_ID);

    renderGuarded(copyFields);

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Скопировать запуск' }),
    ).toBeInTheDocument();
    expect(currentRouterLocation()).toBe(copyFields);
    expect(controller.log.paths('POST')).toEqual([]);
    expect(controller.log.paths('DELETE')).toEqual([]);

    const active = await screen.findByRole('link', { name: 'Основные сведения' });

    expect(active).toHaveAttribute('aria-current', 'step');
    expect(screen.getByRole('link', { name: 'Материалы' })).toHaveAttribute(
      'href',
      paths.copyMaterials(MODULE_ID, LAUNCH_ID),
    );
  });
});
