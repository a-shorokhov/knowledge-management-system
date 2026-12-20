import { expect, test, type Locator, type Page } from '@playwright/test';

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
  openDesignApp,
  seedDesignWorkspace,
  type DesignWorkspace,
} from './support/designFixtures';
import {
  startDesignReferenceServer,
  type DesignReferenceServer,
} from './support/designServer';

/**
 * Design-reference acceptance: 07-launch-form-passport.html, 08-launch-form-edit-passport.html, 09-launch-form-learning-concept.html, 09b-launch-form-edit-concept.html, 10-launch-form-project.html, 11-launch-form-edit-project.html, 12-launch-form-create-stage.html
 * Checks structure, computed styles and geometry against frontend/design-reference/part2.
 */

function uniqueProps(...groups: ReadonlyArray<readonly string[]>): string[] {
  return Array.from(new Set(groups.reduce<string[]>((all, group) => all.concat(group), [])));
}

const TABLIST_PROPS = uniqueProps(STYLE_GROUPS.layout, STYLE_GROUPS.surface, STYLE_GROUPS.spacing);

const BUTTON_LIKE_PROPS = [
  'display',
  'alignItems',
  'justifyContent',
  'gap',
  'whiteSpace',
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
  'fontFamily',
  'fontSize',
  'fontWeight',
  'fontStyle',
  'lineHeight',
  'letterSpacing',
  'color',
  'textTransform',
];

const PANEL_PROPS = uniqueProps(STYLE_GROUPS.surface, [
  'paddingTop',
  'paddingRight',
  'paddingBottom',
  'paddingLeft',
]);

const DIALOG_PROPS = uniqueProps(PANEL_PROPS, STYLE_GROUPS.layout, ['maxWidth']);

const FIELD_PROPS = uniqueProps(STYLE_GROUPS.control, STYLE_GROUPS.surface, [
  'display',
  'alignItems',
  'gap',
  'resize',
]);

const INFO_TEXT_PROPS = uniqueProps(STYLE_GROUPS.typography, STYLE_GROUPS.spacing);

const LABEL_PROPS = uniqueProps(STYLE_GROUPS.typography);

const BADGE_PROPS = [
  'display',
  'alignItems',
  'justifyContent',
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
  'fontFamily',
  'fontSize',
  'fontWeight',
  'lineHeight',
  'color',
  'whiteSpace',
];

const ICON_BUTTON_PROPS = [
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
  'borderTopStyle',
  'borderTopColor',
  'borderRightWidth',
  'borderRightStyle',
  'borderRightColor',
  'borderBottomWidth',
  'borderBottomStyle',
  'borderBottomColor',
  'borderLeftWidth',
  'borderLeftStyle',
  'borderLeftColor',
  'borderTopLeftRadius',
  'borderTopRightRadius',
  'borderBottomRightRadius',
  'borderBottomLeftRadius',
];

let designServer: DesignReferenceServer;
let workspace: DesignWorkspace;

async function openFormPair(page: Page, fileName: string): Promise<Page> {
  const designPage = await page.context().newPage();
  await designPage.setViewportSize(DESIGN_VIEWPORT);

  const route = `/modules/${String(workspace.module.id)}/launches/${String(workspace.launch.id)}/form`;
  await Promise.all([
    openDesignFile(designPage, designServer, fileName),
    openDesignApp(page, workspace.account, route),
  ]);

  return designPage;
}

function formPageOf(page: Page): Locator {
  return page.getByTestId('launch-form-page');
}

function subtabList(page: Page): Locator {
  return formPageOf(page).getByRole('tablist');
}

function subtabControl(page: Page, name: string): Locator {
  const formPage = formPageOf(page);

  return formPage
    .getByRole('tab', { name, exact: true })
    .or(formPage.getByRole('link', { name, exact: true }))
    .or(formPage.getByRole('button', { name, exact: true }));
}

function actionControl(page: Page, name: string): Locator {
  const formPage = formPageOf(page);

  return formPage
    .getByRole('button', { name, exact: true })
    .or(formPage.getByRole('link', { name, exact: true }));
}

function editControl(page: Page): Locator {
  return actionControl(page, 'Редактировать');
}

