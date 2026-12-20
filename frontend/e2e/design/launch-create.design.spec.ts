import { expect, test, type Locator, type Page } from '@playwright/test';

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
 * Design-reference acceptance: 01-launch-create.html, 01b-launch-create-passport.html, 01c-launch-create-concept.html, 01d-launch-create-project.html
 * Checks structure, computed styles and geometry against frontend/design-reference/part2.
 */
test.describe('design contract — launch-create', () => {
  let designServer: DesignReferenceServer;

  test.beforeAll(async () => {
    designServer = await startDesignReferenceServer();
  });

  test.afterAll(async () => {
    await designServer.close();
  });

  test('[D01] 01-launch-create.html — основные сведения: структура, стили и геометрия формы', async ({
    page,
    context,
  }) => {
    test.setTimeout(120_000);
    await page.setViewportSize(DESIGN_VIEWPORT);
    const workspace = await seedDesignWorkspace({ withContent: false, withNotes: false });
    const designPage = await context.newPage();
    await designPage.setViewportSize(DESIGN_VIEWPORT);

    try {
      await openDesignFile(designPage, designServer, '01-launch-create.html');
      await openDesignApp(
        page,
        workspace.account,
        `/modules/${String(workspace.module.id)}/launches/new`,
      );
      await expect(page.getByTestId('launch-create-page')).toBeVisible();

      await expectCreateHeader(page, designPage, workspace.module.title);
      await expectCreateTabs(page, designPage, 'Основные сведения');
      await expectFieldsVisible(page, designPage, [
        'Название запуска',
        'Семестр',
        'Дата начала',
        'Дата окончания',
        'Статус',
        'Участники',
        'Описание запуска',
        'Что изменилось',
        'Причина изменений',
      ]);
      await expect(fieldControl(page, 'Год'), 'app control «Год»').toBeVisible();
      await expectFieldCount(page, designPage, ['Год']);
      await expectCreateActions(page, designPage);

      const appName = fieldControl(page, 'Название запуска');
      const designName = fieldControl(designPage, 'Название запуска');
      const appNameLabel = fieldLabel(page, 'Название запуска');
      const designNameLabel = fieldLabel(designPage, 'Название запуска');
      const appNameShell = await inputShell(appName);
      const designNameShell = await inputShell(designName);
      const appYear = fieldControl(page, 'Год');
      const appYearLabel = fieldLabel(page, 'Год');
      const appYearShell = await inputShell(appYear);
      const appSemester = fieldControl(page, 'Семестр');
      const designSemester = fieldControl(designPage, 'Семестр');
      const appDescription = fieldControl(page, 'Описание запуска');
      const designDescription = fieldControl(designPage, 'Описание запуска');
      const appDescriptionField = await textAreaField(appDescription);
      const designDescriptionField = await textAreaField(designDescription);
      const appNameField = await inputField(appName);
      const designNameField = await inputField(designName);

      // Style parity: labels, controls, selects and textareas.
      await expectStyleParity(appNameLabel, designNameLabel, {
        props: LABEL_STYLE_PROPS,
        label: 'field label typography',
      });
      await expectStyleParity(appNameShell, designNameShell, {
        props: CONTROL_STYLE_PROPS,
        label: 'text input shell',
      });
      await expectStyleParity(appYearLabel, designNameLabel, {
        props: LABEL_STYLE_PROPS,
        label: 'year field label typography',
      });
      await expectStyleParity(appYearShell, designNameShell, {
        props: CONTROL_STYLE_PROPS,
        label: 'year input shell',
      });
      await expectStyleParity(appSemester, designSemester, {
        props: [...STYLE_GROUPS.typography],
        label: 'select typography',
      });
      await expectStyleParity(appDescription, designDescription, {
        props: TEXTAREA_STYLE_PROPS,
        overrides: { resize: 'none' },
        label: 'description textarea',
      });

      // Semester keeps only the two season choices; labels follow the separate year input.
      const appSemesterOptions = appSemester.locator('option');
      await expect(appSemesterOptions).toHaveCount(3);
      expect(await appSemesterOptions.allTextContents()).toEqual(
        await designSemester.locator('option').allTextContents(),
      );
      expect(
        await appSemesterOptions.evaluateAll((options) =>
          options.map((option) => (option as HTMLOptionElement).value),
        ),
      ).toEqual(['', 'spring', 'autumn']);
      await appYear.fill('2027');
      expect(await appSemesterOptions.allTextContents()).toEqual([
        'Выберите семестр...',
        '2027 Весна',
        '2027 Осень',
      ]);
      await appYear.fill('');

      // Geometry: two-column form grid, aligned columns, label gap and date row.
      const designFormColumns = designPage.locator('form .form-columns');
      const appFormColumns = await resolveGridContainer(
        appName,
        [appNameField, appDescriptionField],
        'basic form columns',
      );

      await expectGridParity(appFormColumns, designFormColumns, {
        minTracks: 2,
        maxTracks: 2,
        label: 'basic form columns',
      });
      await expectBoxParity(appNameShell, designNameShell, {
        label: 'text input control',
      });
      await expectSameRow([appNameShell, appDescription], {
        label: 'first fields of both form columns aligned at the top',
      });
      await expectLeftOf(appNameField, appDescriptionField, {
        gap: await horizontalGap(designNameField, designDescriptionField),
        label: 'form column gap',
      });
      await expectAbove(appNameLabel, appNameShell, {
        gap: await verticalGap(designNameLabel, designNameShell),
        label: 'label to input gap',
      });

      const appYearField = await inputField(appYear);
      const appSemesterField = await inputField(appSemester);
      await expectSameRow([appYearField, appSemesterField], {
        label: 'year and semester share one row',
      });
      await expectEqualWidths([appYearShell, await inputShell(appSemester)], {
        label: 'year and semester equal widths',
      });

      const appStart = fieldControl(page, 'Дата начала');
      const designStart = fieldControl(designPage, 'Дата начала');
      const appEnd = fieldControl(page, 'Дата окончания');
      const designEnd = fieldControl(designPage, 'Дата окончания');
      const appStartField = await inputField(appStart);
      const appEndField = await inputField(appEnd);
      const designStartField = await inputField(designStart);
      const designEndField = await inputField(designEnd);
      const appStartShell = await inputShell(appStart);
      const appEndShell = await inputShell(appEnd);
      const designStartShell = await inputShell(designStart);
      const designEndShell = await inputShell(designEnd);
      const appDateRow = await resolveGridContainer(
        appStart,
        [appStartField, appEndField],
        'date fields row',
        [appNameField],
      );
      const designDateRow = await resolveGridContainer(
        designStart,
        [designStartField, designEndField],
        'design date fields row',
        [designNameField],
      );

      await expectGridParity(appDateRow, designDateRow, {
        minTracks: 2,
        maxTracks: 2,
        label: 'date fields row',
      });
      await expectLeftOf(appStartShell, appEndShell, {
        gap: await horizontalGap(designStartShell, designEndShell),
        label: 'date fields gap',
      });
      await expectEqualWidths([appStartShell, appEndShell], {
        label: 'date fields equal widths',
      });

      await expectNoHorizontalOverflow(page);
    } finally {
      await designPage.close();
    }
  });

  test('[D02] 01b-launch-create-passport.html — паспорт: поля, панель и трёхколоночная сетка', async ({
    page,
    context,
  }) => {
    test.setTimeout(120_000);
    await page.setViewportSize(DESIGN_VIEWPORT);
    const workspace = await seedDesignWorkspace({ withContent: false, withNotes: false });
    const designPage = await context.newPage();
    await designPage.setViewportSize(DESIGN_VIEWPORT);

    try {
      await openDesignFile(designPage, designServer, '01b-launch-create-passport.html');
      await openDesignApp(
        page,
        workspace.account,
        `/modules/${String(workspace.module.id)}/launches/new`,
      );
      await expect(page.getByTestId('launch-create-page')).toBeVisible();

      await expectCreateHeader(page, designPage, workspace.module.title);
      await clickTab(page, 'Паспорт');
      await expectCreateTabs(page, designPage, 'Паспорт');
      await expectFieldsVisible(page, designPage, [
        'Категория',
        'Тип модуля',
        'Формат',
        'Недель',
        'Ак. часов',
        'Вместимость',
        'Целевая аудитория',
        'Аннотация',
      ]);
      await expectFieldCount(page, designPage);
      await expectCreateActions(page, designPage);

      const appCategory = fieldControl(page, 'Категория');
      const designCategory = fieldControl(designPage, 'Категория');
      const appCategoryLabel = fieldLabel(page, 'Категория');
      const designCategoryLabel = fieldLabel(designPage, 'Категория');
      const appCategoryShell = await inputShell(appCategory);
      const designCategoryShell = await inputShell(designCategory);
      const appAnnotation = fieldControl(page, 'Аннотация');
      const designAnnotation = fieldControl(designPage, 'Аннотация');
      const appType = fieldControl(page, 'Тип модуля');
      const designType = fieldControl(designPage, 'Тип модуля');
      const appFormat = fieldControl(page, 'Формат');
      const designFormat = fieldControl(designPage, 'Формат');
      const appWeeks = fieldControl(page, 'Недель');
      const designWeeks = fieldControl(designPage, 'Недель');

      await expectStyleParity(appCategoryLabel, designCategoryLabel, {
        props: LABEL_STYLE_PROPS,
        label: 'passport field label typography',
      });
      await expectStyleParity(appCategoryShell, designCategoryShell, {
        props: CONTROL_STYLE_PROPS,
        label: 'passport input shell',
      });
      await expectStyleParity(fieldControl(page, 'Тип модуля'), fieldControl(designPage, 'Тип модуля'), {
        props: [...STYLE_GROUPS.typography],
        label: 'passport select typography',
      });
      await expectStyleParity(appAnnotation, designAnnotation, {
        props: TEXTAREA_STYLE_PROPS,
        overrides: { resize: 'none' },
        label: 'annotation textarea',
      });

      const appCategoryField = await inputField(appCategory);
      const appTypeField = await inputField(appType);
      const appFormatField = await inputField(appFormat);
      const appWeeksField = await inputField(appWeeks);
      const designCategoryField = await inputField(designCategory);
      const designTypeField = await inputField(designType);
      const designFormatField = await inputField(designFormat);
      const designWeeksField = await inputField(designWeeks);
      const appTypeShell = await inputShell(appType);
      const appFormatShell = await inputShell(appFormat);
      const designTypeShell = await inputShell(designType);
      const appFirstRow = await resolveGridContainer(
        appCategory,
        [appCategoryField, appTypeField, appFormatField],
        'passport first three-column row',
        [appWeeksField],
      );
      const designFirstRow = await resolveGridContainer(
        designCategory,
        [designCategoryField, designTypeField, designFormatField],
        'design passport first three-column row',
        [designWeeksField],
      );

      await expectGridParity(appFirstRow, designFirstRow, {
        minTracks: 3,
        maxTracks: 3,
        label: 'passport first three-column row',
      });
      await expectBoxParity(appCategoryShell, designCategoryShell, {
        label: 'passport category control width inside three-column row',
      });
      await expectSameRow([appCategoryShell, appTypeShell, appFormatShell], {
        label: 'category, module type and format share one row',
      });
      await expectEqualWidths(
        [appCategoryShell, appTypeShell, appFormatShell],
        { label: 'three-column row equal field widths' },
      );
      await expectLeftOf(appCategoryShell, appTypeShell, {
        gap: await horizontalGap(designCategoryShell, designTypeShell),
        label: 'first row horizontal gap',
      });
      await expectAbove(appCategoryField, appWeeksField, {
        gap: await verticalGap(designCategoryField, designWeeksField),
        label: 'vertical gap between passport rows',
      });
      await expectAbove(appCategoryLabel, appCategoryShell, {
        gap: await verticalGap(designCategoryLabel, designCategoryShell),
        label: 'passport label to input gap',
      });

      await expectNoHorizontalOverflow(page);
    } finally {
      await designPage.close();
    }
  });

  test('[D03] 01c-launch-create-concept.html — образовательный замысел: поля и двухколоночная сетка', async ({
    page,
    context,
  }) => {
    test.setTimeout(120_000);
    await page.setViewportSize(DESIGN_VIEWPORT);
    const workspace = await seedDesignWorkspace({ withContent: false, withNotes: false });
    const designPage = await context.newPage();
    await designPage.setViewportSize(DESIGN_VIEWPORT);

    try {
      await openDesignFile(designPage, designServer, '01c-launch-create-concept.html');
      await openDesignApp(
        page,
        workspace.account,
        `/modules/${String(workspace.module.id)}/launches/new`,
      );
      await expect(page.getByTestId('launch-create-page')).toBeVisible();

      await expectCreateHeader(page, designPage, workspace.module.title);
      await clickTab(page, 'Образовательный замысел');
      await expectCreateTabs(page, designPage, 'Образовательный замысел');
      await expectFieldsVisible(page, designPage, [
        'Актуальность',
        'Образовательная цель',
        'Пререквизиты',
        'Критерии освоения',
      ]);
      await expectFieldCount(page, designPage);
      await expectCreateActions(page, designPage);

      const appRelevance = fieldControl(page, 'Актуальность');
      const designRelevance = fieldControl(designPage, 'Актуальность');
      const appRelevanceLabel = fieldLabel(page, 'Актуальность');
      const designRelevanceLabel = fieldLabel(designPage, 'Актуальность');
      const appGoal = fieldControl(page, 'Образовательная цель');
      const designGoal = fieldControl(designPage, 'Образовательная цель');
      const appPrerequisites = fieldControl(page, 'Пререквизиты');
      const designPrerequisites = fieldControl(designPage, 'Пререквизиты');
      const appCriteria = fieldControl(page, 'Критерии освоения');
      const designCriteria = fieldControl(designPage, 'Критерии освоения');
      const appRelevanceField = await textAreaField(appRelevance);
      const appGoalField = await textAreaField(appGoal);
      const appPrerequisitesField = await inputField(appPrerequisites);
      const appCriteriaField = await inputField(appCriteria);
      const designRelevanceField = await textAreaField(designRelevance);
      const designGoalField = await textAreaField(designGoal);
      const designPrerequisitesField = await inputField(designPrerequisites);
      const designCriteriaField = await inputField(designCriteria);
      const appPrerequisitesShell = await inputShell(appPrerequisites);
      const designPrerequisitesShell = await inputShell(designPrerequisites);
      const appCriteriaShell = await inputShell(appCriteria);

      await expectStyleParity(appRelevanceLabel, designRelevanceLabel, {
        props: LABEL_STYLE_PROPS,
        label: 'concept field label typography',
      });
      await expectStyleParity(appRelevance, designRelevance, {
        props: TEXTAREA_STYLE_PROPS,
        overrides: { resize: 'none' },
        label: 'concept relevance textarea',
      });
      await expectStyleParity(appPrerequisitesShell, designPrerequisitesShell, {
        props: CONTROL_STYLE_PROPS,
        label: 'concept prerequisites input shell',
      });

      const designFirstRow = await resolveGridContainer(
        designRelevance,
        [designRelevanceField, designGoalField],
        'design concept first two-column row',
        [designPrerequisitesField],
      );
      const designSecondRow = await resolveGridContainer(
        designPrerequisites,
        [designPrerequisitesField, designCriteriaField],
        'design concept second two-column row',
        [designRelevanceField],
      );
      const appFirstRow = await resolveGridContainer(
        appRelevance,
        [appRelevanceField, appGoalField],
        'concept first two-column row',
        [appPrerequisitesField],
      );
      const appSecondRow = await resolveGridContainer(
        appPrerequisites,
        [appPrerequisitesField, appCriteriaField],
        'concept second two-column row',
        [appRelevanceField],
      );

      await expectGridParity(appFirstRow, designFirstRow, {
        minTracks: 2,
        maxTracks: 2,
        label: 'concept first two-column row',
      });
      await expectGridParity(appSecondRow, designSecondRow, {
        minTracks: 2,
        maxTracks: 2,
        label: 'concept second two-column row',
      });
      await expectSameRow([appRelevanceField, appGoalField], {
        label: 'relevance and goal textareas share one row',
      });
      await expectSameRow([appPrerequisitesShell, appCriteriaShell], {
        label: 'prerequisites and criteria inputs share one row',
      });
      await expectEqualWidths([appRelevanceField, appGoalField], {
        label: 'first concept row equal widths',
      });
      await expectLeftOf(appRelevanceField, appGoalField, {
        gap: await horizontalGap(designRelevanceField, designGoalField),
        label: 'concept row horizontal gap',
      });
      await expectAbove(appRelevanceField, appPrerequisitesField, {
        gap: await verticalGap(designRelevanceField, designPrerequisitesField),
        label: 'vertical gap between concept rows',
      });
      await expectAbove(appRelevanceLabel, appRelevance, {
        gap: await verticalGap(designRelevanceLabel, designRelevance),
        label: 'concept label to control gap',
      });

      await expectNoHorizontalOverflow(page);
    } finally {
      await designPage.close();
    }
  });

  test('[D04] 01d-launch-create-project.html — проект: поля, селект и двухколоночная сетка', async ({
    page,
    context,
  }) => {
    test.setTimeout(120_000);
    await page.setViewportSize(DESIGN_VIEWPORT);
    const workspace = await seedDesignWorkspace({ withContent: false, withNotes: false });
    const designPage = await context.newPage();
    await designPage.setViewportSize(DESIGN_VIEWPORT);

    try {
      await openDesignFile(designPage, designServer, '01d-launch-create-project.html');
      await openDesignApp(
        page,
        workspace.account,
        `/modules/${String(workspace.module.id)}/launches/new`,
      );
      await expect(page.getByTestId('launch-create-page')).toBeVisible();

      await expectCreateHeader(page, designPage, workspace.module.title);
      await clickTab(page, 'Проект');
      await expectCreateTabs(page, designPage, 'Проект');
      await expectFieldsVisible(page, designPage, [
        'Проектная задача',
        'Ожидаемый продукт',
        'Партнёр',
        'Формат работы',
      ]);
      await expectFieldCount(page, designPage);
      await expectCreateActions(page, designPage);

      const appTask = fieldControl(page, 'Проектная задача');
      const designTask = fieldControl(designPage, 'Проектная задача');
      const appTaskLabel = fieldLabel(page, 'Проектная задача');
      const designTaskLabel = fieldLabel(designPage, 'Проектная задача');
      const appOutput = fieldControl(page, 'Ожидаемый продукт');
      const designOutput = fieldControl(designPage, 'Ожидаемый продукт');
      const appPartner = fieldControl(page, 'Партнёр');
      const designPartner = fieldControl(designPage, 'Партнёр');
      const appFormat = fieldControl(page, 'Формат работы');
      const designFormat = fieldControl(designPage, 'Формат работы');
      const appTaskField = await textAreaField(appTask);
      const appOutputField = await textAreaField(appOutput);
      const appPartnerField = await inputField(appPartner);
      const appFormatField = await inputField(appFormat);
      const designTaskField = await textAreaField(designTask);
      const designOutputField = await textAreaField(designOutput);
      const designPartnerField = await inputField(designPartner);
      const designFormatField = await inputField(designFormat);
      const appPartnerShell = await inputShell(appPartner);
      const appFormatShell = await inputShell(appFormat);
      const designPartnerShell = await inputShell(designPartner);
      const designFormatShell = await inputShell(designFormat);

      await expectStyleParity(appTaskLabel, designTaskLabel, {
        props: LABEL_STYLE_PROPS,
        label: 'project field label typography',
      });
      await expectStyleParity(appTask, designTask, {
        props: TEXTAREA_STYLE_PROPS,
        overrides: { resize: 'none' },
        label: 'project task textarea',
      });
      await expectStyleParity(appPartnerShell, designPartnerShell, {
        props: CONTROL_STYLE_PROPS,
        label: 'project partner input shell',
      });
      await expectStyleParity(appFormat, designFormat, {
        props: [...STYLE_GROUPS.typography],
        label: 'project work format select typography',
      });

      const designFirstRow = await resolveGridContainer(
        designTask,
        [designTaskField, designOutputField],
        'design project first two-column row',
        [designPartnerField],
      );
      const designSecondRow = await resolveGridContainer(
        designPartner,
        [designPartnerField, designFormatField],
        'design project second two-column row',
        [designTaskField],
      );
      const appFirstRow = await resolveGridContainer(
        appTask,
        [appTaskField, appOutputField],
        'project first two-column row',
        [appPartnerField],
      );
      const appSecondRow = await resolveGridContainer(
        appPartner,
        [appPartnerField, appFormatField],
        'project second two-column row',
        [appTaskField],
      );

      await expectGridParity(appFirstRow, designFirstRow, {
        minTracks: 2,
        maxTracks: 2,
        label: 'project first two-column row',
      });
      await expectGridParity(appSecondRow, designSecondRow, {
        minTracks: 2,
        maxTracks: 2,
        label: 'project second two-column row',
      });
      await expectSameRow([appTaskField, appOutputField], {
        label: 'project task and expected product share one row',
      });
      await expectSameRow([appPartnerShell, appFormatShell], {
        label: 'partner and work format share one row',
      });
      await expectEqualWidths([appTaskField, appOutputField], {
        label: 'first project row equal widths',
      });
      await expectLeftOf(appTaskField, appOutputField, {
        gap: await horizontalGap(designTaskField, designOutputField),
        label: 'project row horizontal gap',
      });
      await expectLeftOf(appPartnerShell, appFormatShell, {
        gap: await horizontalGap(designPartnerShell, designFormatShell),
        label: 'project second row horizontal gap',
      });
      await expectAbove(appTaskField, appPartnerField, {
        gap: await verticalGap(designTaskField, designPartnerField),
        label: 'vertical gap between project rows',
      });
      await expectAbove(appTaskLabel, appTask, {
        gap: await verticalGap(designTaskLabel, designTask),
        label: 'project label to control gap',
      });

      await expectNoHorizontalOverflow(page);
    } finally {
      await designPage.close();
    }
  });
});

