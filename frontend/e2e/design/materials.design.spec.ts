import { expect, test, type Locator, type Page } from '@playwright/test';

import { authenticatePage } from '../specs/support';
import {
  DESIGN_VIEWPORT,
  STYLE_GROUPS,
  boxOf,
  expectAbove,
  expectBoxParity,
  expectCenteredHorizontally,
  expectContained,
  expectLeftOf,
  expectNoHorizontalOverflow,
  expectSameRow,
  expectStyleParity,
  expectVisualOrderParity,
  expectWithinViewport,
  openDesignFile,
} from './support/designContract';
import {
  deferred,
  openDesignApp,
  seedDesignWorkspace,
  type DesignWorkspace,
} from './support/designFixtures';
import { startDesignReferenceServer, type DesignReferenceServer } from './support/designServer';

/**
 * Design-reference acceptance: 13-materials-loading.html, 14-materials-empty.html, 15-materials-create-section.html, 16-materials-upload.html, 17-materials-material-menu.html, 17b-materials-edit.html, 18-materials-section-menu.html, 18b-materials-rename-section.html, 18c-materials-delete-section.html, 19-materials-no-results.html
 * Checks structure, computed styles and geometry against frontend/design-reference/part2.
 */

const DIALOG_STYLE_PROPS = [
  ...STYLE_GROUPS.surface,
  'paddingTop',
  'paddingRight',
  'paddingBottom',
  'paddingLeft',
  'display',
  'flexDirection',
  'gap',
] as const;

const EMPTY_BOX_STYLE_PROPS = [
  ...STYLE_GROUPS.surface,
  ...STYLE_GROUPS.spacing,
  'display',
  'flexDirection',
  'alignItems',
  'justifyContent',
  'textAlign',
  'minHeight',
] as const;

const MENU_STYLE_PROPS = [
  ...STYLE_GROUPS.surface,
  ...STYLE_GROUPS.spacing,
  'display',
  'flexDirection',
  'gap',
] as const;

const MENU_ITEM_STYLE_PROPS = [
  ...STYLE_GROUPS.typography,
  'display',
  'alignItems',
  'gap',
  'height',
  'paddingTop',
  'paddingRight',
  'paddingBottom',
  'paddingLeft',
  'borderTopLeftRadius',
  'borderTopRightRadius',
  'borderBottomRightRadius',
  'borderBottomLeftRadius',
] as const;

const SEARCH_WRAP_STYLE_PROPS = [
  ...STYLE_GROUPS.surface,
  ...STYLE_GROUPS.spacing,
  'display',
  'alignItems',
  'gap',
  'height',
  'width',
] as const;

let designServer: DesignReferenceServer;

test.beforeAll(async () => {
  designServer = await startDesignReferenceServer();
});

test.afterAll(async () => {
  await designServer.close();
});

test.beforeEach(async ({ page }) => {
  await page.setViewportSize(DESIGN_VIEWPORT);
});

async function horizontalGap(left: Locator, right: Locator): Promise<number> {
  const [leftBox, rightBox] = await Promise.all([boxOf(left), boxOf(right)]);

  return rightBox.x - (leftBox.x + leftBox.width);
}

async function verticalGap(top: Locator, bottom: Locator): Promise<number> {
  const [topBox, bottomBox] = await Promise.all([boxOf(top), boxOf(bottom)]);

  return bottomBox.y - (topBox.y + topBox.height);
}

async function expectIconBeforeLabel(
  appControl: Locator,
  designControl: Locator,
  labelText: string,
  label: string,
): Promise<void> {
  const appIcon = appControl.locator('img, svg').first();
  const appLabel = appControl.getByText(labelText, { exact: true });
  const designIcon = designControl.locator('img, svg').first();
  const designLabel = designControl.getByText(labelText, { exact: true });

  await expect(designIcon).toBeVisible();
  await expect(designLabel).toBeVisible();
  await expectVisualOrderParity(appIcon, appLabel, designIcon, designLabel, {
    axis: 'horizontal',
    label,
  });
}

async function expectHorizontalViewportFit(
  page: Page,
  locator: Locator,
  options: { tolerancePx?: number; label?: string } = {},
): Promise<void> {
  const viewport = page.viewportSize();
  const box = await boxOf(locator);
  const tolerance = options.tolerancePx ?? 2;

  if (!viewport) {
    throw new Error('Viewport is not configured for this page.');
  }

  const label = options.label ?? 'horizontally within viewport';

  expect(box.x, `${label}: left`).toBeGreaterThanOrEqual(-tolerance);
  expect(box.x + box.width, `${label}: right`).toBeLessThanOrEqual(viewport.width + tolerance);
}

function skeletonLeaves(page: Page): Locator {
  const selector =
    '[class*="skel"]:visible, [class*="skeleton"]:visible, [data-testid*="skel"]:visible, [data-testid*="skeleton"]:visible';

  return page.locator(selector).filter({
    hasNot: page.locator(
      '[class*="skel"], [class*="skeleton"], [data-testid*="skel"], [data-testid*="skeleton"]',
    ),
  });
}

