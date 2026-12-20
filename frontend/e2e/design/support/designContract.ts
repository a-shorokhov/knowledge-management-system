import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { expect, type Locator, type Page, type Route } from '@playwright/test';

import type { DesignReferenceServer } from './designServer';

export const DESIGN_VIEWPORT = { width: 1440, height: 900 } as const;
export const COMPACT_VIEWPORT = { width: 960, height: 900 } as const;
export const NARROW_VIEWPORT = { width: 720, height: 900 } as const;
export const MOBILE_VIEWPORT = { width: 360, height: 800 } as const;

export const STYLE_GROUPS = {
  typography: [
    'fontFamily',
    'fontSize',
    'fontWeight',
    'fontStyle',
    'lineHeight',
    'letterSpacing',
    'textAlign',
    'textTransform',
    'color',
  ],
  surface: [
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
    'boxShadow',
  ],
  spacing: [
    'paddingTop',
    'paddingRight',
    'paddingBottom',
    'paddingLeft',
    'marginTop',
    'marginRight',
    'marginBottom',
    'marginLeft',
  ],
  layout: [
    'display',
    'flexDirection',
    'flexWrap',
    'alignItems',
    'justifyContent',
    'gap',
    'rowGap',
    'columnGap',
    'position',
    'overflowX',
    'overflowY',
  ],
  control: [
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
    'borderTopStyle',
    'borderTopColor',
    'borderTopLeftRadius',
    'borderTopRightRadius',
    'borderBottomRightRadius',
    'borderBottomLeftRadius',
    'paddingTop',
    'paddingRight',
    'paddingBottom',
    'paddingLeft',
  ],
} as const;

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface StyleParityOptions {
  props: readonly string[];
  tolerancePx?: number;
  /** Expected app value for a property where product behavior intentionally differs. */
  overrides?: Readonly<Record<string, string>>;
  label?: string;
}

