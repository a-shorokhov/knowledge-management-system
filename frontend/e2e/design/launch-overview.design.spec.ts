import { expect, test, type Locator, type Page } from '@playwright/test';

import {
  DESIGN_VIEWPORT,
  STYLE_GROUPS,
  boxOf,
  computedStyles,
  expectAbove,
  expectBoxParity,
  expectCenteredHorizontally,
  expectContained,
  expectEqualWidths,
  expectGridParity,
  expectLeftOf,
  expectSameRow,
  expectStyleParity,
  expectVisualOrderParity,
  expectWithinViewport,
  openDesignFile,
} from './support/designContract';
import { deferred, openDesignApp, seedDesignWorkspace } from './support/designFixtures';
import { startDesignReferenceServer, type DesignReferenceServer } from './support/designServer';

/**
 * Design-reference acceptance: 02-launch-overview-loading.html, 03-launch-overview.html, 04-launch-actions-menu.html, 05-launch-edit.html, 06-launch-delete-confirmation.html
 * Checks structure, computed styles and geometry against frontend/design-reference/part2.
 */

let designServer: DesignReferenceServer;

const FLEX_STYLE_PROPS = [
  'display',
  'flexDirection',
  'alignItems',
  'justifyContent',
  'gap',
  'rowGap',
  'columnGap',
] as const;

const PANEL_STYLE_PROPS = [...STYLE_GROUPS.surface, ...STYLE_GROUPS.spacing];

const BUTTON_STYLE_PROPS = [
  ...STYLE_GROUPS.surface,
  ...STYLE_GROUPS.typography,
  'height',
  'paddingLeft',
  'paddingRight',
  'display',
  'alignItems',
  'justifyContent',
  'gap',
] as const;

const INPUT_BOX_STYLE_PROPS = [
  'display',
  'alignItems',
  'gap',
  'height',
  'backgroundColor',
  'borderTopWidth',
  'borderTopStyle',
  'borderTopColor',
  'borderTopLeftRadius',
  'borderTopRightRadius',
  'borderBottomRightRadius',
  'borderBottomLeftRadius',
  'paddingLeft',
  'paddingRight',
] as const;

const SELECT_SURFACE_STYLE_PROPS = [
  'height',
  'backgroundColor',
  'borderTopWidth',
  'borderTopStyle',
  'borderTopColor',
  'borderTopLeftRadius',
  'borderTopRightRadius',
  'borderBottomRightRadius',
  'borderBottomLeftRadius',
  'paddingLeft',
] as const;

test.beforeAll(async () => {
  designServer = await startDesignReferenceServer();
});

test.afterAll(async () => {
  await designServer.close();
});

test.beforeEach(async ({ page }) => {
  await page.setViewportSize(DESIGN_VIEWPORT);
});

async function openDesignPage(page: Page, fileName: string): Promise<Page> {
  const designPage = await page.context().newPage();

  await designPage.setViewportSize(DESIGN_VIEWPORT);
  await openDesignFile(designPage, designServer, fileName);

  return designPage;
}

async function horizontalGap(left: Locator, right: Locator): Promise<number> {
  const [leftBox, rightBox] = await Promise.all([boxOf(left), boxOf(right)]);

  return rightBox.x - (leftBox.x + leftBox.width);
}

async function verticalGap(top: Locator, bottom: Locator): Promise<number> {
  const [topBox, bottomBox] = await Promise.all([boxOf(top), boxOf(bottom)]);

  return bottomBox.y - (topBox.y + topBox.height);
}

async function expectTwoColumnGridRow(
  row: Locator,
  designRow: Locator,
  label: string,
): Promise<void> {
  const props = ['display', 'gridTemplateColumns', 'gap', 'rowGap', 'columnGap'] as const;
  const [rowStyles, designStyles] = await Promise.all([
    computedStyles(row, props),
    computedStyles(designRow, props),
  ]);

  expect(rowStyles.display, `${label} display`).toBe('grid');

  for (const prop of ['gap', 'rowGap', 'columnGap'] as const) {
    expect(rowStyles[prop], `${label} ${prop}`).toBe(designStyles[prop]);
  }

  const tracks = (rowStyles.gridTemplateColumns ?? '')
    .trim()
    .split(/\s+/)
    .map((track) => Number.parseFloat(track));

  expect(tracks, `${label} track count`).toHaveLength(2);
  expect(Math.abs(tracks[0]! - tracks[1]!), `${label} equal track widths`).toBeLessThanOrEqual(1);
}

async function expectRightAligned(left: Locator, right: Locator, tolerancePx = 2): Promise<void> {
  const [leftBox, rightBox] = await Promise.all([boxOf(left), boxOf(right)]);

  expect(
    Math.abs(leftBox.x + leftBox.width - (rightBox.x + rightBox.width)),
    'right edge alignment',
  ).toBeLessThanOrEqual(tolerancePx);
}

async function expectCenterAligned(
  first: Locator,
  second: Locator,
  tolerancePx = 3,
): Promise<void> {
  const [firstBox, secondBox] = await Promise.all([boxOf(first), boxOf(second)]);

  expect(
    Math.abs(firstBox.y + firstBox.height / 2 - (secondBox.y + secondBox.height / 2)),
    'vertical center alignment',
  ).toBeLessThanOrEqual(tolerancePx);
}

function xpathLiteral(value: string): string {
  if (!value.includes("'")) {
    return `'${value}'`;
  }

  if (!value.includes('"')) {
    return `"${value}"`;
  }

  throw new Error(`Unsupported XPath string literal: ${value}`);
}

function ancestorContainingText(locator: Locator, text: string): Locator {
  return locator.locator(
    `xpath=ancestor::*[.//*[normalize-space(.)=${xpathLiteral(text)}]][1]`,
  );
}

/** Nearest ancestor box that contains the label plus its associated value/content. */
function fieldContainerForLabel(label: Locator, labelText: string): Locator {
  return label.locator(
    `xpath=ancestor::*[normalize-space(.) != ${xpathLiteral(labelText)}][1]`,
  );
}

