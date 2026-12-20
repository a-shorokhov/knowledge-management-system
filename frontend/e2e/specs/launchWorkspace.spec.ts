import { expect, test, type Locator, type Page } from '@playwright/test';

import {
  createMaterial,
  createModule,
  createStoredFile,
  type ReflectionSeedInput,
} from '../seed/api';
import {
  createIsolatedAccount,
  fetchPresignedObject,
  getLaunchDesign,
  getLaunchOrNull,
  getLaunchReflection,
  getLaunchReflectionOrNull,
  getNoteOrNull,
  getStoredFileDownload,
  getStoredFileOrNull,
  listLaunches,
  listNotes,
} from '../seed/assertions';
import type {
  SeedLaunch,
  SeedLaunchDesign,
  SeedLaunchDesignData,
  SeedLaunchReflection,
} from '../seed/types';
import {
  authenticatePage,
  chooseSemester,
  clickWorkspaceTab,
  createNoteViaUi,
  fillYearIfEditable,
  openItemMenu,
  workspaceTabControl,
} from './support';

async function fillDesignField(scope: Page | Locator, label: RegExp, value: string): Promise<void> {
  const field = scope.getByLabel(label);

  await expect(field).toBeVisible();
  await field.fill(value);
}

async function selectDesignOption(scope: Page | Locator, label: RegExp, value: string): Promise<void> {
  const field = scope.getByLabel(label);

  await expect(field).toBeVisible();
  await field.selectOption(value);
}

async function fillDesignFieldIfVisible(scope: Page | Locator, label: RegExp, value: string): Promise<void> {
  const field = scope.getByLabel(label);

  if ((await field.count()) > 0 && (await field.first().isVisible())) {
    await field.first().fill(value);
  }
}

async function enterDesignEditMode(page: Page): Promise<void> {
  const editButton = page
    .getByRole('button', { name: /^Редактировать$/ })
    .or(page.getByRole('link', { name: /^Редактировать$/ }))
    .first();

  await expect
    .poll(async () => {
      if ((await editButton.count()) > 0 && (await editButton.isVisible())) {
        return true;
      }

      return (await page.locator('main input:visible, main textarea:visible, main select:visible').count()) > 0;
    }, { timeout: 10_000 })
    .toBe(true);

  if ((await editButton.count()) > 0 && (await editButton.isVisible())) {
    await editButton.click();
  }
}

async function saveDesign(page: Page, launchId: number): Promise<{
  requestData: { template_version?: number; data?: SeedLaunchDesignData };
  response: SeedLaunchDesign;
}> {
  const responsePromise = page.waitForResponse((response) => {
    const url = new URL(response.url());

    return (
      response.request().method() === 'PUT' && url.pathname === `/launches/${String(launchId)}/design`
    );
  });

  await page.getByRole('button', { name: /^Сохранить$/ }).first().click();
  const response = await responsePromise;

  expect(response.status()).toBe(200);
  const requestData = response.request().postDataJSON() as {
    template_version?: number;
    data?: SeedLaunchDesignData;
  };
  const responseBody = (await response.json()) as SeedLaunchDesign;

  return { requestData, response: responseBody };
}

async function addProjectStage(page: Page, activity: string, result: string): Promise<void> {
  const addButton = page.getByRole('button', { name: /^(Этап|Добавить этап)$/ }).first();

  await expect(addButton).toBeVisible();
  await addButton.click();
  const dialog = page.getByRole('dialog');

  await expect(dialog).toBeVisible();
  await fillDesignField(dialog, /^(Деятельность|Студенческая активность)$/, activity);
  await fillDesignField(dialog, /^(Ожидаемый результат|Результат|Промежуточный результат)$/, result);
  await dialog.getByRole('button', { name: /^(Добавить|Сохранить)$/ }).click();
  await expect(dialog).toBeHidden();
}

async function startReflectionEditingIfNeeded(page: Page): Promise<void> {
  const well = page.getByLabel('Что прошло хорошо');

  if ((await well.count()) === 0 || !(await well.first().isVisible())) {
    const trigger = page
      .getByRole('button', { name: /Редактировать|Заполнить/i })
      .or(page.getByRole('link', { name: /Редактировать|Заполнить/i }))
      .first();

    await expect(trigger).toBeVisible();
    await trigger.click();
  }

  await expect(page.getByLabel('Что прошло хорошо')).toBeVisible();
}

type ReflectionValues = {
  what_went_well: string;
  recurring_problems: string;
  materials_to_update: string;
  decisions_to_keep: string;
};