const CREATE_TABS = [
  'Основные сведения',
  'Паспорт',
  'Образовательный замысел',
  'Проект',
] as const;

const LABEL_STYLE_PROPS = uniqueProps(STYLE_GROUPS.typography);

const CONTROL_STYLE_PROPS = uniqueProps(
  STYLE_GROUPS.control,
  STYLE_GROUPS.surface,
  STYLE_GROUPS.spacing,
  STYLE_GROUPS.typography,
  ['display', 'alignItems', 'justifyContent', 'gap', 'whiteSpace'],
);

const TEXTAREA_STYLE_PROPS = uniqueProps(CONTROL_STYLE_PROPS, ['resize']);

const TAB_STYLE_PROPS = uniqueProps(
  STYLE_GROUPS.typography,
  STYLE_GROUPS.surface,
  STYLE_GROUPS.spacing,
  ['height', 'display', 'alignItems', 'whiteSpace'],
);

const TAB_ROW_STYLE_PROPS = uniqueProps(
  STYLE_GROUPS.layout,
  STYLE_GROUPS.surface,
  STYLE_GROUPS.spacing,
  ['height'],
);

const ACTION_ROW_STYLE_PROPS = [
  'display',
  'alignItems',
  'justifyContent',
  'gap',
  'paddingTop',
];

