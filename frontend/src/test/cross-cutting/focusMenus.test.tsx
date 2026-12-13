import { render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { ResourceActions } from '../../components/ResourceActions';
import { focusedElement } from './a11yFixtures';

const TRIGGER_LABEL = 'Меню Запуск 2';
const ITEM_LABELS = ['Редактировать', 'Скопировать запуск', 'Удалить запуск'] as const;
const COPY_ITEM = 'Скопировать запуск';

function menuItems(): HTMLElement[] {
  return within(screen.getByRole('menu')).getAllByRole('menuitem');
}

/** Screens 05/06: the anchored per-launch actions menu. */
function MenuHarness({ onAction = () => undefined }: { onAction?: (label: string) => void }) {
  return (
    <div>
      <ResourceActions triggerLabel={TRIGGER_LABEL} testId="launch-actions-2">
        {ITEM_LABELS.map((label) => (
          <button key={label} type="button" role="menuitem" onClick={() => onAction(label)}>
            {label}
          </button>
        ))}
      </ResourceActions>
      <button type="button">Создать запуск</button>
    </div>
  );
}

function trigger(): HTMLElement {
  return screen.getByRole('button', { name: TRIGGER_LABEL });
}

describe('actions menu keyboard contract', () => {
  it('is a labelled button that reports its collapsed state', () => {
    render(<MenuHarness />);

    expect(trigger()).toHaveAttribute('aria-expanded', 'false');
    expect(trigger().tagName).toBe('BUTTON');
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it.each(['{Enter}', ' '])('opens with %s and reports its expanded state', async (keys) => {
    const user = userEvent.setup();
    render(<MenuHarness />);

    trigger().focus();
    await user.keyboard(keys);

    const menu = await screen.findByRole('menu', { name: TRIGGER_LABEL });
    expect(trigger()).toHaveAttribute('aria-expanded', 'true');
    expect(menu.id).toBe(trigger().getAttribute('aria-controls'));
    expect(menuItems().map((item) => item.textContent)).toEqual([...ITEM_LABELS]);
  });

  it('moves focus between items with ArrowDown and ArrowUp', async () => {
    const user = userEvent.setup();
    render(<MenuHarness />);

    trigger().focus();
    await user.keyboard('{Enter}');
    await screen.findByRole('menu');

    await user.keyboard('{ArrowDown}');
    const first = focusedElement();
    expect(menuItems()).toContain(first);

    await user.keyboard('{ArrowDown}');
    const second = focusedElement();
    expect(menuItems()).toContain(second);
    expect(second).not.toBe(first);

    await user.keyboard('{ArrowUp}');
    expect(focusedElement()).toBe(first);
  });

  it('closes on Escape and returns focus to the trigger', async () => {
    const user = userEvent.setup();
    render(<MenuHarness />);

    await user.click(trigger());
    await screen.findByRole('menu');

    await user.keyboard('{Escape}');

    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(trigger()).toHaveAttribute('aria-expanded', 'false');
    expect(trigger()).toHaveFocus();
  });

  it('dismisses on an outside pointer down and collapses the trigger state', async () => {
    const user = userEvent.setup();
    render(<MenuHarness />);

    await user.click(trigger());
    await screen.findByRole('menu');

    await user.click(screen.getByRole('button', { name: 'Создать запуск' }));

    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(trigger()).toHaveAttribute('aria-expanded', 'false');
  });

  it('activates the focused item with Enter, so no action needs a mouse', async () => {
    const user = userEvent.setup();
    const onAction = vi.fn();
    render(<MenuHarness onAction={onAction} />);

    await user.click(trigger());
    await screen.findByRole('menu');
    const copyItem = menuItems().find((item) => item.textContent === COPY_ITEM);

    expect(copyItem).toBeDefined();
    copyItem?.focus();
    await user.keyboard('{Enter}');

    expect(onAction).toHaveBeenCalledWith(COPY_ITEM);
  });
});
