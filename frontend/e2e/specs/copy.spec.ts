import { expect, test, type Page } from '@playwright/test';

import {
  createIsolatedAccount,
  getLaunchDesign,
  getLaunchOrNull,
  getLaunchReflection,
  getStoredFileOrNull,
  listLaunches,
  listMaterials,
  listNotes,
  listSections,
  listStoredFileReferences,
  type IsolatedAccount,
} from '../seed/assertions';
import { seedCopyWorkspace, type CopyWorkspace } from '../seed/workspace';
import type { SeedLaunch } from '../seed/types';
import { authenticatePage, chooseSemester, fillYearIfEditable, selectSeason } from './support';

interface CopyRequestLog {
  copyPosts: number;
  copyBodies: unknown[];
  deletes: string[];
  uploads: string[];
  materialCreates: string[];
  materialCopies: string[];
}

function trackCopyRequests(page: Page, sourceLaunchId: number): CopyRequestLog {
  const log: CopyRequestLog = {
    copyPosts: 0,
    copyBodies: [],
    deletes: [],
    uploads: [],
    materialCreates: [],
    materialCopies: [],
  };

  page.on('request', (request) => {
    const url = new URL(request.url());
    const method = request.method();
    const path = url.pathname;

    if (method === 'POST' && path === `/launches/${String(sourceLaunchId)}/copy`) {
      log.copyPosts += 1;
      log.copyBodies.push(request.postDataJSON() as unknown);
    }

    if (method === 'DELETE') {
      log.deletes.push(path);
    }

    if (method === 'POST' && path === '/stored-files') {
      log.uploads.push(path);
    }

    if (method === 'POST' && /^\/launches\/\d+\/materials$/.test(path)) {
      log.materialCreates.push(path);
    }

    if (method === 'POST' && /^\/materials\/\d+\/copy$/.test(path)) {
      log.materialCopies.push(path);
    }
  });

  return log;
}

function expectSingleCopyPayload(
  log: CopyRequestLog,
  expected: { title: string; semester: string; year: number; materialIds: number[] },
): void {
  expect(log.copyPosts).toBe(1);
  expect(log.copyBodies).toHaveLength(1);

  const body = log.copyBodies[0] as Record<string, unknown>;

  expect(body).toMatchObject({
    title: expected.title,
    semester: expected.semester,
    year: expected.year,
  });
  expect(body.material_ids).toEqual(expected.materialIds);
  expect(body).not.toHaveProperty('module_id');
  expect(body).not.toHaveProperty('copied_from_launch_id');
  expect(body).not.toHaveProperty('source_launch_id');
}

function expectNoCopySideEffects(log: CopyRequestLog): void {
  expect(log.deletes).toEqual([]);
  expect(log.uploads).toEqual([]);
  expect(log.materialCreates).toEqual([]);
  expect(log.materialCopies).toEqual([]);
}

function byPositionThenId<T extends { position: number; id: number }>(rows: readonly T[]): T[] {
  return [...rows].sort((left, right) => left.position - right.position || left.id - right.id);
}

