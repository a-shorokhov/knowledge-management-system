import { test, expect, type Locator, type Page } from '@playwright/test';

import {
  DESIGN_VIEWPORT,
  STYLE_GROUPS,
  boxOf,
  expectAbove,
  expectBoxParity,
  expectContained,
  expectEqualWidths,
  expectGridParity,
  expectLeftOf,
  expectNoHorizontalOverflow,
  expectSameRow,
  expectStyleParity,
  expectVisualOrderParity,
  openDesignFile,
} from './support/designContract';
import { openDesignApp, seedDesignWorkspace } from './support/designFixtures';
import { startDesignReferenceServer, type DesignReferenceServer } from './support/designServer';

/**
 * Design-reference acceptance: 26-reflection.html, 26b-reflection-empty.html, 27-reflection-edit.html
 * Checks structure, computed styles and geometry against frontend/design-reference/part2.
 */

const REFLECTION_FIELD_LABELS = [
  'Что прошло хорошо',
  'Проблемы и сложности',
  'Материалы для обновления',
  'Решения для сохранения',
] as const;

const EMPTY_REFLECTION_DESCRIPTION =
  'Подведите итоги проведения запуска: что прошло хорошо, какие сложности возникли и что стоит изменить в следующий раз.';

let designServer: DesignReferenceServer | null = null;

function requireDesignServer(): DesignReferenceServer {
  if (designServer === null) {
    throw new Error('Design reference server is not running.');
  }

  return designServer;
}

async function verticalGap(top: Locator, bottom: Locator): Promise<number> {
  const [topBox, bottomBox] = await Promise.all([boxOf(top), boxOf(bottom)]);

  return bottomBox.y - (topBox.y + topBox.height);
}

