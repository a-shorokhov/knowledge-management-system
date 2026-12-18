import { render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ConfirmDialog } from '../../components/ConfirmDialog';
import { paths } from '../../routes/routes';
import {
  expectKeyboardReachable,
  makeMaterial,
  makeModule,
  makeSection,
  MODULE_ID,
  renderApp,
  serveModuleArea,
  setViewportWidth,
  SOURCE_LAUNCH_ID,
  stubViewportMediaQueries,
  WORKSPACE_LAUNCH_ID,
  workspacePaths,
} from './a11yFixtures';

const NARROW_WIDTH = 360;

const LONG_MATERIAL_TITLE =
  'Очень длинное название материала, которое не должно терять текст при узком экране и переносах строки';
const LONG_MODULE_TITLE =
  'Модуль с очень длинным названием, которое должно читаться целиком на экране шириной 360 пикселей';

function useNarrowViewport(): void {
  setViewportWidth(NARROW_WIDTH);
  stubViewportMediaQueries(NARROW_WIDTH);
}

afterEach(() => {
  vi.unstubAllGlobals();
  setViewportWidth(1024);
  Object.defineProperty(window, 'innerHeight', { configurable: true, writable: true, value: 768 });
});

describe('narrow viewport (360 px) and long content', () => {
  it('keeps the wizard tabs and copy recovery controls keyboard reachable', async () => {
    useNarrowViewport();
    serveModuleArea();
    renderApp(paths.copyMaterials(MODULE_ID, SOURCE_LAUNCH_ID));

    const materialsTab = await screen.findByRole('link', { name: 'Материалы' });
    expect(materialsTab).toHaveAttribute('aria-current', 'step');
    expectKeyboardReachable(materialsTab);
    expectKeyboardReachable(screen.getByRole('link', { name: 'Основные сведения' }));
    expectKeyboardReachable(await screen.findByTestId('copy-recovery'));
  });

  it('renders a long material title in full inside the checkbox name', async () => {
    useNarrowViewport();
    serveModuleArea({
      materials: {
        [SOURCE_LAUNCH_ID]: [
          makeMaterial(SOURCE_LAUNCH_ID, 1201, {
            title: LONG_MATERIAL_TITLE,
            stored_file_id: 9200,
            file: { original_filename: 'long.txt' },
          }),
        ],
      },
    });
    renderApp(paths.copyMaterials(MODULE_ID, SOURCE_LAUNCH_ID));

    const checkbox = await screen.findByRole('checkbox', { name: `${LONG_MATERIAL_TITLE} (long.txt)` });
    expect(checkbox).toBeEnabled();
    expect(screen.getByText(`${LONG_MATERIAL_TITLE} (long.txt)`)).toBeInTheDocument();
  });

  it('keeps a long module title intact in the card link name', async () => {
    useNarrowViewport();
    serveModuleArea({ modules: [makeModule(MODULE_ID, { title: LONG_MODULE_TITLE })] });
    renderApp(paths.modules());

    const link = await screen.findByRole('link', { name: LONG_MODULE_TITLE });
    expect(link).toHaveAttribute('href', paths.module(MODULE_ID));
  });

  it('keeps the launch table in a labelled, keyboard-scrollable region', async () => {
    useNarrowViewport();
    serveModuleArea();
    renderApp(paths.launches(MODULE_ID, 'table'));

    const region = await screen.findByRole('region', { name: 'Запуски: таблица' });
    expect(region).toHaveAttribute('tabindex', '0');
    expect(within(region).getByRole('table')).toBeInTheDocument();
  });

  it('keeps the module card actions as a separate button, never nested in the card link', async () => {
    useNarrowViewport();
    serveModuleArea({ modules: [makeModule(MODULE_ID, { title: 'UX/UI' })] });
    renderApp(paths.modules());

    const actions = await screen.findByRole('button', { name: 'Ещё действия: UX/UI' });
    expect(actions.tagName).toBe('BUTTON');
    expect(actions.closest('a')).toBeNull();
  });

  it('keeps each launch actions trigger a separate button with a contextual name', async () => {
    useNarrowViewport();
    serveModuleArea();
    renderApp(paths.launches(MODULE_ID, 'cards'));

    const actions = await screen.findByRole('button', { name: `Меню Запуск ${SOURCE_LAUNCH_ID}` });
    expect(actions.tagName).toBe('BUTTON');
    expect(actions.closest('a')).toBeNull();
  });

  it('keeps workspace tabs and resource menus keyboard reachable at 360 px', async () => {
    useNarrowViewport();
    serveModuleArea({
      sections: {
        [WORKSPACE_LAUNCH_ID]: [
          makeSection(WORKSPACE_LAUNCH_ID, 501, { title: 'Неделя 1. Основы' }),
        ],
      },
      materials: {
        [WORKSPACE_LAUNCH_ID]: [
          makeMaterial(WORKSPACE_LAUNCH_ID, 1202, {
            title: LONG_MATERIAL_TITLE,
            section_id: 501,
            file: { original_filename: 'long-workspace.txt' },
          }),
        ],
      },
    });
    renderApp(workspacePaths.materials(MODULE_ID, WORKSPACE_LAUNCH_ID));

    let tabs: HTMLElement | null = null;
    await waitFor(() => {
      tabs =
        screen.queryByRole('navigation', { name: 'Разделы запуска' }) ??
        screen.queryByRole('tablist', { name: 'Разделы запуска' });
      expect(tabs).not.toBeNull();
    });
    const tabsGroup = tabs as unknown as HTMLElement;
    const materialsTab =
      within(tabsGroup).queryByRole('link', { name: 'Разделы и материалы' }) ??
      within(tabsGroup).getByRole('tab', { name: 'Разделы и материалы' });
    expectKeyboardReachable(materialsTab);

    const menuTriggers = screen
      .getAllByRole('button')
      .filter((button) => button.getAttribute('aria-haspopup') === 'menu');
    expect(menuTriggers.length).toBeGreaterThan(0);

    for (const trigger of menuTriggers) {
      const accessibleName = (
        trigger.getAttribute('aria-label') ??
        trigger.textContent ??
        ''
      ).trim();
      expect(accessibleName).not.toBe('');
      expectKeyboardReachable(trigger);
    }
  });

  it('keeps dialog actions focusable at 360 px', () => {
    useNarrowViewport();
    render(
      <ConfirmDialog
        open
        title="Удалить запуск «Запуск 10»?"
        description="Запуск и его материалы будут удалены."
        confirmLabel="Удалить"
        onConfirm={() => undefined}
        onCancel={() => undefined}
      />,
    );

    const dialog = screen.getByRole('dialog', { name: 'Удалить запуск «Запуск 10»?' });

    expectKeyboardReachable(within(dialog).getByRole('button', { name: 'Отмена' }));
    expectKeyboardReachable(within(dialog).getByRole('button', { name: 'Удалить' }));
  });
});