function panelForHeading(page: Page, name: string): Locator {
  const heading = page.getByRole('heading', { name, exact: true });

  return heading.locator(
    'xpath=ancestor::*[self::section or self::aside or self::article or self::form][1]',
  );
}

function fieldContainer(control: Locator): Locator {
  return control.locator('xpath=ancestor::*[.//label][1]');
}

/** Visual control surface: the design input-box wrapper, or the control itself when styled directly. */
function controlSurface(control: Locator): Locator {
  return control.locator(
    'xpath=ancestor::*[not(.//label)][1] | self::*[not(ancestor::*[not(.//label)])]',
  );
}

function launchActionsTrigger(page: Page): Locator {
  return page
    .getByRole('button', { name: 'Действия', exact: true })
    .or(page.getByRole('link', { name: 'Действия', exact: true }));
}

async function expectHorizontallyWithinViewport(
  page: Page,
  locator: Locator,
  tolerancePx = 2,
): Promise<void> {
  const viewport = page.viewportSize();
  const box = await boxOf(locator);

  if (!viewport) {
    throw new Error('Viewport is not configured for this page.');
  }

  expect(box.x, 'horizontal viewport bounds: left').toBeGreaterThanOrEqual(-tolerancePx);
  expect(box.x + box.width, 'horizontal viewport bounds: right').toBeLessThanOrEqual(
    viewport.width + tolerancePx,
  );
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

test.describe('design contract — launch-overview', () => {
  test('[D05] 02-launch-overview-loading.html — deferred launch request renders the loading skeleton', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const designPage = await openDesignPage(page, '02-launch-overview-loading.html');
    const workspace = await seedDesignWorkspace();
    const overviewPath = `/modules/${String(workspace.module.id)}/launches/${String(workspace.launch.id)}`;
    const launchApiPath = `/launches/${String(workspace.launch.id)}`;

    await openDesignApp(page, workspace.account, '/modules');

    const gate = deferred<void>();
    const requestHeld = deferred<void>();

    await page.route(
      (url) => url.pathname === launchApiPath,
      async (route) => {
        if (route.request().method() !== 'GET') {
          await route.continue();

          return;
        }

        requestHeld.resolve();
        await gate.promise;
        await route.continue();
      },
    );

    await page.goto(overviewPath, { waitUntil: 'domcontentloaded' });
    await requestHeld.promise;

    const designSkeletons = designPage.locator('.skel');
    const appSkeletons = skeletonLeaves(page);
    const designSkeletonCount = await designSkeletons.count();

    expect(designSkeletonCount).toBe(35);

    try {
      await expect(appSkeletons).toHaveCount(designSkeletonCount);

      await expectStyleParity(appSkeletons.nth(0), designSkeletons.nth(0), {
        props: [...STYLE_GROUPS.surface, 'display'],
        label: 'skeleton block',
      });
      await expectStyleParity(appSkeletons.nth(1), designSkeletons.nth(1), {
        props: STYLE_GROUPS.surface,
        label: 'strong skeleton block',
      });
      await expectStyleParity(appSkeletons.nth(4), designSkeletons.nth(4), {
        props: [...STYLE_GROUPS.surface, 'display'],
        label: 'skeleton tab block',
      });

      for (const index of [0, 1, 4, 9, 12, 13, 26, 34]) {
        await expectBoxParity(appSkeletons.nth(index), designSkeletons.nth(index), {
          label: `skeleton box ${String(index)}`,
        });
      }

      await expectLeftOf(appSkeletons.nth(1), appSkeletons.nth(2), {
        gap: await horizontalGap(designSkeletons.nth(1), designSkeletons.nth(2)),
        label: 'skeleton title group gap',
      });
      await expectSameRow(
        [
          appSkeletons.nth(4),
          appSkeletons.nth(5),
          appSkeletons.nth(6),
          appSkeletons.nth(7),
          appSkeletons.nth(8),
        ],
        { tolerancePx: 2, label: 'skeleton tabs row' },
      );
      await expectLeftOf(appSkeletons.nth(4), appSkeletons.nth(5), {
        gap: await horizontalGap(designSkeletons.nth(4), designSkeletons.nth(5)),
        label: 'skeleton tab gap',
      });
      await expectAbove(appSkeletons.nth(12), appSkeletons.nth(13), {
        gap: await verticalGap(designSkeletons.nth(12), designSkeletons.nth(13)),
        label: 'skeleton meta tile gap',
      });
      await expectSameRow(
        [appSkeletons.nth(12), appSkeletons.nth(14), appSkeletons.nth(16)],
        { tolerancePx: 2, label: 'skeleton meta tiles row' },
      );
      await expectEqualWidths(
        [appSkeletons.nth(12), appSkeletons.nth(14), appSkeletons.nth(16)],
        { label: 'skeleton meta tile labels equal width' },
      );
      await expectLeftOf(appSkeletons.nth(12), appSkeletons.nth(14), {
        gap: await horizontalGap(designSkeletons.nth(12), designSkeletons.nth(14)),
        label: 'skeleton meta tile column gap',
      });
      await expectLeftOf(appSkeletons.nth(9), appSkeletons.nth(26), {
        gap: await horizontalGap(designSkeletons.nth(9), designSkeletons.nth(26)),
        label: 'skeleton overview columns gap',
      });
      await expectContained(appSkeletons.nth(34), page.locator('main'), {
        label: 'last skeleton block contained in overview content',
      });
      await expectHorizontallyWithinViewport(page, appSkeletons.nth(34));
    } finally {
      gate.resolve();
    }

    await expect(page.getByTestId('launch-overview-page')).toBeVisible();

    await designPage.close();
  });

  test('[D06] 03-launch-overview.html — loaded overview, provenance, meta tiles, summary and tabs', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const designPage = await openDesignPage(page, '03-launch-overview.html');
    const workspace = await seedDesignWorkspace();
    const overviewPath = `/modules/${String(workspace.module.id)}/launches/${String(workspace.launch.id)}`;

    await openDesignApp(page, workspace.account, overviewPath);

    const designBackLink = designPage.locator('.back-link');
    const designTitle = designPage.locator('.page-title');
    const designBadge = designPage.locator('.badge.badge-draft');
    const designActionsTrigger = designPage.locator('.launch-header-row .btn-secondary');
    const designTabs = designPage.locator('.tabs');
    const designOverviewPanel = designPage.locator('.overview-grid > .panel-card');
    const designSummaryPanel = designPage.locator('.overview-grid > .panel-card-subtle');
    const designOverviewGrid = designPage.locator('.overview-grid');
    const designOverviewHeading = designPage.locator('.overview-grid .panel-card .panel-title');
    const designEditLink = designPage.locator('.overview-grid .panel-header .btn');

    const backLink = page.getByRole('link', { name: workspace.module.title, exact: true });
    const title = page.getByRole('heading', { level: 1, name: workspace.launch.title, exact: true });
    const badge = page.getByText('Черновик', { exact: true });
    const actionsTrigger = launchActionsTrigger(page);
    const tabs = page.getByRole('navigation', { name: 'Разделы запуска', exact: true });
    const overviewHeading = page.getByRole('heading', { name: 'Обзор', exact: true });
    const summaryHeading = page.getByRole('heading', { name: 'Сводка', exact: true });
    const overviewPanel = panelForHeading(page, 'Обзор');
    const summaryPanel = panelForHeading(page, 'Сводка');
    const overviewGrid = ancestorContainingText(overviewPanel, 'Сводка');

    await expect(backLink).toHaveCount(1);
    await expect(backLink).toBeVisible();
    await expect(title).toHaveCount(1);
    await expect(title).toBeVisible();
    await expect(badge).toHaveCount(1);
    await expect(badge).toBeVisible();
    await expect(actionsTrigger).toHaveCount(1);
    await expect(actionsTrigger).toBeVisible();
    await expect(tabs).toBeVisible();
    await expect(tabs.getByRole('link')).toHaveCount(5);

    for (const label of [
      'Основные сведения',
      'Форма запуска',
      'Разделы и материалы',
      'Заметки',
      'Рефлексия',
    ]) {
      await expect(tabs.getByRole('link', { name: label, exact: true })).toBeVisible();
    }

    await expect(
      tabs.getByRole('link', { name: 'Основные сведения', exact: true }),
    ).toHaveAttribute('aria-current', 'page');

    await expect(overviewHeading).toHaveCount(1);
    await expect(overviewHeading).toBeVisible();
    await expect(summaryHeading).toHaveCount(1);
    await expect(summaryHeading).toBeVisible();
    const sourceLink = page.getByRole('link', { name: workspace.sourceLaunch.title, exact: true });
    await expect(sourceLink).toBeVisible();
    const sourceCaption = sourceLink.locator(
      'xpath=ancestor::*[contains(normalize-space(.), "На основе:")][1]',
    );
    await expect(sourceCaption).toHaveCount(1);
    await expect(sourceCaption).toBeVisible();

    for (const label of ['Семестр', 'Период проведения', 'Участники']) {
      await expect(overviewPanel.getByText(label, { exact: true })).toHaveCount(1);
    }

    for (const label of ['Описание запуска', 'Что изменилось', 'Причина изменений']) {
      await expect(overviewPanel.getByText(label, { exact: true })).toHaveCount(1);
    }

    for (const label of ['Материалы', 'Заметки', 'Форма запуска', 'Рефлексия']) {
      await expect(summaryPanel.getByText(label, { exact: true })).toBeVisible();
    }

    await expect(summaryPanel.getByText('Заполнена', { exact: true })).toBeVisible();
    await expect(summaryPanel.getByText('Не заполнена', { exact: true })).toBeVisible();

    // Header, tabs and panel typography/surfaces.
    await expectStyleParity(backLink, designBackLink, {
      props: [...STYLE_GROUPS.typography, 'display', 'alignItems', 'gap', 'height'],
      label: 'back link',
    });
    await expectVisualOrderParity(
      backLink.locator('img, svg'),
      backLink.locator('span'),
      designBackLink.locator('img'),
      designBackLink.locator('span'),
      { axis: 'horizontal', label: 'workspace back-link arrow icon before module title' },
    );
    await expectStyleParity(title, designTitle, {
      props: STYLE_GROUPS.typography,
      label: 'launch title',
    });
    await expectStyleParity(badge, designBadge, {
      props: [...STYLE_GROUPS.typography, ...STYLE_GROUPS.surface, 'height', 'paddingLeft', 'paddingRight'],
      label: 'draft badge',
    });
    await expectStyleParity(actionsTrigger, designActionsTrigger, {
      props: BUTTON_STYLE_PROPS,
      label: 'actions trigger',
    });
    await expectVisualOrderParity(
      actionsTrigger.locator('img, svg'),
      actionsTrigger.locator('span'),
      designActionsTrigger.locator('img'),
      designActionsTrigger.locator('span'),
      { axis: 'horizontal', label: 'launch actions trigger icon before label' },
    );
    await expectStyleParity(tabs, designTabs, {
      props: [
        ...FLEX_STYLE_PROPS,
        ...STYLE_GROUPS.spacing,
        'height',
        'borderBottomWidth',
        'borderBottomStyle',
        'borderBottomColor',
      ],
      label: 'workspace tabs',
    });
    await expectStyleParity(
      tabs.getByRole('link', { name: 'Основные сведения', exact: true }),
      designPage.locator('.tabs .tab.is-active'),
      {
        props: [
          ...STYLE_GROUPS.typography,
          'height',
          'paddingLeft',
          'paddingRight',
          'borderBottomWidth',
          'borderBottomStyle',
          'borderBottomColor',
        ],
        label: 'active workspace tab',
      },
    );

    await expectStyleParity(overviewPanel, designOverviewPanel, {
      props: PANEL_STYLE_PROPS,
      label: 'overview panel surface',
    });
    await expectStyleParity(summaryPanel, designSummaryPanel, {
      props: PANEL_STYLE_PROPS,
      label: 'summary panel surface',
    });
    await expectStyleParity(overviewHeading, designOverviewHeading, {
      props: STYLE_GROUPS.typography,
      label: 'overview panel title',
    });
    await expectStyleParity(summaryHeading, designPage.locator('.overview-grid > .panel-card-subtle .panel-title'), {
      props: STYLE_GROUPS.typography,
      label: 'summary panel title',
    });

    // Main overview + summary grid and geometry.
    await expectGridParity(overviewGrid, designOverviewGrid, {
      minTracks: 2,
      maxTracks: 2,
      label: 'overview grid',
    });
    await expectLeftOf(overviewPanel, summaryPanel, {
      gap: await horizontalGap(designOverviewPanel, designSummaryPanel),
      label: 'overview and summary column gap',
    });
    await expectSameRow([overviewPanel, summaryPanel], {
      label: 'overview and summary top alignment',
    });
    await expectContained(overviewPanel, page.locator('main'), { label: 'overview panel containment' });
    await expectContained(summaryPanel, page.locator('main'), { label: 'summary panel containment' });
    await expectHorizontallyWithinViewport(page, summaryPanel);
    await expectBoxParity(summaryPanel, designSummaryPanel, {
      width: true,
      height: false,
      tolerancePx: 4,
      label: 'summary panel width parity',
    });

    // Header and tab geometry relative to the reference.
    await expectAbove(backLink, title, {
      gap: await verticalGap(designBackLink, designTitle),
      label: 'back link above launch title',
    });
    await expectLeftOf(title, actionsTrigger, {
      gap: await horizontalGap(designTitle, designActionsTrigger),
      label: 'launch title left of actions trigger',
    });
    await expectCenterAligned(title, actionsTrigger, 2);
    await expectAbove(tabs, overviewGrid, {
      gap: await verticalGap(designTabs, designOverviewGrid),
      label: 'tabs above overview grid',
    });

    // Overview panel header action.
    const editLink = overviewPanel
      .getByRole('link', { name: 'Редактировать', exact: true })
      .or(overviewPanel.getByRole('button', { name: 'Редактировать', exact: true }));

    await expect(editLink).toHaveCount(1);
    await expect(editLink).toBeVisible();
    await expectStyleParity(editLink, designEditLink, {
      props: BUTTON_STYLE_PROPS,
      label: 'edit launch action',
    });
    await expectVisualOrderParity(
      editLink.locator('img, svg'),
      editLink.locator('span'),
      designEditLink.locator('img'),
      designEditLink.locator('span'),
      { axis: 'horizontal', label: 'overview edit link icon before label' },
    );
    await expectLeftOf(overviewHeading, editLink, {
      gap: await horizontalGap(designOverviewHeading, designEditLink),
      label: 'overview title left of edit action',
    });
    await expectCenterAligned(overviewHeading, editLink, 2);
    await expectContained(editLink, overviewPanel, { label: 'edit action containment' });

    // Meta tiles grid.
    const metaLabels = ['Семестр', 'Период проведения', 'Участники'];
    const metaTiles: Locator[] = [];

    for (const label of metaLabels) {
      const metaLabel = overviewPanel.getByText(label, { exact: true });
      await expect(metaLabel, `meta tile label «${label}»`).toHaveCount(1);
      metaTiles.push(fieldContainerForLabel(metaLabel, label));
    }

    const designMetaTiles = designPage.locator('.meta-tile');
    const metaGrid = ancestorContainingText(metaTiles[0]!, 'Участники');
    const designMetaGrid = designPage.locator('.meta-tiles-grid');

    await expectGridParity(metaGrid, designMetaGrid, {
      minTracks: 3,
      maxTracks: 3,
      label: 'meta tiles grid',
    });
    await expectEqualWidths(metaTiles, { label: 'meta tiles equal widths' });
    await expectSameRow(metaTiles, { tolerancePx: 2, label: 'meta tiles row' });
    await expectLeftOf(metaTiles[0]!, metaTiles[1]!, {
      gap: await horizontalGap(designMetaTiles.nth(0), designMetaTiles.nth(1)),
      label: 'meta tile horizontal gap',
    });
    await expectStyleParity(metaTiles[0]!, designMetaTiles.nth(0), {
      props: [...STYLE_GROUPS.surface, ...STYLE_GROUPS.spacing],
      label: 'meta tile surface',
    });
    await expectBoxParity(metaTiles[0]!, designMetaTiles.nth(0), {
      tolerancePx: 2,
      label: 'meta tile dimensions',
    });

    // Info stack.
    const infoLabel = overviewPanel.getByText('Описание запуска', { exact: true });
    await expect(infoLabel).toHaveCount(1);
    const designInfoStack = designPage.locator('.info-stack');
    const infoStack = ancestorContainingText(infoLabel, 'Причина изменений');

    await expectStyleParity(infoLabel, designPage.locator('.info-field-label').first(), {
      props: STYLE_GROUPS.typography,
      label: 'info field label',
    });
    await expectStyleParity(infoStack, designInfoStack, {
      props: FLEX_STYLE_PROPS,
      label: 'info stack layout',
    });

    // Source caption and summary rows.
    const designSourceCaption = designPage.locator('.source-caption');

    await expectStyleParity(sourceCaption, designSourceCaption, {
      props: STYLE_GROUPS.typography,
      label: 'source caption',
    });

    const firstSummaryLabel = summaryPanel.getByText('Материалы', { exact: true });
    await expect(firstSummaryLabel).toHaveCount(1);
    const firstSummaryRow = fieldContainerForLabel(firstSummaryLabel, 'Материалы');
    const summaryList = ancestorContainingText(firstSummaryRow, 'Рефлексия');
    const designFirstSummaryRow = designPage.locator('.summary-row').first();

    await expectStyleParity(firstSummaryRow, designFirstSummaryRow, {
      props: FLEX_STYLE_PROPS,
      label: 'summary row layout',
    });
    await expectStyleParity(summaryList, designPage.locator('.summary-list'), {
      props: FLEX_STYLE_PROPS,
      label: 'summary list layout',
    });

    await designPage.close();
  });

  test('[D07] 04-launch-actions-menu.html — launch actions menu container, items and placement', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const designPage = await openDesignPage(page, '04-launch-actions-menu.html');
    const workspace = await seedDesignWorkspace();
    const overviewPath = `/modules/${String(workspace.module.id)}/launches/${String(workspace.launch.id)}`;

    await openDesignApp(page, workspace.account, overviewPath);

    const designTrigger = designPage.locator('.action-menu-anchor .btn-secondary');
    const designMenu = designPage.getByRole('menu');
    const trigger = launchActionsTrigger(page);

    await expect(trigger).toHaveCount(1);
    await expect(trigger).toBeVisible();
    await expectStyleParity(trigger, designTrigger, {
      props: BUTTON_STYLE_PROPS,
      label: 'actions trigger',
    });
    await expectVisualOrderParity(
      trigger.locator('img, svg'),
      trigger.locator('span'),
      designTrigger.locator('img'),
      designTrigger.locator('span'),
      { axis: 'horizontal', label: 'launch actions trigger icon before label' },
    );

    await trigger.click();

    const menu = page.getByRole('menu');

    await expect(menu).toBeVisible();
    await expect(menu.getByRole('menuitem')).toHaveCount(3);

    for (const label of ['Редактировать', 'Скопировать запуск', 'Удалить запуск']) {
      await expect(menu.getByRole('menuitem', { name: label, exact: true })).toBeVisible();
    }

    const editItem = menu.getByRole('menuitem', { name: 'Редактировать', exact: true });
    const copyItem = menu.getByRole('menuitem', { name: 'Скопировать запуск', exact: true });
    const deleteItem = menu.getByRole('menuitem', { name: 'Удалить запуск', exact: true });
    const designCopyItem = designMenu.getByRole('menuitem', { name: 'Скопировать запуск', exact: true });
    const designDeleteItem = designMenu.getByRole('menuitem', { name: 'Удалить запуск', exact: true });
    const designEditItem = designMenu.getByRole('menuitem', { name: 'Редактировать', exact: true });

    await expectStyleParity(menu, designMenu, {
      props: [...STYLE_GROUPS.surface, ...STYLE_GROUPS.spacing, ...FLEX_STYLE_PROPS],
      label: 'actions menu container',
    });
    await expectBoxParity(menu, designMenu, {
      tolerancePx: 2,
      label: 'actions menu bounds',
    });

    await expectStyleParity(copyItem, designCopyItem, {
      props: [...STYLE_GROUPS.control, ...FLEX_STYLE_PROPS],
      label: 'menu item',
    });
    await expectStyleParity(editItem, designEditItem, {
      props: STYLE_GROUPS.typography,
      label: 'edit menu item typography',
    });
    await expectStyleParity(deleteItem, designDeleteItem, {
      props: STYLE_GROUPS.typography,
      label: 'delete menu item danger color',
    });

    const designMenuIcon = designCopyItem.locator('img');
    const copyIcon = copyItem.locator('img, svg');

    await expect(copyIcon).toHaveCount(1);
    await expect(copyIcon).toBeVisible();
    await expectBoxParity(copyIcon, designMenuIcon, {
      tolerancePx: 0.5,
      label: 'menu item icon size',
    });
    // Launch action items render their visible text directly inside the menuitem button.
    await expectVisualOrderParity(
      editItem.locator('img, svg'),
      editItem,
      designEditItem.locator('img'),
      designEditItem.locator('span'),
      { axis: 'horizontal', label: 'edit launch menu item icon before label' },
    );
    await expectVisualOrderParity(
      copyIcon,
      copyItem,
      designMenuIcon,
      designCopyItem.locator('span'),
      { axis: 'horizontal', label: 'copy launch menu item icon before label' },
    );
    await expectVisualOrderParity(
      deleteItem.locator('img, svg'),
      deleteItem,
      designDeleteItem.locator('img'),
      designDeleteItem.locator('span'),
      { axis: 'horizontal', label: 'delete launch menu item icon before label' },
    );

    const divider = menu.getByRole('separator');
    const designDivider = designMenu.locator('.dropdown-menu-divider');

    await expect(divider).toHaveCount(1);
    await expect(divider).toBeVisible();
    await expectStyleParity(divider, designDivider, {
      props: ['backgroundColor', 'height', 'marginTop', 'marginBottom'],
      label: 'menu divider',
    });

    await expectAbove(trigger, menu, {
      gap: await verticalGap(designTrigger, designMenu),
      label: 'menu placement below trigger',
    });
    await expectRightAligned(trigger, menu, 2);
    await expectWithinViewport(page, menu, { label: 'menu within viewport' });
    await expectAbove(editItem, copyItem, {
      gap: await verticalGap(designEditItem, designCopyItem),
      label: 'edit item above copy item',
    });
    await expectAbove(copyItem, deleteItem, {
      gap: await verticalGap(designCopyItem, designDeleteItem),
      label: 'copy item above delete item',
    });

    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();

    await designPage.close();
  });

  test('[D08] 05-launch-edit.html — launch edit form layout, fields and panel actions', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const designPage = await openDesignPage(page, '05-launch-edit.html');
    const workspace = await seedDesignWorkspace();
    const editPath = `/modules/${String(workspace.module.id)}/launches/${String(workspace.launch.id)}/edit`;

    await openDesignApp(page, workspace.account, editPath);

    const title = page.getByRole('heading', { level: 1, name: workspace.launch.title, exact: true });
    const backLink = page.getByRole('link', { name: workspace.module.title, exact: true });
    const tabs = page.getByRole('navigation', { name: 'Разделы запуска', exact: true });
    const editPanel = page.locator('main form').filter({
      has: page.getByRole('heading', { name: 'Обзор', exact: true }),
    });
    const designEditPanel = designPage.locator('form.panel-card');
    const designSummaryPanel = designPage.locator('.overview-grid > .panel-card-subtle');
    const designPanelTitle = designPage.locator('.panel-card .panel-title');

    await expect(title).toHaveCount(1);
    await expect(title).toBeVisible();
    await expect(backLink).toHaveCount(1);
    await expect(backLink).toBeVisible();
    await expect(page.locator('span').getByText('Черновик', { exact: true })).toBeVisible();
    await expect(tabs).toBeVisible();
    await expect(tabs.getByRole('link')).toHaveCount(5);
    await expect(
      tabs.getByRole('link', { name: 'Основные сведения', exact: true }),
    ).toHaveAttribute('aria-current', 'page');
    await expect(editPanel).toHaveCount(1);
    await expect(editPanel).toBeVisible();

    await expectStyleParity(title, designPage.locator('.page-title'), {
      props: STYLE_GROUPS.typography,
      label: 'edit page launch title',
    });
    await expectStyleParity(backLink, designPage.locator('.back-link'), {
      props: [...STYLE_GROUPS.typography, 'display', 'alignItems', 'gap', 'height'],
      label: 'edit back link',
    });
    await expectVisualOrderParity(
      backLink.locator('img, svg'),
      backLink.locator('span'),
      designPage.locator('.back-link').locator('img'),
      designPage.locator('.back-link').locator('span'),
      { axis: 'horizontal', label: 'edit back-link arrow icon before module title' },
    );
    await expectStyleParity(editPanel, designEditPanel, {
      props: PANEL_STYLE_PROPS,
      label: 'edit panel surface',
    });

    const panelTitle = editPanel.getByRole('heading', { name: 'Обзор', exact: true });
    const cancel = editPanel
      .getByRole('link', { name: 'Отмена', exact: true })
      .or(editPanel.getByRole('button', { name: 'Отмена', exact: true }));
    const save = editPanel.getByRole('button', { name: 'Сохранить', exact: true });
    const designCancel = designPage.locator('.panel-actions .btn-ghost');
    const designSave = designPage.locator('.panel-actions .btn-primary');

    await expect(panelTitle).toHaveCount(1);
    await expect(panelTitle).toBeVisible();
    await expect(cancel).toHaveCount(1);
    await expect(cancel).toBeVisible();
    await expect(save).toHaveCount(1);
    await expect(save).toBeVisible();

    await expectStyleParity(panelTitle, designPanelTitle, {
      props: STYLE_GROUPS.typography,
      label: 'edit panel title',
    });
    await expectStyleParity(cancel, designCancel, {
      props: BUTTON_STYLE_PROPS,
      label: 'cancel edit button',
    });
    await expectStyleParity(save, designSave, {
      props: BUTTON_STYLE_PROPS,
      label: 'save edit button',
    });
    await expectVisualOrderParity(
      save.locator('img, svg'),
      save.locator('span'),
      designSave.locator('img'),
      designSave.locator('span'),
      { axis: 'horizontal', label: 'edit launch save button icon before label' },
    );

    await expectLeftOf(panelTitle, cancel, {
      gap: await horizontalGap(designPanelTitle, designCancel),
      label: 'panel title left of cancel action',
    });
    await expectCenterAligned(panelTitle, cancel, 2);
    await expectLeftOf(cancel, save, {
      gap: await horizontalGap(designCancel, designSave),
      label: 'cancel and save gap',
    });
    await expectSameRow([cancel, save], { tolerancePx: 2, label: 'edit panel actions row' });
    await expectContained(save, editPanel, { label: 'save action containment' });

    // Edit fields: name, participants, status, dates, separate year, semester and three textareas.
    const nameControl = page.getByLabel('Название запуска', { exact: true });
    const participantsControl = page.getByLabel('Участники', { exact: true });
    const statusControl = page.getByLabel('Статус', { exact: true });
    const startControl = page.getByLabel('Дата начала', { exact: true });
    const endControl = page.getByLabel('Дата окончания', { exact: true });
    const yearControl = page.getByLabel('Год', { exact: true });
    const semesterControl = page.getByLabel('Семестр', { exact: true });
    const descriptionControl = page.getByLabel('Описание запуска', { exact: true });
    const changesControl = page.getByLabel('Что изменилось', { exact: true });
    const reasonControl = page.getByLabel('Причина изменений', { exact: true });

    for (const control of [
      nameControl,
      participantsControl,
      statusControl,
      startControl,
      endControl,
      yearControl,
      semesterControl,
      descriptionControl,
      changesControl,
      reasonControl,
    ]) {
      await expect(control).toBeVisible();
    }

    await expect(editPanel.locator('input')).toHaveCount(5);
    await expect(editPanel.locator('select')).toHaveCount(2);
    await expect(editPanel.locator('textarea')).toHaveCount(3);

    await expect(startControl).toHaveValue('01-04-2027');
    await expect(endControl).toHaveValue('31-05-2027');
    await expect(yearControl).toHaveValue('2027');
    await expect(semesterControl).toHaveValue('spring');
    await expect(semesterControl.locator('option:checked')).toHaveText('2027 Весна');

    const designNameControl = designPage.locator('#ed-name');
    const designPartControl = designPage.locator('#ed-part');
    const designStatusControl = designPage.locator('#ed-status');
    const designStartControl = designPage.locator('#ed-start');
    const designEndControl = designPage.locator('#ed-end');
    const designSemesterControl = designPage.locator('#ed-sem');
    const designDescriptionControl = designPage.locator('#ed-desc');
    const designChangesControl = designPage.locator('#ed-changes');
    const designReasonControl = designPage.locator('#ed-reason');
    const nameField = fieldContainer(nameControl);
    const nameLabel = nameField.locator('label');
    const designNameField = fieldContainer(designNameControl);

    await expect(nameLabel).toHaveCount(1);
    await expectStyleParity(nameLabel, designPage.locator('label[for="ed-name"]'), {
      props: STYLE_GROUPS.typography,
      label: 'edit field label',
    });
    await expectStyleParity(controlSurface(nameControl), controlSurface(designNameControl), {
      props: INPUT_BOX_STYLE_PROPS,
      label: 'edit text input box',
    });
    await expectStyleParity(nameControl, designNameControl, {
      props: STYLE_GROUPS.typography,
      label: 'edit text input typography',
    });
    await expectStyleParity(controlSurface(yearControl), controlSurface(designNameControl), {
      props: INPUT_BOX_STYLE_PROPS,
      label: 'edit year input box',
    });
    await expectStyleParity(controlSurface(statusControl), controlSurface(designStatusControl), {
      props: SELECT_SURFACE_STYLE_PROPS,
      label: 'edit select surface',
    });
    await expectStyleParity(controlSurface(semesterControl), controlSurface(designSemesterControl), {
      props: SELECT_SURFACE_STYLE_PROPS,
      label: 'edit semester select surface',
    });
    await expectStyleParity(descriptionControl, designDescriptionControl, {
      props: [
        ...STYLE_GROUPS.typography,
        ...STYLE_GROUPS.surface,
        ...STYLE_GROUPS.spacing,
        'minHeight',
        'resize',
      ],
      overrides: { resize: 'none' },
      label: 'edit textarea',
    });

    // First three-column row: title, participants, status.
    const firstRow = ancestorContainingText(nameField, 'Статус');
    const designFirstRow = designPage.locator('.three-col-row').nth(0);

    await expectGridParity(firstRow, designFirstRow, {
      minTracks: 3,
      maxTracks: 3,
      label: 'edit first field row',
    });
    await expectSameRow([nameControl, participantsControl, statusControl], {
      tolerancePx: 2,
      label: 'edit first row controls alignment',
    });
    await expectLeftOf(nameControl, participantsControl, {
      gap: await horizontalGap(designNameControl, designPartControl),
      label: 'edit first row title-participants gap',
    });
    await expectLeftOf(participantsControl, statusControl, {
      gap: await horizontalGap(designPartControl, designStatusControl),
      label: 'edit first row participants-status gap',
    });
    await expectStyleParity(nameField, designNameField, {
      props: FLEX_STYLE_PROPS,
      label: 'edit field stack',
    });

    // Second row: start and end dates in a two-column row.
    const startField = fieldContainer(startControl);
    const endField = fieldContainer(endControl);
    const dateRow = ancestorContainingText(startField, 'Дата окончания');
    const designSecondRow = designPage.locator('.three-col-row').nth(1);
    const designStartField = fieldContainer(designStartControl);
    const designEndField = fieldContainer(designEndControl);

    await expectTwoColumnGridRow(dateRow, designSecondRow, 'edit date row');
    await expectSameRow([startControl, endControl], {
      tolerancePx: 2,
      label: 'edit date row controls alignment',
    });
    await expectLeftOf(startField, endField, {
      gap: await horizontalGap(designStartField, designEndField),
      label: 'edit date row horizontal gap',
    });

    // Following two-column row: separate year input and season select.
    const yearField = fieldContainer(yearControl);
    const semesterField = fieldContainer(semesterControl);
    const yearSemesterRow = ancestorContainingText(yearField, 'Семестр');

    await expectTwoColumnGridRow(
      yearSemesterRow,
      designSecondRow,
      'edit year and semester row',
    );
    await expectSameRow([yearControl, semesterControl], {
      tolerancePx: 2,
      label: 'edit year and semester row controls alignment',
    });
    await expectLeftOf(yearField, semesterField, {
      gap: await horizontalGap(designStartField, designEndField),
      label: 'edit year-semester gap',
    });
    await expectAbove(firstRow, dateRow, {
      gap: await verticalGap(designFirstRow, designSecondRow),
      label: 'edit first and date row gap',
    });
    await expectAbove(dateRow, yearSemesterRow, {
      gap: await verticalGap(designFirstRow, designSecondRow),
      label: 'edit date and year-semester row gap',
    });

    const descriptionField = fieldContainer(descriptionControl);
    const changesField = fieldContainer(changesControl);
    const reasonField = fieldContainer(reasonControl);
    const designDescriptionField = fieldContainer(designDescriptionControl);
    const designChangesField = fieldContainer(designChangesControl);
    const designReasonField = fieldContainer(designReasonControl);

    await expectAbove(yearSemesterRow, descriptionField, {
      gap: await verticalGap(designSecondRow, designDescriptionField),
      label: 'year-semester row above description field',
    });
    await expectAbove(descriptionField, changesField, {
      gap: await verticalGap(designDescriptionField, designChangesField),
      label: 'description above changes field',
    });
    await expectAbove(changesField, reasonField, {
      gap: await verticalGap(designChangesField, designReasonField),
      label: 'changes above reason field',
    });

    // Summary aside and two-column overview grid on edit screen.
    const summaryPanel = panelForHeading(page, 'Сводка');
    const editGrid = ancestorContainingText(editPanel, 'Сводка');

    await expect(page.getByRole('heading', { name: 'Сводка', exact: true })).toHaveCount(1);
    await expect(page.getByRole('heading', { name: 'Сводка', exact: true })).toBeVisible();
    await expectStyleParity(summaryPanel, designSummaryPanel, {
      props: PANEL_STYLE_PROPS,
      label: 'edit summary panel surface',
    });
    await expectGridParity(editGrid, designPage.locator('.overview-grid'), {
      minTracks: 2,
      maxTracks: 2,
      label: 'edit overview grid',
    });
    await expectLeftOf(editPanel, summaryPanel, {
      gap: await horizontalGap(designEditPanel, designSummaryPanel),
      label: 'edit form left of summary',
    });

    await designPage.close();
  });

  test('[D09] 06-launch-delete-confirmation.html — delete confirmation dialog, backdrop and actions', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const designPage = await openDesignPage(page, '06-launch-delete-confirmation.html');
    const workspace = await seedDesignWorkspace();
    const overviewPath = `/modules/${String(workspace.module.id)}/launches/${String(workspace.launch.id)}`;

    await openDesignApp(page, workspace.account, overviewPath);

    const trigger = launchActionsTrigger(page);

    await expect(trigger).toHaveCount(1);
    await expect(trigger).toBeVisible();
    await trigger.click();

    const menu = page.getByRole('menu');

    await expect(menu).toBeVisible();
    await menu.getByRole('menuitem', { name: 'Удалить запуск', exact: true }).click();

    const dialogRole = page.getByRole('dialog');

    await expect(dialogRole).toHaveCount(1);
    await expect(dialogRole).toBeVisible();

    const designBackdrop = designPage.locator('.modal-backdrop');
    const designDialog = designPage.locator('.modal-dialog');
    const designTitle = designDialog.locator('.modal-title');
    const designDescription = designDialog.locator('.modal-desc');
    const designClose = designDialog.locator('.modal-close');
    const designCancel = designDialog.locator('.modal-footer .btn-ghost');
    const designConfirm = designDialog.locator('.modal-footer .btn-danger-outline');
    const designFooter = designDialog.locator('.modal-footer');

    const title = page.getByRole('heading', { name: 'Удалить запуск?', exact: true });

    await expect(title).toHaveCount(1);
    await expect(title).toBeVisible();

    const panel = title.locator(
      'xpath=ancestor::*[.//p and .//*[self::a or self::button][normalize-space(.)="Удалить запуск"]][1]',
    );
    const description = panel.locator('p');
    const close = panel
      .getByRole('button', { name: 'Закрыть', exact: true })
      .or(panel.getByRole('link', { name: 'Закрыть', exact: true }));
    const cancel = panel
      .getByRole('link', { name: 'Отмена', exact: true })
      .or(panel.getByRole('button', { name: 'Отмена', exact: true }));
    const confirm = panel
      .getByRole('button', { name: 'Удалить запуск', exact: true })
      .or(panel.getByRole('link', { name: 'Удалить запуск', exact: true }));
    const backdrop = panel.locator('..');
    const footer = ancestorContainingText(cancel, 'Удалить запуск');

    await expect(panel).toHaveCount(1);
    await expect(panel).toBeVisible();
    await expect(description).toHaveCount(1);
    await expect(description).toContainText(`«${workspace.launch.title}»`);
    await expect(description).toContainText('разделы, материалы и заметки');
    await expect(description).toContainText('без возможности восстановления');
    await expect(close).toHaveCount(1);
    await expect(close).toBeVisible();
    await expect(cancel).toHaveCount(1);
    await expect(cancel).toBeVisible();
    await expect(confirm).toHaveCount(1);
    await expect(confirm).toBeVisible();

    await expectStyleParity(backdrop, designBackdrop, {
      props: [
        'position',
        'backgroundColor',
        'display',
        'alignItems',
        'justifyContent',
        'paddingTop',
        'paddingRight',
        'paddingBottom',
        'paddingLeft',
      ],
      label: 'delete dialog backdrop',
    });
    await expectStyleParity(panel, designDialog, {
      props: [
        ...STYLE_GROUPS.surface,
        ...STYLE_GROUPS.spacing,
        ...FLEX_STYLE_PROPS,
        'maxWidth',
      ],
      label: 'delete dialog container',
    });
    await expectStyleParity(title, designTitle, {
      props: STYLE_GROUPS.typography,
      label: 'delete dialog title',
    });
    await expectStyleParity(description, designDescription, {
      props: STYLE_GROUPS.typography,
      label: 'delete dialog description',
    });
    await expectStyleParity(close, designClose, {
      props: [
        ...STYLE_GROUPS.surface,
        'width',
        'height',
        'display',
        'alignItems',
        'justifyContent',
        'paddingLeft',
        'paddingRight',
      ],
      label: 'delete dialog close control',
    });

    const closeIcon = close.locator('img, svg');
    const designCloseIcon = designClose.locator('img');

    await expect(closeIcon).toHaveCount(1);
    await expect(closeIcon).toBeVisible();
    await expectBoxParity(closeIcon, designCloseIcon, {
      tolerancePx: 1,
      label: 'delete dialog close icon',
    });

    await expectStyleParity(cancel, designCancel, {
      props: BUTTON_STYLE_PROPS,
      label: 'delete dialog cancel button',
    });
    await expectStyleParity(confirm, designConfirm, {
      props: BUTTON_STYLE_PROPS,
      label: 'delete dialog confirm button',
    });
    await expectStyleParity(footer, designFooter, {
      props: [...FLEX_STYLE_PROPS, ...STYLE_GROUPS.spacing],
      label: 'delete dialog footer layout',
    });

    const confirmIcon = confirm.locator('img, svg');
    const designConfirmIcon = designConfirm.locator('img');

    await expect(confirmIcon).toHaveCount(1);
    await expect(confirmIcon).toBeVisible();
    await expectBoxParity(confirmIcon, designConfirmIcon, {
      tolerancePx: 1,
      label: 'delete dialog confirm icon',
    });
    await expectVisualOrderParity(
      confirmIcon,
      confirm.locator('span'),
      designConfirmIcon,
      designConfirm.locator('span'),
      { axis: 'horizontal', label: 'delete dialog confirm button icon before label' },
    );

    await expectBoxParity(panel, designDialog, {
      width: true,
      height: false,
      tolerancePx: 2,
      label: 'delete dialog width',
    });
    await expectContained(panel, backdrop, { label: 'delete dialog inside backdrop' });
    await expectWithinViewport(page, panel, { label: 'delete dialog within viewport' });
    await expectCenteredHorizontally(page, panel, { label: 'delete dialog horizontal centering' });

    await expectLeftOf(title, close, {
      gap: await horizontalGap(designTitle, designClose),
      label: 'dialog title left of close control',
    });
    await expectCenterAligned(title, close, 2);
    await expectContained(title, panel, { label: 'dialog title containment' });
    await expectContained(close, panel, { label: 'dialog close containment' });

    await expectAbove(title, description, {
      gap: await verticalGap(designTitle, designDescription),
      label: 'dialog title above description',
    });
    await expectAbove(description, footer, {
      gap: await verticalGap(designDescription, designFooter),
      label: 'dialog description above actions',
    });
    await expectSameRow([cancel, confirm], { tolerancePx: 2, label: 'dialog action buttons row' });
    await expectLeftOf(cancel, confirm, {
      gap: await horizontalGap(designCancel, designConfirm),
      label: 'dialog cancel-confirm gap',
    });
    await expectContained(confirm, panel, { label: 'dialog confirm containment' });

    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();
    await expect(dialogRole).toBeHidden();

    await designPage.close();
  });
});