async function expectEditControlIconBeforeLabel(
  page: Page,
  designPage: Page,
  label: string,
): Promise<void> {
  const edit = editControl(page);
  const designEdit = designPage.locator('.subtabs-toolbar > .btn.btn-secondary.btn-sm');

  await expectVisualOrderParity(
    edit.locator('img, svg'),
    edit.locator('span'),
    designEdit.locator('img'),
    designEdit.locator('span'),
    { axis: 'horizontal', label },
  );
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function fieldLabel(page: Page, text: string): Locator {
  return formPageOf(page).getByText(text, { exact: true });
}

async function nearestAncestor(
  start: Locator,
  predicate: (candidate: Locator) => Promise<boolean>,
  description: string,
): Promise<Locator> {
  const startCount = await start.count();

  if (startCount !== 1) {
    throw new Error(`Expected one element to resolve ${description}, got ${String(startCount)}.`);
  }

  let candidate = start.locator('xpath=..');

  for (let depth = 0; depth < 20; depth += 1) {
    if ((await candidate.count()) === 0) {
      break;
    }

    if (await predicate(candidate)) {
      return candidate;
    }

    candidate = candidate.locator('xpath=..');
  }

  throw new Error(`Could not resolve ${description} from its semantic element.`);
}

async function nearestGridAncestor(start: Locator, description: string): Promise<Locator> {
  return nearestAncestor(
    start,
    async (candidate) =>
      (await candidate.evaluate((element) => getComputedStyle(element).display)) === 'grid',
    description,
  );
}

async function resolveGridContainer(
  start: Locator,
  contents: readonly Locator[],
  description: string,
  excludes: readonly Locator[] = [],
): Promise<Locator> {
  const container = await nearestGridAncestor(start, description);
  const containerBox = await boxOf(container);

  for (const content of contents) {
    await expectContained(content, container, {
      label: `${description} contains its field`,
    });
  }

  for (const excluded of excludes) {
    const excludedBox = await boxOf(excluded);
    const inside =
      excludedBox.x >= containerBox.x - 2 &&
      excludedBox.y >= containerBox.y - 2 &&
      excludedBox.x + excludedBox.width <= containerBox.x + containerBox.width + 2 &&
      excludedBox.y + excludedBox.height <= containerBox.y + containerBox.height + 2;

    expect(inside, `${description} excludes unrelated field`).toBe(false);
  }

  return container;
}

async function fieldContainer(control: Locator): Promise<Locator> {
  return nearestAncestor(
    control,
    async (candidate) => (await candidate.locator('label').count()) > 0,
    'labelled field wrapper',
  );
}

async function fieldWrapper(label: Locator): Promise<Locator> {
  const labelText = (await label.innerText()).trim();

  return nearestAncestor(
    label,
    async (candidate) =>
      candidate.evaluate((element, text) => {
        const children = Array.from(element.children);

        if (children.length < 2) {
          return false;
        }

        const hasLabelChild = children.some(
          (child) => (child.textContent ?? '').trim() === text,
        );

        if (!hasLabelChild) {
          return false;
        }

        return children.some((child) => (child.textContent ?? '').trim() !== text);
      }, labelText),
    `field wrapper for «${labelText}»`,
  );
}

async function readValueForLabel(label: Locator): Promise<Locator> {
  const labelText = (await label.innerText()).trim();
  const wrapper = await fieldWrapper(label);
  const value = wrapper
    .locator(':scope > *')
    .filter({ hasNotText: new RegExp(`^${escapeRegExp(labelText)}$`) })
    .first();

  await expect(value, `value for «${labelText}»`).toBeVisible();

  return value;
}

async function controlShell(control: Locator): Promise<Locator> {
  const controlCount = await control.count();

  if (controlCount !== 1) {
    throw new Error(`Expected one control for the field shell, got ${String(controlCount)}.`);
  }

  let candidate = control.locator('xpath=..');

  for (let depth = 0; depth < 8; depth += 1) {
    if ((await candidate.count()) === 0) {
      break;
    }

    if ((await candidate.locator('label').count()) > 0) {
      break;
    }

    const hasBorder = await candidate.evaluate((element) => {
      const style = getComputedStyle(element);

      return Number.parseFloat(style.borderTopWidth) > 0 && style.borderTopStyle !== 'none';
    });

    if (hasBorder) {
      return candidate;
    }

    candidate = candidate.locator('xpath=..');
  }

  return control;
}

async function outcomeRowFor(removeButton: Locator): Promise<Locator> {
  return nearestAncestor(
    removeButton,
    async (candidate) =>
      (await candidate.locator('input').count()) > 0 &&
      (await candidate.locator('button, [role="button"]').count()) > 0,
    'outcome row',
  );
}

async function expectHorizontallyWithinViewport(
  page: Page,
  locator: Locator,
  options: { tolerancePx?: number; label?: string } = {},
): Promise<void> {
  const viewport = page.viewportSize();
  const box = await boxOf(locator);

  if (!viewport) {
    throw new Error('Viewport is not configured for this page.');
  }

  const tolerance = options.tolerancePx ?? 2;
  const label = options.label ?? 'horizontal viewport bounds';

  expect(box.x, `${label}: left`).toBeGreaterThanOrEqual(-tolerance);
  expect(box.x + box.width, `${label}: right`).toBeLessThanOrEqual(viewport.width + tolerance);
}

async function expectVerticallyCenteredRow(
  locators: readonly Locator[],
  options: { tolerancePx?: number; label?: string } = {},
): Promise<void> {
  const boxes = await Promise.all(locators.map((locator) => boxOf(locator)));
  const tolerance = options.tolerancePx ?? 2;
  const centers = boxes.map((box) => box.y + box.height / 2);
  const min = Math.min(...centers);
  const max = Math.max(...centers);

  expect(max - min, options.label ?? 'vertically centered row').toBeLessThanOrEqual(tolerance);
}

async function selectSubtab(page: Page, name: string): Promise<Locator> {
  const control = subtabControl(page, name);
  await expect(control).toBeVisible();
  await control.click();
  return control;
}

async function expectReadModeChrome(page: Page, activeTab: string): Promise<void> {
  const formPage = formPageOf(page);
  const tablist = subtabList(page);

  await expect(tablist).toBeVisible();

  const tabs = tablist.locator('a, button, [role="tab"]');
  await expect(tabs).toHaveCount(3);

  for (const label of ['1. Паспорт', '2. Образовательный замысел', '3. Проект']) {
    await expect(tablist.getByText(label, { exact: true })).toBeVisible();
  }

  await expect(subtabControl(page, activeTab)).toBeVisible();
  await expect(editControl(page)).toBeVisible();
  await expect(formPage.locator('input, select, textarea')).toHaveCount(0);
}

async function expectEditPanelActions(
  page: Page,
  designPage: Page,
): Promise<{ cancel: Locator; save: Locator }> {
  await page.mouse.move(0, 0);
  const cancel = actionControl(page, 'Отмена');
  const save = actionControl(page, 'Сохранить');

  await expect(cancel).toBeVisible();
  await expect(save).toBeVisible();

  const designCancel = designPage.locator('.panel-actions .btn-ghost.btn-sm');
  const designSave = designPage.locator('.panel-actions .btn-primary.btn-sm');

  await expectStyleParity(cancel, designCancel, {
    props: BUTTON_LIKE_PROPS,
    label: 'cancel action style',
  });
  await expectStyleParity(save, designSave, {
    props: BUTTON_LIKE_PROPS,
    label: 'save action style',
  });
  await expectVisualOrderParity(
    save.locator('img, svg'),
    save.locator('span'),
    designSave.locator('img'),
    designSave.locator('span'),
    { axis: 'horizontal', label: 'edit toolbar save button icon before label' },
  );

  return { cancel, save };
}

async function expectToolbarActionsGeometry(page: Page, designPage: Page): Promise<void> {
  const tablist = subtabList(page);
  const cancel = actionControl(page, 'Отмена');
  const save = actionControl(page, 'Сохранить');
  const designCancel = designPage.locator('.panel-actions .btn-ghost.btn-sm');
  const designSave = designPage.locator('.panel-actions .btn-primary.btn-sm');
  const [designCancelBox, designSaveBox] = await Promise.all([
    boxOf(designCancel),
    boxOf(designSave),
  ]);
  const actionGap = designSaveBox.x - (designCancelBox.x + designCancelBox.width);

  await expectVerticallyCenteredRow([tablist, cancel, save], {
    label: 'edit toolbar row',
  });
  await expectLeftOf(tablist, cancel, { label: 'cancel follows subtabs' });
  await expectLeftOf(cancel, save, { gap: actionGap, label: 'cancel/save gap' });
}

test.beforeAll(async () => {
  designServer = await startDesignReferenceServer();
});

test.afterAll(async () => {
  await designServer.close();
});

test.beforeEach(async ({ page }) => {
  await page.setViewportSize(DESIGN_VIEWPORT);
  workspace = await seedDesignWorkspace({ withContent: true, withNotes: false });
});

test.describe('design contract — launch-form', () => {
  test('[D10] 07-launch-form-passport.html — паспорт в режиме чтения по умолчанию', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const designPage = await openFormPair(page, '07-launch-form-passport.html');
    const formPage = formPageOf(page);
    const tablist = subtabList(page);

    await expectReadModeChrome(page, '1. Паспорт');

    const readLabels = [
      'Категория',
      'Тип модуля',
      'Формат проведения',
      'Продолжительность',
      'Объём',
      'Плановая вместимость',
      'Язык обучения',
      'Целевая аудитория',
    ];

    for (const label of readLabels) {
      const labelLocator = fieldLabel(page, label);
      await expect(labelLocator).toBeVisible();
      await expect(await readValueForLabel(labelLocator)).toHaveText(/\S/);
    }

    await expect(formPage.locator('input, select, textarea')).toHaveCount(0);

    const appPanel = formPage
      .locator('section:visible')
      .filter({ hasText: 'Категория' })
      .filter({ hasText: 'Целевая аудитория' })
      .first();
    await expect(appPanel).toBeVisible();

    const designPanel = designPage.locator('.panel-card').first();
    await expectStyleParity(appPanel, designPanel, {
      props: PANEL_PROPS,
      label: 'passport read panel',
    });

    await expectStyleParity(tablist, designPage.locator('.segmented-tabs'), {
      props: TABLIST_PROPS,
      label: 'subtab toolbar container',
    });
    await expectStyleParity(subtabControl(page, '1. Паспорт'), designPage.locator('.segmented-tab.is-active'), {
      props: BUTTON_LIKE_PROPS,
      label: 'active passport subtab',
    });
    await expectStyleParity(
      editControl(page),
      designPage.locator('.subtabs-toolbar > .btn.btn-secondary.btn-sm'),
      { props: BUTTON_LIKE_PROPS, label: 'edit passport control' },
    );
    await expectEditControlIconBeforeLabel(
      page,
      designPage,
      'read passport edit button icon before label',
    );

    const appLabel = fieldLabel(page, 'Категория');
    await expectStyleParity(
      appLabel,
      designPage.locator('.passport-grid .info-field-label').filter({ hasText: 'Категория' }).first(),
      { props: INFO_TEXT_PROPS, label: 'passport read info label' },
    );
    await expectStyleParity(
      await readValueForLabel(appLabel),
      designPage.locator('.passport-grid .info-field-value').first(),
      { props: INFO_TEXT_PROPS, label: 'passport read info value' },
    );

    const designGrid = designPage.locator('.passport-grid');
    const designFields = designPage.locator('.passport-grid > div');
    const [designFirst, designSecond, designRowTwo] = await Promise.all([
      boxOf(designFields.nth(0)),
      boxOf(designFields.nth(1)),
      boxOf(designFields.nth(3)),
    ]);
    const columnGap = designSecond.x - (designFirst.x + designFirst.width);
    const rowGap = designRowTwo.y - (designFirst.y + designFirst.height);
    const appFields = await Promise.all(
      readLabels.map((label) => fieldWrapper(fieldLabel(page, label))),
    );
    const appGrid = await resolveGridContainer(
      appLabel,
      [appFields[0]!, appFields[1]!, appFields[3]!],
      'passport read grid',
    );
    await expectGridParity(appGrid, designGrid, {
      minTracks: 3,
      maxTracks: 3,
      label: 'passport read grid',
    });

    await expectSameRow(appFields.slice(0, 3), { label: 'passport read first row' });
    await expectLeftOf(appFields[0]!, appFields[1]!, {
      gap: columnGap,
      label: 'passport read first column gap',
    });
    await expectAbove(appFields[0]!, appFields[3]!, {
      gap: rowGap,
      label: 'passport read first row gap',
    });
    await expectContained(appPanel, formPage, { label: 'passport panel contained' });
    await expectHorizontallyWithinViewport(page, appPanel, {
      label: 'passport panel horizontal bounds',
    });
    await expectVerticallyCenteredRow([tablist, editControl(page)], {
      label: 'subtab toolbar row',
    });
    await expectLeftOf(tablist, editControl(page), {
      label: 'edit control right of subtabs',
    });
  });

  test('[D11] 08-launch-form-edit-passport.html — редактирование паспорта после «Редактировать»', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const designPage = await openFormPair(page, '08-launch-form-edit-passport.html');
    const formPage = formPageOf(page);

    await expectReadModeChrome(page, '1. Паспорт');
    await editControl(page).click();
    await expect(editControl(page)).toHaveCount(0);

    const { cancel, save } = await expectEditPanelActions(page, designPage);
    await expectToolbarActionsGeometry(page, designPage);

    const editLabels = [
      ['Категория', 'INPUT'],
      ['Тип модуля', 'SELECT'],
      ['Формат проведения', 'SELECT'],
      ['Продолжительность, недели', 'INPUT'],
      ['Объём, ак. часов', 'INPUT'],
      ['Плановая вместимость, студенты', 'INPUT'],
      ['Язык обучения', 'INPUT'],
      ['Целевая аудитория', 'INPUT'],
    ] as const;

    for (const [label, tagName] of editLabels) {
      const control = formPage.getByLabel(label, { exact: true });
      await expect(control).toBeVisible();
      await expect(control).toHaveJSProperty('tagName', tagName);
    }

    await expect(
      formPage.getByRole('combobox', { name: 'Тип модуля', exact: true }),
    ).toBeVisible();
    await expect(
      formPage.getByRole('combobox', { name: 'Формат проведения', exact: true }),
    ).toBeVisible();
    await expect(
      formPage.getByLabel('Продолжительность, недели', { exact: true }),
    ).toHaveAttribute('type', 'number');

    const appForm = formPage.locator('form:visible').filter({ hasText: 'Категория' });
    await expect(appForm).toBeVisible();
    await expect(appForm.locator('input')).toHaveCount(6);
    await expect(appForm.locator('select')).toHaveCount(2);

    await expectStyleParity(appForm, designPage.locator('form.panel-card.is-editing'), {
      props: PANEL_PROPS,
      label: 'passport edit panel',
    });

    const appLabel = fieldLabel(page, 'Категория');
    const appCategoryControl = formPage.getByLabel('Категория', { exact: true });
    const appTypeControl = formPage.getByLabel('Тип модуля', { exact: true });
    await expectStyleParity(appLabel, designPage.locator('label[for="p-cat"]'), {
      props: LABEL_PROPS,
      label: 'passport edit field label',
    });
    await expectStyleParity(
      await controlShell(appCategoryControl),
      await controlShell(designPage.locator('#p-cat')),
      { props: FIELD_PROPS, label: 'passport edit input box' },
    );
    await expectStyleParity(
      await controlShell(appTypeControl),
      await controlShell(designPage.locator('#p-type')),
      { props: FIELD_PROPS, label: 'passport edit select box' },
    );
    await expectStyleParity(save, designPage.locator('.panel-actions .btn-primary.btn-sm'), {
      props: BUTTON_LIKE_PROPS,
      label: 'passport edit save button',
    });
    await expectStyleParity(cancel, designPage.locator('.panel-actions .btn-ghost.btn-sm'), {
      props: BUTTON_LIKE_PROPS,
      label: 'passport edit cancel button',
    });

    const designGrid = designPage.locator('.passport-grid');
    const designFields = designPage.locator('.passport-grid > div');
    const [designFirst, designSecond, designRowTwo] = await Promise.all([
      boxOf(designFields.nth(0)),
      boxOf(designFields.nth(1)),
      boxOf(designFields.nth(3)),
    ]);
    const columnGap = designSecond.x - (designFirst.x + designFirst.width);
    const rowGap = designRowTwo.y - (designFirst.y + designFirst.height);
    const appFields = await Promise.all(
      editLabels.map(([label]) =>
        fieldContainer(formPage.getByLabel(label, { exact: true })),
      ),
    );
    const appGrid = await resolveGridContainer(
      appLabel,
      appFields,
      'passport edit grid',
    );
    await expectGridParity(appGrid, designGrid, {
      minTracks: 3,
      maxTracks: 3,
      label: 'passport edit grid',
    });

    await expectSameRow(appFields.slice(0, 3), { label: 'passport edit first row' });
    await expectLeftOf(appFields[0]!, appFields[1]!, {
      gap: columnGap,
      label: 'passport edit first column gap',
    });
    await expectAbove(appFields[0]!, appFields[3]!, {
      gap: rowGap,
      label: 'passport edit first row gap',
    });

    const [languageBox, audienceBox] = await Promise.all([
      boxOf(appFields[6]!),
      boxOf(appFields[7]!),
    ]);
    expect(
      audienceBox.width,
      'passport edit target audience spans two columns',
    ).toBeGreaterThan(languageBox.width + columnGap);

    await expectContained(appForm, formPage, { label: 'passport edit form contained' });
    await expectHorizontallyWithinViewport(page, appForm, {
      label: 'passport edit form horizontal bounds',
    });
    await expectNoHorizontalOverflow(page);
  });

  test('[D12] 09-launch-form-learning-concept.html — образовательный замысел в режиме чтения', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const designPage = await openFormPair(page, '09-launch-form-learning-concept.html');
    const formPage = formPageOf(page);

    await expectReadModeChrome(page, '1. Паспорт');
    await selectSubtab(page, '2. Образовательный замысел');
    await expect(subtabControl(page, '2. Образовательный замысел')).toBeVisible();
    await expect(editControl(page)).toBeVisible();
    await expect(formPage.locator('input, select, textarea')).toHaveCount(0);

    const readLabels = [
      'Актуальность модуля',
      'Образовательная цель',
      'Требования к подготовке',
      'Результаты обучения',
      'Критерии успешного освоения',
    ];

    for (const label of readLabels) {
      await expect(fieldLabel(page, label)).toBeVisible();
    }

    const appPanels = formPage.locator('section:visible');
    await expect(appPanels).toHaveCount(2);

    const outcomesList = appPanels.nth(1).locator('ol:visible').first();
    await expect(outcomesList).toBeVisible();
    await expect(outcomesList.locator('li')).toHaveCount(3);
    for (let index = 0; index < 3; index += 1) {
      await expect(outcomesList.locator('li').nth(index)).toHaveText(/\S/);
    }

    const designPanels = designPage.locator('.two-panel-grid > .panel-card');
    await expectStyleParity(appPanels.nth(0), designPanels.nth(0), {
      props: PANEL_PROPS,
      label: 'concept read left panel',
    });
    await expectStyleParity(appPanels.nth(1), designPanels.nth(1), {
      props: PANEL_PROPS,
      label: 'concept read right panel',
    });
    await expectStyleParity(
      subtabControl(page, '2. Образовательный замысел'),
      designPage.locator('.segmented-tab.is-active'),
      { props: BUTTON_LIKE_PROPS, label: 'active concept subtab' },
    );
    await expectStyleParity(editControl(page), designPage.locator('.subtabs-toolbar > .btn.btn-secondary.btn-sm'), {
      props: BUTTON_LIKE_PROPS,
      label: 'concept read edit control',
    });
    await expectEditControlIconBeforeLabel(
      page,
      designPage,
      'read concept edit button icon before label',
    );

    const appLabel = fieldLabel(page, 'Актуальность модуля');
    await expectStyleParity(
      appLabel,
      designPage.locator('.two-panel-grid .info-field-label').filter({ hasText: 'Актуальность модуля' }).first(),
      { props: INFO_TEXT_PROPS, label: 'concept read info label' },
    );
    await expectStyleParity(
      await readValueForLabel(appLabel),
      designPage.locator('.two-panel-grid .info-field-value').first(),
      { props: INFO_TEXT_PROPS, label: 'concept read info value' },
    );
    await expectStyleParity(outcomesList, designPage.locator('.numbered-list'), {
      props: uniqueProps(STYLE_GROUPS.typography, STYLE_GROUPS.spacing, STYLE_GROUPS.layout, ['listStyleType']),
      label: 'concept read numbered list',
    });

    const appGrid = await resolveGridContainer(
      appPanels.first(),
      [appPanels.nth(0), appPanels.nth(1)],
      'concept read grid',
    );
    await expectGridParity(appGrid, designPage.locator('.two-panel-grid'), {
      minTracks: 2,
      maxTracks: 2,
      label: 'concept read grid',
    });
    await expectLeftOf(appPanels.nth(0), appPanels.nth(1), {
      label: 'concept panels horizontal',
    });
    await expectSameRow([appPanels.nth(0), appPanels.nth(1)], {
      label: 'concept panels row',
    });
    await expectEqualWidths([appPanels.nth(0), appPanels.nth(1)], {
      label: 'concept panel widths',
    });
    await expectAbove(
      outcomesList,
      appPanels.nth(1).getByText('Критерии успешного освоения', { exact: true }),
      { label: 'criteria below outcomes' },
    );
    await expectContained(appPanels.nth(0), formPage, { label: 'concept left panel contained' });
    await expectContained(appPanels.nth(1), formPage, { label: 'concept right panel contained' });
    await expectNoHorizontalOverflow(page);
  });

  test('[D13] 09b-launch-form-edit-concept.html — редактирование образовательного замысла', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const designPage = await openFormPair(page, '09b-launch-form-edit-concept.html');
    const formPage = formPageOf(page);

    await expectReadModeChrome(page, '1. Паспорт');
    await selectSubtab(page, '2. Образовательный замысел');
    await expect(editControl(page)).toBeVisible();
    await editControl(page).click();
    await expect(editControl(page)).toHaveCount(0);

    await expectEditPanelActions(page, designPage);
    await expectToolbarActionsGeometry(page, designPage);

    const appForm = formPage
      .locator('form:visible')
      .filter({ hasText: 'Актуальность модуля' });
    await expect(appForm).toBeVisible();

    const relevanceLabel = fieldLabel(page, 'Актуальность модуля');
    const goalLabel = fieldLabel(page, 'Образовательная цель');
    const prerequisitesLabel = fieldLabel(page, 'Требования к подготовке');
    const criteriaLabel = fieldLabel(page, 'Критерии успешного освоения');

    for (const label of [relevanceLabel, goalLabel, prerequisitesLabel, criteriaLabel]) {
      await expect(label).toBeVisible();
    }

    const relevance = appForm.getByLabel('Актуальность модуля', { exact: true });
    const goal = appForm.getByLabel('Образовательная цель', { exact: true });
    const prerequisites = appForm.getByLabel('Требования к подготовке', { exact: true });
    const criteria = appForm.getByLabel('Критерии успешного освоения', { exact: true });

    for (const control of [relevance, goal, prerequisites, criteria]) {
      await expect(control).toBeVisible();
    }

    await expect(relevance).toHaveJSProperty('tagName', 'TEXTAREA');
    await expect(goal).toHaveJSProperty('tagName', 'TEXTAREA');
    await expect(prerequisites).toHaveJSProperty('tagName', 'INPUT');
    await expect(criteria).toHaveJSProperty('tagName', 'TEXTAREA');

    await expect(appForm.locator('textarea')).toHaveCount(3);
    await expect(appForm.locator('input')).toHaveCount(4);

    const outcomesLabel = appForm.getByText('Результаты обучения', { exact: true });
    const outcomesBlock = await fieldWrapper(outcomesLabel);
    const outcomeInputs = outcomesBlock.locator('input');
    const removeButtons = outcomesBlock.getByRole('button', { name: 'Удалить пункт', exact: true });
    const addOutcome = outcomesBlock.getByRole('button', { name: 'Добавить результат', exact: true });

    await expect(outcomesLabel).toBeVisible();
    await expect(outcomeInputs).toHaveCount(3);
    await expect(removeButtons).toHaveCount(3);
    await expect(addOutcome).toBeVisible();

    const appPanels = formPage.locator('section:visible');
    await expect(appPanels).toHaveCount(2);

    const designPanels = designPage.locator('.two-panel-grid > .panel-card.is-editing');
    await expectStyleParity(appPanels.nth(0), designPanels.nth(0), {
      props: PANEL_PROPS,
      label: 'concept edit left panel',
    });
    await expectStyleParity(appPanels.nth(1), designPanels.nth(1), {
      props: PANEL_PROPS,
      label: 'concept edit right panel',
    });

    await expectStyleParity(relevanceLabel, designPage.locator('label[for="lc-rel"]'), {
      props: LABEL_PROPS,
      label: 'concept edit field label',
    });
    await expectStyleParity(relevance, designPage.locator('#lc-rel'), {
      props: FIELD_PROPS,
      overrides: { resize: 'none' },
      label: 'concept edit relevance textarea',
    });
    await expectStyleParity(criteria, designPage.locator('#lc-crit'), {
      props: FIELD_PROPS,
      overrides: { resize: 'none' },
      label: 'concept edit criteria textarea',
    });

    const appOutcomeRow = await outcomeRowFor(removeButtons.first());
    await expectStyleParity(appOutcomeRow, designPage.locator('.outcome-row').first(), {
      props: uniqueProps(STYLE_GROUPS.layout),
      label: 'concept edit outcome row layout',
    });
    await expectStyleParity(removeButtons.first(), designPage.locator('.outcome-row .icon-btn-bordered').first(), {
      props: ICON_BUTTON_PROPS,
      label: 'concept edit remove outcome button',
    });
    const designAddOutcome = designPage.getByRole('button', {
      name: 'Добавить результат',
      exact: true,
    });
    await expectStyleParity(addOutcome, designAddOutcome, {
      props: BUTTON_LIKE_PROPS,
      label: 'concept edit add outcome button',
    });
    await expectVisualOrderParity(
      addOutcome.locator('img, svg'),
      addOutcome.locator('span'),
      designAddOutcome.locator('img'),
      designAddOutcome.locator('span'),
      { axis: 'horizontal', label: 'concept add outcome button icon before label' },
    );

    const appGrid = await resolveGridContainer(
      appPanels.first(),
      [appPanels.nth(0), appPanels.nth(1)],
      'concept edit grid',
    );
    await expectGridParity(appGrid, designPage.locator('form.two-panel-grid'), {
      minTracks: 2,
      maxTracks: 2,
      label: 'concept edit grid',
    });
    await expectLeftOf(appPanels.nth(0), appPanels.nth(1), {
      label: 'concept edit panels horizontal',
    });
    await expectSameRow([appPanels.nth(0), appPanels.nth(1)], {
      label: 'concept edit panels row',
    });
    await expectEqualWidths([appPanels.nth(0), appPanels.nth(1)], {
      label: 'concept edit panel widths',
    });

    const designRows = designPage.locator('.outcome-row');
    const [designRowOne, designRowTwo] = await Promise.all([
      boxOf(designRows.nth(0)),
      boxOf(designRows.nth(1)),
    ]);
    const outcomeGap = designRowTwo.y - (designRowOne.y + designRowOne.height);
    const appRows = await Promise.all([
      outcomeRowFor(removeButtons.nth(0)),
      outcomeRowFor(removeButtons.nth(1)),
      outcomeRowFor(removeButtons.nth(2)),
    ]);

    await expectAbove(appRows[0]!, appRows[1]!, {
      gap: outcomeGap,
      label: 'outcome row gap 1',
    });
    await expectAbove(appRows[1]!, appRows[2]!, {
      gap: outcomeGap,
      label: 'outcome row gap 2',
    });
    await expectAbove(relevance, goal, { label: 'goal below relevance' });
    await expectAbove(addOutcome, criteria, { label: 'criteria below outcomes block' });
    await expectContained(appForm, formPage, { label: 'concept edit form contained' });
    await expectHorizontallyWithinViewport(page, appForm, {
      label: 'concept edit form horizontal bounds',
    });
    await expectNoHorizontalOverflow(page);
  });

  test('[D14] 10-launch-form-project.html — проект в режиме чтения', async ({ page }) => {
    test.setTimeout(120_000);
    const designPage = await openFormPair(page, '10-launch-form-project.html');
    const formPage = formPageOf(page);

    await expectReadModeChrome(page, '1. Паспорт');
    await selectSubtab(page, '3. Проект');
    await expect(editControl(page)).toBeVisible();
    await expect(formPage.locator('input, select, textarea')).toHaveCount(0);

    const infoLabels = [
      'Проектная задача',
      'Контекст выполнения',
      'Партнёр',
      'Формат работы',
      'Ожидаемый продукт',
    ];

    for (const label of infoLabels) {
      await expect(fieldLabel(page, label)).toBeVisible();
    }

    const appPanels = formPage.locator('section:visible');
    await expect(appPanels).toHaveCount(2);

    const stagesPanel = appPanels.nth(1);
    const stagesTitle = stagesPanel.getByRole('heading', { name: 'Этапы проекта', exact: true });
    await expect(stagesTitle).toBeVisible();

    for (const badge of ['Этап 1', 'Этап 2', 'Этап 3']) {
      await expect(stagesPanel.getByText(badge, { exact: true })).toBeVisible();
    }

    const stageCards = stagesPanel.locator('article:visible');
    await expect(stageCards).toHaveCount(3);

    const activities = stagesPanel.getByText(/^Деятельность:/);
    const results = stagesPanel.getByText(/^Результат:/);
    await expect(activities).toHaveCount(3);
    await expect(results).toHaveCount(3);

    const designPanels = designPage.locator('.project-grid > .panel-card');
    await expectStyleParity(appPanels.nth(0), designPanels.nth(0), {
      props: PANEL_PROPS,
      label: 'project read info panel',
    });
    await expectStyleParity(appPanels.nth(1), designPanels.nth(1), {
      props: PANEL_PROPS,
      label: 'project read stages panel',
    });
    await expectStyleParity(
      subtabControl(page, '3. Проект'),
      designPage.locator('.segmented-tab.is-active'),
      { props: BUTTON_LIKE_PROPS, label: 'active project subtab' },
    );
    await expectEditControlIconBeforeLabel(
      page,
      designPage,
      'read project edit button icon before label',
    );
    await expectStyleParity(
      stagesTitle,
      designPage.locator('.project-grid .panel-title'),
      { props: INFO_TEXT_PROPS, label: 'project read stages title' },
    );

    const firstStage = stageCards.first();
    await expectStyleParity(firstStage, designPage.locator('.stage-card').first(), {
      props: PANEL_PROPS,
      label: 'project read stage card',
    });
    await expectStyleParity(
      stagesPanel.getByText('Этап 1', { exact: true }),
      designPage.locator('.badge-stage').first(),
      { props: BADGE_PROPS, label: 'project read stage badge' },
    );
    await expectStyleParity(activities.first(), designPage.locator('.stage-activity').first(), {
      props: INFO_TEXT_PROPS,
      label: 'project read stage activity',
    });
    await expectStyleParity(results.first(), designPage.locator('.stage-result').first(), {
      props: INFO_TEXT_PROPS,
      label: 'project read stage result',
    });

    const appInfoLabel = fieldLabel(page, 'Проектная задача');
    await expectStyleParity(
      appInfoLabel,
      designPage.locator('.project-grid .info-field-label').first(),
      { props: INFO_TEXT_PROPS, label: 'project read info label' },
    );
    await expectStyleParity(
      await readValueForLabel(appInfoLabel),
      designPage.locator('.project-grid .info-field-value').first(),
      { props: INFO_TEXT_PROPS, label: 'project read info value' },
    );

    const appGrid = await resolveGridContainer(
      appPanels.first(),
      [appPanels.nth(0), appPanels.nth(1)],
      'project read grid',
    );
    await expectGridParity(appGrid, designPage.locator('.project-grid'), {
      minTracks: 2,
      maxTracks: 2,
      label: 'project read grid',
    });
    await expectLeftOf(appPanels.nth(0), appPanels.nth(1), {
      label: 'project read panels horizontal',
    });
    await expectSameRow([appPanels.nth(0), appPanels.nth(1)], {
      label: 'project read panels row',
    });

    const designCards = designPage.locator('.stage-list .stage-card');
    const [designCardOne, designCardTwo] = await Promise.all([
      boxOf(designCards.nth(0)),
      boxOf(designCards.nth(1)),
    ]);
    const cardGap = designCardTwo.y - (designCardOne.y + designCardOne.height);

    await expectAbove(stageCards.nth(0), stageCards.nth(1), {
      gap: cardGap,
      label: 'project read stage gap 1',
    });
    await expectAbove(stageCards.nth(1), stageCards.nth(2), {
      gap: cardGap,
      label: 'project read stage gap 2',
    });
    await expectEqualWidths([stageCards.nth(0), stageCards.nth(1), stageCards.nth(2)], {
      label: 'project read stage card widths',
    });
    await expectAbove(stagesTitle, stageCards.nth(0), {
      label: 'stage list below panel heading',
    });
    await expectContained(stageCards.nth(0), appPanels.nth(1), {
      label: 'project read first stage contained',
    });
    await expectNoHorizontalOverflow(page);
  });

  test('[D15] 11-launch-form-edit-project.html — редактирование проекта', async ({ page }) => {
    test.setTimeout(120_000);
    const designPage = await openFormPair(page, '11-launch-form-edit-project.html');
    const formPage = formPageOf(page);

    await expectReadModeChrome(page, '1. Паспорт');
    await selectSubtab(page, '3. Проект');
    await expect(editControl(page)).toBeVisible();
    await editControl(page).click();
    await expect(editControl(page)).toHaveCount(0);

    await expectEditPanelActions(page, designPage);
    await expectToolbarActionsGeometry(page, designPage);

    const appProjectPanel = formPage
      .locator('form:visible')
      .filter({ hasText: 'Проектная задача' });
    await expect(appProjectPanel).toBeVisible();

    const task = appProjectPanel.getByLabel('Проектная задача', { exact: true });
    const context = appProjectPanel.getByLabel('Контекст выполнения', { exact: true });
    const partner = appProjectPanel.getByLabel('Партнёр', { exact: true });
    const workFormat = appProjectPanel.getByLabel('Формат работы', { exact: true });
    const output = appProjectPanel.getByLabel('Ожидаемый продукт', { exact: true });

    for (const control of [task, context, partner, workFormat, output]) {
      await expect(control).toBeVisible();
    }

    await expect(task).toHaveJSProperty('tagName', 'TEXTAREA');
    await expect(context).toHaveJSProperty('tagName', 'INPUT');
    await expect(partner).toHaveJSProperty('tagName', 'INPUT');
    await expect(workFormat).toHaveJSProperty('tagName', 'SELECT');
    await expect(output).toHaveJSProperty('tagName', 'INPUT');

    await expect(appProjectPanel.locator('textarea')).toHaveCount(1);
    await expect(appProjectPanel.locator('input')).toHaveCount(3);
    await expect(appProjectPanel.locator('select')).toHaveCount(1);
    await expect(workFormat.locator('option')).toHaveText([
      'Командная',
      'Индивидуальная',
      'Смешанная',
    ]);

    const appStagesPanel = formPage
      .locator('section:visible')
      .filter({ hasText: 'Этапы проекта' })
      .first();
    await expect(appStagesPanel).toBeVisible();

    const stagesTitle = appStagesPanel.getByRole('heading', { name: 'Этапы проекта', exact: true });
    await expect(stagesTitle).toBeVisible();

    const addStage = appStagesPanel
      .getByRole('button', { name: 'Этап', exact: true })
      .or(appStagesPanel.getByRole('link', { name: 'Этап', exact: true }));
    await expect(addStage).toBeVisible();

    const stageCards = appStagesPanel.locator('article:visible');
    await expect(stageCards).toHaveCount(3);

    for (const badge of ['Этап 1', 'Этап 2', 'Этап 3']) {
      await expect(appStagesPanel.getByText(badge, { exact: true })).toBeVisible();
    }

    const stageMenus = [1, 2, 3].map((position) =>
      appStagesPanel.locator(`[aria-label="Меню этапа ${String(position)}"]`),
    );

    for (const menuTrigger of stageMenus) {
      await expect(menuTrigger).toBeVisible();
    }

    await expect(appStagesPanel.getByText(/^Деятельность:/)).toHaveCount(3);
    await expect(appStagesPanel.getByText(/^Результат:/)).toHaveCount(3);

    await expectStyleParity(appProjectPanel, designPage.locator('.project-grid > form.panel-card.is-editing'), {
      props: PANEL_PROPS,
      label: 'project edit form panel',
    });
    await expectStyleParity(
      appStagesPanel,
      designPage.locator('.project-grid > section.panel-card.is-editing'),
      { props: PANEL_PROPS, label: 'project edit stages panel' },
    );

    const appTaskLabel = appProjectPanel.getByText('Проектная задача', { exact: true });
    const designTaskControl = designPage.locator('#pr-task');
    const designFormatControl = designPage.locator('#pr-fmt');
    const appTaskField = await fieldContainer(task);
    const designTaskField = await fieldContainer(designTaskControl);
    await expectStyleParity(appTaskLabel, designPage.locator('label[for="pr-task"]'), {
      props: LABEL_PROPS,
      label: 'project edit field label',
    });
    await expectStyleParity(task, designTaskControl, {
      props: FIELD_PROPS,
      overrides: { resize: 'none' },
      label: 'project edit task textarea',
    });
    await expectStyleParity(appTaskField, designTaskField, {
      props: uniqueProps(STYLE_GROUPS.layout),
      label: 'project edit task field layout',
    });
    await expectStyleParity(
      await controlShell(workFormat),
      await controlShell(designFormatControl),
      { props: FIELD_PROPS, label: 'project edit format select box' },
    );
    await expectStyleParity(
      stagesTitle,
      designPage.locator('.project-grid .panel-header .panel-title'),
      { props: INFO_TEXT_PROPS, label: 'project edit stages title' },
    );
    const designAddStage = designPage.locator('.project-grid .panel-header .btn-secondary.btn-sm');
    await expectStyleParity(addStage, designAddStage, {
      props: BUTTON_LIKE_PROPS,
      label: 'project edit add stage button',
    });
    await expectVisualOrderParity(
      addStage.locator('img, svg'),
      addStage.locator('span'),
      designAddStage.locator('img'),
      designAddStage.locator('span'),
      { axis: 'horizontal', label: 'project add stage button icon before label' },
    );
    await expectStyleParity(stageCards.nth(0), designPage.locator('.stage-card').first(), {
      props: PANEL_PROPS,
      label: 'project edit stage card',
    });
    await expectStyleParity(
      appStagesPanel.getByText('Этап 1', { exact: true }),
      designPage.locator('.badge-stage').first(),
      { props: BADGE_PROPS, label: 'project edit stage badge' },
    );

    const appGrid = await resolveGridContainer(
      appProjectPanel,
      [appProjectPanel, appStagesPanel],
      'project edit grid',
    );
    await expectGridParity(appGrid, designPage.locator('.project-grid'), {
      minTracks: 2,
      maxTracks: 2,
      label: 'project edit grid',
    });
    await expectLeftOf(appProjectPanel, appStagesPanel, {
      label: 'project edit panels horizontal',
    });
    await expectSameRow([appProjectPanel, appStagesPanel], {
      label: 'project edit panels row',
    });

    const designPartnerControl = designPage.locator('#pr-partner');
    const appPartnerField = await fieldContainer(partner);
    const appFormatField = await fieldContainer(workFormat);
    const [designPartnerField, designFormatField] = await Promise.all([
      fieldContainer(designPartnerControl),
      fieldContainer(designFormatControl),
    ]);
    const appTwoColRow = await resolveGridContainer(
      appPartnerField,
      [appPartnerField, appFormatField],
      'project edit two-column row',
      [appTaskField],
    );
    const designTwoColRow = await resolveGridContainer(
      designPartnerControl,
      [designPartnerField, designFormatField],
      'design project edit two-column row',
      [designTaskField],
    );

    await expectGridParity(appTwoColRow, designTwoColRow, {
      minTracks: 2,
      maxTracks: 2,
      label: 'project edit two-column row',
    });
    await expectSameRow([appPartnerField, appFormatField], {
      label: 'project edit partner/format row',
    });

    const [designPartnerBox, designFormatBox] = await Promise.all([
      boxOf(designPartnerField),
      boxOf(designFormatField),
    ]);
    const twoColGap = designFormatBox.x - (designPartnerBox.x + designPartnerBox.width);
    await expectLeftOf(appPartnerField, appFormatField, {
      gap: twoColGap,
      label: 'project edit partner/format gap',
    });

    const designCards = designPage.locator('.project-grid .stage-card');
    const [designCardOne, designCardTwo] = await Promise.all([
      boxOf(designCards.nth(0)),
      boxOf(designCards.nth(1)),
    ]);
    const cardGap = designCardTwo.y - (designCardOne.y + designCardOne.height);

    await expectAbove(stageCards.nth(0), stageCards.nth(1), {
      gap: cardGap,
      label: 'project edit stage gap 1',
    });
    await expectAbove(stageCards.nth(1), stageCards.nth(2), {
      gap: cardGap,
      label: 'project edit stage gap 2',
    });
    await expectEqualWidths([stageCards.nth(0), stageCards.nth(1), stageCards.nth(2)], {
      label: 'project edit stage card widths',
    });
    await expectAbove(stagesTitle, stageCards.nth(0), {
      label: 'project edit stage list below heading',
    });
    await expectContained(stageCards.nth(0), appStagesPanel, {
      label: 'project edit stage card contained',
    });

    await stageMenus[0]!.click();
    const stageMenu = page.getByRole('menu');
    await expect(stageMenu).toBeVisible();
    await expect(stageMenu.locator('[role="menuitem"]')).toHaveCount(2);
    const editStageItem = stageMenu.getByRole('menuitem', { name: 'Редактировать этап', exact: true });
    const deleteStageItem = stageMenu.getByRole('menuitem', { name: 'Удалить этап', exact: true });
    await expect(editStageItem).toBeVisible();
    await expect(deleteStageItem).toBeVisible();

    const designStageMenu = designPage.getByRole('menu');
    const designEditStageItem = designStageMenu.getByRole('menuitem', {
      name: 'Редактировать этап',
      exact: true,
    });
    const designDeleteStageItem = designStageMenu.getByRole('menuitem', {
      name: 'Удалить этап',
      exact: true,
    });

    await expectVisualOrderParity(
      editStageItem.locator('img, svg'),
      editStageItem.locator('span'),
      designEditStageItem.locator('img'),
      designEditStageItem.locator('span'),
      { axis: 'horizontal', label: 'edit stage menu item icon before label' },
    );
    await expectVisualOrderParity(
      deleteStageItem.locator('img, svg'),
      deleteStageItem.locator('span'),
      designDeleteStageItem.locator('img'),
      designDeleteStageItem.locator('span'),
      { axis: 'horizontal', label: 'delete stage menu item icon before label' },
    );
    await page.keyboard.press('Escape');
    await expect(stageMenu).toHaveCount(0);

    await expectContained(appProjectPanel, formPage, {
      label: 'project edit form contained',
    });
    await expectHorizontallyWithinViewport(page, appProjectPanel, {
      label: 'project edit form horizontal bounds',
    });
    await expectNoHorizontalOverflow(page);
  });

  test('[D16] 12-launch-form-create-stage.html — диалог нового этапа', async ({ page }) => {
    test.setTimeout(120_000);
    const designPage = await openFormPair(page, '12-launch-form-create-stage.html');
    const formPage = formPageOf(page);

    await expectReadModeChrome(page, '1. Паспорт');
    await selectSubtab(page, '3. Проект');
    await expect(editControl(page)).toBeVisible();
    await editControl(page).click();

    const appStagesPanel = formPage
      .locator('section:visible')
      .filter({ hasText: 'Этапы проекта' })
      .first();
    await expect(appStagesPanel).toBeVisible();

    const addStage = appStagesPanel
      .getByRole('button', { name: 'Этап', exact: true })
      .or(appStagesPanel.getByRole('link', { name: 'Этап', exact: true }));
    await expect(addStage).toBeVisible();
    const designAddStage = designPage.locator('.project-grid .panel-header .btn-secondary.btn-sm');
    await expectVisualOrderParity(
      addStage.locator('img, svg'),
      addStage.locator('span'),
      designAddStage.locator('img'),
      designAddStage.locator('span'),
      { axis: 'horizontal', label: 'project edit add stage button icon before label' },
    );
    const save = actionControl(page, 'Сохранить');
    const designSave = designPage.locator('.panel-actions .btn-primary.btn-sm');
    await expectVisualOrderParity(
      save.locator('img, svg'),
      save.locator('span'),
      designSave.locator('img'),
      designSave.locator('span'),
      { axis: 'horizontal', label: 'project edit toolbar save button icon before label' },
    );
    await addStage.click();

    const appDialog = page.getByRole('dialog');
    await expect(appDialog).toBeVisible();

    const dialogTitle = appDialog.getByRole('heading', { name: 'Новый этап', exact: true });
    await expect(dialogTitle).toBeVisible();

    const close = appDialog
      .getByRole('button', { name: 'Закрыть', exact: true })
      .or(appDialog.getByRole('link', { name: 'Закрыть', exact: true }));
    await expect(close).toBeVisible();

    const activity = appDialog.getByLabel('Деятельность', { exact: true });
    const result = appDialog.getByLabel('Ожидаемый результат', { exact: true });
    await expect(activity).toBeVisible();
    await expect(result).toBeVisible();
    await expect(activity).toHaveJSProperty('tagName', 'TEXTAREA');
    await expect(result).toHaveJSProperty('tagName', 'INPUT');

    const cancel = appDialog
      .getByRole('button', { name: 'Отмена', exact: true })
      .or(appDialog.getByRole('link', { name: 'Отмена', exact: true }));
    const submit = appDialog
      .getByRole('button', { name: 'Добавить', exact: true })
      .or(appDialog.getByRole('link', { name: 'Добавить', exact: true }));
    await expect(cancel).toBeVisible();
    await expect(submit).toBeVisible();

    await activity.evaluate((element) => element.blur());
    const designDialog = designPage.locator('.modal-dialog');
    await expectStyleParity(appDialog, designDialog, {
      props: DIALOG_PROPS,
      label: 'stage create dialog panel',
    });
    await expectBoxParity(appDialog, designDialog, {
      width: true,
      height: false,
      tolerancePx: 2,
      label: 'stage create dialog width',
    });
    await expectStyleParity(dialogTitle, designPage.locator('.modal-title'), {
      props: INFO_TEXT_PROPS,
      label: 'stage create dialog title',
    });

    const activityLabel = appDialog.getByText('Деятельность', { exact: true });
    await expectStyleParity(activityLabel, designPage.locator('label[for="st-act"]'), {
      props: LABEL_PROPS,
      label: 'stage create activity label',
    });
    await expectStyleParity(activity, designPage.locator('#st-act'), {
      props: FIELD_PROPS,
      overrides: { resize: 'none' },
      label: 'stage create activity textarea',
    });

    const resultLabel = appDialog.getByText('Ожидаемый результат', { exact: true });
    await expectStyleParity(resultLabel, designPage.locator('label[for="st-res"]'), {
      props: LABEL_PROPS,
      label: 'stage create result label',
    });
    await expectStyleParity(
      await controlShell(appDialog.getByLabel('Ожидаемый результат', { exact: true })),
      await controlShell(designPage.locator('#st-res')),
      { props: FIELD_PROPS, label: 'stage create result input box' },
    );

    await expectStyleParity(close, designPage.locator('.modal-close'), {
      props: ICON_BUTTON_PROPS,
      label: 'stage create close control',
    });
    await expectStyleParity(cancel, designPage.locator('.modal-footer .btn-ghost'), {
      props: BUTTON_LIKE_PROPS,
      label: 'stage create cancel button',
    });
    await expectStyleParity(submit, designPage.locator('.modal-footer .btn-primary'), {
      props: BUTTON_LIKE_PROPS,
      label: 'stage create submit button',
    });

    await expectCenteredHorizontally(page, appDialog, { label: 'stage dialog centered' });
    await expectWithinViewport(page, appDialog, { label: 'stage dialog within viewport' });

    const appActivityField = await fieldContainer(activity);
    const appResultField = await fieldContainer(result);
    const [designActivityField, designResultField] = await Promise.all([
      fieldContainer(designPage.locator('#st-act')),
      fieldContainer(designPage.locator('#st-res')),
    ]);
    const [designActivityBox, designResultBox] = await Promise.all([
      boxOf(designActivityField),
      boxOf(designResultField),
    ]);
    const fieldGap = designResultBox.y - (designActivityBox.y + designActivityBox.height);

    await expectAbove(appActivityField, appResultField, {
      gap: fieldGap,
      label: 'stage dialog field gap',
    });
    await expectAbove(activityLabel, activity, {
      label: 'activity label above textarea',
    });

    await expectSameRow([cancel, submit], { label: 'stage dialog footer row' });
    const [designCancel, designSubmit] = await Promise.all([
      boxOf(designPage.locator('.modal-footer .btn-ghost')),
      boxOf(designPage.locator('.modal-footer .btn-primary')),
    ]);
    const footerGap = designSubmit.x - (designCancel.x + designCancel.width);
    await expectLeftOf(cancel, submit, {
      gap: footerGap,
      label: 'stage dialog footer gap',
    });

    await expectVerticallyCenteredRow([dialogTitle, close], {
      label: 'stage dialog header row',
    });
    await expectLeftOf(dialogTitle, close, { label: 'close right of title' });
    await expectContained(close, appDialog, { label: 'close contained in dialog' });
    await expectBoxParity(close, designPage.locator('.modal-close'), {
      width: true,
      height: true,
      tolerancePx: 2,
      label: 'close control size',
    });
    await expectContained(submit, appDialog, { label: 'submit contained in dialog' });

    await cancel.click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(appStagesPanel.getByRole('heading', { name: 'Этапы проекта', exact: true })).toBeVisible();
  });
});
