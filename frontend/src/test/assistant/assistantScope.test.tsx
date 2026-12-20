import { screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';

import {
  MODULE_ID,
  UI_MODULE_ID,
  defaultModules,
  defaultLaunches,
  makeLaunch,
  makeModule,
  renderAssistant,
  serveAssistant,
} from './assistantFixtures';

async function waitForLoadedModule(name = defaultModules[0]!.title) {
  return screen.findByRole('button', { name });
}

describe('assistant scope selection and popovers', () => {
  it('defaults to the first module in ID order once data loads and fetches only its launches', async () => {
    const controller = serveAssistant({
      modules: [
        makeModule(UI_MODULE_ID, { title: 'UX/UI' }),
        makeModule(MODULE_ID, { title: 'Вайб-кодинг и AI-разработка' }),
      ],
    });

    renderAssistant();

    const moduleTrigger = await waitForLoadedModule('Вайб-кодинг и AI-разработка');

    expect(moduleTrigger).toBeVisible();
    expect(screen.getByRole('button', { name: 'Все запуски модуля' })).toBeEnabled();
    await waitFor(() =>
      expect(controller.requests.some((entry) => entry.path === `/modules/${String(MODULE_ID)}/launches`)).toBe(true),
    );
    expect(
      controller.requests.some((entry) => entry.path === `/modules/${String(UI_MODULE_ID)}/launches`),
    ).toBe(false);
  });

  it('opens the module popover with sorted options, check mark selection and module-switch launch reset', async () => {
    const user = userEvent.setup();
    const controller = serveAssistant({
      modules: [
        makeModule(43, { title: 'Backend-разработка' }),
        makeModule(UI_MODULE_ID, { title: 'UX/UI' }),
        makeModule(MODULE_ID, { title: 'Вайб-кодинг и AI-разработка' }),
      ],
    });

    renderAssistant();
    await waitForLoadedModule('Вайб-кодинг и AI-разработка');

    // A selected launch resets when the module changes.
    await user.click(screen.getByRole('button', { name: 'Все запуски модуля' }));
    await user.click(screen.getByRole('option', { name: 'Запуск 2' }));
    expect(screen.getByRole('button', { name: 'Запуск 2' })).toBeVisible();

    await user.click(screen.getByRole('button', { name: 'Вайб-кодинг и AI-разработка' }));

    const popover = screen.getByRole('listbox', { name: 'Модуль' });

    expect(within(popover).getByText('Модуль')).toBeVisible();
    const options = within(popover).getAllByRole('option');

    expect(options.map((option) => option.textContent)).toEqual([
      'Вайб-кодинг и AI-разработка',
      'UX/UI',
      'Backend-разработка',
    ]);
    expect(options[0]).toHaveAttribute('aria-selected', 'true');
    expect(options[1]).toHaveAttribute('aria-selected', 'false');
    expect(options[2]).toHaveAttribute('aria-selected', 'false');
    expect(options[0]!.getElementsByTagName('img')).toHaveLength(1);
    expect(options[0]!.lastElementChild?.tagName).toBe('IMG');
    expect(options[1]!.getElementsByTagName('img')).toHaveLength(0);

    await user.click(options[1]!);

    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'UX/UI' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Все запуски модуля' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'UX/UI' })).toHaveFocus();
    await waitFor(() =>
      expect(
        controller.requests.some((entry) => entry.path === `/modules/${String(UI_MODULE_ID)}/launches`),
      ).toBe(true),
    );
  });

  it('lists all launches plus launches descending, selects with check marks and opening one popover closes the other', async () => {
    const user = userEvent.setup();
    serveAssistant({
      launches: [
        makeLaunch(MODULE_ID, 101, { title: 'Запуск 1' }),
        makeLaunch(MODULE_ID, 102, { title: 'Запуск 2' }),
        makeLaunch(MODULE_ID, 103, { title: 'Запуск 3' }),
      ],
    });

    renderAssistant();
    await waitForLoadedModule();

    await user.click(screen.getByRole('button', { name: 'Вайб-кодинг и AI-разработка' }));
    expect(screen.getByRole('listbox', { name: 'Модуль' })).toBeVisible();

    await user.click(screen.getByRole('button', { name: 'Все запуски модуля' }));
    expect(screen.queryByRole('listbox', { name: 'Модуль' })).not.toBeInTheDocument();

    const launchPopover = screen.getByRole('listbox', { name: 'Область поиска' });

    expect(within(launchPopover).getByText('Область поиска')).toBeVisible();
    expect(within(launchPopover).getAllByRole('option').map((option) => option.textContent)).toEqual([
      'Все запуски модуля',
      'Запуск 3',
      'Запуск 2',
      'Запуск 1',
    ]);
    const allOption = within(launchPopover).getByRole('option', { name: 'Все запуски модуля' });

    expect(allOption).toHaveAttribute('aria-selected', 'true');
    expect(allOption.getElementsByTagName('img')).toHaveLength(1);
    expect(within(launchPopover).getByRole('separator')).toBeInTheDocument();

    await user.click(within(launchPopover).getByRole('option', { name: 'Запуск 2' }));
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Запуск 2' })).toHaveFocus();

    await user.click(screen.getByRole('button', { name: 'Запуск 2' }));
    const reopened = screen.getByRole('listbox', { name: 'Область поиска' });

    expect(within(reopened).getByRole('option', { name: 'Запуск 2' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(within(reopened).getByRole('option', { name: 'Все запуски модуля' })).toHaveAttribute(
      'aria-selected',
      'false',
    );

    await user.click(within(reopened).getByRole('option', { name: 'Все запуски модуля' }));
    expect(screen.getByRole('button', { name: 'Все запуски модуля' })).toHaveFocus();
  });

  it('supports keyboard navigation, Escape focus restoration and outside-click dismissal', async () => {
    const user = userEvent.setup();
    serveAssistant();

    renderAssistant();
    const moduleTrigger = await waitForLoadedModule();

    moduleTrigger.focus();
    await user.keyboard('{Enter}');

    const moduleList = await screen.findByRole('listbox', { name: 'Модуль' });
    const firstModule = within(moduleList).getByRole('option', { name: defaultModules[0]!.title });
    const secondModule = within(moduleList).getByRole('option', { name: defaultModules[1]!.title });

    await waitFor(() => expect(firstModule).toHaveFocus());
    await user.keyboard('{ArrowDown}');
    expect(secondModule).toHaveFocus();
    await user.keyboard('{ArrowUp}');
    expect(firstModule).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(moduleTrigger).toHaveFocus();

    const launchTrigger = screen.getByRole('button', { name: 'Все запуски модуля' });

    launchTrigger.focus();
    await user.keyboard('{Enter}');
    const launchList = await screen.findByRole('listbox', { name: 'Область поиска' });
    const allOption = within(launchList).getByRole('option', { name: 'Все запуски модуля' });
    const newestLaunch = within(launchList).getByRole('option', {
      name: defaultLaunches[1]!.title,
    });

    await waitFor(() => expect(allOption).toHaveFocus());
    await user.keyboard('{ArrowDown}');
    expect(newestLaunch).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(launchTrigger).toHaveFocus();

    await user.click(launchTrigger);
    expect(await screen.findByRole('listbox', { name: 'Область поиска' })).toBeVisible();
    await user.click(document.body);
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('shows a read-error notice for modules and retries on demand', async () => {
    const user = userEvent.setup();
    let calls = 0;

    serveAssistant({
      modulesHandler: http.get('http://127.0.0.1:8000/modules', () => {
        calls += 1;

        if (calls === 1) {
          return HttpResponse.error();
        }

        return HttpResponse.json(
          Object.fromEntries(defaultModules.map((module) => [String(module.id), module])),
        );
      }),
    });

    renderAssistant();

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Не удалось загрузить модули');
    await user.click(within(alert).getByRole('button', { name: 'Повторить' }));
    expect(await screen.findByRole('button', { name: defaultModules[0]!.title })).toBeVisible();
    expect(calls).toBe(2);
  });
});
