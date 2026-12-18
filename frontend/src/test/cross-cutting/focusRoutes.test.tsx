import { screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { paths } from '../../routes/routes';
import { currentLocation, MODULE_ID, renderApp, serveModuleArea } from './a11yFixtures';

describe('route focus and current-state semantics', () => {
  it('moves focus to the page heading after a protected route change', async () => {
    const user = userEvent.setup();
    serveModuleArea();
    renderApp(paths.modules());

    await user.click(await screen.findByRole('link', { name: 'Открыть профиль: e2e-teacher' }));

    const heading = await screen.findByRole('heading', { level: 1, name: 'Профиль' });
    await waitFor(() => {
      expect(heading).toHaveFocus();
    });
  });

  it('moves focus to the module heading when an authenticated /login visit redirects', async () => {
    serveModuleArea();
    renderApp(paths.login());

    const heading = await screen.findByRole('heading', { level: 1, name: 'Модули' });
    await waitFor(() => {
      expect(heading).toHaveFocus();
    });
  });

  it('keeps focus on the activated view switch link while the URL view changes', async () => {
    const user = userEvent.setup();
    serveModuleArea();
    renderApp(paths.launches(MODULE_ID, 'cards'));

    const tableLink = await screen.findByRole('link', { name: 'Таблица' });
    await user.click(tableLink);

    await waitFor(() => {
      expect(currentLocation()).toBe(paths.launches(MODULE_ID, 'table'));
    });
    expect(tableLink).toHaveFocus();
  });

  it('marks the active view link with aria-current and leaves the other unmarked', async () => {
    serveModuleArea();
    renderApp(paths.launches(MODULE_ID, 'table'));

    const tableLink = await screen.findByRole('link', { name: 'Таблица' });
    const cardsLink = await screen.findByRole('link', { name: 'Карточки' });

    expect(tableLink).toHaveAttribute('aria-current', 'true');
    expect(cardsLink).not.toHaveAttribute('aria-current');
    expect(tableLink).toHaveAttribute('href', paths.launches(MODULE_ID, 'table'));
    expect(cardsLink).toHaveAttribute('href', paths.launches(MODULE_ID, 'cards'));
  });
});
