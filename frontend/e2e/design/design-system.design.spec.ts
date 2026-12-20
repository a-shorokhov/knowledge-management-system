import { expect, type Locator, type Page, test } from '@playwright/test';

import {
  COMPACT_VIEWPORT,
  DESIGN_VIEWPORT,
  MOBILE_VIEWPORT,
  NARROW_VIEWPORT,
  STYLE_GROUPS,
  boxOf,
  expectAbove,
  expectBoxParity,
  expectCenteredHorizontally,
  expectContained,
  expectGridParity,
  expectLeftOf,
  expectNoHorizontalOverflow,
  expectNoInnerHorizontalOverflow,
  expectSameRow,
  expectStyleParity,
  expectVisualOrderParity,
  expectWithinViewport,
  openDesignFile,
} from './support/designContract';
import {
  openDesignApp,
  seedDesignWorkspace,
} from './support/designFixtures';
import {
  startDesignReferenceServer,
  type DesignReferenceServer,
} from './support/designServer';

/**
 * Design-reference acceptance: styles.css tokens + shell/composite components across reference screens
 * Checks structure, computed styles and geometry against frontend/design-reference/part2.
 */
test.describe('design contract — design-system', () => {
  let designServer: DesignReferenceServer;
  let designPage: Page;

  test.beforeAll(async () => {
    designServer = await startDesignReferenceServer();
  });

  test.afterAll(async () => {
    await designServer.close();
  });

  test.beforeEach(async ({ page, context }) => {
    await page.setViewportSize(DESIGN_VIEWPORT);
    designPage = await context.newPage();
    await designPage.setViewportSize(DESIGN_VIEWPORT);
  });

  test.afterEach(async () => {
    await designPage.close();
  });

  async function goApp(page: Page, route: string): Promise<void> {
    await page.goto(route);
    await page.waitForLoadState('networkidle');
  }

  function normalizedText(value: string): string {
    return value.replace(/\s+/g, ' ').trim();
  }

  function normalizeTokenValue(value: string): string {
    return normalizedText(value)
      .replace(/["']/g, '')
      .replace(/\s*,\s*/g, ',')
      .toLowerCase();
  }

  function parseRootTokens(css: string): Record<string, string> {
    const withoutComments = css.replace(/\/\*[\s\S]*?\*\//g, '');
    const tokens: Record<string, string> = {};
    const rootBlock = /:root\s*\{([^}]*)\}/g;

    for (const match of withoutComments.matchAll(rootBlock)) {
      const body = match[1] ?? '';

      for (const declaration of body.split(';')) {
        const colon = declaration.indexOf(':');

        if (colon < 0) {
          continue;
        }

        const name = declaration.slice(0, colon).trim();
        const value = declaration.slice(colon + 1).trim().replace(/\s+/g, ' ');

        if (name.startsWith('--')) {
          tokens[name] = value;
        }
      }
    }

    return tokens;
  }

  const BUTTON_PROPS = [
    'display',
    'alignItems',
    'justifyContent',
    'gap',
    'whiteSpace',
    'height',
    'minHeight',
    'minWidth',
    'fontFamily',
    'fontSize',
    'fontWeight',
    'lineHeight',
    'color',
    'backgroundColor',
    'borderTopWidth',
    'borderRightWidth',
    'borderBottomWidth',
    'borderLeftWidth',
    'borderTopStyle',
    'borderRightStyle',
    'borderBottomStyle',
    'borderLeftStyle',
    'borderTopColor',
    'borderRightColor',
    'borderBottomColor',
    'borderLeftColor',
    'borderTopLeftRadius',
    'borderTopRightRadius',
    'borderBottomRightRadius',
    'borderBottomLeftRadius',
    'paddingTop',
    'paddingRight',
    'paddingBottom',
    'paddingLeft',
  ] as const;

  async function isFocused(locator: Locator): Promise<boolean> {
    return locator.evaluate((element) => element === document.activeElement);
  }

  async function expectKeyboardFocusOutline(locator: Locator, label: string): Promise<void> {
    await expect(locator, `${label} is keyboard-focused`).toBeFocused();

    const outline = await locator.evaluate((element) => {
      const style = getComputedStyle(element);

      return {
        style: style.outlineStyle,
        width: style.outlineWidth,
        color: style.outlineColor,
        offset: style.outlineOffset,
      };
    });

    expect(outline.style, `${label}: focused control needs a visible outline style`).not.toBe('none');
    expect(outline.style, `${label}: focused control needs a visible outline style`).not.toBe('hidden');
    expect(Number.parseFloat(outline.width), `${label}: focused outline width`).toBeGreaterThanOrEqual(2);
    expect(outline.color, `${label}: focused outline color`).not.toBe('rgba(0, 0, 0, 0)');
    expect(outline.color, `${label}: focused outline color`).not.toBe('transparent');
    expect(Number.parseFloat(outline.offset), `${label}: focused outline offset`).toBeGreaterThanOrEqual(2);
  }

  async function tabUntilFocused(
    page: Page,
    locator: Locator,
    options: { key?: 'Tab' | 'Shift+Tab'; maxSteps?: number; label: string },
  ): Promise<void> {
    const key = options.key ?? 'Tab';
    const maxSteps = options.maxSteps ?? 25;

    if (await isFocused(locator)) {
      return;
    }

    for (let step = 0; step < maxSteps; step += 1) {
      await page.keyboard.press(key);

      if (await isFocused(locator)) {
        return;
      }
    }

    throw new Error(
      `Keyboard ${key} navigation did not reach ${options.label} within ${String(maxSteps)} steps.`,
    );
  }

  async function expectKeyboardTabStops(
    page: Page,
    targets: ReadonlyArray<{ locator: Locator; label: string }>,
    options: { maxSteps?: number } = {},
  ): Promise<void> {
    await page.evaluate(() => {
      const active = document.activeElement;

      if (active instanceof HTMLElement) {
        active.blur();
      }
    });

    const remaining = [...targets];
    const maxSteps = options.maxSteps ?? 40;

    for (let step = 0; step < maxSteps && remaining.length > 0; step += 1) {
      await page.keyboard.press('Tab');

      for (let index = remaining.length - 1; index >= 0; index -= 1) {
        const target = remaining[index]!;

        if (await isFocused(target.locator)) {
          await expectKeyboardFocusOutline(target.locator, target.label);
          remaining.splice(index, 1);
        }
      }
    }

    expect(
      remaining.map((target) => target.label),
      'keyboard Tab navigation reaches every target control',
    ).toEqual([]);
  }

  test('[DS01] styles.css tokens — root custom properties match the reference archive', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const workspace = await seedDesignWorkspace({ withContent: false, withNotes: false });
    await openDesignApp(page, workspace.account, '/modules');
    await openDesignFile(designPage, designServer, '03-launch-overview.html');

    const cssResponse = await designPage.request.get(`${designServer.baseUrl}/styles.css`);
    expect(cssResponse.ok(), 'reference styles.css must load').toBe(true);

    const designTokens = parseRootTokens(await cssResponse.text());
    const tokenNames = Object.keys(designTokens);

    expect(designTokens['--color-page-bg'], 'reference :root parser saw base tokens').toBeTruthy();
    expect(designTokens['--radius-sm'], 'reference :root parser saw radius tokens').toBeTruthy();
    expect(designTokens['--font-sans'], 'reference :root parser saw typography tokens').toBeTruthy();
    expect(designTokens['--color-backdrop'], 'reference :root parser saw part-2 tokens').toBeTruthy();
    expect(tokenNames.length, 'reference root token count').toBeGreaterThanOrEqual(30);

    const appTokens = await page.evaluate((names: string[]) => {
      const rootStyle = getComputedStyle(document.documentElement);

      return Object.fromEntries(
        names.map((name) => [name, rootStyle.getPropertyValue(name)]),
      ) as Record<string, string>;
    }, tokenNames);

    const mismatches: string[] = [];

    for (const name of tokenNames) {
      const expected = normalizeTokenValue(designTokens[name] ?? '');
      const rawActual = appTokens[name] ?? '';
      const actual = normalizeTokenValue(rawActual);

      if (rawActual.trim() === '') {
        mismatches.push(`${name}: missing in app :root (design=${JSON.stringify(designTokens[name] ?? '')})`);
      } else if (actual !== expected) {
        mismatches.push(
          `${name}: design=${JSON.stringify(designTokens[name] ?? '')} app=${JSON.stringify(rawActual)}`,
        );
      }
    }

    expect(mismatches, 'root CSS custom property parity with reference styles.css').toEqual([]);
  });

  test('[DS02] desktop shell — header, sidebar, nav selection and main padding match 03-launch-overview.html', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const workspace = await seedDesignWorkspace({ withContent: false, withNotes: false });
    await openDesignApp(page, workspace.account, '/modules');
    await openDesignFile(designPage, designServer, '03-launch-overview.html');

    const appHeader = page.getByRole('banner');
    const designHeader = designPage.locator('header.app-header');
    const appBrand = appHeader.locator('a').first();
    const appLogo = appBrand.locator('img').first();
    const designLogo = designPage.locator('.brand-logo');
    const appBrandName = appBrand.locator('span').first();
    const designBrandName = designPage.locator('.brand-name');
    const appAccountControl = page.getByTestId('account-control');
    const appAccount = appAccountControl.locator('..');
    const designAccount = designPage.locator('.account');
    const appAccountName = appAccount.locator('span').first();
    const designAccountName = designPage.locator('.account-name');
    const appAvatar = appAccountControl;
    const designAvatar = designPage.locator('.avatar');
    const appSidebar = page.getByRole('navigation', { name: 'Основная навигация', exact: true });
    const designSidebar = designPage.locator('aside.sidebar');
    const appSelectedNav = appSidebar.getByRole('link', { name: 'Модули', exact: true });
    const designSelectedNav = designPage.locator('.sidebar .nav-item.is-selected');
    const appMain = page.locator('#main-content');
    const designMain = designPage.locator('main.main-content');

    await expect(appHeader).toBeVisible();
    await expect(appSidebar).toBeVisible();
    await expect(appMain).toBeVisible();

    await expectStyleParity(appHeader, designHeader, {
      props: [
        'height',
        'paddingLeft',
        'paddingRight',
        'backgroundColor',
        'borderBottomWidth',
        'borderBottomStyle',
        'borderBottomColor',
        'display',
        'alignItems',
        'justifyContent',
        'flexShrink',
      ],
      label: 'shell header',
    });
    await expectBoxParity(appHeader, designHeader, {
      width: false,
      height: true,
      label: 'shell header height',
    });
    await expectStyleParity(appLogo, designLogo, {
      props: ['width', 'height', 'display'],
      label: 'brand logo',
    });
    await expectBoxParity(appLogo, designLogo, {
      width: true,
      height: true,
      label: 'brand logo bounds',
    });
    await expectStyleParity(appBrandName, designBrandName, {
      props: STYLE_GROUPS.typography,
      label: 'brand name typography',
    });
    await expectVisualOrderParity(appLogo, appBrandName, designLogo, designBrandName, {
      axis: 'horizontal',
      label: 'brand logo before brand name',
    });
    await expectStyleParity(appAccount, designAccount, {
      props: ['display', 'alignItems', 'gap'],
      label: 'account area layout',
    });
    await expectStyleParity(appAccountName, designAccountName, {
      props: ['fontSize', 'fontWeight', 'lineHeight', 'color'],
      label: 'account name typography',
    });
    await expectStyleParity(appAvatar, designAvatar, {
      props: [
        'width',
        'height',
        'display',
        'alignItems',
        'justifyContent',
        'borderTopLeftRadius',
        'borderTopRightRadius',
        'borderBottomRightRadius',
        'borderBottomLeftRadius',
        'backgroundColor',
        'color',
        'fontSize',
        'fontWeight',
        'lineHeight',
      ],
      label: 'account avatar',
    });
    await expectBoxParity(appAvatar, designAvatar, {
      width: true,
      height: true,
      label: 'avatar bounds',
    });
    await expectStyleParity(appSidebar, designSidebar, {
      props: [
        'width',
        'display',
        'flexDirection',
        'gap',
        'flexShrink',
        'paddingTop',
        'paddingRight',
        'paddingBottom',
        'paddingLeft',
        'backgroundColor',
        'borderTopWidth',
        'borderRightWidth',
        'borderBottomWidth',
        'borderLeftWidth',
        'borderTopStyle',
        'borderRightStyle',
        'borderBottomStyle',
        'borderLeftStyle',
      ],
      label: 'desktop sidebar',
    });
    await expectBoxParity(appSidebar, designSidebar, {
      width: true,
      height: false,
      label: 'desktop sidebar width',
    });
    await expectStyleParity(appSelectedNav, designSelectedNav, {
      props: [
        'height',
        'paddingTop',
        'paddingRight',
        'paddingBottom',
        'paddingLeft',
        'borderTopLeftRadius',
        'borderTopRightRadius',
        'borderBottomRightRadius',
        'borderBottomLeftRadius',
        'backgroundColor',
        'color',
        'fontSize',
        'fontWeight',
        'lineHeight',
        'display',
        'alignItems',
        'gap',
      ],
      label: 'selected sidebar nav item',
    });
    await expectBoxParity(appSelectedNav, designSelectedNav, {
      width: false,
      height: true,
      label: 'selected sidebar nav item height',
    });
    await expectVisualOrderParity(
      appSelectedNav.locator('img'),
      appSelectedNav.locator('span'),
      designSelectedNav.locator('img'),
      designSelectedNav.locator('span'),
      {
        axis: 'horizontal',
        label: 'selected sidebar nav item icon before label',
      },
    );

    for (const label of ['Библиотека']) {
      const appDisabledNav = appSidebar
        .getByRole('button', { name: label, exact: true })
        .or(appSidebar.getByRole('link', { name: label, exact: true }));
      const designDisabledNav = designSidebar
        .locator('.nav-item')
        .filter({ has: designPage.getByText(label, { exact: true }) });

      await expect(appDisabledNav, `disabled sidebar entry ${label}`).toBeVisible();
      await expect(appDisabledNav, `disabled sidebar entry ${label}`).toHaveAttribute(
        'aria-disabled',
        'true',
      );
      expect(
        await appDisabledNav.evaluate((element) =>
          element instanceof HTMLButtonElement
            ? element.disabled
            : element.getAttribute('aria-disabled') === 'true',
        ),
        `disabled sidebar entry ${label} is non-interactive`,
      ).toBe(true);
      await expectStyleParity(appDisabledNav, designDisabledNav, {
        props: [
          'height',
          'paddingTop',
          'paddingRight',
          'paddingBottom',
          'paddingLeft',
          'borderTopLeftRadius',
          'borderTopRightRadius',
          'borderBottomRightRadius',
          'borderBottomLeftRadius',
          'display',
          'alignItems',
          'gap',
          'fontSize',
          'fontWeight',
          'lineHeight',
          'backgroundColor',
          'borderTopWidth',
          'borderRightWidth',
          'borderBottomWidth',
          'borderLeftWidth',
          'borderTopStyle',
          'borderRightStyle',
          'borderBottomStyle',
          'borderLeftStyle',
        ],
        label: `disabled ${label} nav item style/geometry`,
      });
      await expectBoxParity(appDisabledNav, designDisabledNav, {
        width: false,
        height: true,
        label: `disabled ${label} nav item height`,
      });
      await expectVisualOrderParity(
        appDisabledNav.locator('img'),
        appDisabledNav.locator('span'),
        designDisabledNav.locator('img'),
        designDisabledNav.locator('span'),
        {
          axis: 'horizontal',
          label: `sidebar nav item ${label} icon before label`,
        },
      );
    }

    const appAssistantNav = appSidebar.getByRole('link', { name: 'Ассистент', exact: true });
    const designAssistantNav = designSidebar
      .locator('.nav-item')
      .filter({ has: designPage.getByText('Ассистент', { exact: true }) });

    await expect(appAssistantNav, 'enabled sidebar entry Ассистент').toBeVisible();
    await expect(appAssistantNav).toHaveAttribute('href', '/assistant');
    await expect(appAssistantNav).not.toHaveAttribute('aria-disabled', 'true');
    await expectStyleParity(appAssistantNav, designAssistantNav, {
      props: [
        'height',
        'paddingTop',
        'paddingRight',
        'paddingBottom',
        'paddingLeft',
        'borderTopLeftRadius',
        'borderTopRightRadius',
        'borderBottomRightRadius',
        'borderBottomLeftRadius',
        'display',
        'alignItems',
        'gap',
        'fontSize',
        'fontWeight',
        'lineHeight',
        'backgroundColor',
        'borderTopWidth',
        'borderRightWidth',
        'borderBottomWidth',
        'borderLeftWidth',
        'borderTopStyle',
        'borderRightStyle',
        'borderBottomStyle',
        'borderLeftStyle',
      ],
      label: 'enabled Ассистент nav item style/geometry',
    });
    await expectBoxParity(appAssistantNav, designAssistantNav, {
      width: false,
      height: true,
      label: 'enabled Ассистент nav item height',
    });
    await expectVisualOrderParity(
      appAssistantNav.locator('img'),
      appAssistantNav.locator('span'),
      designAssistantNav.locator('img'),
      designAssistantNav.locator('span'),
      {
        axis: 'horizontal',
        label: 'sidebar nav item Ассистент icon before label',
      },
    );

    await expectStyleParity(appMain, designMain, {
      props: [
        'paddingTop',
        'paddingRight',
        'paddingBottom',
        'paddingLeft',
        'backgroundColor',
      ],
      label: 'main content padding',
    });

    await expectAbove(appHeader, appSidebar, { gap: 0, label: 'sidebar starts below header' });
    await expectLeftOf(appSidebar, appMain, { gap: 0, label: 'main sits right of sidebar' });
    await expectContained(appSelectedNav, appSidebar, { label: 'selected nav inside sidebar' });
    await expectContained(appAccount, appHeader, { label: 'account inside header' });
    await expectContained(appBrand, appHeader, { label: 'brand inside header' });
    await expectWithinViewport(page, appHeader, { label: 'header inside viewport' });
  });

  test('[DS03] responsive shell and form grids — 960/720/360 breakpoints follow reference CSS and never overflow', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const workspace = await seedDesignWorkspace({ withContent: false, withNotes: false });
    await page.setViewportSize(COMPACT_VIEWPORT);
    await openDesignApp(page, workspace.account, '/modules');

    async function openResponsiveDesign(viewport: { width: number; height: number }): Promise<void> {
      await page.setViewportSize(viewport);
      await designPage.setViewportSize(viewport);
      await openDesignFile(designPage, designServer, '03-launch-overview.html');
    }

    const appHeader = page.getByRole('banner');
    const appSidebar = page.getByRole('navigation', { name: 'Основная навигация', exact: true });
    const appMain = page.locator('#main-content');
    const appBody = appMain.locator('..');
    const designHeader = designPage.locator('header.app-header');
    const designSidebar = designPage.locator('aside.sidebar');
    const designMain = designPage.locator('main.main-content');
    const designBody = designPage.locator('.app-body');

    // ≤960: reference collapses the sidebar to 200px, body stays row-based.
    await openResponsiveDesign(COMPACT_VIEWPORT);
    await expectStyleParity(appSidebar, designSidebar, {
      props: [
        'width',
        'display',
        'flexDirection',
        'gap',
        'paddingTop',
        'paddingRight',
        'paddingBottom',
        'paddingLeft',
        'backgroundColor',
        'overflowX',
      ],
      label: '960 sidebar styles',
    });
    await expectBoxParity(appSidebar, designSidebar, {
      width: true,
      height: false,
      label: '960 sidebar width',
    });
    await expectStyleParity(appBody, designBody, {
      props: ['display', 'flexDirection'],
      label: '960 app body layout',
    });
    await expectStyleParity(appHeader, designHeader, {
      props: ['height', 'paddingLeft', 'paddingRight', 'backgroundColor'],
      label: '960 header styles',
    });
    await expectBoxParity(appHeader, designHeader, {
      width: false,
      height: true,
      label: '960 header height',
    });
    await expectStyleParity(appMain, designMain, {
      props: ['paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft'],
      label: '960 main padding',
    });
    await expectLeftOf(appSidebar, appMain, { gap: 0, label: '960 sidebar left of main' });
    await expectNoHorizontalOverflow(page);
    await expectNoInnerHorizontalOverflow([appBody, appMain, appSidebar], {
      label: '960 shell inner overflow',
    });

    // ≤720: reference stacks app-body, makes sidebar a full-width horizontal row.
    await openResponsiveDesign(NARROW_VIEWPORT);
    await expectStyleParity(appSidebar, designSidebar, {
      props: [
        'width',
        'display',
        'flexDirection',
        'gap',
        'paddingTop',
        'paddingRight',
        'paddingBottom',
        'paddingLeft',
        'backgroundColor',
        'overflowX',
      ],
      label: '720 sidebar row styles',
    });
    await expectBoxParity(appSidebar, designSidebar, {
      width: true,
      height: false,
      label: '720 sidebar full width',
    });
    await expectStyleParity(appBody, designBody, {
      props: ['display', 'flexDirection'],
      label: '720 app body column layout',
    });
    await expectAbove(appSidebar, appMain, { gap: 0, label: '720 sidebar above main' });
    await expectStyleParity(appHeader, designHeader, {
      props: ['height', 'paddingLeft', 'paddingRight', 'backgroundColor'],
      label: '720 header styles',
    });
    await expectBoxParity(appHeader, designHeader, {
      width: false,
      height: true,
      label: '720 header height',
    });
    await expectStyleParity(appMain, designMain, {
      props: ['paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft'],
      label: '720 main padding',
    });

    const appNavItems = appSidebar.locator('a, button');
    const designNavItems = designPage.locator('.sidebar .nav-item');
    await expectSameRow([appNavItems.nth(0), appNavItems.nth(1)], {
      label: '720 sidebar nav items share a row',
    });
    await expectLeftOf(appNavItems.nth(0), appNavItems.nth(1), {
      label: '720 sidebar nav item order',
    });

    const [appNav0, appNav1] = await Promise.all([
      boxOf(appNavItems.nth(0)),
      boxOf(appNavItems.nth(1)),
    ]);
    const [designNav0, designNav1] = await Promise.all([
      boxOf(designNavItems.nth(0)),
      boxOf(designNavItems.nth(1)),
    ]);
    expect(
      Math.abs(
        (appNav1.x - (appNav0.x + appNav0.width)) -
          (designNav1.x - (designNav0.x + designNav0.width)),
      ),
      '720 sidebar horizontal nav gap matches reference',
    ).toBeLessThanOrEqual(2);
    await expectNoHorizontalOverflow(page);
    await expectNoInnerHorizontalOverflow([appBody, appMain, appSidebar], {
      label: '720 shell inner overflow',
    });

    // 360px: same horizontal shell must remain inside the viewport without page overflow.
    await openResponsiveDesign(MOBILE_VIEWPORT);
    await expectStyleParity(appSidebar, designSidebar, {
      props: [
        'width',
        'display',
        'flexDirection',
        'paddingTop',
        'paddingRight',
        'paddingBottom',
        'paddingLeft',
        'backgroundColor',
        'overflowX',
      ],
      label: '360 sidebar styles',
    });
    await expectBoxParity(appSidebar, designSidebar, {
      width: true,
      height: false,
      label: '360 sidebar width',
    });
    await expectStyleParity(appMain, designMain, {
      props: ['paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft'],
      label: '360 main padding',
    });
    await expectAbove(appSidebar, appMain, { gap: 0, label: '360 sidebar above main' });
    await expectSameRow([appNavItems.nth(0), appNavItems.nth(1)], {
      label: '360 sidebar nav items share a row',
    });
    await expectLeftOf(appNavItems.nth(0), appNavItems.nth(1), {
      label: '360 sidebar nav item order',
    });
    await expectWithinViewport(page, appHeader, { label: '360 header inside viewport' });
    await expectWithinViewport(page, appSidebar, { label: '360 sidebar inside viewport' });

    const mainBox = await boxOf(appMain);

    expect(mainBox.x, '360 main left edge').toBeGreaterThanOrEqual(-2);
    expect(mainBox.x + mainBox.width, '360 main right edge').toBeLessThanOrEqual(
      MOBILE_VIEWPORT.width + 2,
    );
    await expectNoHorizontalOverflow(page);
    await expectNoInnerHorizontalOverflow([appBody, appMain, appSidebar], {
      label: '360 shell inner overflow',
    });

    // Responsive form grids: reference collapses .form-columns at <=960 and
    // .two-col-row at <=720 to a single column.
    const createRoute = `/modules/${String(workspace.module.id)}/launches/new`;

    function launchCreateGrid(firstLabel: string, secondLabel: string): Locator {
      const createPage = page.getByTestId('launch-create-page');

      return createPage
        .locator('form div')
        .filter({ has: page.getByLabel(firstLabel, { exact: true }) })
        .filter({ has: page.getByLabel(secondLabel, { exact: true }) })
        .last();
    }

    await page.setViewportSize(COMPACT_VIEWPORT);
    await designPage.setViewportSize(COMPACT_VIEWPORT);
    await openDesignFile(designPage, designServer, '01-launch-create.html');
    await goApp(page, createRoute);

    const formColumns = launchCreateGrid('Название запуска', 'Описание запуска');
    const dateRow = launchCreateGrid('Дата начала', 'Дата окончания');
    const designFormColumns = designPage.locator('.form-columns');
    const designTwoColRow = designPage.locator('.form-columns .two-col-row');

    await expectGridParity(formColumns, designFormColumns, {
      minTracks: 1,
      maxTracks: 1,
      label: '960 form columns collapse to one track',
    });
    await expectGridParity(dateRow, designTwoColRow, {
      minTracks: 2,
      maxTracks: 2,
      label: '960 two-column row stays two tracks',
    });

    await page.setViewportSize(NARROW_VIEWPORT);
    await designPage.setViewportSize(NARROW_VIEWPORT);

    await expectGridParity(formColumns, designFormColumns, {
      minTracks: 1,
      maxTracks: 1,
      label: '720 form columns stay one track',
    });
    await expectGridParity(dateRow, designTwoColRow, {
      minTracks: 1,
      maxTracks: 1,
      label: '720 two-column row collapses to one track',
    });
  });

  test('[DS04] shared components — buttons, fields, badges, cards, tabs, menu and dialog match reference styles', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const workspace = await seedDesignWorkspace();
    await openDesignApp(page, workspace.account, '/modules');

    // Primary button and base typography tokens come from screen 01.
    await openDesignFile(designPage, designServer, '01-launch-create.html');
    const appPrimary = page.getByTestId('create-module');
    const designPrimary = designPage.locator('.form-actions .btn-primary');

    await expectStyleParity(appPrimary, designPrimary, {
      props: BUTTON_PROPS,
      label: 'primary button',
    });
    await expectBoxParity(appPrimary, designPrimary, {
      width: false,
      height: true,
      label: 'primary button height',
    });

    // Materials screen: secondary button, icon button, panel/card surface.
    await goApp(
      page,
      `/modules/${String(workspace.module.id)}/launches/${String(workspace.launch.id)}/materials`,
    );
    await openDesignFile(designPage, designServer, '17-materials-material-menu.html');

    const appSecondary = page.getByTestId('add-section');
    const designSecondary = designPage.locator('.toolbar-actions .btn-secondary');

    await expectStyleParity(appSecondary, designSecondary, {
      props: BUTTON_PROPS,
      label: 'secondary button',
    });
    await expectBoxParity(appSecondary, designSecondary, {
      width: false,
      height: true,
      label: 'secondary button height',
    });
    await expectVisualOrderParity(
      appSecondary.locator('img'),
      appSecondary.locator('span'),
      designSecondary.locator('img'),
      designSecondary.locator('span'),
      {
        axis: 'horizontal',
        label: 'secondary button icon before label',
      },
    );

    const appIconButton = page.locator('[data-testid^="material-menu-"]').first();
    const designIconButton = designPage.locator('.material-row .icon-btn-bordered').first();

    await expectStyleParity(appIconButton, designIconButton, {
      props: [
        'display',
        'alignItems',
        'justifyContent',
        'width',
        'height',
        'paddingTop',
        'paddingRight',
        'paddingBottom',
        'paddingLeft',
        'backgroundColor',
        'borderTopWidth',
        'borderRightWidth',
        'borderBottomWidth',
        'borderLeftWidth',
        'borderTopStyle',
        'borderTopColor',
        'borderTopLeftRadius',
        'borderTopRightRadius',
        'borderBottomRightRadius',
        'borderBottomLeftRadius',
      ],
      label: 'icon button',
    });
    await expectBoxParity(appIconButton, designIconButton, {
      width: true,
      height: true,
      label: 'icon button bounds',
    });

    const appSectionCard = page.locator('[data-testid^="section-card-"]').first();
    const designSectionCard = designPage.locator('.sections-stack .section-group-card').first();

    await expectStyleParity(appSectionCard, designSectionCard, {
      props: [
        'display',
        'flexDirection',
        'gap',
        'paddingTop',
        'paddingRight',
        'paddingBottom',
        'paddingLeft',
        'backgroundColor',
        'borderTopWidth',
        'borderRightWidth',
        'borderBottomWidth',
        'borderLeftWidth',
        'borderTopStyle',
        'borderTopColor',
        'borderTopLeftRadius',
        'borderTopRightRadius',
        'borderBottomRightRadius',
        'borderBottomLeftRadius',
      ],
      label: 'panel/card surface',
    });

    // Overview screen: tabs + status badge.
    await goApp(
      page,
      `/modules/${String(workspace.module.id)}/launches/${String(workspace.launch.id)}`,
    );
    await openDesignFile(designPage, designServer, '03-launch-overview.html');

    const appTabs = page.getByRole('navigation', { name: 'Разделы запуска', exact: true });
    const designTabs = designPage.locator('.tabs');

    await expectStyleParity(appTabs, designTabs, {
      props: [
        'display',
        'alignItems',
        'gap',
        'height',
        'borderBottomWidth',
        'borderBottomStyle',
        'borderBottomColor',
        'overflowX',
      ],
      label: 'top tabs container',
    });

    const appActiveTab = appTabs.getByRole('link', { name: 'Основные сведения', exact: true });
    const designActiveTab = designPage.locator('.tabs .tab.is-active');

    await expectStyleParity(appActiveTab, designActiveTab, {
      props: [
        'display',
        'alignItems',
        'height',
        'paddingTop',
        'paddingRight',
        'paddingBottom',
        'paddingLeft',
        'whiteSpace',
        'fontSize',
        'fontWeight',
        'lineHeight',
        'color',
        'borderBottomWidth',
        'borderBottomStyle',
        'borderBottomColor',
      ],
      label: 'active top tab',
    });
    await expectBoxParity(appActiveTab, designActiveTab, {
      width: false,
      height: true,
      label: 'active top tab height',
    });

    const appDraftBadge = page
      .getByTestId('launch-overview-page')
      .getByText('Черновик', { exact: true });
    const designDraftBadge = designPage.locator('.badge.badge-draft');

    await expectStyleParity(appDraftBadge, designDraftBadge, {
      props: [
        'display',
        'alignItems',
        'justifyContent',
        'height',
        'paddingTop',
        'paddingRight',
        'paddingBottom',
        'paddingLeft',
        'whiteSpace',
        'fontSize',
        'fontWeight',
        'lineHeight',
        'backgroundColor',
        'color',
        'borderTopLeftRadius',
        'borderTopRightRadius',
        'borderBottomRightRadius',
        'borderBottomLeftRadius',
      ],
      label: 'status badge',
    });
    await expectBoxParity(appDraftBadge, designDraftBadge, {
      width: false,
      height: true,
      label: 'status badge height',
    });

    // Notes dialog: input/select/textarea/field labels, ghost/primary buttons, modal and backdrop.
    await goApp(
      page,
      `/modules/${String(workspace.module.id)}/launches/${String(workspace.launch.id)}/notes`,
    );
    await openDesignFile(designPage, designServer, '22-notes-create.html');

    await page.getByTestId('create-note').click();

    const appDialog = page.getByRole('dialog', { name: 'Создать заметку', exact: true });
    const designDialog = designPage.locator('.modal-dialog.is-wide');
    const appBackdrop = appDialog.locator('..');
    const designBackdrop = designPage.locator('.modal-backdrop');

    await expect(appDialog).toBeVisible();
    await expectStyleParity(appBackdrop, designBackdrop, {
      props: [
        'position',
        'display',
        'alignItems',
        'justifyContent',
        'paddingTop',
        'paddingRight',
        'paddingBottom',
        'paddingLeft',
        'backgroundColor',
      ],
      label: 'dialog backdrop',
    });
    await expectBoxParity(appBackdrop, designBackdrop, {
      width: true,
      height: true,
      label: 'dialog backdrop bounds',
    });
    await expectStyleParity(appDialog, designDialog, {
      props: [
        'display',
        'flexDirection',
        'gap',
        'width',
        'maxWidth',
        'maxHeight',
        'overflowY',
        'paddingTop',
        'paddingRight',
        'paddingBottom',
        'paddingLeft',
        'backgroundColor',
        'borderTopWidth',
        'borderTopStyle',
        'borderTopColor',
        'borderTopLeftRadius',
        'borderTopRightRadius',
        'borderBottomRightRadius',
        'borderBottomLeftRadius',
        'boxShadow',
      ],
      label: 'notes dialog surface',
    });
    await expectBoxParity(appDialog, designDialog, {
      width: true,
      height: false,
      label: 'notes dialog width',
    });
    await expectWithinViewport(page, appDialog, { label: 'notes dialog inside viewport' });
    await expectCenteredHorizontally(page, appDialog, { label: 'notes dialog centered' });

    // Text field: wrapper, label, control box and input typography.
    const appTitleInput = appDialog.getByLabel('Заголовок', { exact: true });
    const designTitleInput = designPage.locator('#n-title');
    const appTitleField = appTitleInput.locator('xpath=../..');
    const designTitleField = designTitleInput.locator('xpath=../..');
    const appTitleLabel = appDialog.locator('label').filter({ hasText: /^Заголовок$/ });
    const designTitleLabel = designPage.locator('label[for="n-title"]');
    const appTitleControl = appTitleInput.locator('..');
    const designTitleControl = designTitleInput.locator('..');

    await expectStyleParity(appTitleField, designTitleField, {
      props: ['display', 'flexDirection', 'gap'],
      label: 'text field wrapper',
    });
    await expectStyleParity(appTitleLabel, designTitleLabel, {
      props: ['display', 'fontSize', 'fontWeight', 'lineHeight', 'color'],
      label: 'form field label',
    });
    await expectStyleParity(appTitleControl, designTitleControl, {
      props: [
        'display',
        'alignItems',
        'gap',
        'height',
        'paddingTop',
        'paddingRight',
        'paddingBottom',
        'paddingLeft',
        'backgroundColor',
        'borderTopWidth',
        'borderRightWidth',
        'borderBottomWidth',
        'borderLeftWidth',
        'borderTopStyle',
        'borderTopColor',
        'borderTopLeftRadius',
        'borderTopRightRadius',
        'borderBottomRightRadius',
        'borderBottomLeftRadius',
      ],
      label: 'input box',
    });
    await expectBoxParity(appTitleControl, designTitleControl, {
      width: false,
      height: true,
      label: 'input height',
    });
    await expectStyleParity(appTitleInput, designTitleInput, {
      props: ['fontFamily', 'fontSize', 'fontWeight', 'lineHeight', 'color'],
      label: 'input typography',
    });

    // Select field: label + control box (reference wraps select in input-box).
    const appPrioritySelect = appDialog.getByLabel('Приоритет', { exact: true });
    const designPrioritySelect = designPage.locator('#n-prio');
    const appPriorityLabel = appDialog.locator('label').filter({ hasText: /^Приоритет$/ });
    const designPriorityLabel = designPage.locator('label[for="n-prio"]');
    const designPriorityControl = designPrioritySelect.locator('..');

    await expectStyleParity(appPriorityLabel, designPriorityLabel, {
      props: ['display', 'fontSize', 'fontWeight', 'lineHeight', 'color'],
      label: 'select field label',
    });
    await expectStyleParity(appPrioritySelect, designPriorityControl, {
      props: [
        'height',
        'paddingTop',
        'paddingRight',
        'paddingBottom',
        'paddingLeft',
        'backgroundColor',
        'borderTopWidth',
        'borderRightWidth',
        'borderBottomWidth',
        'borderLeftWidth',
        'borderTopStyle',
        'borderTopColor',
        'borderTopLeftRadius',
        'borderTopRightRadius',
        'borderBottomRightRadius',
        'borderBottomLeftRadius',
      ],
      label: 'select control box',
    });
    await expectStyleParity(appPrioritySelect, designPrioritySelect, {
      props: ['fontFamily', 'fontSize', 'fontWeight', 'lineHeight', 'color'],
      label: 'select typography',
    });
    await expectBoxParity(appPrioritySelect, designPriorityControl, {
      width: false,
      height: true,
      label: 'select height',
    });

    // Textarea: reference resize:vertical; product deviation allows resize:none.
    const appContentTextarea = appDialog.getByLabel('Что произошло', { exact: true });
    const designContentTextarea = designPage.locator('#n-what');
    const appContentLabel = appDialog.locator('label').filter({ hasText: /^Что произошло$/ });
    const designContentLabel = designPage.locator('label[for="n-what"]');

    await expectStyleParity(appContentLabel, designContentLabel, {
      props: ['display', 'fontSize', 'fontWeight', 'lineHeight', 'color'],
      label: 'textarea label',
    });
    await expectStyleParity(appContentTextarea, designContentTextarea, {
      props: [
        'minHeight',
        'paddingTop',
        'paddingRight',
        'paddingBottom',
        'paddingLeft',
        'fontFamily',
        'fontSize',
        'fontWeight',
        'lineHeight',
        'color',
        'backgroundColor',
        'borderTopWidth',
        'borderRightWidth',
        'borderBottomWidth',
        'borderLeftWidth',
        'borderTopStyle',
        'borderTopColor',
        'borderTopLeftRadius',
        'borderTopRightRadius',
        'borderBottomRightRadius',
        'borderBottomLeftRadius',
        'resize',
      ],
      overrides: { resize: 'none' },
      label: 'textarea control',
    });

    // Ghost + primary modal actions and their geometry.
    const appCancel = appDialog.getByRole('button', { name: 'Отмена', exact: true });
    const appSubmit = appDialog.getByRole('button', { name: 'Сохранить', exact: true });
    const designCancel = designPage.locator('.modal-dialog .modal-footer .btn-ghost');
    const designSubmit = designPage.locator('.modal-dialog .modal-footer .btn-primary');
    const [designCancelBox, designSubmitBox] = await Promise.all([
      boxOf(designCancel),
      boxOf(designSubmit),
    ]);
    const designDialogActionGap = designSubmitBox.x - (designCancelBox.x + designCancelBox.width);

    await expectStyleParity(appCancel, designCancel, {
      props: BUTTON_PROPS,
      label: 'ghost button',
    });
    await expectBoxParity(appCancel, designCancel, {
      width: false,
      height: true,
      label: 'ghost button height',
    });
    await expectStyleParity(appSubmit, designSubmit, {
      props: BUTTON_PROPS,
      label: 'primary dialog button',
    });
    await expectBoxParity(appSubmit, designSubmit, {
      width: false,
      height: true,
      label: 'primary dialog button height',
    });
    await expectLeftOf(appCancel, appSubmit, {
      gap: designDialogActionGap,
      label: 'dialog footer action gap',
    });
    await expectContained(appCancel, appDialog, { label: 'cancel inside dialog' });
    await expectContained(appSubmit, appDialog, { label: 'submit inside dialog' });

    await appCancel.click();
    await expect(appDialog).toBeHidden();

    // Form screen: segmented tabs.
    await goApp(
      page,
      `/modules/${String(workspace.module.id)}/launches/${String(workspace.launch.id)}/form`,
    );
    await openDesignFile(designPage, designServer, '07-launch-form-passport.html');

    const appFormPage = page.getByTestId('launch-form-page');
    const appSegmented = appFormPage.getByRole('tablist');
    const designSegmented = designPage.locator('.segmented-tabs');
    const designSegmentedLabel = await designSegmented.getAttribute('aria-label');
    const designSegmentedLabelledBy = await designSegmented.getAttribute('aria-labelledby');

    expect(designSegmentedLabel, 'reference tablist has no accessible name').toBeNull();
    expect(designSegmentedLabelledBy, 'reference tablist is not aria-labelledby').toBeNull();
    expect(
      await appSegmented.getAttribute('aria-label'),
      'segmented tablist matches reference unnamed tablist',
    ).toBe(designSegmentedLabel);
    expect(
      await appSegmented.getAttribute('aria-labelledby'),
      'segmented tablist has no extra aria-labelledby relative to reference',
    ).toBe(designSegmentedLabelledBy);

    await expectStyleParity(appSegmented, designSegmented, {
      props: [
        'display',
        'alignItems',
        'gap',
        'paddingTop',
        'paddingRight',
        'paddingBottom',
        'paddingLeft',
        'backgroundColor',
        'borderTopWidth',
        'borderRightWidth',
        'borderBottomWidth',
        'borderLeftWidth',
        'borderTopStyle',
        'borderTopColor',
        'borderTopLeftRadius',
        'borderTopRightRadius',
        'borderBottomRightRadius',
        'borderBottomLeftRadius',
      ],
      label: 'segmented tabs container',
    });

    const appActiveSegment = appSegmented.getByText('1. Паспорт', { exact: true });
    const designActiveSegment = designPage.locator('.segmented-tabs .segmented-tab.is-active');

    await expectStyleParity(appActiveSegment, designActiveSegment, {
      props: [
        'display',
        'alignItems',
        'gap',
        'height',
        'paddingTop',
        'paddingRight',
        'paddingBottom',
        'paddingLeft',
        'fontSize',
        'fontWeight',
        'lineHeight',
        'color',
        'backgroundColor',
        'borderTopWidth',
        'borderTopStyle',
        'borderTopLeftRadius',
        'borderTopRightRadius',
        'borderBottomRightRadius',
        'borderBottomLeftRadius',
        'boxShadow',
      ],
      label: 'active segmented tab',
    });
    await expectBoxParity(appActiveSegment, designActiveSegment, {
      width: false,
      height: true,
      label: 'active segmented tab height',
    });
  });

  test('[DS05] accessibility and focus geometry — labels, visible focus, menu and 360px dialog fit', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const workspace = await seedDesignWorkspace();
    await openDesignApp(
      page,
      workspace.account,
      `/modules/${String(workspace.module.id)}/launches/${String(workspace.launch.id)}`,
    );

    await expect(
      page.getByRole('heading', { level: 1, name: workspace.launch.title, exact: true }),
    ).toBeVisible();

    // Reference labels come from the real 04 menu screen.
    await openDesignFile(designPage, designServer, '04-launch-actions-menu.html');

    const designSidebarLabels = (await designPage.locator('.sidebar .nav-item').allTextContents()).map(
      normalizedText,
    );
    const designTabLabels = (await designPage.locator('.tabs .tab').allTextContents()).map(
      normalizedText,
    );
    const designActionTrigger = designPage.locator('.action-menu-anchor .btn').first();
    const designMenu = designPage.locator('.dropdown-menu');
    const designMenuLabels = (
      await designMenu.locator('[role="menuitem"]').allTextContents()
    ).map(normalizedText);
    const actionTriggerLabel = normalizedText(await designActionTrigger.innerText());
    const [designTriggerBox, designMenuBox] = await Promise.all([
      boxOf(designActionTrigger),
      boxOf(designMenu),
    ]);
    const designMenuGap = designMenuBox.y - (designTriggerBox.y + designTriggerBox.height);

    const appSidebar = page.getByRole('navigation', { name: 'Основная навигация', exact: true });
    const appTabs = page.getByRole('navigation', { name: 'Разделы запуска', exact: true });
    const actionTrigger = page.getByRole('button', { name: actionTriggerLabel, exact: true });

    await expect(appSidebar).toBeVisible();
    await expect(appTabs).toBeVisible();
    await expect(actionTrigger).toBeVisible();
    await expectVisualOrderParity(
      actionTrigger.locator('img'),
      actionTrigger.locator('span'),
      designActionTrigger.locator('img'),
      designActionTrigger.locator('span'),
      {
        axis: 'horizontal',
        label: 'launch actions trigger icon before label',
      },
    );

    // Sidebar control names match the reference sidebar labels.
    const appSidebarControlCount =
      (await appSidebar.getByRole('link').count()) +
      (await appSidebar.getByRole('button').count());
    expect(appSidebarControlCount, 'sidebar control count').toBe(designSidebarLabels.length);

    for (const label of designSidebarLabels) {
      const link = appSidebar.getByRole('link', { name: label, exact: true });
      const button = appSidebar.getByRole('button', { name: label, exact: true });
      const control = (await link.count()) > 0 ? link : button;

      await expect(control, `sidebar control "${label}"`).toBeVisible();
    }

    // Workspace tab names and active state match the reference tabs.
    const appTabCount = await appTabs.getByRole('link').count();
    expect(appTabCount, 'workspace tab count').toBe(designTabLabels.length);

    for (const label of designTabLabels) {
      await expect(
        appTabs.getByRole('link', { name: label, exact: true }),
        `workspace tab "${label}"`,
      ).toBeVisible();
    }

    await expect(
      appTabs.getByRole('link', { name: 'Основные сведения', exact: true }),
    ).toHaveAttribute('aria-current', 'page');

    // Desktop sidebar containment and visible keyboard focus on shell/workspace controls.
    const sidebarControls = appSidebar.locator('a, button');

    for (let index = 0; index < designSidebarLabels.length; index += 1) {
      await expectContained(sidebarControls.nth(index), appSidebar, {
        label: `desktop sidebar control ${String(index)} containment`,
      });
    }

    await page.reload();
    await page.waitForLoadState('networkidle');

    await expectKeyboardTabStops(page, [
      {
        locator: appSidebar.getByRole('link', { name: 'Модули', exact: true }),
        label: 'sidebar Модули link',
      },
      { locator: actionTrigger, label: 'actions trigger' },
      {
        locator: appTabs.getByRole('link', { name: 'Форма запуска', exact: true }),
        label: 'workspace Форма запуска tab',
      },
    ]);
    await tabUntilFocused(page, actionTrigger, {
      key: 'Shift+Tab',
      label: 'actions trigger',
      maxSteps: 20,
    });

    // APG menu ArrowDown-to-first-item behavior is product behavior beyond the
    // static reference, so it is checked separately from design parity.
    await page.keyboard.press('ArrowDown');

    const appMenu = page.getByRole('menu');

    await expect(appMenu).toBeVisible();
    await expect(appMenu.getByRole('menuitem')).toHaveCount(designMenuLabels.length);

    for (const label of designMenuLabels) {
      await expect(
        appMenu.getByRole('menuitem', { name: label, exact: true }),
        `menu item "${label}"`,
      ).toBeVisible();
    }

    await expectAbove(actionTrigger, appMenu, {
      gap: designMenuGap,
      label: 'menu placed below trigger',
    });
    await expectWithinViewport(page, appMenu, { label: 'desktop menu inside viewport' });

    const menuItems = appMenu.getByRole('menuitem');

    for (let index = 0; index < designMenuLabels.length; index += 1) {
      await expectContained(menuItems.nth(index), appMenu, {
        label: `menu item ${String(index)} containment`,
      });
    }

    await expect(menuItems.first()).toBeFocused();
    await expectKeyboardFocusOutline(menuItems.first(), 'first menu item');
    await expectNoHorizontalOverflow(page);

    await page.keyboard.press('Escape');
    await expect(appMenu).toBeHidden();
    await expect(actionTrigger).toBeFocused();

    // Delete confirmation labels come from the reference 06 screen.
    await openDesignFile(designPage, designServer, '06-launch-delete-confirmation.html');

    const designDialogTitle = normalizedText(
      await designPage.locator('.modal-dialog .modal-title').innerText(),
    );
    const designDialogActionLabels = (
      await designPage.locator('.modal-dialog .modal-footer .btn').allTextContents()
    ).map(normalizedText);
    const designDialogCloseLabel = await designPage
      .locator('.modal-dialog .modal-close')
      .getAttribute('aria-label');

    expect(designDialogActionLabels.length, 'reference dialog action count').toBe(2);
    expect(designDialogCloseLabel, 'reference dialog close label').toBeTruthy();

    // 360px: sidebar/menu containment and dialog viewport fit.
    await page.setViewportSize(MOBILE_VIEWPORT);

    const mobileSidebarBox = await boxOf(appSidebar);

    expect(mobileSidebarBox.x, '360 sidebar left edge').toBeGreaterThanOrEqual(-2);
    expect(mobileSidebarBox.x + mobileSidebarBox.width, '360 sidebar right edge').toBeLessThanOrEqual(
      MOBILE_VIEWPORT.width + 2,
    );
    await expectNoHorizontalOverflow(page);
    await expectNoInnerHorizontalOverflow([page.locator('#main-content'), appSidebar], {
      label: '360 shell inner overflow',
    });

    await actionTrigger.click();
    await expect(appMenu).toBeVisible();
    await expectWithinViewport(page, appMenu, { label: '360 menu inside viewport' });

    for (let index = 0; index < designMenuLabels.length; index += 1) {
      await expectContained(menuItems.nth(index), appMenu, {
        label: `360 menu item ${String(index)} containment`,
      });
    }

    await expectNoHorizontalOverflow(page);

    await appMenu.getByRole('menuitem', { name: 'Удалить запуск', exact: true }).click();

    const appDialog = page.getByRole('dialog');
    const dialogHeading = appDialog.getByRole('heading', { level: 2 });
    const dialogTitlePrefix = designDialogTitle.replace(/[?？]\s*$/u, '');

    await expect(appDialog).toBeVisible();
    await expect(appDialog).toHaveAccessibleName(/Удалить запуск/);
    await expect(dialogHeading).toContainText(dialogTitlePrefix);

    const [cancelLabel, confirmLabel] = designDialogActionLabels;

    expect(cancelLabel, 'reference cancel label').toBeTruthy();
    expect(confirmLabel, 'reference confirm label').toBeTruthy();

    const appCancel = appDialog.getByRole('button', { name: cancelLabel ?? '', exact: true });
    const appConfirm = appDialog.getByRole('button', { name: confirmLabel ?? '', exact: true });
    const closeControl = appDialog
      .getByRole('link', { name: designDialogCloseLabel ?? '', exact: true })
      .or(appDialog.getByRole('button', { name: designDialogCloseLabel ?? '', exact: true }));

    await expect(appCancel).toBeVisible();
    await expect(appConfirm).toBeVisible();
    await expect(closeControl, 'dialog close control uses reference label').toBeVisible();

    await expectWithinViewport(page, appDialog, {
      label: '360 dialog stays inside viewport',
    });
    await expectCenteredHorizontally(page, appDialog, { label: '360 dialog centered' });
    await expectContained(appCancel, appDialog, { label: 'cancel inside dialog' });
    await expectContained(appConfirm, appDialog, { label: 'confirm inside dialog' });

    const designConfirm = designPage
      .locator('.modal-dialog .modal-footer .btn')
      .filter({ hasText: confirmLabel ?? '' });

    await expectVisualOrderParity(
      appConfirm.locator('img'),
      appConfirm.locator('span'),
      designConfirm.locator('img'),
      designConfirm.locator('span'),
      {
        axis: 'horizontal',
        label: 'delete dialog confirm action icon before label',
      },
    );
    await expectNoHorizontalOverflow(page);

    await tabUntilFocused(page, appCancel, {
      label: 'dialog cancel button',
      maxSteps: 8,
    });
    await expectKeyboardFocusOutline(appCancel, 'dialog cancel button');
    await tabUntilFocused(page, appConfirm, {
      label: 'dialog confirm button',
      maxSteps: 8,
    });
    await expectKeyboardFocusOutline(appConfirm, 'dialog confirm button');

    await page.keyboard.press('Tab');
    await expect(appDialog.locator(':focus')).toHaveCount(1);

    await page.keyboard.press('Escape');
    await expect(appDialog).toBeHidden();

    // Reference inputs signal focus through border color (styles.css
    // .input-box:focus-within and .textarea:focus), not a global outline.
    await goApp(
      page,
      `/modules/${String(workspace.module.id)}/launches/${String(workspace.launch.id)}/notes`,
    );
    await openDesignFile(designPage, designServer, '22-notes-create.html');
    await page.getByTestId('create-note').click();

    const notesDialog = page.getByRole('dialog', { name: 'Создать заметку', exact: true });
    await expect(notesDialog).toBeVisible();

    const appTitleInput = notesDialog.getByLabel('Заголовок', { exact: true });
    const designTitleInput = designPage.locator('#n-title');
    const designTitleControl = designTitleInput.locator('..');
    const designTitleUnfocused = await designTitleControl.evaluate(
      (element) => getComputedStyle(element).borderTopColor,
    );
    const focusedBorderColor = 'rgb(20, 20, 20)';
    await designTitleInput.click();
    await expect
      .poll(() =>
        designTitleControl.evaluate((element) => getComputedStyle(element).borderTopColor),
      )
      .toBe(focusedBorderColor);
    const designTitleFocused = await designTitleControl.evaluate(
      (element) => getComputedStyle(element).borderTopColor,
    );
    expect(designTitleFocused, 'reference input focus changes border color').not.toBe(
      designTitleUnfocused,
    );
    await appTitleInput.click();
    const appTitleControl = appTitleInput.locator('..');
    await expect(appTitleControl).toBeVisible();
    await expect
      .poll(() =>
        appTitleControl.evaluate((element) => getComputedStyle(element).borderTopColor),
      )
      .toBe(focusedBorderColor);

    const appTextarea = notesDialog.getByLabel('Что произошло', { exact: true });
    const designTextarea = designPage.locator('#n-what');
    const designTextareaUnfocused = await designTextarea.evaluate(
      (element) => getComputedStyle(element).borderTopColor,
    );
    await designTextarea.click();
    await expect
      .poll(() =>
        designTextarea.evaluate((element) => getComputedStyle(element).borderTopColor),
      )
      .toBe(focusedBorderColor);
    const designTextareaFocused = await designTextarea.evaluate(
      (element) => getComputedStyle(element).borderTopColor,
    );
    expect(designTextareaFocused, 'reference textarea focus changes border color').not.toBe(
      designTextareaUnfocused,
    );
    await appTextarea.click();
    await expect
      .poll(() =>
        appTextarea.evaluate((element) => getComputedStyle(element).borderTopColor),
      )
      .toBe(focusedBorderColor);

    await page.keyboard.press('Escape');
    await expect(notesDialog).toBeHidden();
  });
});
