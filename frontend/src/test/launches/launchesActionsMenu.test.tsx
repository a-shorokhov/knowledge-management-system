import { screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';

import { server } from '../server';
import {
  API,
  currentLocation,
  fixtureLaunch,
  launchEditPath,
  openLaunchMenu,
  renderLaunches,
  serveLaunchesPage,
} from './launchFixtures';

const MENU_ITEMS = ['Редактировать', 'Скопировать запуск', 'Удалить запуск'];

describe('launch actions menu', () => {
  it('exposes the three launch actions and tracks its expanded state', async () => {
    const user = userEvent.setup();

    serveLaunchesPage();
    renderLaunches();

    const trigger = await screen.findByTestId('launch-actions-10');

    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(trigger).toHaveAccessibleName(/Запуск 10/);

    await user.click(trigger);

    const menu = await screen.findByRole('menu');

    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    expect(within(menu).getAllByRole('menuitem').map((item) => (item.textContent ?? '').trim())).toEqual(
      MENU_ITEMS,
    );
  });

  it('opens from the keyboard, moves focus with arrows and restores focus on Escape', async () => {
    const user = userEvent.setup();

    serveLaunchesPage();
    renderLaunches();

    const trigger = await screen.findByTestId('launch-actions-10');

    trigger.focus();
    await user.keyboard('{Enter}');

    const menu = await screen.findByRole('menu');
    const items = within(menu).getAllByRole('menuitem');

    await user.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(items[0]);

    await user.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(items[1]);

    await user.keyboard('{Escape}');

    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    expect(document.activeElement).toBe(screen.getByTestId('launch-actions-10'));
  });

  it('also opens with Space and dismisses on an outside click', async () => {
    const user = userEvent.setup();

    serveLaunchesPage();
    renderLaunches();

    const trigger = await screen.findByTestId('launch-actions-10');

    trigger.focus();
    await user.keyboard('{Space}');
    expect(await screen.findByRole('menu')).toBeInTheDocument();

    await user.click(screen.getByRole('heading', { level: 1 }));

    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    expect(screen.getByTestId('launch-actions-10')).toHaveAttribute('aria-expanded', 'false');
  });

  it('opens the copy wizard for the exact launch without copying from the list', async () => {
    const user = userEvent.setup();
    const copyPosts: string[] = [];

    serveLaunchesPage();
    server.use(
      http.get(`${API}/launches/:launchId/previous-context`, ({ params }) =>
        HttpResponse.json({
          source_launch: fixtureLaunch(Number(params.launchId)),
          design: null,
          notes: {},
          reflection: null,
        }),
      ),
      http.post(`${API}/launches/:launchId/copy`, async ({ params, request }) => {
        copyPosts.push(String(params.launchId));
        await request.text();

        return HttpResponse.json(fixtureLaunch(Number(params.launchId)), { status: 201 });
      }),
    );

    renderLaunches();

    const menu = await openLaunchMenu(user, 10);

    await user.click(within(menu).getByRole('menuitem', { name: 'Скопировать запуск' }));

    await waitFor(() => expect(currentLocation()).toBe('/modules/1/launches/10/copy/fields'));
    expect(await screen.findByRole('heading', { level: 1, name: 'Скопировать запуск' })).toBeInTheDocument();
    expect(copyPosts).toHaveLength(0);
  });

  it('opens the edit route and the named delete confirmation from the menu', async () => {
    const user = userEvent.setup();

    serveLaunchesPage();
    const first = renderLaunches();

    const editMenu = await openLaunchMenu(user, 10);
    await user.click(within(editMenu).getByRole('menuitem', { name: 'Редактировать' }));

    await waitFor(() => expect(currentLocation()).toBe(launchEditPath(1, 10)));
    expect(await screen.findByLabelText('Название запуска')).toHaveValue('Запуск 10');
    expect(screen.queryByRole('dialog')).toBeNull();

    first.unmount();
    renderLaunches();

    const deleteMenu = await openLaunchMenu(user, 10);
    await user.click(within(deleteMenu).getByRole('menuitem', { name: 'Удалить запуск' }));

    const dialog = await screen.findByRole('dialog', { name: /Удалить/ });

    expect(dialog).toHaveTextContent('Запуск 10');
  });
});
