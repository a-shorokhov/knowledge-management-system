import { render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { ConfirmDialog } from '../../components/ConfirmDialog';
import { paths } from '../../routes/routes';
import {
  expectKeyboardReachable,
  focusedElement,
  MODULE_ID,
  renderApp,
  serveModuleArea,
  SOURCE_LAUNCH_ID,
} from './a11yFixtures';

const DIALOG_TITLE = 'Удалить модуль «UX/UI»?';
const CASCADE_TEXT = 'Вместе с модулем будут удалены его запуски и материалы.';

interface DialogHarnessProps {
  pending?: boolean;
  onConfirm?: () => void;
  onCancel?: () => void;
}

/** A destructive confirmation opened from a trigger, as screens 02/03/04 do. */
function DialogHarness({ pending = false, onConfirm, onCancel }: DialogHarnessProps) {
  const [open, setOpen] = useState(false);

  return (
    <div>
      <button type="button" onClick={() => setOpen(true)}>
        Удалить модуль
      </button>
      <p>Фоновая страница модулей</p>
      <ConfirmDialog
        open={open}
        title={DIALOG_TITLE}
        description={CASCADE_TEXT}
        confirmLabel="Удалить"
        pending={pending}
        onConfirm={() => {
          onConfirm?.();
          setOpen(false);
        }}
        onCancel={() => {
          onCancel?.();
          setOpen(false);
        }}
      />
    </div>
  );
}

async function openDialog(user: ReturnType<typeof userEvent.setup>): Promise<HTMLElement> {
  await user.click(screen.getByRole('button', { name: 'Удалить модуль' }));

  return screen.getByRole('dialog');
}

describe('dialog keyboard and focus contract', () => {
  it('exposes a labelled modal that names the resource and describes the cascade', async () => {
    const user = userEvent.setup();
    render(<DialogHarness />);

    const dialog = await openDialog(user);

    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(screen.getByRole('dialog', { name: DIALOG_TITLE })).toHaveTextContent(CASCADE_TEXT);
    expect(within(dialog).getByRole('button', { name: 'Удалить' })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Отмена' })).toBeInTheDocument();
  });

  it('moves focus into the dialog when it opens', async () => {
    const user = userEvent.setup();
    render(<DialogHarness />);

    const dialog = await openDialog(user);
    const focused = focusedElement();

    expect(focused).not.toBeNull();
    expect(dialog).toContainElement(focused);
  });

  it('traps Tab and Shift+Tab inside the dialog', async () => {
    const user = userEvent.setup();
    render(<DialogHarness />);

    const dialog = await openDialog(user);

    for (let press = 0; press < 5; press += 1) {
      await user.tab();
      expect(dialog).toContainElement(focusedElement());
    }

    for (let press = 0; press < 3; press += 1) {
      await user.tab({ shift: true });
      expect(dialog).toContainElement(focusedElement());
    }
  });

  it('closes on Escape and restores focus to the invoker', async () => {
    const user = userEvent.setup();
    const onCancel = vi.fn();
    render(<DialogHarness onCancel={onCancel} />);

    await openDialog(user);
    await user.keyboard('{Escape}');

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Удалить модуль' })).toHaveFocus();
  });

  it('keeps a pending mutation dialog open on Escape and never dismisses it silently', async () => {
    const user = userEvent.setup();
    const onCancel = vi.fn();
    render(<DialogHarness pending onCancel={onCancel} />);

    await openDialog(user);
    await user.keyboard('{Escape}');

    expect(screen.getByRole('dialog', { name: DIALOG_TITLE })).toBeInTheDocument();
    expect(onCancel).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Удалить' })).toBeDisabled();
  });

  it('keeps both dialog actions on the keyboard path', async () => {
    const user = userEvent.setup();
    render(<DialogHarness />);

    const dialog = await openDialog(user);

    expectKeyboardReachable(within(dialog).getByRole('button', { name: 'Отмена' }));
    expectKeyboardReachable(within(dialog).getByRole('button', { name: 'Удалить' }));
  });

  it('restores focus to a surviving list control after a confirmed launch deletion', async () => {
    const user = userEvent.setup();
    serveModuleArea();
    renderApp(paths.launches(MODULE_ID, 'table'));

    await user.click(await screen.findByTestId(`launch-actions-${SOURCE_LAUNCH_ID}`));
    const menu = await screen.findByRole('menu');
    await user.click(within(menu).getByRole('menuitem', { name: /^Удалить запуск/ }));

    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: /^Удалить/ }));

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Создать запуск' })).toHaveFocus();
  });
});