function uniqueProps(...groups: ReadonlyArray<readonly string[]>): string[] {
  return [...new Set(groups.flat())];
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function fieldControl(page: Page, label: string): Locator {
  return page.getByLabel(label, { exact: true });
}

function fieldLabel(page: Page, label: string): Locator {
  return page
    .locator('label')
    .filter({ hasText: new RegExp(`^${escapeRegExp(label)}$`) });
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

async function nearestFlexRow(start: Locator, description: string): Promise<Locator> {
  return nearestAncestor(
    start,
    async (candidate) => {
      const display = await candidate.evaluate((element) => getComputedStyle(element).display);

      if (display !== 'flex' && display !== 'inline-flex') {
        return false;
      }

      return (await candidate.locator('a, button, [role="tab"]').count()) >= 2;
    },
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

async function inputShell(control: Locator): Promise<Locator> {
  const controlCount = await control.count();

  if (controlCount !== 1) {
    throw new Error(`Expected one control for the input shell, got ${String(controlCount)}.`);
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

async function inputField(control: Locator): Promise<Locator> {
  return fieldContainer(control);
}

async function textAreaField(control: Locator): Promise<Locator> {
  return fieldContainer(control);
}

function tabControl(page: Page, name: string): Locator {
  return page
    .getByRole('tab', { name, exact: true })
    .or(page.getByRole('link', { name, exact: true }))
    .or(page.getByRole('button', { name, exact: true }));
}

async function clickTab(page: Page, name: string): Promise<void> {
  const tab = tabControl(page, name);
  await expect(tab, `tab «${name}»`).toBeVisible();
  await tab.click();
}

async function horizontalGap(left: Locator, right: Locator): Promise<number> {
  const [leftBox, rightBox] = await Promise.all([boxOf(left), boxOf(right)]);
  return rightBox.x - (leftBox.x + leftBox.width);
}

async function verticalGap(top: Locator, bottom: Locator): Promise<number> {
  const [topBox, bottomBox] = await Promise.all([boxOf(top), boxOf(bottom)]);
  return bottomBox.y - (topBox.y + topBox.height);
}

async function expectFieldsVisible(
  appPage: Page,
  designPage: Page,
  labels: readonly string[],
): Promise<void> {
  for (const label of labels) {
    await expect(fieldLabel(designPage, label), `design label «${label}»`).toBeVisible();
    await expect(fieldControl(designPage, label), `design control «${label}»`).toBeVisible();
    await expect(fieldLabel(appPage, label), `app label «${label}»`).toBeVisible();
    await expect(fieldControl(appPage, label), `app control «${label}»`).toBeVisible();
  }
}

async function expectFieldCount(
  appPage: Page,
  designPage: Page,
  extraAppLabels: readonly string[] = [],
): Promise<void> {
  for (const label of extraAppLabels) {
    await expect(fieldLabel(appPage, label), `extra app label «${label}»`).toBeVisible();
  }

  const designCount = await designPage.locator('form label.field-label').count();
  await expect(appPage.locator('main form label:visible')).toHaveCount(
    designCount + extraAppLabels.length,
  );
}

async function expectCreateHeader(
  appPage: Page,
  designPage: Page,
  moduleTitle: string,
): Promise<void> {
  const appTitle = appPage.getByRole('heading', {
    level: 1,
    name: 'Новый запуск',
    exact: true,
  });
  const designTitle = designPage.getByRole('heading', {
    level: 1,
    name: 'Новый запуск',
    exact: true,
  });
  const appBackLink = appPage.getByRole('link', { name: moduleTitle, exact: true });
  const designBackLink = designPage.getByRole('link', { name: moduleTitle, exact: true });

  await expect(designTitle).toBeVisible();
  await expect(appTitle).toBeVisible();
  await expect(designBackLink).toBeVisible();
  await expect(appBackLink).toBeVisible();

  await expectStyleParity(appTitle, designTitle, {
    props: [...STYLE_GROUPS.typography],
    label: 'create page title typography',
  });
  await expectStyleParity(appBackLink, designBackLink, {
    props: uniqueProps(STYLE_GROUPS.typography, STYLE_GROUPS.layout, ['height']),
    label: 'create page back link',
  });
  await expectVisualOrderParity(
    appBackLink.locator('img'),
    appBackLink.locator('span'),
    designBackLink.locator('img'),
    designBackLink.locator('span'),
    {
      axis: 'horizontal',
      label: 'create page back link icon before module title',
    },
  );
}

async function expectCreateTabs(
  appPage: Page,
  designPage: Page,
  activeLabel: string,
): Promise<void> {
  for (const label of CREATE_TABS) {
    await expect(tabControl(designPage, label), `design tab «${label}»`).toBeVisible();
    await expect(tabControl(appPage, label), `app tab «${label}»`).toBeVisible();
  }

  const designActive = tabControl(designPage, activeLabel);
  const appActive = tabControl(appPage, activeLabel);
  const designActiveState = await designActive.evaluate((element) =>
    element.classList.contains('is-active'),
  );
  expect(designActiveState, `design active tab «${activeLabel}»`).toBe(true);

  const appActiveState = await appActive.evaluate((element) =>
    element.getAttribute('aria-current') === 'page' ||
    element.getAttribute('aria-selected') === 'true' ||
    element.classList.contains('is-active') ||
    element.getAttribute('data-state') === 'active',
  );
  expect(appActiveState, `app active tab «${activeLabel}»`).toBe(true);

  const designTabRow = await nearestFlexRow(designActive, 'design create tabs row');
  const appTabRow = await nearestFlexRow(appActive, 'create tabs row');

  await expect(appTabRow.locator('a, button, [role="tab"]')).toHaveCount(
    await designTabRow.locator('a, button, [role="tab"]').count(),
  );
  await expectStyleParity(appActive, designActive, {
    props: TAB_STYLE_PROPS,
    label: `active tab «${activeLabel}»`,
  });
  await expectStyleParity(appTabRow, designTabRow, {
    props: TAB_ROW_STYLE_PROPS,
    label: 'create tabs row',
  });
}

async function expectCreateActions(appPage: Page, designPage: Page): Promise<void> {
  const appCancel = appPage.getByRole('link', { name: 'Отмена', exact: true });
  const designCancel = designPage.getByRole('link', { name: 'Отмена', exact: true });
  const appCreate = appPage.getByRole('button', { name: 'Создать запуск', exact: true });
  const designCreate = designPage.getByRole('button', { name: 'Создать запуск', exact: true });

  await expect(designCancel).toBeVisible();
  await expect(appCancel).toBeVisible();
  await expect(designCreate).toBeVisible();
  await expect(appCreate).toBeVisible();

  await expectStyleParity(appCreate, designCreate, {
    props: CONTROL_STYLE_PROPS,
    label: 'primary create button',
  });
  await expectStyleParity(appCancel, designCancel, {
    props: CONTROL_STYLE_PROPS,
    label: 'ghost cancel action',
  });

  const designActions = await nearestFlexRow(designCreate, 'design form actions row');
  const appActions = await nearestFlexRow(appCreate, 'form actions row');

  await expect(appActions.locator('a, button')).toHaveCount(
    await designActions.locator('a, button').count(),
  );
  await expectStyleParity(appActions, designActions, {
    props: ACTION_ROW_STYLE_PROPS,
    label: 'form actions alignment',
  });
  await expectLeftOf(appCancel, appCreate, {
    gap: await horizontalGap(designCancel, designCreate),
    label: 'cancel/create gap',
  });
  await expectSameRow([appCancel, appCreate], {
    label: 'cancel and create actions share one row',
  });
  await expectContained(appCancel, appActions, { label: 'cancel action inside actions row' });
  await expectContained(appCreate, appActions, { label: 'create action inside actions row' });
}
