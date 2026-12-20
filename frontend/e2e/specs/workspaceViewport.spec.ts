import { expect, test, type Locator, type Page } from '@playwright/test';

import {
  createLaunch,
  createModule,
  createNote,
  createSection,
  replaceLaunchDesign,
  uploadMaterial,
} from '../seed/api';
import { createIsolatedAccount } from '../seed/assertions';
import {
  authenticatePage,
  clickWorkspaceTab,
  rowAction,
  workspaceTabControl,
} from './support';

const VIEWPORT = { width: 360, height: 800 };

async function expectNoPageOverflow(page: Page): Promise<void> {
  const geometry = await page.evaluate(() => {
    const browser = globalThis as unknown as {
      document: { documentElement: { scrollWidth: number } };
      innerWidth: number;
    };

    return {
      documentWidth: browser.document.documentElement.scrollWidth,
      viewportWidth: browser.innerWidth,
    };
  });

  expect(geometry.viewportWidth).toBe(VIEWPORT.width);
  expect(geometry.documentWidth).toBeLessThanOrEqual(geometry.viewportWidth);
}

async function expectContainedHorizontalScrollers(page: Page): Promise<void> {
  const offenders = await page.evaluate(() => {
    const results: string[] = [];
    const all = Array.from(document.querySelectorAll<HTMLElement>('*'));

    for (const element of all) {
      const style = getComputedStyle(element);

      if (style.overflowX !== 'auto' && style.overflowX !== 'scroll') {
        continue;
      }

      if (element.scrollWidth <= element.clientWidth + 1) {
        continue;
      }

      if (element.clientWidth === 0 || element.clientHeight === 0) {
        continue;
      }

      const hasOwnLabel =
        element.getAttribute('aria-label') !== null ||
        element.getAttribute('aria-labelledby') !== null;
      const labelledAncestor = element.closest('[aria-label], [aria-labelledby]');
      const hasFocusable =
        element.matches(
          'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ) ||
        element.querySelector(
          'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ) !== null;

      if ((!hasOwnLabel && !labelledAncestor) || !hasFocusable) {
        results.push(
          `${element.tagName.toLowerCase()} aria-label=${element.getAttribute('aria-label') ?? ''} overflow-x=${style.overflowX}`,
        );
      }
    }

    return results;
  });

  expect(offenders).toEqual([]);
}

async function expectLabelledNavigation(page: Page): Promise<void> {
  const navigation = page.locator('nav[aria-label], [role="tablist"][aria-label]').first();

  await expect(navigation).toBeVisible();
  expect((await navigation.getAttribute('aria-label'))?.trim().length ?? 0).toBeGreaterThan(0);
}

async function activateByKeyboard(page: Page, control: Locator): Promise<void> {
  await expect(control).toBeVisible();
  await control.focus();
  await expect(control).toBeFocused();
  await page.keyboard.press('Enter');
}

async function expectFocusInsideDialog(page: Page): Promise<void> {
  const inside = await page.evaluate(() => {
    const active = document.activeElement;

    return active instanceof Element && active.closest('[role="dialog"]') !== null;
  });

  expect(inside).toBe(true);
}

async function exerciseDialogFocusTrap(page: Page): Promise<void> {
  await expectFocusInsideDialog(page);

  for (let index = 0; index < 8; index += 1) {
    await page.keyboard.press('Tab');
    await expectFocusInsideDialog(page);
  }

  await page.keyboard.press('Shift+Tab');
  await expectFocusInsideDialog(page);
}

async function expectDialogFitsViewport(dialog: Locator): Promise<void> {
  const box = await dialog.boundingBox();

  expect(box).not.toBeNull();

  if (box === null) {
    throw new Error('Диалог не имеет геометрии');
  }

  expect(box.x).toBeGreaterThanOrEqual(-1);
  expect(box.x + box.width).toBeLessThanOrEqual(VIEWPORT.width + 1);
  expect(box.width).toBeGreaterThan(0);

  const controls = dialog.locator(
    'button:visible, input:visible, select:visible, textarea:visible, a:visible',
  );
  const controlCount = await controls.count();

  expect(controlCount).toBeGreaterThan(0);

  for (let index = 0; index < controlCount; index += 1) {
    const control = controls.nth(index);

    await control.scrollIntoViewIfNeeded();
    const controlBox = await control.boundingBox();

    expect(controlBox).not.toBeNull();

    if (controlBox === null) {
      continue;
    }

    expect(controlBox.width).toBeGreaterThan(0);
    expect(controlBox.height).toBeGreaterThan(0);
    expect(controlBox.x).toBeGreaterThanOrEqual(-1);
    expect(controlBox.x + controlBox.width).toBeLessThanOrEqual(VIEWPORT.width + 1);
    expect(controlBox.y).toBeGreaterThanOrEqual(-1);
    expect(controlBox.y + controlBox.height).toBeLessThanOrEqual(VIEWPORT.height + 1);
  }
}

async function expectBoundedHorizontally(locator: Locator): Promise<void> {
  const box = await locator.boundingBox();

  expect(box).not.toBeNull();

  if (box === null) {
    throw new Error('Элемент не имеет геометрии');
  }

  expect(box.x).toBeGreaterThanOrEqual(-1);
  expect(box.x + box.width).toBeLessThanOrEqual(VIEWPORT.width + 1);
}

test('core_workspace_at_360px_has_no_page_overflow_and_keeps_controls_reachable', async ({
  page,
}) => {
  test.setTimeout(180_000);

  const account = await createIsolatedAccount();
  const module = await createModule(account.config, account.token, {
    title: 'E2E модуль G04: длинное название для проверки узкого экрана 360px',
    description: 'Модуль с длинными названиями и содержимым для мобильной геометрии.',
  });
  const launchTitle =
    'E2E запуск G04: очень длинное название запуска для проверки узкого экрана и переносов';
  const launch = await createLaunch(account.config, account.token, module.id, {
    title: launchTitle,
    semester: 'autumn-2026',
    year: 2026,
    status: 'active',
    description:
      'Длинное описание запуска G04 для проверки переноса текста на узком экране без горизонтальной прокрутки страницы.',
    starts_on: '2026-09-01',
    ends_on: '2027-01-20',
    participant_count: 24,
    changes_summary: 'Добавлен длинный блок практики и обновлённые материалы.',
    changes_reason: 'Наблюдения студентов показали нехватку времени на настройку окружения.',
  });
  const sectionTitle =
    'E2E раздел G04: очень длинное название раздела с неделями и темами практики';
  const section = await createSection(account.config, account.token, launch.id, {
    title: sectionTitle,
    description: 'Описание длинного раздела G04.',
    position: 0,
  });
  const materialTitle = 'E2E материал G04: очень длинное название материала для узкого экрана';
  const materialFilename = 'g04-very-long-file-name-for-narrow-viewport-check.txt';

  await uploadMaterial(account.config, account.token, launch.id, {
    title: materialTitle,
    kind: 'reading',
    filename: materialFilename,
    content: 'Содержимое материала G04 для проверки длинного имени файла на узком экране.',
    sectionId: section.id,
    position: 0,
  });

  await replaceLaunchDesign(account.config, account.token, launch.id, {
    passport: {
      category: 'E2E категория G04',
      module_type: 'project',
      annotation: 'Длинная аннотация паспорта G04 для проверки переносов на узком экране.',
      target_audience: 'Студенты длинного потока G04',
      duration_weeks: 12,
      duration_academic_hours: 96,
      delivery_format: 'mixed',
      language: 'Русский',
      planned_capacity: 24,
    },
    educational_concept: {
      relevance: 'Актуальность G04.',
      goal: 'Длинная образовательная цель G04 для проверки отображения на узком экране.',
      prerequisites: 'Базовые навыки G04.',
      success_criteria: 'Критерии G04.',
    },
    project: {
      task: 'Длинная проектная задача G04 для проверки этапов на узком экране.',
      context: 'Контекст проекта G04.',
      partner: 'Партнёр проекта G04',
      expected_output: 'Ожидаемый продукт G04.',
      work_format: 'team',
      stages: [
        {
          position: 0,
          student_activity:
            'Длинная деятельность первого этапа проекта G04 для проверки модального окна.',
          intermediate_result: 'Длинный промежуточный результат первого этапа G04.',
        },
      ],
    },
  });

  const noteTitle = 'E2E заметка G04: длинный заголовок заметки для проверки узкого экрана';
  const note = await createNote(account.config, account.token, launch.id, {
    title: noteTitle,
    content:
      'Длинный текст заметки G04 для проверки переносов и отсутствия горизонтальной переполненности страницы.',
    problem_or_practice: 'Длинная проблема заметки G04.',
    proposed_solution: 'Длинное предлагаемое решение заметки G04.',
    priority: 'high',
    status: 'in_progress',
    material_id: null,
    section_id: null,
  });

  await createNote(account.config, account.token, launch.id, {
    title: 'E2E заметка G04: вторая заметка для списка и фильтров',
    content: 'Второй текст заметки G04.',
    priority: 'medium',
    status: 'open',
  });

  await authenticatePage(page, account);
  await page.setViewportSize(VIEWPORT);

  // Creation wizard at 360 px: tabs remain labelled/reachable and page fits.
  await page.goto(`/modules/${String(module.id)}/launches/new`);
  await expect(page.getByLabel('Название запуска')).toBeVisible();
  await expectNoPageOverflow(page);
  await expectContainedHorizontalScrollers(page);
  await expectLabelledNavigation(page);

  const passportTab = workspaceTabControl(page, /^Паспорт$/);

  await expect(passportTab).toBeVisible();
  await passportTab.focus();
  await expect(passportTab).toBeFocused();

  // Design form + project stage modal opened/closed entirely by keyboard.
  await page.goto(`/modules/${String(module.id)}/launches/${String(launch.id)}/form`);
  await expect(page.getByRole('heading', { level: 1, name: launchTitle })).toBeVisible();
  await expectNoPageOverflow(page);
  await expectContainedHorizontalScrollers(page);
  await expectLabelledNavigation(page);
  await workspaceTabControl(page, /Проект/).click();
  const editModeButton = page
    .getByRole('button', { name: /^Редактировать$/ })
    .or(page.getByRole('link', { name: /^Редактировать$/ }))
    .first();
  await expect(editModeButton).toBeVisible();
  await editModeButton.click();
  const addStage = page
    .getByRole('button', { name: /^(Этап|Добавить этап)$/ })
    .or(page.getByRole('link', { name: /^(Этап|Добавить этап)$/ }))
    .first();

  await activateByKeyboard(page, addStage);
  const stageDialog = page.getByRole('dialog');

  await expect(stageDialog).toBeVisible();
  await expectNoPageOverflow(page);
  await expectDialogFitsViewport(stageDialog);
  await exerciseDialogFocusTrap(page);
  await page.keyboard.press('Escape');
  await expect(stageDialog).toBeHidden();
  await expect(addStage).toBeFocused();

  // Materials menu and destructive confirmation with keyboard + focus restore.
  await clickWorkspaceTab(page, /Разделы и материалы/);
  await expect(page).toHaveURL(
    new RegExp(`/modules/${String(module.id)}/launches/${String(launch.id)}/materials$`),
  );
  await expect(page.getByText(materialTitle)).toBeVisible();
  await expectNoPageOverflow(page);
  await expectContainedHorizontalScrollers(page);
  await expectLabelledNavigation(page);

  const materialTrigger = rowAction(page, materialTitle, /Меню материала/i);

  await activateByKeyboard(page, materialTrigger);
  const materialMenu = page.getByRole('menu').last();

  await expect(materialMenu).toBeVisible();
  await expectBoundedHorizontally(materialMenu);
  await page.keyboard.press('Escape');
  await expect(materialMenu).toBeHidden();
  await expect(materialTrigger).toBeFocused();

  await activateByKeyboard(page, materialTrigger);
  const reopenedMaterialMenu = page.getByRole('menu').last();

  await expect(reopenedMaterialMenu).toBeVisible();
  const deleteMaterialItem = reopenedMaterialMenu.getByRole('menuitem', {
    name: /Удалить материал/i,
  });

  await expect(deleteMaterialItem).toBeVisible();
  await deleteMaterialItem.focus();
  await page.keyboard.press('Enter');
  const materialDeleteDialog = page.getByRole('dialog');

  await expect(materialDeleteDialog).toBeVisible();
  await expectDialogFitsViewport(materialDeleteDialog);
  await exerciseDialogFocusTrap(page);
  await page.keyboard.press('Escape');
  await expect(materialDeleteDialog).toBeHidden();
  await expect(materialTrigger).toBeFocused();

  // Notes screen, filter popover and delete confirmation at 360 px.
  await clickWorkspaceTab(page, /^Заметки$/);
  await expect(page).toHaveURL(
    new RegExp(`/modules/${String(module.id)}/launches/${String(launch.id)}/notes$`),
  );
  await expect(page.getByText(noteTitle, { exact: true })).toBeVisible();
  await expectNoPageOverflow(page);
  await expectContainedHorizontalScrollers(page);
  await expectLabelledNavigation(page);

  const filtersButton = page.getByRole('button', { name: /^Фильтры$/ });

  if ((await filtersButton.count()) > 0 && (await filtersButton.first().isVisible())) {
    await activateByKeyboard(page, filtersButton.first());
    const applyFilters = page
      .getByRole('button', { name: /^Применить$/ })
      .or(page.getByRole('button', { name: /^Сбросить$/ }))
      .first();

    await expect(applyFilters).toBeVisible();
    await expectNoPageOverflow(page);
    await page.keyboard.press('Escape');
    await expect(applyFilters).toBeHidden();
  }

  await page.getByText(noteTitle, { exact: true }).first().click();
  const deleteNoteButton = page.getByRole('button', { name: /Удалить заметку/i }).first();

  await expect(deleteNoteButton).toBeVisible();
  await activateByKeyboard(page, deleteNoteButton);
  const noteDeleteDialog = page.getByRole('dialog');

  await expect(noteDeleteDialog).toBeVisible();
  await expectDialogFitsViewport(noteDeleteDialog);
  await exerciseDialogFocusTrap(page);
  await page.keyboard.press('Escape');
  await expect(noteDeleteDialog).toBeHidden();
  await expect(deleteNoteButton).toBeFocused();
  await expect(page.getByText(note.content)).toBeVisible();
  expect(note.id).toBeGreaterThan(0);
});