async function expectDestinationCopyInvariants(
  account: IsolatedAccount,
  workspace: CopyWorkspace,
  copiedLaunch: SeedLaunch,
): Promise<void> {
  const sourceSections = byPositionThenId(
    Object.values(await listSections(account, workspace.sourceLaunch.id)),
  );
  const destinationSections = byPositionThenId(
    Object.values(await listSections(account, copiedLaunch.id)),
  );

  expect(
    destinationSections.map((section) => ({
      title: section.title,
      description: section.description,
      position: section.position,
      launch_id: section.launch_id,
    })),
  ).toEqual(
    sourceSections.map((section) => ({
      title: section.title,
      description: section.description,
      position: section.position,
      launch_id: copiedLaunch.id,
    })),
  );

  const destinationDesign = await getLaunchDesign(account, copiedLaunch.id);

  expect(destinationDesign.launch_id).toBe(copiedLaunch.id);
  expect(destinationDesign.template_version).toBe(1);
  expect(destinationDesign.data).toEqual(workspace.sourceDesign.data);

  expect(await listNotes(account, copiedLaunch.id)).toEqual({});

  const destinationReflection = await getLaunchReflection(account, copiedLaunch.id);

  expect(destinationReflection.launch_id).toBe(copiedLaunch.id);
  expect(destinationReflection.what_went_well).toBeNull();
  expect(destinationReflection.recurring_problems).toBeNull();
  expect(destinationReflection.materials_to_update).toBeNull();
  expect(destinationReflection.decisions_to_keep).toBeNull();

  const sourceAfterCopy = await getLaunchOrNull(account, workspace.sourceLaunch.id);

  expect(sourceAfterCopy).not.toBeNull();
  expect(sourceAfterCopy).toMatchObject({
    id: workspace.sourceLaunch.id,
    title: workspace.sourceLaunch.title,
    status: workspace.sourceLaunch.status,
    participant_count: workspace.sourceLaunch.participant_count,
    semester: workspace.sourceLaunch.semester,
    year: workspace.sourceLaunch.year,
  });
  expect((await getLaunchDesign(account, workspace.sourceLaunch.id)).data).toEqual(
    workspace.sourceDesign.data,
  );

  const sourceNotes = await listNotes(account, workspace.sourceLaunch.id);

  expect(sourceNotes[String(workspace.sourceNote.id)]).toMatchObject({
    id: workspace.sourceNote.id,
    title: workspace.sourceNote.title,
    content: workspace.sourceNote.content,
    material_id: workspace.sourceNote.material_id,
    section_id: workspace.sourceNote.section_id,
  });

  const sourceReflection = await getLaunchReflection(account, workspace.sourceLaunch.id);

  expect(sourceReflection).toMatchObject({
    what_went_well: workspace.sourceReflection.what_went_well,
    recurring_problems: workspace.sourceReflection.recurring_problems,
    materials_to_update: workspace.sourceReflection.materials_to_update,
    decisions_to_keep: workspace.sourceReflection.decisions_to_keep,
  });

  for (const sourceMaterial of workspace.sourceMaterials) {
    const storedFile = await getStoredFileOrNull(account, sourceMaterial.stored_file_id);

    expect(storedFile).not.toBeNull();
    expect(storedFile).toMatchObject({
      id: sourceMaterial.file.id,
      original_filename: sourceMaterial.file.original_filename,
      mime_type: sourceMaterial.file.mime_type,
      size_bytes: sourceMaterial.file.size_bytes,
      deletion_pending: false,
    });
  }
}

/**
 * Screens 07–09: seeded subset copy. Selection is made in the UI; provenance,
 * the feedback exclusion and source integrity are asserted through the REST API.
 */