async function horizontalGap(left: Locator, right: Locator): Promise<number> {
  const [leftBox, rightBox] = await Promise.all([boxOf(left), boxOf(right)]);

  return rightBox.x - (leftBox.x + leftBox.width);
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

function fieldContainer(control: Locator): Locator {
  return control.locator('xpath=ancestor::*[.//label][1]');
}

function reflectionRoute(moduleId: number, launchId: number): string {
  return `/modules/${String(moduleId)}/launches/${String(launchId)}/reflection`;
}

function editReflectionControl(page: Page): Locator {
  return page
    .getByRole('button', { name: 'Редактировать', exact: true })
    .or(page.getByRole('link', { name: 'Редактировать', exact: true }));
}

function fillReflectionControl(page: Page): Locator {
  return page
    .getByRole('button', { name: 'Заполнить рефлексию', exact: true })
    .or(page.getByRole('link', { name: 'Заполнить рефлексию', exact: true }));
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

test.describe('design contract — reflection', () => {
  test.beforeAll(async () => {
    designServer = await startDesignReferenceServer();
  });

  test.afterAll(async () => {
    if (designServer !== null) {
      await designServer.close();
      designServer = null;
    }
  });

  test.beforeEach(async ({ page }) => {
    await page.setViewportSize(DESIGN_VIEWPORT);
  });

  test('[D34] 26-reflection.html — read view shows four reflection fields in a two-column panel grid', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const workspace = await seedDesignWorkspace({ withReflection: true });
    const designPage = await page.context().newPage();
    await designPage.setViewportSize(DESIGN_VIEWPORT);

    try {
      await openDesignFile(designPage, requireDesignServer(), '26-reflection.html');
      await openDesignApp(
        page,
        workspace.account,
        reflectionRoute(workspace.module.id, workspace.launch.id),
      );

      const designPanel = designPage.locator('main .panel-card');
      const designHeader = designPanel.locator('.panel-header');
      const designHeading = designHeader.locator('.panel-title');
      const designEdit = designHeader.locator('.btn');
      const designGrid = designPanel.locator('.reflection-grid');
      const designLabels = designGrid.locator('.info-field-label');
      const designValues = designGrid.locator('.info-field-value');

      const appHeading = page.getByRole('heading', { name: 'Итоговая рефлексия', exact: true });
      await expect(appHeading).toHaveCount(1);
      await expect(appHeading).toBeVisible();

      const appEdit = editReflectionControl(page);
      await expect(appEdit).toHaveCount(1);
      await expect(appEdit).toBeVisible();
      await expectIconBeforeLabel(
        appEdit,
        designEdit,
        'Редактировать',
        'reflection edit icon before label',
      );

      const appHeader = appHeading.locator(
        `xpath=ancestor::*[.//*[self::a or self::button][normalize-space(.)=${xpathLiteral('Редактировать')}]][1]`,
      );
      const appPanel = ancestorContainingText(appHeading, REFLECTION_FIELD_LABELS[0]);

      const appLabels: Locator[] = [];
      const appFields: Locator[] = [];
      const appValues: Locator[] = [];

      for (const labelText of REFLECTION_FIELD_LABELS) {
        const appLabel = page.getByText(labelText, { exact: true });
        await expect(appLabel, `reflection field label «${labelText}»`).toHaveCount(1);

        const appField = fieldContainerForLabel(appLabel, labelText);
        const appValue = appField.locator('p');
        await expect(appValue, `reflection field value for «${labelText}»`).toHaveCount(1);
        await expect(appValue, `reflection field value for «${labelText}»`).toBeVisible();
        await expect(appValue, `reflection field value for «${labelText}»`).not.toHaveText('');

        appLabels.push(appLabel);
        appFields.push(appField);
        appValues.push(appValue);
      }

      const appLabel1 = appLabels[0]!;
      const appField1 = appFields[0]!;
      const appField2 = appFields[1]!;
      const appField3 = appFields[2]!;
      const appGrid = ancestorContainingText(appField1, REFLECTION_FIELD_LABELS[1]);
      const appValue1 = appValues[0]!;

      await expect(appGrid.locator('p')).toHaveCount(await designValues.count());

      await expectStyleParity(appPanel, designPanel, {
        props: [...STYLE_GROUPS.surface, ...STYLE_GROUPS.spacing],
        label: 'reflection panel card',
      });
      await expectStyleParity(appHeader, designHeader, {
        props: [...STYLE_GROUPS.layout, 'marginBottom'],
        label: 'reflection panel header',
      });
      await expectStyleParity(appHeading, designHeading, {
        props: [...STYLE_GROUPS.typography, 'marginTop', 'marginBottom'],
        label: 'reflection panel title',
      });
      await expectStyleParity(appEdit, designEdit, {
        props: STYLE_GROUPS.control,
        label: 'reflection edit button',
      });
      await expectStyleParity(appLabel1, designLabels.first(), {
        props: [...STYLE_GROUPS.typography, 'marginTop', 'marginBottom'],
        label: 'reflection info field label',
      });
      await expectStyleParity(appValue1, designValues.first(), {
        props: [...STYLE_GROUPS.typography, 'marginTop', 'marginBottom'],
        label: 'reflection info field value',
      });
      await expectGridParity(appGrid, designGrid, {
        label: 'reflection read grid',
      });

      await expectLeftOf(appHeading, appEdit, {
        label: 'reflection title precedes edit action',
      });
      await expectContained(appEdit, appPanel, {
        label: 'edit action inside reflection panel',
      });
      await expectAbove(appHeader, appGrid, {
        gap: await verticalGap(designHeader, designGrid),
        tolerancePx: 2,
        label: 'reflection panel header above grid',
      });
      await expectContained(appGrid, appPanel, {
        label: 'reflection grid inside panel',
      });
      await expectSameRow([appLabel1, appLabels[1]!], {
        label: 'first reflection row aligns labels',
      });
      await expectLeftOf(appField1, appField2, {
        label: 'reflection fields form two columns',
      });
      await expectAbove(appField1, appField3, {
        label: 'third reflection field starts second grid row',
      });
      await expectEqualWidths([appField1, appField2], {
        label: 'reflection grid columns have equal widths',
      });
      await expectNoHorizontalOverflow(page);
    } finally {
      await designPage.close();
    }
  });

  test('[D35] 26b-reflection-empty.html — empty reflection state shows icon, copy and primary fill action', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const workspace = await seedDesignWorkspace();
    const designPage = await page.context().newPage();
    await designPage.setViewportSize(DESIGN_VIEWPORT);

    try {
      await openDesignFile(designPage, requireDesignServer(), '26b-reflection-empty.html');
      await openDesignApp(
        page,
        workspace.account,
        reflectionRoute(workspace.module.id, workspace.launch.id),
      );

      const designEmpty = designPage.locator('main .empty-state-box');
      const designIcon = designEmpty.locator('.empty-state-icon');
      const designIconImage = designIcon.locator('img');
      const designTitle = designEmpty.locator('.empty-state-title');
      const designDescription = designEmpty.locator('.empty-state-desc');
      const designButton = designEmpty.locator('.btn.btn-primary');

      const appTitle = page.getByRole('heading', {
        name: 'Рефлексия ещё не заполнена',
        exact: true,
      });
      await expect(appTitle).toHaveCount(1);
      await expect(appTitle).toBeVisible();

      const appDescription = page.getByText(EMPTY_REFLECTION_DESCRIPTION, { exact: true });
      await expect(appDescription).toHaveCount(1);
      await expect(appDescription).toBeVisible();

      const appButton = fillReflectionControl(page);
      await expect(appButton).toHaveCount(1);
      await expect(appButton).toBeVisible();
      await expectIconBeforeLabel(
        appButton,
        designButton,
        'Заполнить рефлексию',
        'reflection empty fill action icon before label',
      );

      const appEmpty = appTitle.locator('xpath=ancestor::*[.//button or .//a][1]');
      await expect(appEmpty).toHaveCount(1);
      const appIcon = appTitle.locator(
        'xpath=preceding-sibling::*[self::img or self::svg or .//img or .//svg][1]',
      );
      await expect(appIcon).toHaveCount(1);
      const appIconImage = appIcon.locator('img, svg');
      await expect(appIconImage).toHaveCount(1);
      await expect(appIconImage).toBeVisible();

      await expectStyleParity(appEmpty, designEmpty, {
        props: [
          ...STYLE_GROUPS.surface,
          ...STYLE_GROUPS.spacing,
          ...STYLE_GROUPS.layout,
          'minHeight',
          'textAlign',
        ],
        label: 'empty reflection state box',
      });
      await expectStyleParity(appIcon, designIcon, {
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
        label: 'empty reflection icon badge',
      });
      await expectStyleParity(appTitle, designTitle, {
        props: [...STYLE_GROUPS.typography, 'marginTop', 'marginBottom'],
        label: 'empty reflection title',
      });
      await expectStyleParity(appDescription, designDescription, {
        props: [...STYLE_GROUPS.typography, 'marginTop', 'marginBottom', 'maxWidth'],
        label: 'empty reflection description',
      });
      await expectStyleParity(appButton, designButton, {
        props: [...STYLE_GROUPS.control, 'display', 'alignItems', 'justifyContent', 'gap'],
        label: 'empty reflection primary action',
      });
      await expectBoxParity(appIconImage, designIconImage, {
        tolerancePx: 1,
        label: 'empty reflection icon glyph size',
      });
      await expectBoxParity(appEmpty, designEmpty, {
        tolerancePx: 2,
        label: 'empty reflection state bounds',
      });

      await expectContained(appIcon, appEmpty, {
        label: 'empty state icon inside box',
      });
      await expectContained(appTitle, appEmpty, {
        label: 'empty state title inside box',
      });
      await expectContained(appDescription, appEmpty, {
        label: 'empty state description inside box',
      });
      await expectContained(appButton, appEmpty, {
        label: 'empty state action inside box',
      });
      await expectAbove(appIcon, appTitle, {
        gap: await verticalGap(designIcon, designTitle),
        tolerancePx: 2,
        label: 'empty state icon above title',
      });
      await expectAbove(appTitle, appDescription, {
        gap: await verticalGap(designTitle, designDescription),
        tolerancePx: 2,
        label: 'empty state title above description',
      });
      await expectAbove(appDescription, appButton, {
        gap: await verticalGap(designDescription, designButton),
        tolerancePx: 2,
        label: 'empty state description above action',
      });
      await expectNoHorizontalOverflow(page);
    } finally {
      await designPage.close();
    }
  });

  test('[D36] 27-reflection-edit.html — edit action shows prefilled fields, header actions and editing panel', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const workspace = await seedDesignWorkspace({ withReflection: true });
    const seededReflection = workspace.reflection;

    if (seededReflection === null) {
      throw new Error('Expected a seeded reflection for the edit screen.');
    }

    const designPage = await page.context().newPage();
    await designPage.setViewportSize(DESIGN_VIEWPORT);

    try {
      await openDesignFile(designPage, requireDesignServer(), '27-reflection-edit.html');
      await openDesignApp(
        page,
        workspace.account,
        reflectionRoute(workspace.module.id, workspace.launch.id),
      );

      const appEdit = editReflectionControl(page);
      await expect(appEdit).toHaveCount(1);
      await expect(appEdit).toBeVisible();
      await appEdit.click();
      await page.mouse.move(0, 0);
      await expect(page.getByLabel(REFLECTION_FIELD_LABELS[0], { exact: true })).toBeVisible();

      const designForm = designPage.locator('form.panel-card');
      const designHeader = designForm.locator('.panel-header');
      const designHeading = designHeader.locator('.panel-title');
      const designActions = designHeader.locator('.panel-actions');
      const designCancel = designActions.locator('.btn-ghost');
      const designSave = designActions.locator('.btn-primary');
      const designGrid = designForm.locator('.reflection-grid');
      const designField1 = designGrid.locator('.field').first();
      const designLabel1 = designField1.locator('.field-label');
      const designFieldCount = await designGrid.locator('.field').count();

      const appHeading = page.getByRole('heading', { name: 'Итоговая рефлексия', exact: true });
      await expect(appHeading).toHaveCount(1);
      await expect(appHeading).toBeVisible();

      const appForm = page.locator('main form').filter({ has: appHeading });
      await expect(appForm).toHaveCount(1);
      await expect(appForm).toBeVisible();
      const appHeader = appHeading.locator(
        `xpath=ancestor::*[.//*[self::a or self::button][normalize-space(.)=${xpathLiteral('Сохранить')}]][1]`,
      );

      const appCancel = appForm
        .getByRole('button', { name: 'Отмена', exact: true })
        .or(appForm.getByRole('link', { name: 'Отмена', exact: true }));
      const appSave = appForm.getByRole('button', { name: 'Сохранить', exact: true });
      await expect(appCancel).toHaveCount(1);
      await expect(appCancel).toBeVisible();
      await expect(appSave).toHaveCount(1);
      await expect(appSave).toBeVisible();
      await expectIconBeforeLabel(
        appSave,
        designSave,
        'Сохранить',
        'reflection save icon before label',
      );
      const appActions = appCancel.locator(
        `xpath=ancestor::*[.//*[self::a or self::button][normalize-space(.)=${xpathLiteral('Сохранить')}]][1]`,
      );

      const appTextareas = REFLECTION_FIELD_LABELS.map((label) =>
        page.getByLabel(label, { exact: true }),
      );

      for (const textarea of appTextareas) {
        await expect(textarea).toHaveCount(1);
      }

      const appFields = appTextareas.map((textarea) => fieldContainer(textarea));
      const appField1 = appFields[0]!;
      const appField2 = appFields[1]!;
      const appField3 = appFields[2]!;
      const appGrid = ancestorContainingText(appField1, REFLECTION_FIELD_LABELS[1]);
      const appLabel1 = appField1.locator('label');
      await expect(appLabel1).toHaveCount(1);

      await expect(appForm.getByRole('textbox')).toHaveCount(designFieldCount);
      await expect(appForm.locator('label')).toHaveCount(designFieldCount);

      await expect(appTextareas[0]!).toHaveValue(seededReflection.what_went_well ?? '');
      await expect(appTextareas[1]!).toHaveValue(seededReflection.recurring_problems ?? '');
      await expect(appTextareas[2]!).toHaveValue(seededReflection.materials_to_update ?? '');
      await expect(appTextareas[3]!).toHaveValue(seededReflection.decisions_to_keep ?? '');

      await expectStyleParity(appForm, designForm, {
        props: [...STYLE_GROUPS.surface, ...STYLE_GROUPS.spacing],
        label: 'reflection edit panel',
      });
      await expectStyleParity(appHeader, designHeader, {
        props: [...STYLE_GROUPS.layout, 'marginBottom'],
        label: 'reflection edit panel header',
      });
      await expectStyleParity(appHeading, designHeading, {
        props: [...STYLE_GROUPS.typography, 'marginTop', 'marginBottom'],
        label: 'reflection edit panel title',
      });
      await expectStyleParity(appActions, designActions, {
        props: STYLE_GROUPS.layout,
        label: 'reflection edit panel actions',
      });
      await expectStyleParity(appCancel, designCancel, {
        props: STYLE_GROUPS.control,
        label: 'reflection cancel button',
      });
      await expectStyleParity(appSave, designSave, {
        props: STYLE_GROUPS.control,
        label: 'reflection save button',
      });
      await expectStyleParity(appField1, designField1, {
        props: ['display', 'flexDirection', 'gap'],
        label: 'reflection edit field layout',
      });
      await expectStyleParity(appLabel1, designLabel1, {
        props: [...STYLE_GROUPS.typography, 'marginTop', 'marginBottom'],
        label: 'reflection edit field label',
      });

      for (let index = 0; index < REFLECTION_FIELD_LABELS.length; index += 1) {
        const label = REFLECTION_FIELD_LABELS[index]!;
        await expectStyleParity(
          appTextareas[index]!,
          designPage.getByLabel(label, { exact: true }),
          {
            props: [...STYLE_GROUPS.control, 'resize'],
            overrides: { resize: 'none' },
            label: `reflection textarea «${label}»`,
          },
        );
      }

      await expectGridParity(appGrid, designGrid, {
        label: 'reflection edit fields grid',
      });

      await expectContained(appHeading, appForm, {
        label: 'edit panel title inside form',
      });
      await expectContained(appActions, appHeader, {
        label: 'edit panel actions inside header',
      });
      await expectLeftOf(appHeading, appActions, {
        label: 'edit panel title precedes header actions',
      });
      await expectAbove(appHeader, appGrid, {
        gap: await verticalGap(designHeader, designGrid),
        tolerancePx: 2,
        label: 'edit panel header above fields grid',
      });
      await expectSameRow([appCancel, appSave], {
        label: 'cancel and save share action row',
      });
      await expectLeftOf(appCancel, appSave, {
        gap: await horizontalGap(designCancel, designSave),
        tolerancePx: 2,
        label: 'cancel precedes save in panel header',
      });
      await expectContained(appGrid, appForm, {
        label: 'edit grid inside reflection form',
      });
      await expectSameRow([appField1, appField2], {
        label: 'first edit form row aligns fields',
      });
      await expectLeftOf(appField1, appField2, {
        gap: await horizontalGap(designField1, designGrid.locator('.field').nth(1)),
        tolerancePx: 2,
        label: 'edit form fields form two columns',
      });
      await expectAbove(appField1, appField3, {
        gap: await verticalGap(designField1, designGrid.locator('.field').nth(2)),
        tolerancePx: 2,
        label: 'third edit field starts second grid row',
      });
      await expectEqualWidths([appField1, appField2], {
        label: 'edit form grid columns have equal widths',
      });
      await expectNoHorizontalOverflow(page);
    } finally {
      await designPage.close();
    }
  });
});
