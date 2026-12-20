import {
  expect,
  test,
  type BrowserContext,
  type Locator,
  type Page,
} from '@playwright/test';

import { authenticatePage } from '../specs/support';
import {
  DESIGN_VIEWPORT,
  STYLE_GROUPS,
  boxOf,
  expectAbove,
  expectBoxParity,
  expectCenteredHorizontally,
  expectContained,
  expectEqualWidths,
  expectGridParity,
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
 * Design-reference acceptance: 20-notes-loading.html, 21-notes-empty.html, 22-notes-create.html, 23-notes.html, 24-notes-filters.html, 24b-notes-no-results.html, 25-notes-edit.html
 * Checks structure, computed styles and geometry against frontend/design-reference/part2.
 */

const CONTROL_SURFACE_PROPS = Array.from(
  new Set([...STYLE_GROUPS.control, ...STYLE_GROUPS.surface]),
);
const SURFACE_SPACING_LAYOUT_PROPS = Array.from(
  new Set([...STYLE_GROUPS.surface, ...STYLE_GROUPS.spacing, ...STYLE_GROUPS.layout]),
);
const TEXTAREA_PROPS = Array.from(
  new Set([...CONTROL_SURFACE_PROPS, 'resize', 'minHeight']),
);

let designServer!: DesignReferenceServer;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function notesRoute(workspace: DesignWorkspace): string {
  return `/modules/${String(workspace.module.id)}/launches/${String(workspace.launch.id)}/notes`;
}

async function openDesign(
  context: BrowserContext,
  fileName: string,
): Promise<Page> {
  const designPage = await context.newPage();

  await designPage.setViewportSize(DESIGN_VIEWPORT);
  await openDesignFile(designPage, designServer, fileName);

  return designPage;
}

function controlByName(scope: Page | Locator, name: string | RegExp): Locator {
  const options = { name, exact: typeof name === 'string' };

  return scope
    .getByRole('button', options)
    .or(scope.getByRole('link', options))
    .first();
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

function fieldByLabel(scope: Page | Locator, labelText: string) {
  const label = scope
    .locator('label')
    .filter({ hasText: new RegExp(`^${escapeRegExp(labelText)}$`) })
    .first();

  return {
    label,
    field: label.locator('xpath=..'),
    control: label.locator('xpath=following-sibling::*[1]'),
    input: scope.getByLabel(labelText, { exact: true }).first(),
  };
}

function noteRows(page: Page): Locator {
  return page.locator('[data-testid^="note-row-"]');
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

async function horizontalGap(left: Locator, right: Locator): Promise<number> {
  const [leftBox, rightBox] = await Promise.all([boxOf(left), boxOf(right)]);

  return rightBox.x - (leftBox.x + leftBox.width);
}

async function verticalGap(top: Locator, bottom: Locator): Promise<number> {
  const [topBox, bottomBox] = await Promise.all([boxOf(top), boxOf(bottom)]);

  return bottomBox.y - (topBox.y + topBox.height);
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

function noteDetailPanel(page: Page): Locator {
  return page
    .getByText('Что произошло', { exact: true })
    .locator(
      'xpath=ancestor::*[.//*[self::button or self::a][normalize-space(.)="Редактировать"]][1]',
    );
}

function notesFilterPopover(apply: Locator): Locator {
  return apply.locator(
    'xpath=ancestor::*[.//*[normalize-space(.)="Статус"] and .//*[normalize-space(.)="Приоритет"]][1]',
  );
}

function requireNote(workspace: DesignWorkspace, index: number) {
  const note = workspace.notes[index];

  if (!note) {
    throw new Error(`Seeded workspace is missing note at index ${String(index)}.`);
  }

  return note;
}

async function compareNoteDialog(
  appDialog: Locator,
  designPage: Page,
  dialogTitle: string,
): Promise<void> {
  const designDialog = designPage.locator('.modal-dialog');
  const designBackdrop = designPage.locator('.modal-backdrop');
  const designTitle = designPage.locator('.modal-title');
  const designClose = designPage.locator('.modal-close');
  const designFooter = designPage.locator('.modal-footer');
  const designReset = designFooter.locator('.btn-ghost');
  const designSubmit = designFooter.locator('.btn-primary');

  await expect(appDialog).toBeVisible();
  await expect(
    appDialog.getByRole('heading', { name: dialogTitle, exact: true }),
  ).toBeVisible();

  const appTitle = appDialog.getByRole('heading', { name: dialogTitle, exact: true });
  const appBackdrop = appDialog.locator('xpath=..');
  const appCancel = controlByName(appDialog, 'Отмена');
  const appSubmit = controlByName(appDialog, 'Сохранить');
  const appClose = controlByName(appDialog, 'Закрыть');
  const appFooter = appCancel.locator('xpath=..');

  await expectStyleParity(appTitle, designTitle, {
    props: STYLE_GROUPS.typography,
    label: `${dialogTitle} heading styles`,
  });
  await expectStyleParity(appDialog, designDialog, {
    props: SURFACE_SPACING_LAYOUT_PROPS,
    label: `${dialogTitle} dialog styles`,
  });
  await expectStyleParity(appBackdrop, designBackdrop, {
    props: [
      ...STYLE_GROUPS.surface,
      ...STYLE_GROUPS.spacing,
      'display',
      'alignItems',
      'justifyContent',
      'position',
    ],
    label: `${dialogTitle} backdrop styles`,
  });
  await expectBoxParity(appDialog, designDialog, {
    width: true,
    height: false,
    tolerancePx: 2,
    label: `${dialogTitle} dialog width`,
  });
  await expectCenteredHorizontally(
    appDialog.page(),
    appDialog,
    { label: `${dialogTitle} dialog centered` },
  );
  await expectWithinViewport(
    appDialog.page(),
    appDialog,
    { label: `${dialogTitle} dialog within viewport` },
  );
  await expectContained(appTitle, appDialog, {
    label: `${dialogTitle} heading contained`,
  });

  const labels = [
    'Заголовок',
    'Приоритет',
    'Статус',
    'Материал',
    'Что произошло',
    'Проблема',
    'Предлагаемое решение',
  ];

  for (const labelText of labels) {
    await expect(
      appDialog
        .locator('label')
        .filter({ hasText: new RegExp(`^${escapeRegExp(labelText)}$`) })
        .first(),
    ).toBeVisible();
  }

  const appTitleField = fieldByLabel(appDialog, 'Заголовок');
  const designTitleField = fieldByLabel(designPage, 'Заголовок');
  const appPriorityField = fieldByLabel(appDialog, 'Приоритет');
  const designPriorityField = fieldByLabel(designPage, 'Приоритет');
  const appStatusField = fieldByLabel(appDialog, 'Статус');
  const designStatusField = fieldByLabel(designPage, 'Статус');
  const appMaterialField = fieldByLabel(appDialog, 'Материал');
  const designMaterialField = fieldByLabel(designPage, 'Материал');
  const appWhatField = fieldByLabel(appDialog, 'Что произошло');
  const designWhatField = fieldByLabel(designPage, 'Что произошло');
  const appProblemField = fieldByLabel(appDialog, 'Проблема');
  const designProblemField = fieldByLabel(designPage, 'Проблема');
  const appSolutionField = fieldByLabel(appDialog, 'Предлагаемое решение');
  const designSolutionField = fieldByLabel(designPage, 'Предлагаемое решение');

  await expectStyleParity(appTitleField.label, designTitleField.label, {
    props: [...STYLE_GROUPS.typography, ...STYLE_GROUPS.spacing],
    label: `${dialogTitle} field label styles`,
  });
  await expectStyleParity(appTitleField.control, designTitleField.control, {
    props: CONTROL_SURFACE_PROPS,
    label: `${dialogTitle} title input styles`,
  });
  await expectStyleParity(appPriorityField.control, designPriorityField.control, {
    props: CONTROL_SURFACE_PROPS,
    label: `${dialogTitle} priority select styles`,
  });
  await expectStyleParity(appStatusField.control, designStatusField.control, {
    props: CONTROL_SURFACE_PROPS,
    label: `${dialogTitle} status select styles`,
  });
  await expectStyleParity(appMaterialField.control, designMaterialField.control, {
    props: CONTROL_SURFACE_PROPS,
    label: `${dialogTitle} material select styles`,
  });
  await expectStyleParity(appWhatField.control, designWhatField.control, {
    props: TEXTAREA_PROPS,
    overrides: { resize: 'none' },
    label: `${dialogTitle} what-happened textarea styles`,
  });
  await expectStyleParity(appProblemField.control, designProblemField.control, {
    props: TEXTAREA_PROPS,
    overrides: { resize: 'none' },
    label: `${dialogTitle} problem textarea styles`,
  });
  await expectStyleParity(appSolutionField.control, designSolutionField.control, {
    props: TEXTAREA_PROPS,
    overrides: { resize: 'none' },
    label: `${dialogTitle} solution textarea styles`,
  });

  await expectSameRow([appPriorityField.field, appStatusField.field], {
    label: `${dialogTitle} priority/status row`,
  });
  await expectEqualWidths([appPriorityField.field, appStatusField.field], {
    label: `${dialogTitle} priority/status equal widths`,
  });
  await expectLeftOf(appPriorityField.field, appStatusField.field, {
    gap: await horizontalGap(designPriorityField.field, designStatusField.field),
    label: `${dialogTitle} priority left of status`,
  });
  await expectSameRow([appProblemField.field, appSolutionField.field], {
    label: `${dialogTitle} problem/solution row`,
  });
  await expectEqualWidths([appProblemField.field, appSolutionField.field], {
    label: `${dialogTitle} problem/solution equal widths`,
  });
  await expectLeftOf(appProblemField.field, appSolutionField.field, {
    gap: await horizontalGap(designProblemField.field, designSolutionField.field),
    label: `${dialogTitle} problem left of solution`,
  });
  await expectContained(appTitleField.control, appDialog, {
    label: `${dialogTitle} title field contained`,
  });

  await expect(appCancel).toBeVisible();
  await expect(appSubmit).toBeVisible();
  await expect(appClose).toBeVisible();
  await expectStyleParity(appCancel, designReset, {
    props: CONTROL_SURFACE_PROPS,
    label: `${dialogTitle} cancel button styles`,
  });
  await expectStyleParity(appSubmit, designSubmit, {
    props: CONTROL_SURFACE_PROPS,
    label: `${dialogTitle} submit button styles`,
  });
  await expectStyleParity(appClose, designClose, {
    props: [...CONTROL_SURFACE_PROPS, 'width', 'height'],
    label: `${dialogTitle} close button styles`,
  });
  await expectStyleParity(appFooter, designFooter, {
    props: [...STYLE_GROUPS.layout, ...STYLE_GROUPS.spacing],
    label: `${dialogTitle} footer layout`,
  });
  await expectLeftOf(appCancel, appSubmit, {
    gap: await horizontalGap(designReset, designSubmit),
    label: `${dialogTitle} cancel left of submit`,
  });
  await expectContained(appFooter, appDialog, {
    label: `${dialogTitle} footer contained`,
  });
}

test.describe('design contract — notes', () => {
  test.beforeAll(async () => {
    designServer = await startDesignReferenceServer();
  });

  test.afterAll(async () => {
    await designServer.close();
  });

  test.beforeEach(async ({ page }) => {
    await page.setViewportSize(DESIGN_VIEWPORT);
  });

  test('[D27] 20-notes-loading.html — notes loading skeleton matches design', async ({
    page,
    context,
  }) => {
    test.setTimeout(120_000);
    const workspace = await seedDesignWorkspace();
    const designPage = await openDesign(context, '20-notes-loading.html');
    const notesGate = deferred<null>();
    const materialsGate = deferred<null>();
    const notesApiPath = `/launches/${String(workspace.launch.id)}/notes`;
    const materialsApiPath = `/launches/${String(workspace.launch.id)}/materials`;

    await page.route((url) => url.pathname === notesApiPath, async (route) => {
      await notesGate.promise;
      await route.continue();
    });
    await page.route((url) => url.pathname === materialsApiPath, async (route) => {
      await materialsGate.promise;
      await route.continue();
    });

    const release = () => {
      notesGate.resolve(null);
      materialsGate.resolve(null);
    };

    try {
      await authenticatePage(page, workspace.account);
      await page.goto(notesRoute(workspace));

      const appPage = page.getByTestId('launch-notes-page');
      await expect(appPage).toBeVisible();
      const designSkeletons = designPage.locator('.skel');
      const appSkeletons = skeletonLeaves(page);
      const designSkeletonCount = await designSkeletons.count();

      expect(designSkeletonCount, 'reference skeleton element count').toBe(33);
      await expect(appSkeletons).toHaveCount(designSkeletonCount);

      for (const index of [0, 9, 10, 11, 12, 13, 14, 23, 24, 25, 27, 28, 32]) {
        await expectBoxParity(appSkeletons.nth(index), designSkeletons.nth(index), {
          label: `notes skeleton box ${String(index)}`,
        });
      }
      for (const index of [0, 9, 10, 11, 12, 23, 27, 32]) {
        await expectStyleParity(appSkeletons.nth(index), designSkeletons.nth(index), {
          props: [...STYLE_GROUPS.surface, 'display'],
          label: `notes skeleton style ${String(index)}`,
        });
      }
      await expectSameRow([appSkeletons.nth(9), appSkeletons.nth(10)], {
        label: 'notes skeleton toolbar row',
      });
      await expectLeftOf(appSkeletons.nth(9), appSkeletons.nth(10), {
        label: 'notes skeleton toolbar filter left of create',
      });
      await expectSameRow([appSkeletons.nth(11), appSkeletons.nth(12)], {
        label: 'notes skeleton card title row',
      });
      await expectLeftOf(appSkeletons.nth(11), appSkeletons.nth(12), {
        label: 'notes skeleton card title left of badge',
      });
      await expectSameRow([appSkeletons.nth(13), appSkeletons.nth(14)], {
        label: 'notes skeleton card bottom row',
      });
      await expectSameRow([appSkeletons.nth(24), appSkeletons.nth(25)], {
        label: 'notes skeleton panel action row',
      });
      await expectLeftOf(appSkeletons.nth(24), appSkeletons.nth(25), {
        gap: await horizontalGap(designSkeletons.nth(24), designSkeletons.nth(25)),
        label: 'notes skeleton panel action gap',
      });
      await expectAbove(appSkeletons.nth(10), appSkeletons.nth(11), {
        gap: await verticalGap(designSkeletons.nth(10), designSkeletons.nth(11)),
        label: 'notes skeleton toolbar above cards',
      });
      await expectAbove(appSkeletons.nth(11), appSkeletons.nth(13), {
        gap: await verticalGap(designSkeletons.nth(11), designSkeletons.nth(13)),
        label: 'notes skeleton card title above metadata',
      });
      await expectAbove(appSkeletons.nth(27), appSkeletons.nth(28), {
        gap: await verticalGap(designSkeletons.nth(27), designSkeletons.nth(28)),
        label: 'notes skeleton info label above value',
      });
      await expectAbove(appSkeletons.nth(28), appSkeletons.nth(29), {
        gap: await verticalGap(designSkeletons.nth(28), designSkeletons.nth(29)),
        label: 'notes skeleton info rows gap',
      });
      await expectContained(appSkeletons.last(), appPage, {
        label: 'notes skeleton last block contained in page',
      });
      await expectHorizontalViewportFit(page, appPage, {
        label: 'notes loading page horizontal fit',
      });
      await expectNoHorizontalOverflow(page);
    } finally {
      release();
    }

    await expect(controlByName(page, 'Новая заметка')).toBeVisible();
  });

  test('[D28] 21-notes-empty.html — empty notes state matches design', async ({
    page,
    context,
  }) => {
    test.setTimeout(120_000);
    const workspace = await seedDesignWorkspace({
      withContent: false,
      withNotes: false,
    });
    const designPage = await openDesign(context, '21-notes-empty.html');

    await openDesignApp(page, workspace.account, notesRoute(workspace));

    const appPage = page.getByTestId('launch-notes-page');
    const appFilter = controlByName(page, 'Фильтры');
    const appToolbar = appFilter.locator(
      'xpath=ancestor::*[.//*[self::button or self::a][normalize-space(.)="Новая заметка"]][1]',
    );
    const appCreate = controlByName(appToolbar, 'Новая заметка');

    await expect(appPage).toBeVisible();
    await expect(appFilter).toBeVisible();
    await expect(appCreate).toBeVisible();
    await expect(
      page.getByRole('heading', { name: 'Заметок пока нет', exact: true }),
    ).toBeVisible();

    const appTitle = page.getByRole('heading', {
      name: 'Заметок пока нет',
      exact: true,
    });
    const appBox = appTitle.locator('xpath=..');
    const appDescription = appBox.getByText(
      'Фиксируйте наблюдения по ходу запуска, сложности студентов и идеи для доработки материалов.',
      { exact: true },
    );
    const appCta = controlByName(appBox, 'Новая заметка');

    await expect(appDescription).toBeVisible();
    await expect(appCta).toBeVisible();

    const designToolbar = designPage.locator('.toolbar-row');
    const designBox = designPage.locator('.empty-state-box');
    const designIcon = designPage.locator('.empty-state-icon');
    const designTitle = designPage.locator('.empty-state-title');
    const designDesc = designPage.locator('.empty-state-desc');
    const designCta = designBox.locator('.btn-primary');
    const designToolbarFilter = designToolbar.locator('.btn-secondary').first();
    const designToolbarCreate = designToolbar.locator('.btn-primary').first();

    await expectIconBeforeLabel(
      appFilter,
      designToolbarFilter,
      'Фильтры',
      'notes empty toolbar filter icon before label',
    );
    await expectIconBeforeLabel(
      appCreate,
      designToolbarCreate,
      'Новая заметка',
      'notes empty toolbar create icon before label',
    );
    await expectIconBeforeLabel(
      appCta,
      designCta,
      'Новая заметка',
      'notes empty state create icon before label',
    );

    await expectStyleParity(appFilter, designToolbar.locator('.btn-secondary'), {
      props: CONTROL_SURFACE_PROPS,
      label: 'notes empty toolbar filter button styles',
    });
    await expectStyleParity(appCreate, designToolbar.locator('.btn-primary'), {
      props: CONTROL_SURFACE_PROPS,
      label: 'notes empty toolbar create button styles',
    });
    await expectLeftOf(appFilter, appCreate, {
      label: 'notes empty toolbar filter left of create',
    });
    await expectSameRow([appFilter, appCreate], {
      label: 'notes empty toolbar row alignment',
    });

    await expectStyleParity(appBox, designBox, {
      props: [...SURFACE_SPACING_LAYOUT_PROPS, 'minHeight', 'textAlign'],
      label: 'notes empty container styles',
    });
    await expectStyleParity(appTitle, designTitle, {
      props: [...STYLE_GROUPS.typography, ...STYLE_GROUPS.spacing],
      label: 'notes empty title styles',
    });
    await expectStyleParity(appDescription, designDesc, {
      props: [...STYLE_GROUPS.typography, ...STYLE_GROUPS.spacing, 'maxWidth'],
      label: 'notes empty description styles',
    });

    const appIcon = appBox
      .locator('[class*="icon" i], [data-testid*="icon" i]')
      .first();

    await expect(appIcon).toBeVisible();
    await expectStyleParity(appIcon, designIcon, {
      props: [
        ...STYLE_GROUPS.surface,
        ...STYLE_GROUPS.layout,
        'width',
        'height',
        'marginBottom',
      ],
      label: 'notes empty icon styles',
    });
    await expectStyleParity(appCta, designCta, {
      props: CONTROL_SURFACE_PROPS,
      label: 'notes empty CTA styles',
    });

    await expectBoxParity(appBox, designBox, {
      label: 'notes empty box parity',
    });
    await expectAbove(appIcon, appTitle, {
      gap: await verticalGap(designIcon, designTitle),
      label: 'notes empty icon above title',
    });
    await expectAbove(appTitle, appDescription, {
      gap: await verticalGap(designTitle, designDesc),
      label: 'notes empty title above description',
    });
    await expectAbove(appDescription, appCta, {
      gap: await verticalGap(designDesc, designCta),
      label: 'notes empty description above CTA',
    });
    await expectContained(appCta, appBox, {
      label: 'notes empty CTA contained in box',
    });
    await expectContained(appBox, appPage, {
      label: 'notes empty box contained in page',
    });
    await expectHorizontalViewportFit(page, appBox, {
      label: 'notes empty box horizontal fit',
    });
    await expectNoHorizontalOverflow(page);
  });

  test('[D29] 22-notes-create.html — create note dialog matches design', async ({
    page,
    context,
  }) => {
    test.setTimeout(120_000);
    const workspace = await seedDesignWorkspace();
    const designPage = await openDesign(context, '22-notes-create.html');

    await openDesignApp(page, workspace.account, notesRoute(workspace));
    await controlByName(page, 'Новая заметка').click();

    const appDialog = page.getByRole('dialog');

    await expect(appDialog).toBeVisible();

    const appTitleField = fieldByLabel(appDialog, 'Заголовок');
    const designTitleField = fieldByLabel(designPage, 'Заголовок');

    await expect(appTitleField.input).toHaveAttribute(
      'placeholder',
      'Введите заголовок...',
    );
    await expectStyleParity(
      appTitleField.input,
      designTitleField.input,
      {
        props: [
          'fontFamily',
          'fontSize',
          'fontWeight',
          'lineHeight',
          'color',
          'backgroundColor',
        ],
        label: 'notes create title input text styles',
      },
    );

    await compareNoteDialog(appDialog, designPage, 'Создать заметку');

    await controlByName(appDialog, 'Отмена').click();
    await expect(appDialog).toBeHidden();
  });

  test('[D30] 23-notes.html — notes split layout, cards, badges and detail match design', async ({
    page,
    context,
  }) => {
    test.setTimeout(120_000);
    const workspace = await seedDesignWorkspace();
    const designPage = await openDesign(context, '23-notes.html');
    const firstNote = requireNote(workspace, 0);
    const secondNote = requireNote(workspace, 1);
    const thirdNote = requireNote(workspace, 2);
    const firstMaterial = workspace.materials.find(
      (material) => material.id === firstNote.material_id,
    );

    if (!firstMaterial) {
      throw new Error('Seeded first note is missing its linked material.');
    }

    await openDesignApp(page, workspace.account, notesRoute(workspace));

    const appPage = page.getByTestId('launch-notes-page');
    const rows = noteRows(page);

    await expect(appPage).toBeVisible();
    await expect(rows).toHaveCount(3);
    await expect(rows.nth(0)).toContainText(firstNote.title);
    await expect(rows.nth(1)).toContainText(secondNote.title);
    await expect(rows.nth(2)).toContainText(thirdNote.title);

    await rows
      .nth(0)
      .getByText(firstNote.title, { exact: true })
      .click();

    const appList = rows.first().locator('xpath=..');
    const appSplit = appList.locator('xpath=..');
    const designSplit = designPage.locator('.notes-split');
    const designList = designPage.locator('.notes-split .notes-list');
    const designCards = designPage.locator('.note-list-card');

    await expectGridParity(appSplit, designSplit, {
      minTracks: 2,
      maxTracks: 2,
      gapTolerancePx: 0.5,
      ratioTolerance: 0.02,
      label: 'notes split grid',
    });
    await expectStyleParity(appList, designList, {
      props: STYLE_GROUPS.layout,
      label: 'notes list layout',
    });
    await expectAbove(rows.nth(0), rows.nth(1), {
      gap: await verticalGap(designCards.nth(0), designCards.nth(1)),
      label: 'notes cards vertical gap 1',
    });
    await expectAbove(rows.nth(1), rows.nth(2), {
      gap: await verticalGap(designCards.nth(1), designCards.nth(2)),
      label: 'notes cards vertical gap 2',
    });

    await expectStyleParity(rows.nth(0), designPage.locator('.note-list-card.is-selected'), {
      props: [...STYLE_GROUPS.surface, ...STYLE_GROUPS.spacing, ...STYLE_GROUPS.layout],
      label: 'selected note card styles',
    });
    await expectStyleParity(rows.nth(1), designPage.locator('.note-list-card').nth(1), {
      props: [...STYLE_GROUPS.surface, ...STYLE_GROUPS.spacing, ...STYLE_GROUPS.layout],
      label: 'unselected note card styles',
    });
    await expectStyleParity(
      rows.nth(0).getByText(firstNote.title, { exact: true }),
      designPage.locator('.note-list-title').first(),
      {
        props: [...STYLE_GROUPS.typography, ...STYLE_GROUPS.spacing],
        label: 'note card title styles',
      },
    );
    await expectStyleParity(
      rows.nth(0).getByText('Высокий', { exact: true }),
      designPage.locator('.badge-priority-high').first(),
      {
        props: [
          ...STYLE_GROUPS.typography,
          ...STYLE_GROUPS.surface,
          ...STYLE_GROUPS.spacing,
          'height',
        ],
        label: 'high priority badge styles',
      },
    );
    await expectStyleParity(
      rows.nth(0).getByText('В работе', { exact: true }),
      designPage.locator('.badge-status-progress').first(),
      {
        props: [
          ...STYLE_GROUPS.typography,
          ...STYLE_GROUPS.surface,
          ...STYLE_GROUPS.spacing,
          'height',
        ],
        label: 'in-progress status badge styles',
      },
    );
    await expectStyleParity(
      rows.nth(0).getByText(firstMaterial.title, { exact: true }),
      designPage.locator('.note-list-ref').first(),
      {
        props: [...STYLE_GROUPS.typography, 'whiteSpace', 'overflowX', 'textOverflow'],
        label: 'note card material reference styles',
      },
    );

    const appDetail = noteDetailPanel(page);
    const designDetail = designPage.locator('.notes-split .panel-card');
    const appDetailHeading = appDetail.getByRole('heading', {
      name: firstNote.title,
      exact: true,
    });
    const appDetailWhatLabel = appDetail.getByText('Что произошло', { exact: true });
    const designEdit = designPage.locator('.panel-actions .btn-secondary');
    const designDelete = designPage.locator('.panel-actions .icon-btn-bordered');

    await expect(appDetail).toBeVisible();
    await expect(appDetailHeading).toBeVisible();
    await expect(appDetailHeading).toHaveText(firstNote.title);
    await expect(appDetail.getByText(firstNote.content, { exact: true })).toBeVisible();
    if (firstNote.problem_or_practice) {
      await expect(
        appDetail.getByText(firstNote.problem_or_practice, { exact: true }),
      ).toBeVisible();
    }
    if (firstNote.proposed_solution) {
      await expect(
        appDetail.getByText(firstNote.proposed_solution, { exact: true }),
      ).toBeVisible();
    }
    await expect(appDetailWhatLabel).toBeVisible();
    await expect(appDetail.getByText('Проблема', { exact: true })).toBeVisible();
    await expect(
      appDetail.getByText('Предлагаемое решение', { exact: true }),
    ).toBeVisible();
    await expect(appDetail).toContainText(firstMaterial.title);
    await expect(appDetail).toContainText(firstMaterial.file.original_filename);

    await expectStyleParity(appDetail, designDetail, {
      props: SURFACE_SPACING_LAYOUT_PROPS,
      label: 'note detail panel styles',
    });
    await expectBoxParity(appDetail, designDetail, {
      width: true,
      height: false,
      label: 'note detail panel width',
    });
    await expectLeftOf(appList, appDetail, {
      gap: await horizontalGap(designList, designDetail),
      label: 'notes list left of detail panel',
    });
    await expectSameRow([appList, appDetail], {
      label: 'notes list and detail top alignment',
    });
    await expectStyleParity(
      appDetailHeading,
      designPage.locator('.notes-split .panel-title'),
      {
        props: [...STYLE_GROUPS.typography, ...STYLE_GROUPS.spacing],
        label: 'note detail title styles',
      },
    );
    await expectStyleParity(
      appDetailWhatLabel,
      designPage.locator('.info-field-label').filter({ hasText: /^Что произошло$/ }),
      {
        props: [...STYLE_GROUPS.typography, ...STYLE_GROUPS.spacing],
        label: 'note detail field label styles',
      },
    );

    const appEdit = controlByName(appDetail, 'Редактировать');
    const appDelete = controlByName(appDetail, 'Удалить заметку');

    await expect(appEdit).toBeVisible();
    await expect(appDelete).toBeVisible();
    await expectIconBeforeLabel(
      appEdit,
      designEdit,
      'Редактировать',
      'note detail edit icon before label',
    );
    const designDetailRef = designDetail.locator('.note-detail-ref').first();
    const designDetailRefIcon = designDetailRef.locator('img').first();
    const designDetailRefLabel = designDetailRef.locator('span').first();
    const appDetailRefLabel = appDetail
      .locator('span')
      .filter({ hasText: firstMaterial.title })
      .first();
    const appDetailRefIcon = appDetailRefLabel.locator(
      'xpath=preceding-sibling::*[self::img or self::svg][1]',
    );
    await expect(designDetailRefIcon).toBeVisible();
    await expect(designDetailRefLabel).toBeVisible();
    await expectVisualOrderParity(
      appDetailRefIcon,
      appDetailRefLabel,
      designDetailRefIcon,
      designDetailRefLabel,
      { axis: 'horizontal', label: 'note detail material reference icon before label' },
    );
    await expectStyleParity(appEdit, designEdit, {
      props: CONTROL_SURFACE_PROPS,
      label: 'note detail edit button styles',
    });
    await expectStyleParity(appDelete, designDelete, {
      props: [...CONTROL_SURFACE_PROPS, 'width', 'height'],
      label: 'note detail delete icon button styles',
    });
    await expectLeftOf(appEdit, appDelete, {
      gap: await horizontalGap(designEdit, designDelete),
      label: 'note detail edit left of delete',
    });
    await expectSameRow([appEdit, appDelete], {
      label: 'note detail actions row alignment',
    });
    await expectContained(appDetail, appPage, {
      label: 'note detail contained in page',
    });
    await expectHorizontalViewportFit(page, appDetail, {
      label: 'note detail horizontal fit',
    });
    await expectNoHorizontalOverflow(page);
  });

  test('[D31] 24-notes-filters.html — filters popover controls, styles and geometry match design', async ({
    page,
    context,
  }) => {
    test.setTimeout(120_000);
    const workspace = await seedDesignWorkspace();
    const designPage = await openDesign(context, '24-notes-filters.html');

    await openDesignApp(page, workspace.account, notesRoute(workspace));

    const appFilterToggle = controlByName(page, 'Фильтры');

    await expect(appFilterToggle).toBeVisible();
    await appFilterToggle.click();

    const appApply = controlByName(page, 'Применить');

    await expect(appApply).toBeVisible();

    const appFilters = notesFilterPopover(appApply);
    const designFilters = designPage.locator('.filter-popover');
    const appStatusLabel = appFilters.getByText('Статус', { exact: true });
    const designStatusLabel = designFilters
      .locator('.filter-group-label')
      .filter({ hasText: /^Статус$/ });
    const designStatusGroup = designStatusLabel.locator('xpath=..');

    await expect(appFilters).toBeVisible();
    await expect(appStatusLabel).toBeVisible();
    await expect(
      appFilters.getByText('Приоритет', { exact: true }),
    ).toBeVisible();

    await expectStyleParity(appFilters, designFilters, {
      props: SURFACE_SPACING_LAYOUT_PROPS,
      label: 'notes filters popover styles',
    });
    await expectBoxParity(appFilters, designFilters, {
      width: true,
      height: false,
      label: 'notes filters popover width',
    });
    await expectStyleParity(appStatusLabel, designStatusLabel, {
      props: [...STYLE_GROUPS.typography, ...STYLE_GROUPS.spacing],
      label: 'notes filters group label styles',
    });

    const appOpenChip = appFilters
      .getByRole('button', { name: 'Открыта', exact: true })
      .or(appFilters.getByRole('link', { name: 'Открыта', exact: true }))
      .first();
    const designChip = designFilters
      .locator('.filter-chip')
      .filter({ hasText: 'Открыта' });
    const appInWorkChip = appFilters
      .getByRole('button', { name: 'В работе', exact: true })
      .or(appFilters.getByRole('link', { name: 'В работе', exact: true }))
      .first();
    const appDoneChip = appFilters
      .getByRole('button', { name: 'Решена', exact: true })
      .or(appFilters.getByRole('link', { name: 'Решена', exact: true }))
      .first();
    const designInWorkChip = designFilters
      .locator('.filter-chip')
      .filter({ hasText: 'В работе' });
    const designDoneChip = designFilters
      .locator('.filter-chip')
      .filter({ hasText: 'Решена' });

    await expect(appOpenChip).toBeVisible();
    await expectStyleParity(appOpenChip, designChip, {
      props: [
        ...STYLE_GROUPS.typography,
        ...STYLE_GROUPS.surface,
        ...STYLE_GROUPS.spacing,
        'height',
        'display',
        'alignItems',
      ],
      label: 'notes filter chip styles',
    });

    const appAllChips = appFilters
      .getByRole('button', { name: 'Все', exact: true })
      .or(appFilters.getByRole('link', { name: 'Все', exact: true }));
    const designActiveChip = designStatusGroup.locator('.filter-chip.is-active');

    await expect(appAllChips).toHaveCount(2);
    await expectStyleParity(appAllChips.first(), designActiveChip, {
      props: [
        ...STYLE_GROUPS.typography,
        ...STYLE_GROUPS.surface,
        ...STYLE_GROUPS.spacing,
        'height',
        'display',
        'alignItems',
      ],
      label: 'notes active filter chip styles',
    });

    for (const chipLabel of ['Открыта', 'В работе', 'Решена', 'Высокий', 'Средний', 'Низкий']) {
      await expect(
        appFilters
          .getByRole('button', { name: chipLabel, exact: true })
          .or(appFilters.getByRole('link', { name: chipLabel, exact: true }))
          .first(),
      ).toBeVisible();
    }

    const appReset = controlByName(appFilters, 'Сбросить');
    const designFilterTrigger = designPage.locator('.filter-anchor > .btn-secondary');
    const designReset = designPage.locator('.filter-popover-footer .btn-ghost');
    const designApply = designPage.locator('.filter-popover-footer .btn-primary');

    await expectIconBeforeLabel(
      appFilterToggle,
      designFilterTrigger,
      'Фильтры',
      'notes filters trigger icon before label',
    );
    await expect(appReset).toBeVisible();
    await expectStyleParity(appReset, designReset, {
      props: CONTROL_SURFACE_PROPS,
      label: 'notes filters reset button styles',
    });
    await expectStyleParity(appApply, designApply, {
      props: CONTROL_SURFACE_PROPS,
      label: 'notes filters apply button styles',
    });
    await expectStyleParity(
      appApply.locator('xpath=..'),
      designPage.locator('.filter-popover-footer'),
      {
        props: [...STYLE_GROUPS.layout, ...STYLE_GROUPS.spacing],
        label: 'notes filters footer layout',
      },
    );

    const toggleBox = await boxOf(appFilterToggle);
    const filtersBox = await boxOf(appFilters);

    expect(
      Math.abs(filtersBox.x - toggleBox.x),
      'filters popover left aligned with trigger',
    ).toBeLessThanOrEqual(2);
    await expectAbove(appFilterToggle, appFilters, {
      gap: await verticalGap(designFilterTrigger, designFilters),
      label: 'filters popover below trigger',
    });
    await expectSameRow([appOpenChip, appInWorkChip], {
      label: 'status filter chips same row',
    });
    await expectAbove(appInWorkChip, appDoneChip, {
      gap: await verticalGap(designInWorkChip, designDoneChip),
      label: 'status filter done chip wraps like reference',
    });
    await expectContained(appApply, appFilters, {
      label: 'filters apply contained',
    });
    await expectLeftOf(appReset, appApply, {
      label: 'filters reset left of apply',
    });
    await expectWithinViewport(page, appFilters, {
      label: 'filters popover within viewport',
    });
    await expectNoHorizontalOverflow(page);

    await appReset.click();
    await expect(appFilters).toBeHidden();
  });

  test('[D32] 24b-notes-no-results.html — filtered no-results state matches design', async ({
    page,
    context,
  }) => {
    test.setTimeout(120_000);
    const workspace = await seedDesignWorkspace();
    const designPage = await openDesign(context, '24b-notes-no-results.html');

    await openDesignApp(page, workspace.account, notesRoute(workspace));

    const appPage = page.getByTestId('launch-notes-page');
    const appFilterToggle = controlByName(page, 'Фильтры');

    await expect(appPage).toBeVisible();
    await expect(appFilterToggle).toBeVisible();
    await appFilterToggle.click();

    const appApply = controlByName(page, 'Применить');
    const appFilters = notesFilterPopover(appApply);
    const appDoneChip = appFilters
      .getByRole('button', { name: 'Решена', exact: true })
      .or(appFilters.getByRole('link', { name: 'Решена', exact: true }))
      .first();
    const appHighChip = appFilters
      .getByRole('button', { name: 'Высокий', exact: true })
      .or(appFilters.getByRole('link', { name: 'Высокий', exact: true }))
      .first();

    await expect(appFilters).toBeVisible();
    await expect(appDoneChip).toBeVisible();
    await expect(appHighChip).toBeVisible();
    await appDoneChip.click();
    await appHighChip.click();
    await appApply.click();

    const noResultsTitle = page.getByRole('heading', {
      name: 'По фильтрам ничего не найдено',
      exact: true,
    });

    await expect(noResultsTitle).toBeVisible();

    const appBox = noResultsTitle.locator('xpath=..');
    const appDescription = appBox.getByText(
      'Нет заметок, подходящих под выбранные статус и приоритет. Попробуйте изменить условия или сбросить фильтры.',
      { exact: true },
    );
    const appResetFilters = controlByName(appBox, 'Сбросить фильтры');
    const designBox = designPage.locator('.empty-state-box');
    const designIcon = designPage.locator('.empty-state-icon');
    const designTitle = designPage.locator('.empty-state-title');
    const designDesc = designPage.locator('.empty-state-desc');
    const designResetFilters = designBox.locator('.btn-secondary');

    await expect(appDescription).toBeVisible();
    await expect(appResetFilters).toBeVisible();
    await expect(noteRows(page)).toHaveCount(0);

    await expectStyleParity(appBox, designBox, {
      props: [...SURFACE_SPACING_LAYOUT_PROPS, 'minHeight', 'textAlign'],
      label: 'notes no-results container styles',
    });
    await expectStyleParity(noResultsTitle, designTitle, {
      props: [...STYLE_GROUPS.typography, ...STYLE_GROUPS.spacing],
      label: 'notes no-results title styles',
    });
    await expectStyleParity(appDescription, designDesc, {
      props: [...STYLE_GROUPS.typography, ...STYLE_GROUPS.spacing, 'maxWidth'],
      label: 'notes no-results description styles',
    });

    const appIcon = appBox
      .locator('[class*="icon" i], [data-testid*="icon" i]')
      .first();

    await expect(appIcon).toBeVisible();
    await expectStyleParity(appIcon, designIcon, {
      props: [
        ...STYLE_GROUPS.surface,
        ...STYLE_GROUPS.layout,
        'width',
        'height',
        'marginBottom',
      ],
      label: 'notes no-results icon styles',
    });
    await expectStyleParity(appResetFilters, designResetFilters, {
      props: CONTROL_SURFACE_PROPS,
      label: 'notes no-results reset button styles',
    });
    await expectBoxParity(appBox, designBox, {
      label: 'notes no-results box parity',
    });
    await expectAbove(appIcon, noResultsTitle, {
      gap: await verticalGap(designIcon, designTitle),
      label: 'notes no-results icon above title',
    });
    await expectAbove(noResultsTitle, appDescription, {
      gap: await verticalGap(designTitle, designDesc),
      label: 'notes no-results title above description',
    });
    await expectAbove(appDescription, appResetFilters, {
      gap: await verticalGap(designDesc, designResetFilters),
      label: 'notes no-results description above reset',
    });
    await expectContained(appResetFilters, appBox, {
      label: 'notes no-results reset contained',
    });
    await expectContained(appBox, appPage, {
      label: 'notes no-results box contained in page',
    });
    await expectHorizontalViewportFit(page, appBox, {
      label: 'notes no-results box horizontal fit',
    });
    await expectNoHorizontalOverflow(page);

    await appResetFilters.click();
    await expect(noResultsTitle).toBeHidden();
    await expect(noteRows(page)).toHaveCount(3);
    await expect(noteRows(page).nth(0)).toContainText(
      requireNote(workspace, 0).title,
    );
  });

  test('[D33] 25-notes-edit.html — edit note dialog prefill and layout match design', async ({
    page,
    context,
  }) => {
    test.setTimeout(120_000);
    const workspace = await seedDesignWorkspace();
    const designPage = await openDesign(context, '25-notes-edit.html');
    const firstNote = requireNote(workspace, 0);
    const firstMaterial = workspace.materials.find(
      (material) => material.id === firstNote.material_id,
    );

    if (!firstMaterial) {
      throw new Error('Seeded first note is missing its linked material.');
    }

    await openDesignApp(page, workspace.account, notesRoute(workspace));

    const firstRow = noteRows(page).first();

    await expect(firstRow).toContainText(firstNote.title);
    await firstRow.getByText(firstNote.title, { exact: true }).click();

    const appDetail = noteDetailPanel(page);

    await expect(appDetail).toBeVisible();
    await controlByName(appDetail, 'Редактировать').click();

    const appDialog = page.getByRole('dialog');

    await expect(appDialog).toBeVisible();

    const appTitleField = fieldByLabel(appDialog, 'Заголовок');
    const appPriorityField = fieldByLabel(appDialog, 'Приоритет');
    const appStatusField = fieldByLabel(appDialog, 'Статус');
    const appMaterialField = fieldByLabel(appDialog, 'Материал');
    const appWhatField = fieldByLabel(appDialog, 'Что произошло');
    const appProblemField = fieldByLabel(appDialog, 'Проблема');
    const appSolutionField = fieldByLabel(appDialog, 'Предлагаемое решение');

    await expect(appTitleField.input).toHaveValue(firstNote.title);
    await expect(appTitleField.input).toHaveAttribute(
      'placeholder',
      'Введите заголовок...',
    );
    await expect(appPriorityField.input).toHaveValue(firstNote.priority);
    await expect(appStatusField.input).toHaveValue(firstNote.status);
    await expect(appWhatField.input).toHaveValue(firstNote.content);
    await expect(appProblemField.input).toHaveValue(
      firstNote.problem_or_practice ?? '',
    );
    await expect(appSolutionField.input).toHaveValue(
      firstNote.proposed_solution ?? '',
    );
    await expect(
      appMaterialField.input.locator('option:checked'),
    ).toHaveText(firstMaterial.title);

    await compareNoteDialog(appDialog, designPage, 'Редактировать заметку');

    await controlByName(appDialog, 'Отмена').click();
    await expect(appDialog).toBeHidden();
  });
});