async function saveReflection(
  page: Page,
  launchId: number,
  expected: ReflectionValues,
): Promise<void> {
  await page.getByLabel('Что прошло хорошо').fill(expected.what_went_well);
  await page.getByLabel('Проблемы и сложности').fill(expected.recurring_problems);
  await page.getByLabel('Материалы для обновления').fill(expected.materials_to_update);
  await page.getByLabel('Решения для сохранения').fill(expected.decisions_to_keep);

  const responsePromise = page.waitForResponse((response) => {
    const url = new URL(response.url());

    return (
      response.request().method() === 'PUT' &&
      url.pathname === `/launches/${String(launchId)}/reflection`
    );
  });

  await page.getByRole('button', { name: /^Сохранить$/ }).first().click();
  const response = await responsePromise;

  expect(response.status()).toBe(200);

  const body = response.request().postDataJSON() as ReflectionSeedInput;

  expect(body).toEqual(expected);

  const responseBody = (await response.json()) as SeedLaunchReflection;

  expect(responseBody).toMatchObject({
    launch_id: launchId,
    what_went_well: expected.what_went_well,
    recurring_problems: expected.recurring_problems,
    materials_to_update: expected.materials_to_update,
    decisions_to_keep: expected.decisions_to_keep,
  });
}

test('persists_design_and_reflection_and_deletes_launch_contents', async ({ page }) => {
  test.setTimeout(180_000);

  const account = await createIsolatedAccount();
  const module = await createModule(account.config, account.token, {
    title: 'E2E модуль: рабочее пространство запуска G01',
    description: 'Модуль для проверки мастера, формы, рефлексии и удаления запуска.',
  });
  const libraryDeletes: string[] = [];

  page.on('request', (request) => {
    const url = new URL(request.url());
    const isStoredFileDelete =
      request.method() === 'DELETE' && url.pathname.startsWith('/stored-files/');
    const isMaterialDelete =
      request.method() === 'DELETE' && url.pathname.startsWith('/materials/');
    const isCascade =
      request.method() === 'POST' && /^\/stored-files\/\d+\/deletions$/.test(url.pathname);

    if (isStoredFileDelete || isMaterialDelete || isCascade) {
      libraryDeletes.push(`${request.method()} ${url.pathname}`);
    }
  });

  await authenticatePage(page, account);

  const launchTitle = 'E2E запуск G01: мастер и форма';
  const passportCategory = 'E2E категория G01';
  const passportUpdatedCategory = 'E2E категория G01 изменена';
  const passportAnnotation = 'E2E аннотация G01';
  const conceptRelevance = 'E2E актуальность G01';
  const conceptGoal = 'E2E цель G01';
  const conceptUpdatedGoal = 'E2E цель G01 изменена';
  const projectTask = 'E2E проектная задача G01';
  const projectOutput = 'E2E ожидаемый продукт G01';
  const projectPartner = 'E2E партнёр G01';
  const firstStageActivity = 'E2E деятельность этапа 1';
  const firstStageResult = 'E2E результат этапа 1';
  const editedFirstStageActivity = 'E2E деятельность этапа 1 обновлена';
  const editedFirstStageResult = 'E2E результат этапа 1 обновлён';
  const secondStageActivity = 'E2E деятельность этапа 2';
  const secondStageResult = 'E2E результат этапа 2';

  // Real wizard entry from the module launches list.
  await page.goto(`/modules/${String(module.id)}?view=cards`);
  await page
    .getByRole('button', { name: 'Создать запуск' })
    .or(page.getByRole('link', { name: 'Создать запуск' }))
    .first()
    .click();
  await expect(page).toHaveURL(new RegExp(`/modules/${String(module.id)}/launches/new$`));

  await page.getByLabel('Название запуска').fill(launchTitle);
  await expect(page.getByLabel('Год', { exact: true })).toHaveValue('');
  await expect(page.getByLabel('Семестр', { exact: true })).toHaveValue('');
  const initialSemester = await chooseSemester(page);
  const semester = await fillYearIfEditable(page, initialSemester.year + 1);

  await page.getByLabel('Статус').selectOption('active');
  await page.getByLabel('Участники').fill('9');
  await fillDesignFieldIfVisible(page, /^Описание запуска$/, 'E2E описание запуска G01.');
  await fillDesignFieldIfVisible(page, /^Что изменилось$/, 'E2E изменения запуска G01.');
  await fillDesignFieldIfVisible(page, /^Причина изменений$/, 'E2E причина изменений G01.');

  await workspaceTabControl(page, /^Паспорт$/).click();
  await fillDesignField(page, /^Категория$/, passportCategory);
  await selectDesignOption(page, /^Тип модуля$/, 'project');
  await selectDesignOption(page, /^(Формат|Формат проведения)$/, 'mixed');
  await fillDesignField(page, /^(Недель|Продолжительность, недели)$/, '8');
  await fillDesignField(page, /^(Ак\.? часов|Объём, ак\.? часов|Академических часов)$/, '64');
  await fillDesignField(page, /^(Вместимость|Плановая вместимость|Плановая вместимость, студенты|Планируемая вместимость)$/, '24');
  await fillDesignField(page, /^Целевая аудитория$/, 'Студенты E2E-потока G01');
  await fillDesignField(page, /^Аннотация$/, passportAnnotation);
  await fillDesignFieldIfVisible(page, /^Язык обучения$/, 'Русский');

  await workspaceTabControl(page, /^Образовательный замысел$/).click();
  await fillDesignField(page, /^Актуальность( модуля)?$/, conceptRelevance);
  await fillDesignField(page, /^(Образовательная цель|Цель обучения)$/, conceptGoal);
  await fillDesignField(page, /^(Пререквизиты|Требования к подготовке)$/, 'Базовые навыки G01');
  await fillDesignField(page, /^(Критерии освоения|Критерии успешного освоения)$/, 'Критерии G01');

  await workspaceTabControl(page, /^Проект$/).click();
  await fillDesignField(page, /^(Проектная задача|Задача проекта)$/, projectTask);
  await fillDesignField(page, /^Ожидаемый продукт$/, projectOutput);
  await fillDesignField(page, /^Партнёр$/, projectPartner);
  await selectDesignOption(page, /^Формат работы$/, 'team');

  await workspaceTabControl(page, /^Основные сведения$/).click();

  const createResponsePromise = page.waitForResponse((response) => {
    const url = new URL(response.url());

    return (
      response.request().method() === 'POST' && url.pathname === `/modules/${String(module.id)}/launches`
    );
  });
  const designResponsePromise = page.waitForResponse((response) => {
    const url = new URL(response.url());

    return (
      response.request().method() === 'PUT' && /^\/launches\/\d+\/design$/.test(url.pathname)
    );
  });

  await page.getByRole('button', { name: 'Создать запуск' }).click();
  const createResponse = await createResponsePromise;

  expect(createResponse.status()).toBe(201);
  const createBody = createResponse.request().postDataJSON() as Record<string, unknown>;

  expect(createBody).toMatchObject({
    title: launchTitle,
    semester: semester.value,
    year: semester.year,
    status: 'active',
    participant_count: 9,
  });
  expect(createBody).not.toHaveProperty('passport');
  expect(createBody).not.toHaveProperty('module_id');

  const launch = (await createResponse.json()) as SeedLaunch;

  expect(launch.semester).toBe(semester.value);
  expect(launch.year).toBe(semester.year);

  const designResponse = await designResponsePromise;

  expect(designResponse.status()).toBe(200);
  expect(new URL(designResponse.url()).pathname).toBe(`/launches/${String(launch.id)}/design`);

  const initialDesignRequestBody = designResponse.request().postDataJSON() as {
    template_version?: number;
    data?: SeedLaunchDesignData;
  };

  expect(initialDesignRequestBody.template_version).toBe(1);
  const initialDesignData = initialDesignRequestBody.data ?? {};
  const savedInitialDesign = (await designResponse.json()) as SeedLaunchDesign;

  expect(savedInitialDesign).toMatchObject({
    launch_id: launch.id,
    template_version: 1,
  });
  expect(savedInitialDesign.data).toEqual(initialDesignData);
  expect(initialDesignData.passport).toMatchObject({
    category: passportCategory,
    module_type: 'project',
    delivery_format: 'mixed',
    duration_weeks: 8,
    duration_academic_hours: 64,
    planned_capacity: 24,
    target_audience: 'Студенты E2E-потока G01',
    annotation: passportAnnotation,
  });
  expect(initialDesignData.educational_concept).toMatchObject({
    relevance: conceptRelevance,
    goal: conceptGoal,
    prerequisites: 'Базовые навыки G01',
    success_criteria: 'Критерии G01',
  });
  expect(initialDesignData.project).toMatchObject({
    task: projectTask,
    expected_output: projectOutput,
    partner: projectPartner,
    work_format: 'team',
  });

  await expect(page).toHaveURL(
    new RegExp(`/modules/${String(module.id)}/launches/${String(launch.id)}$`),
  );
  await expect(page.getByRole('heading', { level: 1, name: launchTitle })).toBeVisible();

  const seededFile = await createStoredFile(account.config, account.token, {
    filename: 'g01-survives-launch.txt',
    content: 'G01 физический файл должен пережить удаление запуска.',
    mimeType: 'text/plain',
  });

  await createMaterial(account.config, account.token, launch.id, {
    storedFileId: seededFile.id,
    title: 'E2E материал G01: переживает удаление запуска',
    kind: 'plan',
  });

  const initialReflection = await getLaunchReflection(account, launch.id);

  expect(initialReflection).toMatchObject({
    launch_id: launch.id,
    what_went_well: null,
    recurring_problems: null,
    materials_to_update: null,
    decisions_to_keep: null,
  });

  let expectedDesignData: SeedLaunchDesignData = savedInitialDesign.data;

  // Open design tabs, edit passport/concept, add and edit project stages.
  await clickWorkspaceTab(page, /^Форма запуска$/);
  await expect(page).toHaveURL(
    new RegExp(`/modules/${String(module.id)}/launches/${String(launch.id)}/form$`),
  );
  await workspaceTabControl(page, /Паспорт/).click();
  await enterDesignEditMode(page);
  await fillDesignField(page, /^Категория$/, passportUpdatedCategory);
  const passportSave = await saveDesign(page, launch.id);
  const expectedPassportData: SeedLaunchDesignData = {
    ...expectedDesignData,
    passport: {
      ...expectedDesignData.passport,
      category: passportUpdatedCategory,
    },
  };

  expect(passportSave.requestData.template_version).toBe(1);
  expect(passportSave.requestData.data).toEqual(expectedPassportData);
  expect(passportSave.response.data).toEqual(expectedPassportData);
  expectedDesignData = expectedPassportData;

  await workspaceTabControl(page, /Образовательный замысел/).click();
  await enterDesignEditMode(page);
  await fillDesignField(page, /^(Образовательная цель|Цель обучения)$/, conceptUpdatedGoal);
  const conceptSave = await saveDesign(page, launch.id);
  const expectedConceptData: SeedLaunchDesignData = {
    ...expectedDesignData,
    educational_concept: {
      ...expectedDesignData.educational_concept,
      goal: conceptUpdatedGoal,
    },
  };

  expect(conceptSave.requestData.data).toEqual(expectedConceptData);
  expect(conceptSave.response.data).toEqual(expectedConceptData);
  expectedDesignData = expectedConceptData;

  await workspaceTabControl(page, /Проект/).click();
  await enterDesignEditMode(page);
  await addProjectStage(page, firstStageActivity, firstStageResult);
  await addProjectStage(page, secondStageActivity, secondStageResult);

  const stageMenu = await openItemMenu(page, firstStageActivity, /Меню этапа/i);

  await stageMenu.menu.getByRole('menuitem', { name: /Редактировать этап/i }).click();
  const stageDialog = page.getByRole('dialog');

  await expect(stageDialog).toBeVisible();
  await fillDesignField(stageDialog, /^(Деятельность|Студенческая активность)$/, editedFirstStageActivity);
  await fillDesignField(stageDialog, /^(Ожидаемый результат|Результат|Промежуточный результат)$/, editedFirstStageResult);
  await stageDialog.getByRole('button', { name: /^(Сохранить|Добавить)$/ }).click();
  await expect(stageDialog).toBeHidden();

  const projectSave = await saveDesign(page, launch.id);
  const expectedProjectData: SeedLaunchDesignData = {
    ...expectedDesignData,
    project: {
      ...expectedDesignData.project,
      stages: [
        {
          position: 0,
          student_activity: editedFirstStageActivity,
          intermediate_result: editedFirstStageResult,
        },
        {
          position: 1,
          student_activity: secondStageActivity,
          intermediate_result: secondStageResult,
        },
      ],
    },
  };

  expect(projectSave.requestData.data).toEqual(expectedProjectData);
  expect(projectSave.response.data).toEqual(expectedProjectData);
  expect(projectSave.response.data.project?.stages?.map((stage) => stage.student_activity)).toEqual([
    editedFirstStageActivity,
    secondStageActivity,
  ]);
  expectedDesignData = expectedProjectData;

  const designFromApi = await getLaunchDesign(account, launch.id);

  expect(designFromApi.template_version).toBe(1);
  expect(designFromApi.data).toEqual(expectedDesignData);

  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: launchTitle })).toBeVisible();
  await workspaceTabControl(page, /Проект/).click();
  await expect(page.getByText(editedFirstStageActivity)).toBeVisible();
  await expect(page.getByText(secondStageResult)).toBeVisible();
  await workspaceTabControl(page, /Паспорт/).click();
  await expect(page.getByText(passportUpdatedCategory, { exact: true })).toBeVisible();

  // Initially empty reflection, then a full save and an edit that keeps siblings.
  await clickWorkspaceTab(page, /^Рефлексия$/);
  await expect(page).toHaveURL(
    new RegExp(`/modules/${String(module.id)}/launches/${String(launch.id)}/reflection$`),
  );
  await startReflectionEditingIfNeeded(page);
  const firstReflection: ReflectionValues = {
    what_went_well: 'E2E рефлексия G01: что прошло хорошо.',
    recurring_problems: 'E2E рефлексия G01: первичная проблема.',
    materials_to_update: 'E2E рефлексия G01: материалы к обновлению.',
    decisions_to_keep: 'E2E рефлексия G01: решения сохранить.',
  };

  await saveReflection(page, launch.id, firstReflection);

  await startReflectionEditingIfNeeded(page);
  const updatedReflection: ReflectionValues = {
    ...firstReflection,
    recurring_problems: 'E2E рефлексия G01: обновлённая проблема.',
  };

  await saveReflection(page, launch.id, updatedReflection);
  expect(await getLaunchReflection(account, launch.id)).toMatchObject({
    launch_id: launch.id,
    ...updatedReflection,
  });

  // Add a note through the workspace before deleting the launch.
  const noteTitle = 'E2E заметка G01: удаляется вместе с запуском';

  await clickWorkspaceTab(page, /^Заметки$/);
  await expect(page).toHaveURL(
    new RegExp(`/modules/${String(module.id)}/launches/${String(launch.id)}/notes$`),
  );
  await createNoteViaUi(page, {
    title: noteTitle,
    content: 'Заметка, созданная через рабочее пространство запуска.',
    problem: 'Проблема заметки G01.',
    solution: 'Решение заметки G01.',
  });

  let notes = Object.values(await listNotes(account, launch.id));

  await expect.poll(async () => {
    notes = Object.values(await listNotes(account, launch.id));

    return notes.some((note) => note.title === noteTitle);
  }, { timeout: 15_000 }).toBe(true);

  const createdNote = notes.find((note) => note.title === noteTitle);

  if (createdNote === undefined) {
    throw new Error('Заметка G01 не появилась в API');
  }

  // Delete from the workspace overview through the named confirmation.
  await clickWorkspaceTab(page, /^Основные сведения$/);
  await expect(page).toHaveURL(
    new RegExp(`/modules/${String(module.id)}/launches/${String(launch.id)}$`),
  );
  await expect(page.getByRole('heading', { level: 1, name: launchTitle })).toBeVisible();

  const actionsTrigger = page
    .getByRole('button', { name: /^Действия$/ })
    .or(page.getByRole('link', { name: /^Действия$/ }))
    .first();

  await actionsTrigger.click();
  const menu = page.getByRole('menu').last();

  await expect(menu).toBeVisible();
  await menu.getByRole('menuitem', { name: /^Удалить запуск$/ }).click();
  const deleteDialog = page.getByRole('dialog');

  await expect(deleteDialog).toBeVisible();
  await expect(deleteDialog).toContainText(launchTitle);
  await expect(deleteDialog).toContainText(/заметк/i);
  await deleteDialog.getByRole('button', { name: /^Удалить запуск$/ }).click();

  await expect(page).toHaveURL(new RegExp(`/modules/${String(module.id)}(\\?|$)`));
  await expect
    .poll(async () => (await getLaunchOrNull(account, launch.id)) === null, { timeout: 15_000 })
    .toBe(true);
  expect(await getNoteOrNull(account, createdNote.id)).toBeNull();
  expect(await getLaunchReflectionOrNull(account, launch.id)).toBeNull();
  expect(libraryDeletes).toEqual([]);

  const survivingFile = await getStoredFileOrNull(account, seededFile.id);

  expect(survivingFile).toMatchObject({
    id: seededFile.id,
    original_filename: seededFile.original_filename,
    usage_count: 0,
    deletion_pending: false,
  });
  const download = await getStoredFileDownload(account, seededFile.id);
  const object = await fetchPresignedObject(download.url);

  expect(object.status).toBe(200);
  expect(object.bytes.equals(Buffer.from('G01 физический файл должен пережить удаление запуска.'))).toBe(
    true,
  );

  const launchesAfterDelete = await listLaunches(account, module.id);

  expect(Object.values(launchesAfterDelete).some((candidate) => candidate.id === launch.id)).toBe(
    false,
  );
  await expect(page.getByTestId(`launch-card-${String(launch.id)}`)).toHaveCount(0);
  await expect(page.getByTestId(`launch-row-${String(launch.id)}`)).toHaveCount(0);
});