function normalizeCssValue(property: string, raw: string): string {
  const compact = raw.trim().replace(/\s+/g, ' ');

  if (property === 'fontFamily') {
    return compact.replace(/["']/g, '').replace(/\s*,\s*/g, ', ').toLowerCase();
  }

  if (property === 'boxShadow') {
    return compact.replace(/,\s*/g, ', ').toLowerCase();
  }

  return compact;
}

function pxValue(value: string): number | null {
  const match = /^(-?\d+(?:\.\d+)?)px$/.exec(value);
  return match ? Number(match[1]) : null;
}

function styleValuesMatch(
  property: string,
  expectedRaw: string,
  actualRaw: string,
  tolerancePx: number,
): boolean {
  const expected = normalizeCssValue(property, expectedRaw);
  const actual = normalizeCssValue(property, actualRaw);

  if (expected === actual) {
    return true;
  }

  if (tolerancePx > 0) {
    const expectedPx = pxValue(expected);
    const actualPx = pxValue(actual);

    if (expectedPx !== null && actualPx !== null) {
      return Math.abs(expectedPx - actualPx) <= tolerancePx;
    }
  }

  return false;
}

const EXTERNAL_FONT_ROUTE = /^https:\/\/fonts\.(googleapis|gstatic)\.com\//;
const LOCAL_INTER_FONT_DIRS = [
  path.resolve(process.cwd(), 'src/assets/fonts'),
  path.resolve(process.cwd(), 'frontend/src/assets/fonts'),
];

function localInterFontPath(fileName: string): string {
  const directory = LOCAL_INTER_FONT_DIRS.find((candidate) => existsSync(candidate));

  if (directory === undefined) {
    throw new Error('Local Inter font assets are missing (expected src/assets/fonts).');
  }

  return path.join(directory, fileName);
}

const LOCAL_INTER_FONT_CSS = `
@font-face {
  font-family: 'Inter';
  font-style: normal;
  font-weight: 400 800;
  font-display: swap;
  src: url(https://fonts.gstatic.com/kms-local/inter-cyrillic.woff2) format('woff2');
  unicode-range: U+0301, U+0400-045F, U+0490-0491, U+04B0-04B1, U+2116;
}
@font-face {
  font-family: 'Inter';
  font-style: normal;
  font-weight: 400 800;
  font-display: swap;
  src: url(https://fonts.gstatic.com/kms-local/inter-latin.woff2) format('woff2');
  unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD;
}
`;

async function serveLocalReferenceFonts(route: Route): Promise<void> {
  const requestUrl = new URL(route.request().url());

  if (requestUrl.hostname === 'fonts.googleapis.com') {
    await route.fulfill({
      status: 200,
      headers: {
        'access-control-allow-origin': '*',
        'content-type': 'text/css; charset=utf-8',
      },
      body: LOCAL_INTER_FONT_CSS,
    });
    return;
  }

  if (requestUrl.hostname === 'fonts.gstatic.com') {
    const fileName = requestUrl.pathname.endsWith('/inter-cyrillic.woff2')
      ? 'inter-cyrillic.woff2'
      : requestUrl.pathname.endsWith('/inter-latin.woff2')
        ? 'inter-latin.woff2'
        : null;

    if (fileName !== null) {
      await route.fulfill({
        status: 200,
        headers: {
          'access-control-allow-origin': '*',
          'content-type': 'font/woff2',
        },
        body: readFileSync(localInterFontPath(fileName)),
      });
      return;
    }
  }

  await route.fulfill({ status: 404, body: '' });
}

/** Fails loudly when the requested Inter faces did not actually load. */
export async function expectInterFontLoaded(page: Page, label = 'page'): Promise<void> {
  const loadedFaces = await page.evaluate(async () => {
    await Promise.all([
      document.fonts.load('400 14px Inter'),
      document.fonts.load('500 14px Inter'),
      document.fonts.load('600 14px Inter'),
      document.fonts.load('700 14px Inter'),
      document.fonts.load('800 14px Inter'),
    ]);
    await document.fonts.ready;

    let loaded = 0;
    document.fonts.forEach((face) => {
      if (face.family.replace(/["']/g, '') === 'Inter' && face.status === 'loaded') {
        loaded += 1;
      }
    });
    return loaded;
  });

  expect(loadedFaces, `${label}: Inter font faces are actually loaded`).toBeGreaterThan(0);
}

/** Loads one actual design HTML file from the local reference archive. */
export async function openDesignFile(
  page: Page,
  server: DesignReferenceServer,
  fileName: string,
): Promise<void> {
  const fontHandler = (route: Route) => serveLocalReferenceFonts(route);

  await page.route(EXTERNAL_FONT_ROUTE, fontHandler);

  try {
    await page.goto(`${server.baseUrl}/${fileName}`, { waitUntil: 'load' });
    await expectInterFontLoaded(page, `design ${fileName}`);
    await page.evaluate(async () => {
      await Promise.all(
        Array.from(document.images).map((image) => {
          if (image.complete) {
            return Promise.resolve();
          }

          return new Promise<void>((resolve) => {
            image.addEventListener('load', () => resolve(), { once: true });
            image.addEventListener('error', () => resolve(), { once: true });
          });
        }),
      );
    });
  } finally {
    await page.unroute(EXTERNAL_FONT_ROUTE, fontHandler);
  }
}

/**
 * Style and box helpers compare exactly one resolved element. Callers that
 * intentionally inspect a list must narrow it with .first()/.nth(i) (or an
 * equivalent explicit selector); silently truncating multi-match locators hides
 * wrong-element comparisons.
 */
async function uniqueElement(locator: Locator, helper: string): Promise<Locator> {
  const first = locator.first();
  await expect(first).toBeVisible();
  const count = await locator.count();

  if (count !== 1) {
    throw new Error(
      `${helper}: locator resolved to ${String(count)} elements; expected exactly one. Narrow it with .first()/.nth(i) or use a unique/scoped locator.`,
    );
  }

  return locator;
}

export async function computedStyles(
  locator: Locator,
  props: readonly string[],
): Promise<Record<string, string>> {
  const target = await uniqueElement(locator, 'computedStyles');

  return target.evaluate((element, propertyNames) => {
    const style = getComputedStyle(element);
    return Object.fromEntries(
      propertyNames.map((property) => {
        const cssName = property.startsWith('--')
          ? property
          : property.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
        return [property, style.getPropertyValue(cssName)];
      }),
    );
  }, [...props]);
}

/**
 * Compares a whitelist of resolved computed styles between the app element and
 * the corresponding reference HTML element. Values are compared as rendered
 * CSS (`rgb(...)`, resolved px, resolved font stack), not source declarations.
 */
export async function expectStyleParity(
  appLocator: Locator,
  designLocator: Locator,
  options: StyleParityOptions,
): Promise<void> {
  const tolerancePx = options.tolerancePx ?? 0.5;
  const [appStyles, designStyles] = await Promise.all([
    computedStyles(appLocator, options.props),
    computedStyles(designLocator, options.props),
  ]);
  const mismatches: string[] = [];

  for (const property of options.props) {
    const expected = options.overrides?.[property] ?? designStyles[property] ?? '';
    const actual = appStyles[property] ?? '';

    if (!styleValuesMatch(property, expected, actual, tolerancePx)) {
      mismatches.push(
        `${property}: design=${JSON.stringify(designStyles[property] ?? '')} expected=${JSON.stringify(expected)} app=${JSON.stringify(actual)}`,
      );
    }
  }

  expect(mismatches, options.label ?? 'computed style mismatches').toEqual([]);
}

function gridTracks(value: string): string[] {
  const trimmed = value.trim();
  return trimmed === '' || trimmed === 'none' ? [] : trimmed.split(/\s+/);
}

export interface GridParityOptions {
  minTracks?: number;
  maxTracks?: number;
  gapTolerancePx?: number;
  ratioTolerance?: number;
  label?: string;
}

/**
 * Compares CSS grid geometry semantically: track count, gap values and relative
 * track sizes. Absolute pixel columns are not required to equal because content
 * and container width can differ, but the grid distribution must match.
 */
export async function expectGridParity(
  appLocator: Locator,
  designLocator: Locator,
  options: GridParityOptions = {},
): Promise<void> {
  const props = ['display', 'gridTemplateColumns', 'gap', 'rowGap', 'columnGap'];
  const [appStyles, designStyles] = await Promise.all([
    computedStyles(appLocator, props),
    computedStyles(designLocator, props),
  ]);
  const label = options.label ?? 'grid parity';

  expect(normalizeCssValue('display', appStyles.display ?? ''), label).toBe('grid');
  expect(normalizeCssValue('display', designStyles.display ?? ''), `${label} design`).toBe('grid');

  const gapTolerance = options.gapTolerancePx ?? 0.5;

  for (const gapProp of ['gap', 'rowGap', 'columnGap']) {
    expect(
      styleValuesMatch(gapProp, designStyles[gapProp] ?? '', appStyles[gapProp] ?? '', gapTolerance),
      `${label}.${gapProp}: design=${JSON.stringify(designStyles[gapProp])} app=${JSON.stringify(appStyles[gapProp])}`,
    ).toBe(true);
  }

  const designTracks = gridTracks(designStyles.gridTemplateColumns ?? '');
  const appTracks = gridTracks(appStyles.gridTemplateColumns ?? '');

  expect(appTracks.length, `${label} track count (design ${String(designTracks.length)})`).toBe(
    designTracks.length,
  );

  if (options.minTracks !== undefined) {
    expect(appTracks.length, `${label} minimum tracks`).toBeGreaterThanOrEqual(options.minTracks);
  }

  if (options.maxTracks !== undefined) {
    expect(appTracks.length, `${label} maximum tracks`).toBeLessThanOrEqual(options.maxTracks);
  }

  if (designTracks.length === 0) {
    return;
  }

  const designWidths = designTracks.map((track) => pxValue(track));
  const appWidths = appTracks.map((track) => pxValue(track));

  if (designWidths.some((width) => width === null) || appWidths.some((width) => width === null)) {
    throw new Error(
      `${label}: cannot verify track ratios because computed grid tracks are not resolved pixel sizes (design=${JSON.stringify(designStyles.gridTemplateColumns)} app=${JSON.stringify(appStyles.gridTemplateColumns)}).`,
    );
  }

  const resolvedDesignWidths = designWidths as number[];
  const resolvedAppWidths = appWidths as number[];
  const designSum = resolvedDesignWidths.reduce((sum, width) => sum + width, 0);
  const appSum = resolvedAppWidths.reduce((sum, width) => sum + width, 0);

  if (designSum <= 0 || appSum <= 0) {
    throw new Error(
      `${label}: cannot verify track ratios because track sizes sum to zero (design=${JSON.stringify(designStyles.gridTemplateColumns)} app=${JSON.stringify(appStyles.gridTemplateColumns)}).`,
    );
  }

  const tolerance = options.ratioTolerance ?? 0.02;

  for (let index = 0; index < resolvedDesignWidths.length; index += 1) {
    const designRatio = resolvedDesignWidths[index]! / designSum;
    const appRatio = resolvedAppWidths[index]! / appSum;

    expect(
      Math.abs(appRatio - designRatio),
      `${label} track ${String(index + 1)} ratio (design=${designRatio.toFixed(4)} app=${appRatio.toFixed(4)})`,
    ).toBeLessThanOrEqual(tolerance);
  }
}

export async function boxOf(locator: Locator): Promise<Box> {
  const target = await uniqueElement(locator, 'boxOf');
  const box = await target.boundingBox();

  if (box === null) {
    throw new Error('Element has no bounding box.');
  }

  return box;
}

export interface BoxParityOptions {
  width?: boolean;
  height?: boolean;
  tolerancePx?: number;
  label?: string;
}

/** Compares content-independent outer dimensions of matched structural elements. */
export async function expectBoxParity(
  appLocator: Locator,
  designLocator: Locator,
  options: BoxParityOptions = {},
): Promise<void> {
  const [appBox, designBox] = await Promise.all([boxOf(appLocator), boxOf(designLocator)]);
  const tolerance = options.tolerancePx ?? 2;
  const label = options.label ?? 'box parity';

  if (options.width ?? true) {
    expect(
      Math.abs(appBox.width - designBox.width),
      `${label} width: design=${String(designBox.width)} app=${String(appBox.width)}`,
    ).toBeLessThanOrEqual(tolerance);
  }

  if (options.height ?? true) {
    expect(
      Math.abs(appBox.height - designBox.height),
      `${label} height: design=${String(designBox.height)} app=${String(appBox.height)}`,
    ).toBeLessThanOrEqual(tolerance);
  }
}

export interface GapRelationOptions {
  gap?: number;
  tolerancePx?: number;
  label?: string;
}

export async function expectLeftOf(
  left: Locator,
  right: Locator,
  options: GapRelationOptions = {},
): Promise<void> {
  const [leftBox, rightBox] = await Promise.all([boxOf(left), boxOf(right)]);
  const tolerance = options.tolerancePx ?? 2;
  const actualGap = rightBox.x - (leftBox.x + leftBox.width);
  const label = options.label ?? 'horizontal order';

  if (options.gap !== undefined) {
    expect(
      Math.abs(actualGap - options.gap),
      `${label}: expected gap ${String(options.gap)}px, got ${String(actualGap)}px`,
    ).toBeLessThanOrEqual(tolerance);
  } else {
    expect(actualGap, `${label}: left must end before right starts`).toBeGreaterThanOrEqual(-tolerance);
  }
}

export async function expectAbove(
  top: Locator,
  bottom: Locator,
  options: GapRelationOptions = {},
): Promise<void> {
  const [topBox, bottomBox] = await Promise.all([boxOf(top), boxOf(bottom)]);
  const tolerance = options.tolerancePx ?? 2;
  const actualGap = bottomBox.y - (topBox.y + topBox.height);
  const label = options.label ?? 'vertical order';

  if (options.gap !== undefined) {
    expect(
      Math.abs(actualGap - options.gap),
      `${label}: expected gap ${String(options.gap)}px, got ${String(actualGap)}px`,
    ).toBeLessThanOrEqual(tolerance);
  } else {
    expect(actualGap, `${label}: top must end before bottom starts`).toBeGreaterThanOrEqual(-tolerance);
  }
}

export async function expectSameRow(
  locators: readonly Locator[],
  options: { tolerancePx?: number; label?: string } = {},
): Promise<void> {
  const boxes = await Promise.all(locators.map((locator) => boxOf(locator)));
  const tolerance = options.tolerancePx ?? 2;
  const tops = boxes.map((box) => box.y);
  const min = Math.min(...tops);
  const max = Math.max(...tops);

  expect(max - min, options.label ?? 'same-row top alignment').toBeLessThanOrEqual(tolerance);
}

export type VisualOrderRelation = 'left' | 'right' | 'above' | 'below' | 'overlap';

function visualOrderRelation(
  first: Box,
  second: Box,
  tolerancePx: number,
  axis?: 'horizontal' | 'vertical',
): VisualOrderRelation {
  const firstCenterX = first.x + first.width / 2;
  const firstCenterY = first.y + first.height / 2;
  const secondCenterX = second.x + second.width / 2;
  const secondCenterY = second.y + second.height / 2;
  const dx = secondCenterX - firstCenterX;
  const dy = secondCenterY - firstCenterY;

  if (axis === 'horizontal') {
    return Math.abs(dx) <= tolerancePx ? 'overlap' : dx > 0 ? 'right' : 'left';
  }

  if (axis === 'vertical') {
    return Math.abs(dy) <= tolerancePx ? 'overlap' : dy > 0 ? 'below' : 'above';
  }

  if (Math.abs(dx) <= tolerancePx && Math.abs(dy) <= tolerancePx) {
    return 'overlap';
  }

  if (Math.abs(dx) >= Math.abs(dy)) {
    return dx > 0 ? 'right' : 'left';
  }

  return dy > 0 ? 'below' : 'above';
}

export interface VisualOrderParityOptions {
  axis?: 'horizontal' | 'vertical';
  tolerancePx?: number;
  label?: string;
}

/**
 * Compares the rendered relative order of two elements against the design
 * reference without comparing absolute page coordinates. The design relation
 * is derived live from its own boxes; the app must produce the same relation.
 */
export async function expectVisualOrderParity(
  appFirst: Locator,
  appSecond: Locator,
  designFirst: Locator,
  designSecond: Locator,
  options: VisualOrderParityOptions = {},
): Promise<void> {
  const [appFirstBox, appSecondBox, designFirstBox, designSecondBox] = await Promise.all([
    boxOf(appFirst),
    boxOf(appSecond),
    boxOf(designFirst),
    boxOf(designSecond),
  ]);
  const tolerance = options.tolerancePx ?? 2;
  const label = options.label ?? 'visual order parity';
  const appRelation = visualOrderRelation(appFirstBox, appSecondBox, tolerance, options.axis);
  const designRelation = visualOrderRelation(designFirstBox, designSecondBox, tolerance, options.axis);

  expect(
    designRelation,
    `${label}: design first and second must be visibly separated (design boxes=${JSON.stringify({ first: designFirstBox, second: designSecondBox })})`,
  ).not.toBe('overlap');
  expect(
    appRelation,
    `${label}: app first and second must be visibly separated (app boxes=${JSON.stringify({ first: appFirstBox, second: appSecondBox })})`,
  ).not.toBe('overlap');

  if (options.axis === 'horizontal') {
    expect(
      designRelation,
      `${label}: design elements must be horizontally ordered`,
    ).toMatch(/^(left|right)$/);
    expect(
      appRelation,
      `${label}: app elements must be horizontally ordered`,
    ).toMatch(/^(left|right)$/);
  } else if (options.axis === 'vertical') {
    expect(
      designRelation,
      `${label}: design elements must be vertically ordered`,
    ).toMatch(/^(above|below)$/);
    expect(
      appRelation,
      `${label}: app elements must be vertically ordered`,
    ).toMatch(/^(above|below)$/);
  }

  expect(
    appRelation,
    `${label}: app visual relation must match design (design=${designRelation}, app=${appRelation})`,
  ).toBe(designRelation);
}

export async function expectEqualWidths(
  locators: readonly Locator[],
  options: { tolerancePx?: number; label?: string } = {},
): Promise<void> {
  const boxes = await Promise.all(locators.map((locator) => boxOf(locator)));
  const tolerance = options.tolerancePx ?? 2;
  const widths = boxes.map((box) => box.width);
  const min = Math.min(...widths);
  const max = Math.max(...widths);

  expect(max - min, options.label ?? 'equal widths').toBeLessThanOrEqual(tolerance);
}

export async function expectContained(
  child: Locator,
  parent: Locator,
  options: { tolerancePx?: number; label?: string } = {},
): Promise<void> {
  const [childBox, parentBox] = await Promise.all([boxOf(child), boxOf(parent)]);
  const tolerance = options.tolerancePx ?? 2;
  const label = options.label ?? 'containment';

  expect(childBox.x, `${label}: left edge`).toBeGreaterThanOrEqual(parentBox.x - tolerance);
  expect(childBox.y, `${label}: top edge`).toBeGreaterThanOrEqual(parentBox.y - tolerance);
  expect(childBox.x + childBox.width, `${label}: right edge`).toBeLessThanOrEqual(
    parentBox.x + parentBox.width + tolerance,
  );
  expect(childBox.y + childBox.height, `${label}: bottom edge`).toBeLessThanOrEqual(
    parentBox.y + parentBox.height + tolerance,
  );
}

export async function expectWithinViewport(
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

  const label = options.label ?? 'within viewport';

  expect(box.x, `${label}: left`).toBeGreaterThanOrEqual(-tolerance);
  expect(box.y, `${label}: top`).toBeGreaterThanOrEqual(-tolerance);
  expect(box.x + box.width, `${label}: right`).toBeLessThanOrEqual(viewport.width + tolerance);
  expect(box.y + box.height, `${label}: bottom`).toBeLessThanOrEqual(viewport.height + tolerance);
}

export async function expectCenteredHorizontally(
  page: Page,
  locator: Locator,
  options: { tolerancePx?: number; label?: string } = {},
): Promise<void> {
  const viewport = page.viewportSize();
  const box = await boxOf(locator);

  if (!viewport) {
    throw new Error('Viewport is not configured for this page.');
  }

  const center = box.x + box.width / 2;
  const tolerance = options.tolerancePx ?? 2;

  expect(
    Math.abs(center - viewport.width / 2),
    options.label ?? 'horizontal centering',
  ).toBeLessThanOrEqual(tolerance);
}

export async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const widths = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));

  expect(
    widths.scrollWidth,
    `document overflow: scrollWidth=${String(widths.scrollWidth)} clientWidth=${String(widths.clientWidth)}`,
  ).toBeLessThanOrEqual(widths.clientWidth + 1);
}

export interface InnerOverflowOptions {
  tolerancePx?: number;
  label?: string;
}

/**
 * Checks inner containers for clipped horizontal content. A container may
 * overflow horizontally only when it is itself an intentional horizontal scroll
 * area (overflow-x: auto/scroll, e.g. the reference sidebar at <=720px).
 */
export async function expectNoInnerHorizontalOverflow(
  locators: readonly Locator[],
  options: InnerOverflowOptions = {},
): Promise<void> {
  const tolerance = options.tolerancePx ?? 1;
  const label = options.label ?? 'inner horizontal overflow';

  for (const [index, locator] of locators.entries()) {
    const target = await uniqueElement(locator, 'expectNoInnerHorizontalOverflow');
    const metrics = await target.evaluate((element) => {
      const style = getComputedStyle(element);
      return {
        scrollWidth: element.scrollWidth,
        clientWidth: element.clientWidth,
        overflowX: style.overflowX,
      };
    });

    if (metrics.scrollWidth <= metrics.clientWidth + tolerance) {
      continue;
    }

    const horizontallyScrollable = metrics.overflowX === 'auto' || metrics.overflowX === 'scroll';

    expect(
      horizontallyScrollable,
      `${label}[${String(index)}]: content overflows horizontally (scrollWidth=${String(metrics.scrollWidth)} clientWidth=${String(metrics.clientWidth)} overflowX=${metrics.overflowX}) without an intentional horizontal scroll container`,
    ).toBe(true);
  }
}