test('копирует выбранное подмножество материалов и сохраняет происхождение', async ({ page }) => {
  test.setTimeout(120_000);

  const account = await createIsolatedAccount();
  const workspace = await seedCopyWorkspace(account);
  const copyLog = trackCopyRequests(page, workspace.sourceLaunch.id);

  await authenticatePage(page, account);

  const copyTitle = 'E2E копия: только план';

  await page.goto(
    `/modules/${String(workspace.module.id)}/launches/${String(workspace.sourceLaunch.id)}/copy/fields`,
  );

  await expect(page.getByRole('heading', { level: 1, name: 'Скопировать запуск' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Основные сведения' })).toHaveAttribute('aria-current', 'step');
  await expect(page.getByRole('link', { name: 'Материалы' })).toBeVisible();
  await expect(page.getByText('Паспорт', { exact: true })).toBeDisabled();
  await expect(page.getByText('Образовательный замысел', { exact: true })).toBeDisabled();
  await expect(page.getByText('Проект', { exact: true })).toBeDisabled();
  await expect(page.getByLabel('Источник копирования')).toHaveValue(workspace.sourceLaunch.title);

  await page.getByLabel('Название запуска').fill(copyTitle);
  await expect(page.getByLabel('Год', { exact: true })).toHaveValue('');
  await expect(page.getByLabel('Год', { exact: true })).toBeEditable();
  await expect(page.getByLabel('Семестр', { exact: true })).toHaveValue('');

  const initialSemester = await chooseSemester(page);
  const springSemester = await fillYearIfEditable(page, initialSemester.year + 1);
  const semester = await selectSeason(page, 'autumn');

  expect(semester.year).toBe(springSemester.year);
  expect(semester.value).toBe(`autumn-${String(springSemester.year)}`);
  await expect(page.getByLabel('Статус')).toHaveValue('draft');

  await page.getByRole('button', { name: 'Создать копию' }).click();

  await expect(page).toHaveURL(
    new RegExp(
      `/modules/${String(workspace.module.id)}/launches/${String(workspace.sourceLaunch.id)}/copy/materials$`,
    ),
  );
  expect(copyLog.copyPosts).toBe(0);

  await expect(page.getByRole('link', { name: 'Материалы' })).toHaveAttribute('aria-current', 'step');
  await expect(page.getByTestId('copy-selection-count')).toHaveText('Выбрано 2 из 2');

  const planRow = page.getByTestId(`copy-material-${workspace.plan.id}`);
  const readingRow = page.getByTestId(`copy-material-${workspace.reading.id}`);
  const feedbackRow = page.getByTestId(`copy-material-${workspace.feedback.id}`);

  await expect(planRow.getByRole('checkbox')).toBeChecked();
  await expect(readingRow.getByRole('checkbox')).toBeChecked();
  await expect(feedbackRow).toContainText(workspace.feedback.title);
  await expect(feedbackRow).toContainText('Не копируется');
  await expect(feedbackRow.getByRole('checkbox')).toBeDisabled();

  await readingRow.click();

  await expect(page.getByTestId('copy-selection-count')).toHaveText('Выбрано 1 из 2');

  await page.getByRole('button', { name: 'Создать копию' }).click();

  const successNotice = page.getByText(`«${copyTitle}» успешно создан!`);

  await expect(successNotice).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => copyLog.copyPosts, { timeout: 15_000 }).toBe(1);
  await expect(page).toHaveURL(new RegExp(`/modules/${String(workspace.module.id)}\\?view=cards$`));

  let copies: SeedLaunch[] = [];

  await expect.poll(async () => {
    const launches = await listLaunches(account, workspace.module.id);

    copies = Object.values(launches).filter(
      (launch) => launch.copied_from_launch_id === workspace.sourceLaunch.id,
    );

    return copies.length;
  }, { timeout: 15_000 }).toBe(1);

  const [copiedLaunch] = copies;

  if (copiedLaunch === undefined) {
    throw new Error('Копия запуска не появилась в списке модуля');
  }

  expect(copiedLaunch.id).toBeGreaterThan(workspace.sourceLaunch.id);
  expect(copiedLaunch.title).toBe(copyTitle);
  expect(copiedLaunch.module_id).toBe(workspace.module.id);
  expect(copiedLaunch.status).toBe('draft');
  expect(copiedLaunch.semester).toBe(semester.value);
  expect(copiedLaunch.year).toBe(semester.year);

  expectSingleCopyPayload(copyLog, {
    title: copyTitle,
    semester: semester.value,
    year: semester.year,
    materialIds: [workspace.plan.id],
  });
  expectNoCopySideEffects(copyLog);

  const copiedRow = page.getByTestId(`launch-card-${copiedLaunch.id}`);

  await expect(copiedRow).toBeVisible();
  await expect(copiedRow).toContainText(copyTitle);
  await expect(copiedRow).toContainText(`Из «${workspace.sourceLaunch.title}»`);

  const destinationMaterials = Object.values(await listMaterials(account, copiedLaunch.id));

  expect(destinationMaterials).toHaveLength(1);

  const [destinationMaterial] = destinationMaterials;

  if (destinationMaterial === undefined) {
    throw new Error('В копии не появился материал плана');
  }

  expect(destinationMaterial.copied_from_material_id).toBe(workspace.plan.id);
  expect(destinationMaterial.kind).toBe('plan');
  expect(destinationMaterial.stored_file_id).toBe(workspace.plan.stored_file_id);
  expect(destinationMaterial.file).toEqual(workspace.plan.file);

  const planReferences = await listStoredFileReferences(account, workspace.plan.stored_file_id);

  expect(planReferences).toEqual([
    {
      module_id: workspace.module.id,
      module_title: workspace.module.title,
      launch_id: workspace.sourceLaunch.id,
      launch_title: workspace.sourceLaunch.title,
      material_id: workspace.plan.id,
      material_title: workspace.plan.title,
    },
    {
      module_id: workspace.module.id,
      module_title: workspace.module.title,
      launch_id: copiedLaunch.id,
      launch_title: copiedLaunch.title,
      material_id: destinationMaterial.id,
      material_title: destinationMaterial.title,
    },
  ].sort(
    (left, right) =>
      left.module_id - right.module_id ||
      left.launch_id - right.launch_id ||
      left.material_id - right.material_id,
  ));
  expect((await getStoredFileOrNull(account, workspace.plan.stored_file_id))?.usage_count).toBe(2);

  const sourceMaterials = Object.values(await listMaterials(account, workspace.sourceLaunch.id)).sort(
    (left, right) => left.id - right.id,
  );

  expect(sourceMaterials.map((material) => material.id)).toEqual(
    workspace.sourceMaterials.map((material) => material.id),
  );
  expect(sourceMaterials.map((material) => material.kind)).toEqual(['plan', 'reading', 'feedback']);
  expect(sourceMaterials.map((material) => material.stored_file_id)).toEqual(
    workspace.sourceMaterials.map((material) => material.stored_file_id),
  );
  expect(sourceMaterials.every((material) => material.copied_from_material_id === null)).toBe(true);

  await expectDestinationCopyInvariants(account, workspace, copiedLaunch);

  await page.reload();

  await expect(page.getByTestId(`launch-card-${copiedLaunch.id}`)).toBeVisible();
  await expect(page.getByText(`«${copyTitle}» успешно создан!`)).toHaveCount(0);
  expect(copyLog.copyPosts).toBe(1);
  expectNoCopySideEffects(copyLog);

  const launchesAfterReload = await listLaunches(account, workspace.module.id);

  expect(
    Object.values(launchesAfterReload).filter(
      (launch) => launch.copied_from_launch_id === workspace.sourceLaunch.id,
    ),
  ).toHaveLength(1);
});

test('empty_selection_is_an_explicit_empty_array', async ({ page }) => {
  test.setTimeout(120_000);

  const account = await createIsolatedAccount();
  const workspace = await seedCopyWorkspace(account);
  const copyLog = trackCopyRequests(page, workspace.sourceLaunch.id);

  await authenticatePage(page, account);

  const copyTitle = 'E2E копия: пустой выбор';

  await page.goto(
    `/modules/${String(workspace.module.id)}/launches/${String(workspace.sourceLaunch.id)}/copy/fields`,
  );

  await expect(page.getByRole('heading', { level: 1, name: 'Скопировать запуск' })).toBeVisible();
  await expect(page.getByLabel('Источник копирования')).toHaveValue(workspace.sourceLaunch.title);

  await page.getByLabel('Название запуска').fill(copyTitle);

  const initialSemester = await chooseSemester(page);
  const semester = await fillYearIfEditable(page, initialSemester.year + 1);

  await page.getByRole('button', { name: 'Создать копию' }).click();

  await expect(page).toHaveURL(
    new RegExp(
      `/modules/${String(workspace.module.id)}/launches/${String(workspace.sourceLaunch.id)}/copy/materials$`,
    ),
  );
  expect(copyLog.copyPosts).toBe(0);

  await expect(page.getByTestId('copy-selection-count')).toHaveText('Выбрано 2 из 2');
  await page.getByRole('button', { name: /Снять выбор|Очистить выбор/ }).click();
  await expect(page.getByTestId('copy-selection-count')).toHaveText('Выбрано 0 из 2');

  await page.getByRole('button', { name: 'Создать копию' }).click();

  await expect(page.getByText(`«${copyTitle}» успешно создан!`)).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => copyLog.copyPosts, { timeout: 15_000 }).toBe(1);
  await expect(page).toHaveURL(new RegExp(`/modules/${String(workspace.module.id)}\\?view=cards$`));

  let copies: SeedLaunch[] = [];

  await expect.poll(async () => {
    const launches = await listLaunches(account, workspace.module.id);

    copies = Object.values(launches).filter(
      (launch) => launch.copied_from_launch_id === workspace.sourceLaunch.id,
    );

    return copies.length;
  }, { timeout: 15_000 }).toBe(1);

  const [copiedLaunch] = copies;

  if (copiedLaunch === undefined) {
    throw new Error('Копия запуска с пустым выбором не появилась в списке модуля');
  }

  expect(copiedLaunch.title).toBe(copyTitle);
  expect(copiedLaunch.module_id).toBe(workspace.module.id);
  expect(copiedLaunch.status).toBe('draft');
  expect(copiedLaunch.semester).toBe(semester.value);
  expect(copiedLaunch.year).toBe(semester.year);

  expectSingleCopyPayload(copyLog, {
    title: copyTitle,
    semester: semester.value,
    year: semester.year,
    materialIds: [],
  });

  const copyBody = copyLog.copyBodies[0] as Record<string, unknown>;

  expect(Array.isArray(copyBody.material_ids)).toBe(true);
  expect(copyLog.copyBodies[0]).toHaveProperty('material_ids');
  expectNoCopySideEffects(copyLog);

  const copiedRow = page.getByTestId(`launch-card-${copiedLaunch.id}`);

  await expect(copiedRow).toBeVisible();
  await expect(copiedRow).toContainText(copyTitle);
  await expect(copiedRow).toContainText(`Из «${workspace.sourceLaunch.title}»`);

  const destinationMaterials = await listMaterials(account, copiedLaunch.id);

  expect(destinationMaterials).toEqual({});
  expect(Object.keys(destinationMaterials)).toHaveLength(0);

  await expectDestinationCopyInvariants(account, workspace, copiedLaunch);
});