test.describe('design contract — materials', () => {
  async function openReference(page: Page, fileName: string): Promise<Page> {
    const reference = await page.context().newPage();

    await reference.setViewportSize(DESIGN_VIEWPORT);
    await openDesignFile(reference, designServer, fileName);

    return reference;
  }

  function materialsPath(workspace: DesignWorkspace): string {
    return `/modules/${String(workspace.module.id)}/launches/${String(workspace.launch.id)}/materials`;
  }

  async function openMaterials(
    page: Page,
    workspace: DesignWorkspace,
  ): Promise<Locator> {
    await openDesignApp(page, workspace.account, materialsPath(workspace));
    const appPage = page.getByTestId('launch-materials-page');

    await expect(appPage).toBeVisible();

    return appPage;
  }

  function requireFirstSection(workspace: DesignWorkspace) {
    const section = workspace.sections[0];

    if (section === undefined) {
      throw new Error('Seeded workspace has no sections.');
    }

    return section;
  }

  function requireSecondSection(workspace: DesignWorkspace) {
    const section = workspace.sections[1];

    if (section === undefined) {
      throw new Error('Seeded workspace has fewer than two sections.');
    }

    return section;
  }

  function requireFirstMaterial(workspace: DesignWorkspace) {
    const material = workspace.materials[0];

    if (material === undefined) {
      throw new Error('Seeded workspace has no materials.');
    }

    return material;
  }

  function actionControls(scope: Page | Locator, name: string): Locator {
    return scope
      .getByRole('button', { name, exact: true })
      .or(scope.getByRole('link', { name, exact: true }));
  }

  function actionControl(scope: Page | Locator, name: string): Locator {
    return actionControls(scope, name).first();
  }

  function dialogClose(dialog: Locator): Locator {
    return dialog
      .getByRole('button', { name: 'Закрыть', exact: true })
      .or(dialog.getByRole('link', { name: 'Закрыть', exact: true }))
      .first();
  }

  function emptyStateBox(appPage: Locator): Locator {
    return appPage
      .locator(
        '[class*="emptyStateBox"], [class*="empty-state-box"], [class*="emptyState"], [class*="emptyBox"], [data-testid="materials-empty-state"], [data-testid="materials-empty"]',
      )
      .first();
  }

  function materialsSearchInput(page: Page): Locator {
    return page
      .getByPlaceholder('Поиск...', { exact: true })
      .or(page.getByRole('searchbox'))
      .or(page.getByLabel(/Поиск материалов/i))
      .first();
  }

  function materialMenuTrigger(page: Page, material: { id: number; title: string }): Locator {
    return page
      .getByTestId(`material-menu-${String(material.id)}`)
      .or(page.getByRole('button', { name: `Меню материала ${material.title}`, exact: true }));
  }

  function sectionMenuTrigger(page: Page, section: { id: number; title: string }): Locator {
    return page
      .getByTestId(`section-menu-${String(section.id)}`)
      .or(page.getByRole('button', { name: `Меню раздела ${section.title}`, exact: true }));
  }

  async function openMaterialMenu(
    page: Page,
    material: { id: number; title: string },
  ): Promise<{ trigger: Locator; menu: Locator }> {
    const trigger = materialMenuTrigger(page, material);

    await expect(trigger).toBeVisible();
    await expect(trigger).toHaveAccessibleName(/^Меню материала/);
    await trigger.click();
    const menu = page.getByRole('menu');

    await expect(menu).toBeVisible();
    await page.mouse.move(0, 0);

    return { trigger, menu };
  }

  async function openSectionMenu(
    page: Page,
    section: { id: number; title: string },
  ): Promise<{ trigger: Locator; menu: Locator }> {
    const trigger = sectionMenuTrigger(page, section);

    await expect(trigger).toBeVisible();
    await expect(trigger).toHaveAccessibleName(/^Меню раздела/);
    await trigger.click();
    const menu = page.getByRole('menu');

    await expect(menu).toBeVisible();
    await page.mouse.move(0, 0);

    return { trigger, menu };
  }

  test('[D17] 13-materials-loading.html — materials loading skeletons mirror the reference layout', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const designPage = await openReference(page, '13-materials-loading.html');
    const workspace = await seedDesignWorkspace({ withContent: true, withNotes: false });
    const releaseSections = deferred<void>();
    const releaseMaterials = deferred<void>();
    const sectionsApiPath = `/launches/${String(workspace.launch.id)}/sections`;
    const materialsApiPath = `/launches/${String(workspace.launch.id)}/materials`;

    await page.route((url) => url.pathname === sectionsApiPath, async (route) => {
      await releaseSections.promise;
      await route.continue();
    });
    await page.route((url) => url.pathname === materialsApiPath, async (route) => {
      await releaseMaterials.promise;
      await route.continue();
    });

    const appPage = page.getByTestId('launch-materials-page');
    const firstMaterial = requireFirstMaterial(workspace);
    const designSkeletons = designPage.locator('.skel');

    try {
      await authenticatePage(page, workspace.account);
      await page.goto(materialsPath(workspace), { waitUntil: 'domcontentloaded' });
      await expect(appPage).toBeVisible();

      const designSkeletonCount = await designSkeletons.count();
      const appSkeletons = skeletonLeaves(page);

      expect(designSkeletonCount, 'reference skeleton element count').toBe(28);
      await expect(appSkeletons).toHaveCount(designSkeletonCount);
      await expect(page.getByText(firstMaterial.title, { exact: true })).toBeHidden();
      await expect(actionControl(page, 'Загрузить материал')).toBeHidden();

      for (const index of [0, 9, 10, 11, 12, 13, 14, 16, 17, 26, 27]) {
        await expectBoxParity(appSkeletons.nth(index), designSkeletons.nth(index), {
          label: `materials skeleton box ${String(index)}`,
        });
      }
      for (const index of [0, 9, 10, 11, 12, 13, 17, 26, 27]) {
        await expectStyleParity(appSkeletons.nth(index), designSkeletons.nth(index), {
          props: [...STYLE_GROUPS.surface, 'display'],
          label: `materials skeleton style ${String(index)}`,
        });
      }
      await expectSameRow(
        [appSkeletons.nth(9), appSkeletons.nth(10), appSkeletons.nth(11)],
        { label: 'materials skeleton toolbar row' },
      );
      await expectLeftOf(appSkeletons.nth(10), appSkeletons.nth(11), {
        gap: await horizontalGap(designSkeletons.nth(10), designSkeletons.nth(11)),
        label: 'materials skeleton toolbar actions gap',
      });
      await expectSameRow([appSkeletons.nth(12), appSkeletons.nth(13)], {
        label: 'materials skeleton section title row',
      });
      await expectLeftOf(appSkeletons.nth(12), appSkeletons.nth(13), {
        gap: await horizontalGap(designSkeletons.nth(12), designSkeletons.nth(13)),
        label: 'materials skeleton section title gap',
      });
      await expectSameRow([appSkeletons.nth(14), appSkeletons.nth(15)], {
        label: 'materials skeleton section actions row',
      });
      await expectLeftOf(appSkeletons.nth(14), appSkeletons.nth(15), {
        gap: await horizontalGap(designSkeletons.nth(14), designSkeletons.nth(15)),
        label: 'materials skeleton section actions gap',
      });
      await expectSameRow([appSkeletons.nth(16), appSkeletons.nth(17)], {
        label: 'materials skeleton material row info alignment',
      });
      await expectLeftOf(appSkeletons.nth(16), appSkeletons.nth(17), {
        gap: await horizontalGap(designSkeletons.nth(16), designSkeletons.nth(17)),
        label: 'materials skeleton material row info gap',
      });
      await expectSameRow([appSkeletons.nth(26), appSkeletons.nth(27)], {
        label: 'materials skeleton last material row alignment',
      });
      await expectAbove(appSkeletons.nth(11), appSkeletons.nth(13), {
        gap: await verticalGap(designSkeletons.nth(11), designSkeletons.nth(13)),
        label: 'materials skeleton toolbar above first section',
      });
      await expectContained(appSkeletons.last(), appPage, {
        label: 'materials skeleton last block contained in page',
      });
      await expectHorizontalViewportFit(page, appPage, {
        label: 'materials loading page horizontal fit',
      });
      await expectNoHorizontalOverflow(page);
    } finally {
      releaseSections.resolve();
      releaseMaterials.resolve();
    }

    await expect(page.getByText(firstMaterial.title, { exact: true })).toBeVisible();
  });

  test('[D18] 14-materials-empty.html — empty launch shows the reference empty state', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const designPage = await openReference(page, '14-materials-empty.html');
    const workspace = await seedDesignWorkspace({ withContent: false, withNotes: false });
    const appPage = await openMaterials(page, workspace);
    const designEmpty = designPage.locator('.empty-state-box');
    const designIconAsset = designPage.locator('.empty-state-icon img');
    const designTitle = designPage.locator('.empty-state-title');
    const designDesc = designPage.locator('.empty-state-desc');
    const designActions = designPage.locator('.empty-state-actions');
    const designAdd = designActions.locator('.btn-secondary');
    const designUpload = designActions.locator('.btn-primary');
    const appEmpty = emptyStateBox(appPage);
    const emptyTitle = appEmpty.getByRole('heading', {
      name: 'Разделов и материалов пока нет',
      exact: true,
      level: 2,
    });
    const emptyDesc = appEmpty.getByText(
      'Добавьте разделы по неделям или сразу загрузите файлы для запуска.',
      { exact: true },
    );
    const emptyIcon = appEmpty.locator('img, svg').first();
    const emptyAdd = actionControl(appEmpty, 'Добавить раздел');
    const emptyUpload = actionControl(appEmpty, 'Загрузить материал');
    const toolbarAdd = page.getByTestId('add-section');
    const toolbarUpload = page.getByTestId('upload-material');
    const designToolbarAdd = designPage
      .locator('.toolbar-actions .btn')
      .filter({ hasText: 'Добавить раздел' });
    const designToolbarUpload = designPage
      .locator('.toolbar-actions .btn')
      .filter({ hasText: 'Загрузить материал' });

    await expect(page.getByPlaceholder('Поиск...', { exact: true })).toBeVisible();
    await expect(actionControls(page, 'Добавить раздел')).toHaveCount(2);
    await expect(actionControls(page, 'Загрузить материал')).toHaveCount(2);
    await expect(appEmpty).toBeVisible();
    await expect(emptyTitle).toBeVisible();
    await expect(emptyDesc).toBeVisible();
    await expect(emptyIcon).toBeVisible();
    await expect(emptyAdd).toBeVisible();
    await expect(emptyUpload).toBeVisible();
    await expect(toolbarAdd).toBeVisible();
    await expect(toolbarUpload).toBeVisible();

    await expectIconBeforeLabel(
      toolbarAdd,
      designToolbarAdd,
      'Добавить раздел',
      'materials toolbar add-section icon before label',
    );
    await expectIconBeforeLabel(
      toolbarUpload,
      designToolbarUpload,
      'Загрузить материал',
      'materials toolbar upload icon before label',
    );
    await expectIconBeforeLabel(
      emptyAdd,
      designAdd,
      'Добавить раздел',
      'empty state add-section icon before label',
    );
    await expectIconBeforeLabel(
      emptyUpload,
      designUpload,
      'Загрузить материал',
      'empty state upload icon before label',
    );

    await expectStyleParity(appEmpty, designEmpty, {
      props: EMPTY_BOX_STYLE_PROPS,
      label: 'empty state box',
    });
    await expectStyleParity(emptyTitle, designTitle, {
      props: STYLE_GROUPS.typography,
      label: 'empty state title',
    });
    await expectStyleParity(emptyDesc, designDesc, {
      props: STYLE_GROUPS.typography,
      label: 'empty state description',
    });
    await expectStyleParity(emptyAdd, designAdd, {
      props: STYLE_GROUPS.control,
      label: 'empty state add-section button',
    });
    await expectStyleParity(emptyUpload, designUpload, {
      props: STYLE_GROUPS.control,
      label: 'empty state upload button',
    });

    await expectBoxParity(appEmpty, designEmpty, {
      width: false,
      label: 'empty state height parity',
    });
    await expectAbove(emptyIcon, emptyTitle, {
      gap: await verticalGap(designIconAsset, designTitle),
      label: 'empty state icon above title',
    });
    await expectSameRow([emptyAdd, emptyUpload], { label: 'empty state actions row' });
    await expectLeftOf(emptyAdd, emptyUpload, {
      gap: await horizontalGap(designAdd, designUpload),
      label: 'empty state action gap',
    });
    await expectContained(emptyTitle, appEmpty, { label: 'empty title containment' });
    await expectContained(emptyAdd, appEmpty, { label: 'empty action containment' });
    await expectContained(appEmpty, appPage, { label: 'empty state contained in materials page' });
    await expectHorizontalViewportFit(page, appEmpty, { label: 'empty state horizontal fit' });
    await expectNoHorizontalOverflow(page);
  });

  test('[D19] 15-materials-create-section.html — create section modal matches the reference dialog', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const designPage = await openReference(page, '15-materials-create-section.html');
    const workspace = await seedDesignWorkspace({ withContent: true, withNotes: false });
    await openMaterials(page, workspace);
    await actionControl(page, 'Добавить раздел').click();

    const dialog = page.getByRole('dialog');
    const designDialog = designPage.locator('.modal-dialog');
    const designCancel = designDialog.locator('.modal-footer .btn-ghost');
    const designSubmit = designDialog.locator('.modal-footer .btn-primary');
    const dialogTitle = dialog.getByRole('heading', { name: 'Новый раздел', exact: true });
    const nameInput = dialog.getByLabel('Название раздела', { exact: true });
    const nameControl = nameInput.locator('xpath=..');
    const cancel = actionControl(dialog, 'Отмена');
    const submit = actionControl(dialog, 'Создать');

    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveAccessibleName('Новый раздел');
    await expect(dialogTitle).toBeVisible();
    await expect(dialogClose(dialog)).toBeVisible();
    await expect(nameInput).toBeVisible();
    await expect(cancel).toBeVisible();
    await expect(submit).toBeVisible();

    await expectStyleParity(dialog, designDialog, {
      props: DIALOG_STYLE_PROPS,
      label: 'create section dialog',
    });
    await expectStyleParity(dialogTitle, designPage.locator('.modal-title'), {
      props: STYLE_GROUPS.typography,
      label: 'create section dialog title',
    });
    await expectStyleParity(nameControl, designPage.locator('.modal-dialog .input-box'), {
      props: STYLE_GROUPS.control,
      label: 'create section name control',
    });
    await expectStyleParity(submit, designSubmit, {
      props: STYLE_GROUPS.control,
      label: 'create section primary button',
    });

    await expectBoxParity(dialog, designDialog, {
      width: true,
      height: false,
      label: 'create section dialog width',
    });
    await expectAbove(dialogTitle, nameInput, { label: 'create section title above field' });
    await expectSameRow([cancel, submit], { label: 'create section footer row' });
    await expectLeftOf(cancel, submit, {
      gap: await horizontalGap(designCancel, designSubmit),
      label: 'create section footer gap',
    });
    await expectContained(nameInput, dialog, { label: 'create section input containment' });
    await expectCenteredHorizontally(page, dialog, { label: 'create section dialog centering' });
    await expectWithinViewport(page, dialog, { label: 'create section dialog viewport fit' });

    await cancel.click();
    await expect(dialog).toBeHidden();
  });

  test('[D20] 16-materials-upload.html — computer upload modal matches the reference form', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const designPage = await openReference(page, '16-materials-upload.html');
    const workspace = await seedDesignWorkspace({ withContent: true, withNotes: false });
    const firstSection = requireFirstSection(workspace);
    const secondSection = requireSecondSection(workspace);

    await openMaterials(page, workspace);
    await actionControl(page, 'Загрузить материал').click();

    const dialog = page.getByRole('dialog');
    const designDialog = designPage.locator('.modal-dialog.is-wide');
    const designCancel = designDialog.locator('.modal-footer .btn-ghost');
    const designUpload = designDialog.locator('.modal-footer .btn-primary');
    const designComputerTab = designDialog.locator('.segmented-tab.is-active');
    const designTitleControl = designPage.locator('#mat-title').locator('xpath=..');
    const dialogTitle = dialog.getByRole('heading', {
      name: 'Загрузить материал',
      exact: true,
    });
    const computerTabText = dialog.getByText('С компьютера', { exact: true }).first();
    const computerTab = computerTabText.locator(
      'xpath=ancestor-or-self::*[self::button or self::a or @role="tab" or contains(@class, "segmented")][1]',
    );
    const fileLabel = dialog.getByText('Файл', { exact: true }).first();
    const titleInput = dialog.getByLabel('Название материала', { exact: true });
    const titleControl = titleInput.locator('xpath=..');
    const sectionSelect = dialog.getByLabel('Раздел', { exact: true });
    const descriptionControl = dialog.getByLabel('Описание', { exact: true });
    const cancel = actionControl(dialog, 'Отмена');
    const upload = actionControl(dialog, 'Загрузить');
    const designTabIcon = designComputerTab.locator('img').first();
    const designTabLabel = designComputerTab.getByText('С компьютера', { exact: true });
    const appTabIcon = computerTab.locator('img, svg').first();

    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveAccessibleName('Загрузить материал');
    await expect(dialogTitle).toBeVisible();
    await expect(dialogClose(dialog)).toBeVisible();
    await expect(computerTabText).toBeVisible();
    await expect(fileLabel).toBeVisible();
    await expect(dialog.getByLabel('Файл', { exact: true })).toBeVisible();
    await expect(titleInput).toBeVisible();
    await expect(sectionSelect).toBeVisible();
    await expect(descriptionControl).toBeVisible();
    await expect(
      dialog.getByText(/PDF.*DOCX.*PPTX.*XLSX.*TXT.*CSV.*PNG.*JPG.*25\s*МБ/),
    ).toBeVisible();
    await expect(
      sectionSelect.locator('option').filter({ hasText: firstSection.title }),
    ).toHaveCount(1);
    await expect(
      sectionSelect.locator('option').filter({ hasText: secondSection.title }),
    ).toHaveCount(1);
    await expect(cancel).toBeVisible();
    await expect(upload).toBeVisible();
    await expect(designTabIcon).toBeVisible();
    await expect(designTabLabel).toBeVisible();
    await expectVisualOrderParity(
      appTabIcon,
      computerTabText,
      designTabIcon,
      designTabLabel,
      { axis: 'horizontal', label: 'upload computer tab icon before label' },
    );

    await expectStyleParity(dialog, designDialog, {
      props: DIALOG_STYLE_PROPS,
      label: 'upload material dialog',
    });
    await expectStyleParity(computerTab, designComputerTab, {
      props: STYLE_GROUPS.control,
      label: 'upload computer tab',
    });
    await expectStyleParity(titleControl, designTitleControl, {
      props: STYLE_GROUPS.control,
      label: 'upload title control',
    });
    await expectStyleParity(upload, designUpload, {
      props: STYLE_GROUPS.control,
      label: 'upload primary button',
    });

    await expectBoxParity(dialog, designDialog, {
      width: true,
      height: false,
      label: 'upload dialog width',
    });
    await expectAbove(dialogTitle, fileLabel, { label: 'upload header above file field' });
    await expectAbove(descriptionControl, upload, { label: 'upload description above footer' });
    await expectSameRow([cancel, upload], { label: 'upload footer row' });
    await expectLeftOf(cancel, upload, {
      gap: await horizontalGap(designCancel, designUpload),
      label: 'upload footer gap',
    });
    await expectContained(sectionSelect, dialog, { label: 'upload section select containment' });
    await expectCenteredHorizontally(page, dialog, { label: 'upload dialog centering' });
    await expectWithinViewport(page, dialog, { label: 'upload dialog viewport fit' });

    await cancel.click();
    await expect(dialog).toBeHidden();
  });

  test('[D21] 17-materials-material-menu.html — material actions menu matches the reference menu', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const designPage = await openReference(page, '17-materials-material-menu.html');
    const workspace = await seedDesignWorkspace({ withContent: true, withNotes: false });
    const material = requireFirstMaterial(workspace);

    await openMaterials(page, workspace);
    const { trigger, menu } = await openMaterialMenu(page, material);
    const designMenu = designPage.locator('.dropdown-menu');
    const designMenuAnchor = designPage
      .locator('.action-menu-anchor')
      .filter({ has: designPage.locator('.dropdown-menu') });
    const designTrigger = designMenuAnchor.locator('.icon-btn-bordered');
    const designItems = designMenu.locator('.dropdown-item');
    const designNonHoveredItem = designMenu.locator(
      '.dropdown-item:not(.is-hovered):not(.is-danger)',
    );
    const designDownloadItem = designMenu
      .locator('.dropdown-item')
      .filter({ hasText: 'Скачать' });
    const designEditItem = designMenu
      .locator('.dropdown-item')
      .filter({ hasText: 'Редактировать' });
    const designDeleteItem = designMenu.locator('.dropdown-item.is-danger');
    const designMaterialRow = designPage.locator('.material-row').first();
    const designMaterialIcon = designMaterialRow.locator('.material-row-info img').first();
    const designMaterialTitle = designMaterialRow.locator('.material-row-name').first();
    const materialRow = page.getByTestId(`material-row-${String(material.id)}`);
    const materialRowIcon = materialRow.locator('img, svg').first();
    const materialRowTitle = materialRow.getByText(material.title, { exact: true });
    const downloadItem = menu.getByRole('menuitem', { name: 'Скачать', exact: true });
    const editItem = menu.getByRole('menuitem', { name: 'Редактировать', exact: true });
    const deleteItem = menu.getByRole('menuitem', {
      name: 'Удалить материал',
      exact: true,
    });
    const divider = menu.locator('[role="separator"], [class*="divider"]').first();

    await expect(menu.getByRole('menuitem')).toHaveCount(3);
    await expect(downloadItem).toBeVisible();
    await expect(editItem).toBeVisible();
    await expect(deleteItem).toBeVisible();
    await expect(divider).toBeVisible();
    await expect(downloadItem.locator('img, svg').first()).toBeVisible();
    await expect(editItem.locator('img, svg').first()).toBeVisible();
    await expect(deleteItem.locator('img, svg').first()).toBeVisible();

    await expectIconBeforeLabel(
      downloadItem,
      designDownloadItem,
      'Скачать',
      'material menu download icon before label',
    );
    await expectIconBeforeLabel(
      editItem,
      designEditItem,
      'Редактировать',
      'material menu edit icon before label',
    );
    await expectIconBeforeLabel(
      deleteItem,
      designDeleteItem,
      'Удалить материал',
      'material menu delete icon before label',
    );
    await expect(designMaterialIcon).toBeVisible();
    await expect(designMaterialTitle).toBeVisible();
    await expectVisualOrderParity(
      materialRowIcon,
      materialRowTitle,
      designMaterialIcon,
      designMaterialTitle,
      { axis: 'horizontal', label: 'material row file icon before title' },
    );

    await expectStyleParity(trigger, designTrigger, {
      props: STYLE_GROUPS.control,
      label: 'material menu trigger',
    });
    await expectStyleParity(menu, designMenu, {
      props: MENU_STYLE_PROPS,
      label: 'material menu container',
    });
    await expectStyleParity(downloadItem, designNonHoveredItem, {
      props: MENU_ITEM_STYLE_PROPS,
      label: 'material menu item',
    });
    await expectStyleParity(
      deleteItem,
      designPage.locator('.dropdown-item.is-danger').first(),
      {
        props: MENU_ITEM_STYLE_PROPS,
        label: 'material menu danger item',
      },
    );
    await expectStyleParity(divider, designPage.locator('.dropdown-menu-divider').first(), {
      props: ['height', 'backgroundColor', 'marginTop', 'marginBottom'],
      label: 'material menu divider',
    });

    await expectBoxParity(menu, designMenu, {
      height: false,
      label: 'material menu width',
    });
    await expectAbove(trigger, menu, {
      gap: await verticalGap(designTrigger, designMenu),
      label: 'material menu anchored below trigger',
    });
    await expectAbove(downloadItem, editItem, {
      gap: await verticalGap(designItems.nth(0), designItems.nth(1)),
      label: 'material menu item spacing',
    });
    await expectWithinViewport(page, menu, { label: 'material menu viewport fit' });

    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
  });

  test('[D22] 17b-materials-edit.html — edit material modal matches the reference dialog', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const designPage = await openReference(page, '17b-materials-edit.html');
    const workspace = await seedDesignWorkspace({ withContent: true, withNotes: false });
    const material = requireFirstMaterial(workspace);
    const firstSection = requireFirstSection(workspace);

    await openMaterials(page, workspace);
    const { menu } = await openMaterialMenu(page, material);

    await menu.getByRole('menuitem', { name: 'Редактировать', exact: true }).click();

    const dialog = page.getByRole('dialog');
    const designDialog = designPage.locator('.modal-dialog.is-wide');
    const designCancel = designDialog.locator('.modal-footer .btn-ghost');
    const designSave = designDialog.locator('.modal-footer .btn-primary');
    const dialogTitle = dialog.getByRole('heading', {
      name: 'Редактировать материал',
      exact: true,
    });
    const currentFileLabel = dialog.getByText('Текущий файл', { exact: true });
    const currentFileArea = dialog
      .locator('[class*="currentFile"], [class*="uploadedFile"], [class*="uploaded-file"]')
      .first();
    const replaceFile = actionControl(dialog, 'Заменить файл');
    const titleInput = dialog.getByLabel('Название материала', { exact: true });
    const titleControl = titleInput.locator('xpath=..');
    const sectionSelect = dialog.getByLabel('Раздел', { exact: true });
    const descriptionControl = dialog.getByLabel('Описание', { exact: true });
    const cancel = actionControl(dialog, 'Отмена');
    const save = actionControl(dialog, 'Сохранить');

    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveAccessibleName('Редактировать материал');
    await expect(dialogTitle).toBeVisible();
    await expect(dialogClose(dialog)).toBeVisible();
    await expect(currentFileLabel).toBeVisible();
    await expect(currentFileArea).toBeVisible();
    await expect(currentFileArea).toContainText(material.file.original_filename);
    await expect(replaceFile).toBeVisible();
    await expect(titleInput).toBeVisible();
    await expect(titleInput).toHaveValue(material.title);
    await expect(sectionSelect).toBeVisible();
    await expect(sectionSelect.locator('option:checked')).toContainText(firstSection.title);
    await expect(descriptionControl).toBeVisible();
    await expect(cancel).toBeVisible();
    await expect(save).toBeVisible();

    await expectStyleParity(dialog, designDialog, {
      props: DIALOG_STYLE_PROPS,
      label: 'edit material dialog',
    });
    await expectStyleParity(currentFileArea, designPage.locator('.uploaded-file-pill'), {
      props: [
        ...STYLE_GROUPS.surface,
        ...STYLE_GROUPS.spacing,
        'display',
        'flexDirection',
        'alignItems',
        'justifyContent',
        'gap',
      ],
      label: 'edit material current file pill',
    });
    await expectStyleParity(titleControl, designPage.locator('#emat-title').locator('xpath=..'), {
      props: STYLE_GROUPS.control,
      label: 'edit material title control',
    });
    await expectStyleParity(replaceFile, designPage.locator('.uploaded-file-pill .btn-sm'), {
      props: STYLE_GROUPS.control,
      label: 'edit material replace-file button',
    });
    await expectStyleParity(save, designSave, {
      props: STYLE_GROUPS.control,
      label: 'edit material save button',
    });

    await expectBoxParity(dialog, designDialog, {
      width: true,
      height: false,
      label: 'edit material dialog width',
    });
    await expectAbove(currentFileArea, titleInput, {
      label: 'edit material current file above title field',
    });
    await expectSameRow([cancel, save], { label: 'edit material footer row' });
    await expectLeftOf(cancel, save, {
      gap: await horizontalGap(designCancel, designSave),
      label: 'edit material footer gap',
    });
    await expectContained(currentFileArea, dialog, {
      label: 'edit material current file containment',
    });
    await expectCenteredHorizontally(page, dialog, {
      label: 'edit material dialog centering',
    });
    await expectWithinViewport(page, dialog, {
      label: 'edit material dialog viewport fit',
    });

    await cancel.click();
    await expect(dialog).toBeHidden();
  });

  test('[D23] 18-materials-section-menu.html — section actions menu matches the reference menu', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const designPage = await openReference(page, '18-materials-section-menu.html');
    const workspace = await seedDesignWorkspace({ withContent: true, withNotes: false });
    const section = requireFirstSection(workspace);

    await openMaterials(page, workspace);
    const { trigger, menu } = await openSectionMenu(page, section);
    const designMenu = designPage.locator('.dropdown-menu');
    const designMenuAnchor = designPage
      .locator('.action-menu-anchor')
      .filter({ has: designMenu });
    const designTrigger = designMenuAnchor.locator('.icon-btn-bordered');
    const designRenameItem = designMenu
      .locator('.dropdown-item')
      .filter({ hasText: 'Переименовать раздел' });
    const designDeleteItem = designMenu.locator('.dropdown-item.is-danger');
    const designSectionTitleGroup = designPage.locator('.section-group-title').first();
    const designSectionIcon = designSectionTitleGroup.locator('img').first();
    const designSectionTitle = designSectionTitleGroup.locator('span').first();
    const designSectionActions = designPage.locator('.section-group-actions').first();
    const designAddMaterial = designSectionActions.locator('.btn-secondary').first();
    const appSectionCard = page.getByTestId(`section-card-${String(section.id)}`);
    const appSectionTitle = appSectionCard.locator('h3').first();
    const appSectionIcon = appSectionTitle.locator(
      'xpath=preceding-sibling::*[self::img or self::svg][1]',
    );
    const appAddMaterial = appSectionCard.getByRole('button', { name: 'Материал', exact: true });
    const renameItem = menu.getByRole('menuitem', {
      name: 'Переименовать раздел',
      exact: true,
    });
    const deleteItem = menu.getByRole('menuitem', { name: 'Удалить раздел', exact: true });
    const divider = menu.locator('[role="separator"], [class*="divider"]').first();

    await expect(menu.getByRole('menuitem')).toHaveCount(2);
    await expect(renameItem).toBeVisible();
    await expect(deleteItem).toBeVisible();
    await expect(divider).toBeVisible();
    await expect(renameItem.locator('img, svg').first()).toBeVisible();
    await expect(deleteItem.locator('img, svg').first()).toBeVisible();

    await expectIconBeforeLabel(
      renameItem,
      designRenameItem,
      'Переименовать раздел',
      'section menu rename icon before label',
    );
    await expectIconBeforeLabel(
      deleteItem,
      designDeleteItem,
      'Удалить раздел',
      'section menu delete icon before label',
    );
    await expect(designSectionIcon).toBeVisible();
    await expect(designSectionTitle).toBeVisible();
    await expectVisualOrderParity(
      appSectionIcon,
      appSectionTitle,
      designSectionIcon,
      designSectionTitle,
      { axis: 'horizontal', label: 'section header folder icon before title' },
    );
    await expectIconBeforeLabel(
      appAddMaterial,
      designAddMaterial,
      'Материал',
      'section add-material icon before label',
    );

    await expectStyleParity(trigger, designTrigger, {
      props: STYLE_GROUPS.control,
      label: 'section menu trigger',
    });
    await expectStyleParity(menu, designMenu, {
      props: MENU_STYLE_PROPS,
      label: 'section menu container',
    });
    await expectStyleParity(renameItem, designRenameItem, {
      props: MENU_ITEM_STYLE_PROPS,
      label: 'section menu rename item',
    });
    await expectStyleParity(deleteItem, designDeleteItem, {
      props: MENU_ITEM_STYLE_PROPS,
      label: 'section menu danger item',
    });
    await expectStyleParity(divider, designPage.locator('.dropdown-menu-divider').first(), {
      props: ['height', 'backgroundColor', 'marginTop', 'marginBottom'],
      label: 'section menu divider',
    });

    await expectBoxParity(menu, designMenu, {
      height: false,
      label: 'section menu width',
    });
    await expectAbove(trigger, menu, {
      gap: await verticalGap(designTrigger, designMenu),
      label: 'section menu anchored below trigger',
    });
    await expectAbove(renameItem, deleteItem, {
      gap: await verticalGap(designRenameItem, designDeleteItem),
      label: 'section menu items stacked vertically',
    });
    await expectWithinViewport(page, menu, { label: 'section menu viewport fit' });

    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
  });

  test('[D24] 18b-materials-rename-section.html — rename section modal matches the reference dialog', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const designPage = await openReference(page, '18b-materials-rename-section.html');
    const workspace = await seedDesignWorkspace({ withContent: true, withNotes: false });
    const section = requireFirstSection(workspace);

    await openMaterials(page, workspace);
    const { menu } = await openSectionMenu(page, section);

    await menu.getByRole('menuitem', { name: 'Переименовать раздел', exact: true }).click();

    const dialog = page.getByRole('dialog');
    const designDialog = designPage.locator('.modal-dialog');
    const designCancel = designDialog.locator('.modal-footer .btn-ghost');
    const designSave = designDialog.locator('.modal-footer .btn-primary');
    const dialogTitle = dialog.getByRole('heading', {
      name: 'Переименовать раздел',
      exact: true,
    });
    const nameInput = dialog.getByLabel('Название раздела', { exact: true });
    const nameControl = nameInput.locator('xpath=..');
    const cancel = actionControl(dialog, 'Отмена');
    const save = actionControl(dialog, 'Сохранить');

    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveAccessibleName('Переименовать раздел');
    await expect(dialogTitle).toBeVisible();
    await expect(dialogClose(dialog)).toBeVisible();
    await expect(nameInput).toBeVisible();
    await expect(nameInput).toHaveValue(section.title);
    await expect(cancel).toBeVisible();
    await expect(save).toBeVisible();

    await expectStyleParity(dialog, designDialog, {
      props: DIALOG_STYLE_PROPS,
      label: 'rename section dialog',
    });
    await expectStyleParity(dialogTitle, designPage.locator('.modal-title'), {
      props: STYLE_GROUPS.typography,
      label: 'rename section dialog title',
    });
    await expectStyleParity(
      nameControl,
      designPage.locator('#rsec-name').locator('xpath=..'),
      {
        props: STYLE_GROUPS.control,
        label: 'rename section name control',
      },
    );
    await expectStyleParity(save, designSave, {
      props: STYLE_GROUPS.control,
      label: 'rename section save button',
    });

    await expectBoxParity(dialog, designDialog, {
      width: true,
      height: false,
      label: 'rename section dialog width',
    });
    await expectAbove(dialogTitle, nameInput, { label: 'rename section title above field' });
    await expectSameRow([cancel, save], { label: 'rename section footer row' });
    await expectLeftOf(cancel, save, {
      gap: await horizontalGap(designCancel, designSave),
      label: 'rename section footer gap',
    });
    await expectContained(nameInput, dialog, { label: 'rename section input containment' });
    await expectCenteredHorizontally(page, dialog, { label: 'rename section dialog centering' });
    await expectWithinViewport(page, dialog, {
      label: 'rename section dialog viewport fit',
    });

    await cancel.click();
    await expect(dialog).toBeHidden();
  });

  test('[D25] 18c-materials-delete-section.html — delete section confirmation matches the reference dialog', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const designPage = await openReference(page, '18c-materials-delete-section.html');
    const workspace = await seedDesignWorkspace({ withContent: true, withNotes: false });
    const section = requireFirstSection(workspace);
    const sectionMaterialCount = workspace.materials.filter(
      (material) => material.section_id === section.id,
    ).length;

    await openMaterials(page, workspace);
    const { menu } = await openSectionMenu(page, section);

    await menu.getByRole('menuitem', { name: 'Удалить раздел', exact: true }).click();

    const dialog = page.getByRole('dialog');
    const designDialog = designPage.locator('.modal-dialog');
    const designCancel = designDialog.locator('.modal-footer .btn-ghost');
    const designConfirm = designDialog.locator('.modal-footer .btn-danger-outline');
    const dialogTitle = dialog.getByRole('heading', { name: 'Удалить раздел?', exact: true });
    const description = dialog.getByText(/будут удалены из этого запуска/).first();
    const cancel = actionControl(dialog, 'Отмена');
    const confirmDelete = actionControl(dialog, 'Удалить раздел');

    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveAccessibleName('Удалить раздел?');
    await expect(dialogTitle).toBeVisible();
    await expect(dialogClose(dialog)).toBeVisible();
    await expect(description).toBeVisible();
    await expect(description).toContainText(section.title);
    await expect(description).toContainText(`материалы (${String(sectionMaterialCount)})`);
    await expect(confirmDelete).toBeVisible();
    await expect(confirmDelete.locator('img, svg').first()).toBeVisible();
    await expect(cancel).toBeVisible();
    await expectIconBeforeLabel(
      confirmDelete,
      designConfirm,
      'Удалить раздел',
      'delete section confirm icon before label',
    );

    await expectStyleParity(dialog, designDialog, {
      props: DIALOG_STYLE_PROPS,
      label: 'delete section dialog',
    });
    await expectStyleParity(dialogTitle, designPage.locator('.modal-title'), {
      props: STYLE_GROUPS.typography,
      label: 'delete section dialog title',
    });
    await expectStyleParity(description, designPage.locator('.modal-desc'), {
      props: STYLE_GROUPS.typography,
      label: 'delete section dialog description',
    });
    await expectStyleParity(confirmDelete, designConfirm, {
      props: STYLE_GROUPS.control,
      label: 'delete section confirm button',
    });

    await expectBoxParity(dialog, designDialog, {
      width: true,
      height: false,
      label: 'delete section dialog width',
    });
    await expectAbove(dialogTitle, description, {
      label: 'delete section title above description',
    });
    await expectAbove(description, cancel, {
      label: 'delete section description above actions',
    });
    await expectSameRow([cancel, confirmDelete], { label: 'delete section footer row' });
    await expectLeftOf(cancel, confirmDelete, {
      gap: await horizontalGap(designCancel, designConfirm),
      label: 'delete section footer gap',
    });
    await expectContained(description, dialog, {
      label: 'delete section description containment',
    });
    await expectCenteredHorizontally(page, dialog, {
      label: 'delete section dialog centering',
    });
    await expectWithinViewport(page, dialog, {
      label: 'delete section dialog viewport fit',
    });

    await cancel.click();
    await expect(dialog).toBeHidden();
  });

  test('[D26] 19-materials-no-results.html — no-results state matches the reference empty search state', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const designPage = await openReference(page, '19-materials-no-results.html');
    const workspace = await seedDesignWorkspace({ withContent: true, withNotes: false });
    const firstSection = requireFirstSection(workspace);
    const appPage = await openMaterials(page, workspace);
    const search = materialsSearchInput(page);

    await expect(search).toBeVisible();
    await search.fill('docker_guide');

    const designEmpty = designPage.locator('.empty-state-box');
    const appEmpty = emptyStateBox(appPage);
    const noResultsHeading = appEmpty.getByRole('heading', {
      name: 'Ничего не найдено',
      exact: true,
    });
    const designNoResultsIcon = designEmpty.locator('.empty-state-icon img').first();
    const designNoResultsTitle = designEmpty.locator('.empty-state-title').first();
    const appNoResultsIcon = appEmpty.locator('img, svg').first();
    const noResultsDesc = appEmpty.getByText(
      /По запросу «docker_guide» материалы не найдены/,
    );
    const resetSearch = actionControl(appEmpty, 'Сбросить поиск');
    const searchWrap = search.locator('xpath=..');
    const clearSearch = searchWrap
      .getByRole('button', { name: 'Очистить', exact: true })
      .or(searchWrap.getByRole('link', { name: 'Очистить', exact: true }));

    await expect(search).toHaveValue('docker_guide');
    await expect(clearSearch).toBeVisible();
    await expect(appEmpty).toBeVisible();
    await expect(noResultsHeading).toBeVisible();
    await expect(noResultsDesc).toBeVisible();
    await expect(resetSearch).toBeVisible();
    await expect(page.locator('[data-testid^="section-card-"]')).toHaveCount(0);
    await expect(designNoResultsIcon).toBeVisible();
    await expect(designNoResultsTitle).toBeVisible();
    await expectVisualOrderParity(
      appNoResultsIcon,
      noResultsHeading,
      designNoResultsIcon,
      designNoResultsTitle,
      { axis: 'vertical', label: 'no-results empty state icon above title' },
    );

    await expectStyleParity(searchWrap, designPage.locator('.search-input-wrap.is-filled'), {
      props: SEARCH_WRAP_STYLE_PROPS,
      label: 'no-results search input wrap',
    });
    await expectStyleParity(appEmpty, designEmpty, {
      props: EMPTY_BOX_STYLE_PROPS,
      label: 'no-results empty state box',
    });
    await expectStyleParity(noResultsHeading, designPage.locator('.empty-state-title'), {
      props: STYLE_GROUPS.typography,
      label: 'no-results heading',
    });
    await expectStyleParity(
      resetSearch,
      designPage.locator('.empty-state-box .btn-secondary'),
      {
        props: STYLE_GROUPS.control,
        label: 'no-results reset search button',
      },
    );

    await expectBoxParity(appEmpty, designEmpty, {
      width: false,
      label: 'no-results empty state height parity',
    });
    await expectAbove(noResultsHeading, noResultsDesc, {
      label: 'no-results heading above description',
    });
    await expectAbove(noResultsDesc, resetSearch, {
      label: 'no-results description above reset action',
    });
    await expectContained(noResultsHeading, appEmpty, {
      label: 'no-results heading containment',
    });
    await expectContained(resetSearch, appEmpty, {
      label: 'no-results reset action containment',
    });
    await expectContained(appEmpty, appPage, {
      label: 'no-results empty state contained in materials page',
    });
    await expectHorizontalViewportFit(page, appEmpty, {
      label: 'no-results empty state horizontal fit',
    });
    await expectNoHorizontalOverflow(page);

    await resetSearch.click();
    await expect(search).toHaveValue('');
    await expect(page.getByTestId(`section-card-${String(firstSection.id)}`)).toBeVisible();
  });
});
