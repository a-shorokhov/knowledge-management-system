import { expect, test, type Locator, type Page } from '@playwright/test';

import {
  createLaunch,
  createMaterial,
  createStoredFile,
} from '../seed/api';
import { authenticatePage } from '../specs/support';
import type { SeedLaunch, SeedMaterial } from '../seed/types';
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
import {
  startDesignReferenceServer,
  type DesignReferenceServer,
} from './support/designServer';

/**
 * Design-reference acceptance: 28-library-loading.html, 29-library.html,
 * 29b-library-empty.html, 30-library-no-results.html,
 * 31-library-delete-confirmation.html, 16b-materials-upload-library.html.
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

const SEARCH_WRAP_STYLE_PROPS = [
  ...STYLE_GROUPS.surface,
  ...STYLE_GROUPS.spacing,
  ...STYLE_GROUPS.layout,
  'height',
  'width',
] as const;

const PICK_ITEM_STYLE_PROPS = [
  ...STYLE_GROUPS.surface,
  ...STYLE_GROUPS.spacing,
  ...STYLE_GROUPS.layout,
  ...STYLE_GROUPS.typography,
  'width',
  'textAlign',
] as const;

const PDF_CONTENT = '%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n';

interface LibraryScenario {
  workspace: DesignWorkspace;
  thirdLaunch: SeedLaunch | null;
  lectureMaterial: SeedMaterial;
}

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

function requireMaterial(workspace: DesignWorkspace, filename: string): SeedMaterial {
  const material = workspace.materials.find((item) => item.file.original_filename === filename);

  if (!material) {
    throw new Error(`Seeded workspace is missing material file ${filename}`);
  }

  return material;
}

async function seedLibraryScenario(options: {
  extras?: boolean;
  thirdLaunch?: boolean;
} = {}): Promise<LibraryScenario> {
  const workspace = await seedDesignWorkspace({
    withContent: true,
    withNotes: false,
    sourceTitle: 'Запуск 1',
    launchTitle: 'Запуск 2',
  });
  const lectureMaterial = requireMaterial(workspace, 'lecture_01_spec.txt');
  let thirdLaunch: SeedLaunch | null = null;

  if (options.extras) {
    const scanFile = await createStoredFile(workspace.account.config, workspace.account.token, {
      filename: 'scan_prototypes.pdf',
      content: PDF_CONTENT,
      mimeType: 'application/pdf',
    });

    await createMaterial(workspace.account.config, workspace.account.token, workspace.sourceLaunch.id, {
      storedFileId: scanFile.id,
      title: 'Сканы прототипов',
      kind: 'reading',
      position: 10,
    });

    await createStoredFile(workspace.account.config, workspace.account.token, {
      filename: 'draft_rubric_v1.csv',
      content: 'criterion,weight\nclarity,1\n',
      mimeType: 'text/csv',
    });
  }

  if (options.thirdLaunch) {
    thirdLaunch = await createLaunch(workspace.account.config, workspace.account.token, workspace.module.id, {
      title: 'Запуск 3',
      semester: 'autumn-2026',
      year: 2026,
      status: 'draft',
      description: 'Третий запуск для проверки каскада.',
    });

    await createMaterial(workspace.account.config, workspace.account.token, thirdLaunch.id, {
      storedFileId: lectureMaterial.stored_file_id,
      title: 'Презентация: От идеи к спецификации',
      kind: 'presentation',
      position: 0,
    });
  }

  return { workspace, thirdLaunch, lectureMaterial };
}

async function openReference(page: Page, fileName: string): Promise<Page> {
  const reference = await page.context().newPage();

  await reference.setViewportSize(DESIGN_VIEWPORT);
  await openDesignFile(reference, designServer, fileName);

  return reference;
}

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

function skeletonLeaves(page: Page): Locator {
  const selector =
    '[class*="skel"]:visible, [class*="skeleton"]:visible, [data-testid*="skel"]:visible, [data-testid*="skeleton"]:visible';

  return page.locator(selector).filter({
    hasNot: page.locator(
      '[class*="skel"], [class*="skeleton"], [data-testid*="skel"], [data-testid*="skeleton"]',
    ),
  });
}

test.describe('design contract — library', () => {
  test('[D37] 28-library-loading.html — library loading skeletons mirror the reference layout', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const designPage = await openReference(page, '28-library-loading.html');
    const workspace = await seedDesignWorkspace({ withContent: true, withNotes: false });
    const releaseFiles = deferred<void>();

    await page.route((url) => url.pathname === '/stored-files', async (route) => {
      await releaseFiles.promise;
      await route.continue();
    });

    const designSkeletons = designPage.locator('.skel');
    const appPage = page.getByTestId('library-page');
    const expectedFileName = 'syllabus_ai_2026.txt';

    try {
      await authenticatePage(page, workspace.account);
      await page.goto('/library', { waitUntil: 'domcontentloaded' });
      await expect(appPage).toBeVisible();

      const designSkeletonCount = await designSkeletons.count();

      expect(designSkeletonCount, 'reference skeleton element count').toBe(45);
      const appSkeletons = skeletonLeaves(page);

      await expect(appSkeletons).toHaveCount(designSkeletonCount);
      await expect(page.getByText(expectedFileName, { exact: true })).toBeHidden();
      await expect(page.getByRole('button', { name: 'Используются', exact: true })).toBeHidden();

      for (const index of [
        0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 39, 40, 41, 42, 43, 44,
      ]) {
        await expectBoxParity(appSkeletons.nth(index), designSkeletons.nth(index), {
          label: `library skeleton box ${String(index)}`,
        });
      }
      for (const index of [0, 1, 2, 4, 5, 8, 9, 10, 13, 44]) {
        await expectStyleParity(appSkeletons.nth(index), designSkeletons.nth(index), {
          props: [...STYLE_GROUPS.surface, 'display'],
          label: `library skeleton style ${String(index)}`,
        });
      }

      await expectSameRow(
        [appSkeletons.nth(1), appSkeletons.nth(2), appSkeletons.nth(3)],
        { label: 'library skeleton filter chips row' },
      );
      const [chipBox, searchBox] = await Promise.all([
        boxOf(appSkeletons.nth(1)),
        boxOf(appSkeletons.nth(4)),
      ]);
      expect(
        Math.abs(
          (chipBox.y + chipBox.height / 2) - (searchBox.y + searchBox.height / 2),
        ),
        'library skeleton toolbar items vertically centered',
      ).toBeLessThanOrEqual(2);
      await expectLeftOf(appSkeletons.nth(1), appSkeletons.nth(2), {
        gap: await horizontalGap(designSkeletons.nth(1), designSkeletons.nth(2)),
        label: 'library skeleton filter chip gap',
      });
      await expectLeftOf(appSkeletons.nth(3), appSkeletons.nth(4), {
        gap: await horizontalGap(designSkeletons.nth(3), designSkeletons.nth(4)),
        label: 'library skeleton chips before search',
      });
      await expectSameRow(
        [appSkeletons.nth(5), appSkeletons.nth(6), appSkeletons.nth(7), appSkeletons.nth(8)],
        { label: 'library skeleton table header row' },
      );
      await expectAbove(appSkeletons.nth(9), appSkeletons.nth(10), {
        gap: await verticalGap(designSkeletons.nth(9), designSkeletons.nth(10)),
        label: 'library skeleton file name above meta',
      });
      await expectSameRow([appSkeletons.nth(13), appSkeletons.nth(14)], {
        label: 'library skeleton row actions row',
      });
      await expectLeftOf(appSkeletons.nth(13), appSkeletons.nth(14), {
        gap: await horizontalGap(designSkeletons.nth(13), designSkeletons.nth(14)),
        label: 'library skeleton action gap',
      });
      await expectAbove(appSkeletons.nth(4), appSkeletons.nth(8), {
        gap: await verticalGap(designSkeletons.nth(4), designSkeletons.nth(8)),
        label: 'library skeleton toolbar above table header',
      });
      await expectContained(appSkeletons.last(), appPage, {
        label: 'library skeleton last block contained in page',
      });
      await expectNoHorizontalOverflow(page);
    } finally {
      releaseFiles.resolve();
    }

    await expect(page.getByText(expectedFileName, { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Используются', exact: true })).toBeVisible();
  });

  test('[D38] 29-library.html — library table, filters and actions match the reference screen', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const designPage = await openReference(page, '29-library.html');
    const { workspace } = await seedLibraryScenario({ extras: true });

    await openDesignApp(page, workspace.account, '/library');

    const appPage = page.getByTestId('library-page');
    const appTitle = page.getByRole('heading', { level: 1, name: 'Библиотека', exact: true });
    const appFilterGroup = appPage.getByRole('group', { name: 'Фильтр файлов' });
    const appToolbar = appFilterGroup.locator('xpath=..');
    const appAllChip = appFilterGroup.getByRole('button', { name: 'Все', exact: true });
    const appUsedChip = appFilterGroup.getByRole('button', { name: 'Используются', exact: true });
    const appUnusedChip = appFilterGroup.getByRole('button', {
      name: 'Не используются',
      exact: true,
    });
    const appSearch = appPage.getByRole('searchbox', { name: 'Поиск файлов' });
    const appSearchWrap = appSearch.locator('xpath=..');
    const appTableWrap = appPage.getByTestId('library-table-wrap');
    const appTable = appTableWrap.getByRole('table');
    const appHeaders = appTable.getByRole('columnheader');
    const appRows = appTable.locator('tbody tr');
    const appFirstRow = appRows.first();
    const appFirstCell = appFirstRow.locator('td').first();
    const appFirstMeta = appFirstCell.locator('div').nth(1);
    const appFirstActions = appFirstRow.locator('td').last().locator('div').first();
    const appDownload = appFirstRow.getByRole('button', {
      name: 'Скачать syllabus_ai_2026.txt',
      exact: true,
    });
    const appDelete = appFirstRow.getByRole('button', {
      name: 'Удалить syllabus_ai_2026.txt',
      exact: true,
    });

    const designTitle = designPage.locator('.page-title');
    const designToolbar = designPage.locator('.toolbar-row');
    const designActiveChip = designPage.locator('.filter-chip.is-active');
    const designInactiveChip = designPage.locator('.filter-chip:not(.is-active)').first();
    const designSearchWrap = designPage.locator('.search-input-wrap');
    const designTableWrap = designPage.locator('.library-table-wrap');
    const designTable = designPage.locator('.library-table');
    const designHeaderCell = designTable.locator('thead th').first();
    const designRow = designTable.locator('tbody tr').first();
    const designCell = designRow.locator('td').first();
    const designName = designRow.locator('.file-cell-name');
    const designMeta = designRow.locator('.file-cell-meta');
    const designActions = designRow.locator('.table-actions-cell');
    const designDownload = designRow.getByRole('button', { name: /^Скачать/ });
    const designDelete = designRow.getByRole('link', { name: /^Удалить/ });

    await expect(appTitle).toBeVisible();
    await expect(appTitle).toHaveText('Библиотека');
    await expect(appAllChip).toHaveCount(1);
    await expect(appUsedChip).toHaveCount(1);
    await expect(appUnusedChip).toHaveCount(1);
    await expect(appAllChip).toHaveAttribute('aria-pressed', 'true');
    await expect(appSearch).toHaveAttribute('placeholder', 'Поиск...');
    await expect(appHeaders).toHaveCount(4);
    for (const header of ['Файл', 'Использование', 'Загружен', 'Действия']) {
      await expect(appTable.getByRole('columnheader', { name: header, exact: true })).toBeVisible();
    }
    await expect(appRows).toHaveCount(6);
    await expect(appFirstRow).toContainText('syllabus_ai_2026.txt');
    await expect(appFirstRow).toContainText('2 запуска');
    await expect(appFirstRow).toContainText(/\d{2}\.\d{2}\.\d{4}/);
    const draftRow = appPage
      .locator('[data-testid^="library-row-"]')
      .filter({ hasText: 'draft_rubric_v1.csv' });
    const scanRow = appPage
      .locator('[data-testid^="library-row-"]')
      .filter({ hasText: 'scan_prototypes.pdf' });

    await expect(draftRow).toContainText('draft_rubric_v1.csv');
    await expect(draftRow).toContainText('Не используется');
    await expect(draftRow).toContainText('CSV •');
    await expect(scanRow).toContainText('scan_prototypes.pdf');
    await expect(scanRow).toContainText('1 запуск');
    await expect(scanRow).toContainText('PDF •');

    await expectStyleParity(appTitle, designTitle, {
      props: STYLE_GROUPS.typography,
      label: 'library page title',
    });
    await expectStyleParity(appToolbar, designToolbar, {
      props: [...STYLE_GROUPS.layout, ...STYLE_GROUPS.spacing],
      label: 'library toolbar row',
    });
    await expectStyleParity(appAllChip, designActiveChip, {
      props: STYLE_GROUPS.control,
      label: 'library active filter chip',
    });
    await expectStyleParity(appUsedChip, designInactiveChip, {
      props: STYLE_GROUPS.control,
      label: 'library inactive filter chip',
    });
    await expectStyleParity(appSearchWrap, designSearchWrap, {
      props: SEARCH_WRAP_STYLE_PROPS,
      label: 'library search input wrap',
    });
    await expectStyleParity(appTableWrap, designTableWrap, {
      props: [...STYLE_GROUPS.surface, 'overflowX', 'overflowY'],
      label: 'library table surface',
    });
    await expectStyleParity(appTable.getByRole('columnheader').first(), designHeaderCell, {
      props: [...STYLE_GROUPS.typography, ...STYLE_GROUPS.spacing, ...STYLE_GROUPS.surface],
      label: 'library table header cell',
    });
    await expectStyleParity(appFirstCell, designCell, {
      props: [...STYLE_GROUPS.typography, ...STYLE_GROUPS.spacing, ...STYLE_GROUPS.surface],
      label: 'library table body cell',
    });
    await expectStyleParity(appFirstCell.locator('div').first(), designName, {
      props: [...STYLE_GROUPS.typography, 'marginBottom'],
      label: 'library file name cell',
    });
    await expectStyleParity(appFirstMeta, designMeta, {
      props: STYLE_GROUPS.typography,
      label: 'library file meta cell',
    });
    await expectStyleParity(appFirstActions, designActions, {
      props: [...STYLE_GROUPS.layout, 'gap'],
      label: 'library table actions cell',
    });
    await expectStyleParity(appDownload, designDownload, {
      props: [...STYLE_GROUPS.control, 'width', 'height'],
      label: 'library download icon button',
    });
    await expectStyleParity(appDelete, designDelete, {
      props: [...STYLE_GROUPS.control, 'width', 'height'],
      label: 'library delete icon button',
    });

    await expectBoxParity(appTableWrap, designTableWrap, {
      width: true,
      height: false,
      label: 'library table width',
    });
    await expectBoxParity(appFirstRow, designRow, {
      width: false,
      height: true,
      label: 'library table row height',
    });
    await expectAbove(appTitle, appToolbar, {
      gap: await verticalGap(designTitle, designToolbar),
      label: 'library title above toolbar',
    });
    await expectSameRow([appDownload, appDelete], {
      label: 'library row actions share a row',
    });
    await expectLeftOf(appDownload, appDelete, {
      gap: await horizontalGap(designDownload, designDelete),
      label: 'library row action gap',
    });
    await expectVisualOrderParity(appDownload, appDelete, designDownload, designDelete, {
      axis: 'horizontal',
      label: 'library download action before delete action',
    });
    await expectContained(appTableWrap, appPage, {
      label: 'library table contained in page',
    });
    await expectNoHorizontalOverflow(page);

    await appUsedChip.click();
    await expect(appRows).toHaveCount(5);
    await expect(draftRow).toHaveCount(0);
    await expect(appUsedChip).toHaveAttribute('aria-pressed', 'true');

    await appUnusedChip.click();
    await expect(appRows).toHaveCount(1);
    await expect(draftRow).toContainText('draft_rubric_v1.csv');

    await appAllChip.click();
    await expect(appRows).toHaveCount(6);
  });

  test('[D39] 29b-library-empty.html — empty library shows the reference empty state and CTA', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const designPage = await openReference(page, '29b-library-empty.html');
    const workspace = await seedDesignWorkspace({ withContent: false, withNotes: false });

    await openDesignApp(page, workspace.account, '/library');

    const appEmpty = page.getByTestId('library-empty-state');
    const appIconBox = appEmpty.locator('div').first();
    const appIconImage = appIconBox.locator('img');
    const appTitle = appEmpty.getByRole('heading', {
      name: 'Файлов в библиотеке пока нет',
      exact: true,
    });
    const appDescription = appEmpty.getByText(
      'Загруженные материалы запусков автоматически появляются здесь, чтобы их можно было переиспользовать в других запусках.',
      { exact: true },
    );
    const appCta = appEmpty.getByRole('link', { name: 'Перейти к модулям', exact: true });

    const designEmpty = designPage.locator('.empty-state-box');
    const designIconBox = designEmpty.locator('.empty-state-icon');
    const designIconImage = designIconBox.locator('img');
    const designTitle = designEmpty.locator('.empty-state-title');
    const designDescription = designEmpty.locator('.empty-state-desc');
    const designCta = designEmpty.locator('.btn-primary');

    await expect(appEmpty).toBeVisible();
    await expect(appTitle).toBeVisible();
    await expect(appDescription).toBeVisible();
    await expect(appCta).toBeVisible();
    await expect(appCta).toHaveAttribute('href', '/modules');
    await expect(appIconImage).toBeVisible();
    await expect(page.getByRole('button', { name: 'Все', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Используются', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Не используются', exact: true })).toBeVisible();
    await expect(page.getByRole('searchbox', { name: 'Поиск файлов' })).toBeVisible();
    await expect(page.getByRole('table')).toHaveCount(0);

    await expectStyleParity(appEmpty, designEmpty, {
      props: EMPTY_BOX_STYLE_PROPS,
      label: 'empty library state box',
    });
    await expectStyleParity(appIconBox, designIconBox, {
      props: [
        'display',
        'alignItems',
        'justifyContent',
        'width',
        'height',
        'backgroundColor',
        'borderTopLeftRadius',
        'marginBottom',
      ],
      label: 'empty library icon badge',
    });
    await expectStyleParity(appTitle, designTitle, {
      props: [...STYLE_GROUPS.typography, 'marginTop', 'marginBottom'],
      label: 'empty library title',
    });
    await expectStyleParity(appDescription, designDescription, {
      props: [...STYLE_GROUPS.typography, 'marginTop', 'marginBottom', 'maxWidth'],
      label: 'empty library description',
    });
    await expectStyleParity(appCta, designCta, {
      props: [...STYLE_GROUPS.control, 'display', 'alignItems', 'justifyContent', 'gap'],
      label: 'empty library CTA button',
    });

    await expectBoxParity(appEmpty, designEmpty, {
      width: true,
      height: true,
      tolerancePx: 2,
      label: 'empty library state bounds',
    });
    await expectBoxParity(appIconBox, designIconBox, {
      width: true,
      height: true,
      tolerancePx: 2,
      label: 'empty library icon badge bounds',
    });
    await expectBoxParity(appIconImage, designIconImage, {
      tolerancePx: 1,
      label: 'empty library icon glyph bounds',
    });
    await expectAbove(appIconBox, appTitle, {
      gap: await verticalGap(designIconBox, designTitle),
      tolerancePx: 2,
      label: 'empty library icon above title',
    });
    await expectAbove(appTitle, appDescription, {
      gap: await verticalGap(designTitle, designDescription),
      tolerancePx: 2,
      label: 'empty library title above description',
    });
    await expectAbove(appDescription, appCta, {
      gap: await verticalGap(designDescription, designCta),
      tolerancePx: 2,
      label: 'empty library description above CTA',
    });
    await expectVisualOrderParity(appIconBox, appTitle, designIconBox, designTitle, {
      axis: 'vertical',
      label: 'empty library icon above title visually',
    });
    await expectContained(appTitle, appEmpty, {
      label: 'empty library title contained',
    });
    await expectContained(appCta, appEmpty, {
      label: 'empty library CTA contained',
    });
    await expectNoHorizontalOverflow(page);
  });

  test('[D40] 30-library-no-results.html — no-results search state mirrors the reference', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const designPage = await openReference(page, '30-library-no-results.html');
    const workspace = await seedDesignWorkspace({ withContent: true, withNotes: false });

    await openDesignApp(page, workspace.account, '/library');

    const appPage = page.getByTestId('library-page');
    const appSearch = appPage.getByRole('searchbox', { name: 'Поиск файлов' });
    const appSearchWrap = appSearch.locator('xpath=..');
    const appEmpty = page.getByTestId('library-empty-state');
    const appIconBox = appEmpty.locator('div').first();
    const appIconImage = appIconBox.locator('img');
    const appTitle = appEmpty.getByRole('heading', { name: 'Ничего не найдено', exact: true });
    const appDescription = appEmpty.getByText(/По запросу «architecture\.pdf» файлы не найдены/);
    const appReset = appEmpty.getByRole('button', { name: 'Сбросить поиск', exact: true });

    const designSearchWrap = designPage.locator('.search-input-wrap.is-filled');
    const designEmpty = designPage.locator('.empty-state-box');
    const designIconBox = designEmpty.locator('.empty-state-icon');
    const designIconImage = designIconBox.locator('img');
    const designTitle = designEmpty.locator('.empty-state-title');
    const designDescription = designEmpty.locator('.empty-state-desc');
    const designReset = designEmpty.locator('.btn-secondary');

    await appSearch.fill('architecture.pdf');
    await expect(appSearch).toHaveValue('architecture.pdf');
    await expect(appSearchWrap.getByRole('button', { name: 'Очистить', exact: true })).toBeVisible();
    await expect(appEmpty).toBeVisible();
    await expect(appTitle).toBeVisible();
    await expect(appDescription).toBeVisible();
    await expect(
      appEmpty.getByText('Попробуйте изменить запрос или сбросить поиск.'),
    ).toBeVisible();
    await expect(appReset).toBeVisible();
    await expect(appPage.getByRole('table')).toHaveCount(0);
    await expect(appIconImage).toBeVisible();
    await expect(designIconImage).toBeVisible();

    await expectStyleParity(appSearchWrap, designSearchWrap, {
      props: SEARCH_WRAP_STYLE_PROPS,
      label: 'no-results search input wrap',
    });
    await expectStyleParity(appEmpty, designEmpty, {
      props: EMPTY_BOX_STYLE_PROPS,
      label: 'no-results empty state box',
    });
    await expectStyleParity(appIconBox, designIconBox, {
      props: [
        'display',
        'alignItems',
        'justifyContent',
        'width',
        'height',
        'backgroundColor',
        'borderTopLeftRadius',
        'marginBottom',
      ],
      label: 'no-results icon badge',
    });
    await expectStyleParity(appTitle, designTitle, {
      props: [...STYLE_GROUPS.typography, 'marginTop', 'marginBottom'],
      label: 'no-results heading',
    });
    await expectStyleParity(appDescription, designDescription, {
      props: [...STYLE_GROUPS.typography, 'marginTop', 'marginBottom', 'maxWidth'],
      label: 'no-results description',
    });
    await expectStyleParity(appReset, designReset, {
      props: [...STYLE_GROUPS.control, 'display', 'alignItems', 'justifyContent', 'gap'],
      label: 'no-results reset search button',
    });

    await expectBoxParity(appEmpty, designEmpty, {
      width: true,
      height: true,
      tolerancePx: 2,
      label: 'no-results empty state bounds',
    });
    await expectAbove(appIconBox, appTitle, {
      gap: await verticalGap(designIconBox, designTitle),
      tolerancePx: 2,
      label: 'no-results icon above title',
    });
    await expectAbove(appTitle, appDescription, {
      gap: await verticalGap(designTitle, designDescription),
      tolerancePx: 2,
      label: 'no-results title above description',
    });
    await expectAbove(appDescription, appReset, {
      gap: await verticalGap(designDescription, designReset),
      tolerancePx: 2,
      label: 'no-results description above reset action',
    });
    await expectVisualOrderParity(appIconBox, appTitle, designIconBox, designTitle, {
      axis: 'vertical',
      label: 'no-results icon above title visually',
    });
    await expectContained(appTitle, appEmpty, {
      label: 'no-results heading contained',
    });
    await expectContained(appReset, appEmpty, {
      label: 'no-results reset action contained',
    });
    await expectNoHorizontalOverflow(page);

    await appReset.click();
    await expect(appSearch).toHaveValue('');
    await expect(appPage.getByRole('table')).toBeVisible();
    await expect(appPage.locator('[data-testid^="library-row-"]')).toHaveCount(4);
    await expect(appSearch).toBeFocused();
  });

  test('[D41] 31-library-delete-confirmation.html — referenced file delete confirmation matches the reference dialog', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const designPage = await openReference(page, '31-library-delete-confirmation.html');
    const { workspace } = await seedLibraryScenario({ thirdLaunch: true });

    await openDesignApp(page, workspace.account, '/library');

    const fileName = 'lecture_01_spec.txt';
    const row = page
      .locator('[data-testid^="library-row-"]')
      .filter({ hasText: fileName });

    await expect(row).toContainText(fileName);
    await expect(row).toContainText('3 запуска');
    await row.getByRole('button', { name: `Удалить ${fileName}`, exact: true }).click();

    const appDialog = page.getByRole('dialog', { name: 'Удалить файл?', exact: true });
    const appTitle = appDialog.getByRole('heading', { name: 'Удалить файл?', exact: true });
    const appDescription = appDialog
      .locator('p')
      .filter({ hasText: 'будет удалён из библиотеки' })
      .first();
    const appStrong = appDescription.locator('strong');
    const appFirstLine = appDialog.getByText(
      `${workspace.module.title} • Запуск 1`,
      { exact: true },
    );
    const appAffected = appFirstLine.locator('xpath=..');
    const appSecondLine = appAffected.getByText(
      `${workspace.module.title} • Запуск 2`,
      { exact: true },
    );
    const appThirdLine = appAffected.getByText(
      `${workspace.module.title} • Запуск 3`,
      { exact: true },
    );
    const appClose = appDialog.getByRole('link', { name: 'Закрыть', exact: true });
    const appCancel = appDialog.getByRole('button', { name: 'Отмена', exact: true });
    const appConfirm = appDialog.getByRole('button', { name: 'Удалить файл', exact: true });

    const designDialog = designPage.locator('.modal-dialog');
    const designTitle = designDialog.locator('.modal-title');
    const designDescription = designDialog.locator('.modal-desc');
    const designAffected = designDialog.locator('.affected-launches-box');
    const designLines = designAffected.locator('div');
    const designClose = designDialog.locator('.modal-close');
    const designCancel = designDialog.locator('.modal-footer .btn-ghost');
    const designConfirm = designDialog.locator('.modal-footer .btn-danger-outline');

    await expect(appDialog).toBeVisible();
    await expect(appDialog).toHaveAccessibleName('Удалить файл?');
    await expect(appTitle).toBeVisible();
    await expect(appClose).toBeVisible();
    await expect(appDescription).toContainText(
      `Файл ${fileName} будет удалён из библиотеки и из материалов следующих запусков:`,
    );
    await expect(appStrong).toHaveText(fileName);
    await expect(appFirstLine).toBeVisible();
    await expect(appSecondLine).toBeVisible();
    await expect(appThirdLine).toBeVisible();
    await expect(appAffected.locator('div')).toHaveCount(3);
    await expect(appCancel).toBeVisible();
    await expect(appConfirm).toBeVisible();
    await expect(appConfirm.locator('img, svg').first()).toBeVisible();
    await expectIconBeforeLabel(appConfirm, designConfirm, 'Удалить файл', 'library delete confirm icon before label');

    await expectStyleParity(appDialog, designDialog, {
      props: DIALOG_STYLE_PROPS,
      label: 'library delete dialog',
    });
    await expectStyleParity(appTitle, designTitle, {
      props: STYLE_GROUPS.typography,
      label: 'library delete dialog title',
    });
    await expectStyleParity(appDescription, designDescription, {
      props: [...STYLE_GROUPS.typography, 'marginTop', 'marginBottom'],
      label: 'library delete dialog description',
    });
    await expectStyleParity(appAffected, designAffected, {
      props: [
        ...STYLE_GROUPS.surface,
        ...STYLE_GROUPS.spacing,
        ...STYLE_GROUPS.layout,
        ...STYLE_GROUPS.typography,
      ],
      label: 'library delete affected launches box',
    });
    await expectStyleParity(appConfirm, designConfirm, {
      props: STYLE_GROUPS.control,
      label: 'library delete confirm button',
    });
    await expectStyleParity(appClose, designClose, {
      props: [...STYLE_GROUPS.control, 'width', 'height'],
      label: 'library delete close control',
    });

    await expectBoxParity(appDialog, designDialog, {
      width: true,
      height: false,
      label: 'library delete dialog width',
    });
    await expectAbove(appTitle, appDescription, {
      gap: await verticalGap(designTitle, designDescription),
      label: 'library delete title above description',
    });
    await expectAbove(appDescription, appAffected, {
      gap: await verticalGap(designDescription, designAffected),
      label: 'library delete description above affected box',
    });
    await expectAbove(appAffected, appCancel, {
      gap: await verticalGap(designAffected, designCancel),
      label: 'library delete affected box above actions',
    });
    await expectAbove(appFirstLine, appSecondLine, {
      gap: await verticalGap(designLines.nth(0), designLines.nth(1)),
      label: 'library delete affected launches spacing',
    });
    await expectAbove(appSecondLine, appThirdLine, {
      gap: await verticalGap(designLines.nth(1), designLines.nth(2)),
      label: 'library delete affected launches order',
    });
    await expectSameRow([appCancel, appConfirm], {
      label: 'library delete footer row',
    });
    await expectLeftOf(appCancel, appConfirm, {
      gap: await horizontalGap(designCancel, designConfirm),
      label: 'library delete footer gap',
    });
    await expectContained(appAffected, appDialog, {
      label: 'library delete affected box containment',
    });
    await expectContained(appCancel, appDialog, {
      label: 'library delete cancel containment',
    });
    await expectCenteredHorizontally(page, appDialog, {
      label: 'library delete dialog centered',
    });
    await expectWithinViewport(page, appDialog, {
      label: 'library delete dialog viewport fit',
    });
    await expectNoHorizontalOverflow(page);

    await appCancel.click();
    await expect(appDialog).toBeHidden();
  });

  test('[D42] 16b-materials-upload-library.html — attach-from-library modal matches the reference form', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const designPage = await openReference(page, '16b-materials-upload-library.html');
    const workspace = await seedDesignWorkspace({
      withContent: true,
      withNotes: false,
      sourceTitle: 'Запуск 2',
      launchTitle: 'Запуск 3',
    });

    await openDesignApp(
      page,
      workspace.account,
      `/modules/${String(workspace.module.id)}/launches/${String(workspace.launch.id)}/materials`,
    );

    await page.getByTestId('upload-material').click();
    const appDialog = page.getByRole('dialog', { name: 'Загрузить материал', exact: true });
    await expect(appDialog).toBeVisible();

    const appComputerTab = appDialog.getByRole('tab', { name: 'С компьютера', exact: true });
    const appLibraryTab = appDialog.getByRole('tab', { name: 'Из библиотеки', exact: true });

    await expect(appComputerTab).toHaveAttribute('aria-selected', 'true');
    await expect(appLibraryTab).toHaveAttribute('aria-selected', 'false');
    await appLibraryTab.click();
    await expect(appLibraryTab).toHaveAttribute('aria-selected', 'true');
    await expect(appComputerTab).toHaveAttribute('aria-selected', 'false');

    const appTabs = appDialog.getByRole('tablist', { name: 'Способ загрузки' });
    const appFileLabel = appDialog.getByText('Выберите файл из библиотеки', { exact: true });
    const appPickList = appDialog.getByRole('group', { name: 'Выберите файл из библиотеки' });
    const appSelectedItem = appDialog.getByRole('button', { name: /lab_02_api_task\.txt/ });
    const appTitleInput = appDialog.getByLabel('Название материала', { exact: true });
    const appTitleControl = appTitleInput.locator('xpath=..');
    const appSectionSelect = appDialog.getByLabel('Раздел', { exact: true });
    const appSectionControl = appSectionSelect.locator('xpath=..');
    const appCancel = appDialog.getByRole('button', { name: 'Отмена', exact: true });
    const appSubmit = appDialog.getByRole('button', { name: 'Добавить', exact: true });

    await expect(appFileLabel).toBeVisible();
    await expect(appPickList).toBeVisible();
    await expect(appDialog.getByRole('button', { name: /syllabus_ai_2026\.txt/ })).toBeVisible();
    await expect(appDialog.getByRole('button', { name: /security_checklist\.txt/ })).toBeVisible();
    await expect(appTitleInput).toBeVisible();
    await expect(appSectionSelect).toBeVisible();
    await expect(appDialog.getByLabel('Вид материала', { exact: true })).toHaveCount(0);
    await expect(appDialog.getByLabel('Описание', { exact: true })).toHaveCount(0);
    await expect(appCancel).toBeVisible();
    await expect(appSubmit).toBeVisible();

    await appSelectedItem.click();
    await expect(appSelectedItem).toHaveAttribute('aria-pressed', 'true');
    await expect(appTitleInput).toHaveValue('Практическое задание №2: REST API');
    await expect(appSectionSelect).toHaveValue(String(workspace.sections[1]?.id ?? ''));
    await expect(
      appSectionSelect.locator('option').filter({ hasText: workspace.sections[0]?.title ?? '' }),
    ).toHaveCount(1);
    await expect(
      appSectionSelect.locator('option').filter({ hasText: workspace.sections[1]?.title ?? '' }),
    ).toHaveCount(1);
    await expect(appSectionSelect.locator('option').first()).toHaveText('Без раздела');

    const appSelectedLeft = appSelectedItem.locator('div').first();
    const appSelectedCheck = appSelectedItem.locator('img').last();
    const appFileName = appSelectedItem.locator('span').first();
    const appFileSize = appSelectedItem.locator('span').last();

    const designDialog = designPage.locator('.modal-dialog.is-wide');
    const designTabs = designDialog.locator('.segmented-tabs');
    const designComputerTab = designDialog
      .locator('.segmented-tab')
      .filter({ hasText: 'С компьютера' });
    const designLibraryTab = designDialog.locator('.segmented-tab.is-active');
    const designFileLabel = designDialog
      .locator('.field-label')
      .filter({ hasText: 'Выберите файл из библиотеки' });
    const designPickList = designDialog.locator('.library-pick-list');
    const designSelectedItem = designDialog.locator('.library-pick-item.is-selected');
    const designSelectedLeft = designSelectedItem.locator('.uploaded-file-left');
    const designSelectedCheck = designSelectedItem.locator('img').last();
    const designFileName = designSelectedItem.locator('.uploaded-file-name');
    const designFileSize = designSelectedItem.locator('.uploaded-file-size');
    const designTitleInput = designPage.locator('#mat-lib-title');
    const designTitleControl = designTitleInput.locator('xpath=..');
    const designSectionSelect = designPage.locator('#mat-lib-sec');
    const designSectionControl = designSectionSelect.locator('xpath=..');
    const designCancel = designDialog.locator('.modal-footer .btn-ghost');
    const designSubmit = designDialog.locator('.modal-footer .btn-primary');

    await expectStyleParity(appDialog, designDialog, {
      props: DIALOG_STYLE_PROPS,
      label: 'library upload dialog',
    });
    await expectStyleParity(appTabs, designTabs, {
      props: [...STYLE_GROUPS.surface, ...STYLE_GROUPS.spacing, ...STYLE_GROUPS.layout],
      label: 'library upload segmented tabs container',
    });
    await expectStyleParity(appLibraryTab, designLibraryTab, {
      props: [...STYLE_GROUPS.control, 'display', 'alignItems', 'gap', 'boxShadow'],
      label: 'library upload active library tab',
    });
    await expectStyleParity(appComputerTab, designComputerTab, {
      props: [...STYLE_GROUPS.control, 'display', 'alignItems', 'gap'],
      label: 'library upload inactive computer tab',
    });
    await expectStyleParity(appFileLabel, designFileLabel, {
      props: STYLE_GROUPS.typography,
      label: 'library upload file label',
    });
    await expectStyleParity(appPickList, designPickList, {
      props: [...STYLE_GROUPS.layout, 'maxHeight'],
      label: 'library upload pick list',
    });
    await expectStyleParity(appSelectedItem, designSelectedItem, {
      props: PICK_ITEM_STYLE_PROPS,
      label: 'library upload selected file row',
    });
    await expectStyleParity(appFileName, designFileName, {
      props: STYLE_GROUPS.typography,
      label: 'library upload file name',
    });
    await expectStyleParity(appFileSize, designFileSize, {
      props: STYLE_GROUPS.typography,
      label: 'library upload file size',
    });
    await expectStyleParity(appTitleControl, designTitleControl, {
      props: STYLE_GROUPS.control,
      label: 'library upload title control',
    });
    await expectStyleParity(appSectionControl, designSectionControl, {
      props: STYLE_GROUPS.control,
      label: 'library upload section control',
    });
    await expectStyleParity(appCancel, designCancel, {
      props: STYLE_GROUPS.control,
      label: 'library upload cancel button',
    });
    await expectStyleParity(appSubmit, designSubmit, {
      props: STYLE_GROUPS.control,
      label: 'library upload submit button',
    });

    await expectBoxParity(appDialog, designDialog, {
      width: true,
      height: false,
      label: 'library upload dialog width',
    });
    await expectBoxParity(appSelectedItem, designSelectedItem, {
      width: true,
      height: true,
      tolerancePx: 2,
      label: 'library upload selected row bounds',
    });
    await expectAbove(appTabs, appFileLabel, {
      gap: await verticalGap(designTabs, designFileLabel),
      label: 'library upload tabs above file list label',
    });
    await expectAbove(appTitleControl, appSectionControl, {
      gap: await verticalGap(designTitleControl, designSectionControl),
      label: 'library upload title above section field',
    });
    await expectSameRow([appCancel, appSubmit], {
      label: 'library upload footer row',
    });
    await expectLeftOf(appCancel, appSubmit, {
      gap: await horizontalGap(designCancel, designSubmit),
      label: 'library upload footer gap',
    });
    await expectVisualOrderParity(appComputerTab, appLibraryTab, designComputerTab, designLibraryTab, {
      axis: 'horizontal',
      label: 'library upload computer tab before library tab',
    });
    await expectVisualOrderParity(appSelectedLeft, appSelectedCheck, designSelectedLeft, designSelectedCheck, {
      axis: 'horizontal',
      label: 'library upload selected row info before check icon',
    });
    await expectIconBeforeLabel(
      appComputerTab,
      designComputerTab,
      'С компьютера',
      'library upload computer tab icon before label',
    );
    await expectIconBeforeLabel(
      appLibraryTab,
      designLibraryTab,
      'Из библиотеки',
      'library upload library tab icon before label',
    );
    await expectContained(appPickList, appDialog, {
      label: 'library upload pick list containment',
    });
    await expectContained(appSectionControl, appDialog, {
      label: 'library upload section control containment',
    });
    await expectCenteredHorizontally(page, appDialog, {
      label: 'library upload dialog centered',
    });
    await expectWithinViewport(page, appDialog, {
      label: 'library upload dialog viewport fit',
    });
    await expectNoHorizontalOverflow(page);

    await appCancel.click();
    await expect(appDialog).toBeHidden();
  });
});
