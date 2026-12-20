import { expect, test } from '@playwright/test';

import {
  createIsolatedAccount,
  getStoredFileOrNull,
  listLaunches,
  listMaterials,
  listStoredFileReferences,
} from '../seed/assertions';
import { seedCopyWorkspace } from '../seed/workspace';
import type { SeedLaunch } from '../seed/types';
import {
  chooseSemester,
  fillYearIfEditable,
  openActionsMenu,
  signInThroughUi,
} from './support';

/**
 * R03: the ordinary login-to-identity handoff. The user signs in through the
 * visible form, reaches the wizard through the module and launch screens without
 * a Profile visit, a reload or a token injection, and a valid subset submission
 * really copies, reports verified success and persists the provenance subset.
 */
test('копирует выбранные материалы после обычного входа через форму', async ({ page }) => {
  test.setTimeout(120_000);

  const account = await createIsolatedAccount();
  const workspace = await seedCopyWorkspace(account);
  const sourceId = workspace.sourceLaunch.id;
  const copyTitle = 'E2E копия после входа: только план';

  let copyPosts = 0;
  const copyBodies: unknown[] = [];
  const deletes: string[] = [];
  const uploads: string[] = [];
  const materialCopies: string[] = [];

  page.on('request', (request) => {
    const url = new URL(request.url());
    const method = request.method();
    const path = url.pathname;

    if (method === 'POST' && path === `/launches/${String(sourceId)}/copy`) {
      copyPosts += 1;
      copyBodies.push(request.postDataJSON() as unknown);
    }

    if (method === 'DELETE') {
      deletes.push(path);
    }

    if (method === 'POST' && path === '/stored-files') {
      uploads.push(path);
    }

    if (method === 'POST' && /^\/materials\/\d+\/copy$/.test(path)) {
      materialCopies.push(path);
    }
  });

  // Visible login only: no Profile visit, no reload, no token hydration.
  await signInThroughUi(page, account);

  await expect(page.getByRole('heading', { level: 1, name: 'Модули' })).toBeVisible();
  await page.getByRole('link', { name: workspace.module.title }).click();

  await expect(page.getByRole('heading', { level: 1, name: workspace.module.title })).toBeVisible();

  const launchMenu = await openActionsMenu(page, `launch-actions-${String(sourceId)}`);

  await launchMenu.getByRole('menuitem', { name: 'Скопировать запуск' }).click();

  await expect(page).toHaveURL(
    new RegExp(
      `/modules/${String(workspace.module.id)}/launches/${String(sourceId)}/copy/fields$`,
    ),
  );
  await expect(page.getByRole('heading', { level: 1, name: 'Скопировать запуск' })).toBeVisible();
  await expect(page.getByLabel('Источник копирования')).toHaveValue(workspace.sourceLaunch.title);

  await page.getByLabel('Название запуска').fill(copyTitle);

  const initialSemester = await chooseSemester(page);
  const semester = await fillYearIfEditable(page, initialSemester.year + 1);

  await page.getByRole('button', { name: 'Создать копию' }).click();

  await expect(page).toHaveURL(
    new RegExp(
      `/modules/${String(workspace.module.id)}/launches/${String(sourceId)}/copy/materials$`,
    ),
  );
  expect(copyPosts).toBe(0);

  await expect(page.getByTestId('copy-selection-count')).toHaveText('Выбрано 2 из 2');

  const readingRow = page.getByTestId(`copy-material-${String(workspace.reading.id)}`);

  await readingRow.click();

  await expect(page.getByTestId('copy-selection-count')).toHaveText('Выбрано 1 из 2');

  await page.getByRole('button', { name: 'Создать копию' }).click();

  // A submission from an ordinarily authenticated session must reach the API.
  await expect.poll(() => copyPosts, { timeout: 20_000 }).toBe(1);
  await expect(page.getByText(`«${copyTitle}» успешно создан!`)).toBeVisible({ timeout: 30_000 });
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

  expect(copiedLaunch.title).toBe(copyTitle);
  expect(copiedLaunch.module_id).toBe(workspace.module.id);
  expect(copiedLaunch.semester).toBe(semester.value);
  expect(copiedLaunch.year).toBe(semester.year);

  expect(copyBodies).toHaveLength(1);
  expect(copyBodies[0]).toMatchObject({
    title: copyTitle,
    semester: semester.value,
    year: semester.year,
    material_ids: [workspace.plan.id],
  });
  expect(copyBodies[0]).not.toHaveProperty('module_id');
  expect(copyBodies[0]).not.toHaveProperty('copied_from_launch_id');
  expect(deletes).toEqual([]);
  expect(uploads).toEqual([]);
  expect(materialCopies).toEqual([]);
  expect(copyPosts).toBe(1);

  const destinationMaterials = Object.values(await listMaterials(account, copiedLaunch.id));

  expect(destinationMaterials).toHaveLength(1);
  expect(destinationMaterials[0]?.copied_from_material_id).toBe(workspace.plan.id);
  expect(destinationMaterials[0]?.kind).toBe('plan');
  expect(destinationMaterials[0]?.stored_file_id).toBe(workspace.plan.stored_file_id);
  expect(destinationMaterials[0]?.file).toEqual(workspace.plan.file);

  const references = await listStoredFileReferences(account, workspace.plan.stored_file_id);

  expect(references).toHaveLength(2);
  expect(references.map((reference) => reference.launch_id).sort((a, b) => a - b)).toEqual(
    [workspace.sourceLaunch.id, copiedLaunch.id].sort((a, b) => a - b),
  );
  expect((await getStoredFileOrNull(account, workspace.plan.stored_file_id))?.usage_count).toBe(2);

  const sourceMaterials = Object.values(await listMaterials(account, sourceId)).sort(
    (left, right) => left.id - right.id,
  );

  expect(sourceMaterials.map((material) => material.id)).toEqual(
    workspace.sourceMaterials.map((material) => material.id),
  );
  expect(sourceMaterials.map((material) => material.stored_file_id)).toEqual(
    workspace.sourceMaterials.map((material) => material.stored_file_id),
  );
  expect(sourceMaterials.every((material) => material.copied_from_material_id === null)).toBe(true);
});
