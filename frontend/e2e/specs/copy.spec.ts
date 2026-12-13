import { expect, test } from '@playwright/test';

import {
  createIsolatedAccount,
  getLaunchOrNull,
  listLaunches,
  listMaterials,
} from '../seed/assertions';
import { seedCopyWorkspace } from '../seed/workspace';
import type { SeedLaunch } from '../seed/types';
import {
  authenticatePage,
  chooseSemester,
  fillYearIfEditable,
} from './support';

/**
 * Screens 07–09: seeded subset copy. Selection is made in the UI; provenance,
 * the feedback exclusion and source integrity are asserted through the REST API.
 */
test('копирует выбранное подмножество материалов и сохраняет происхождение', async ({ page }) => {
  test.setTimeout(120_000);

  const account = await createIsolatedAccount();
  const workspace = await seedCopyWorkspace(account);

  await authenticatePage(page, account);

  const copyTitle = 'E2E копия: только план';
  let copyPosts = 0;

  page.on('request', (request) => {
    const url = new URL(request.url());

    if (request.method() === 'POST' && url.pathname === `/launches/${String(workspace.sourceLaunch.id)}/copy`) {
      copyPosts += 1;
    }
  });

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

  const semester = await chooseSemester(page);

  await fillYearIfEditable(page, semester.year);
  await expect(page.getByLabel('Статус')).toHaveValue('draft');

  await page.getByRole('button', { name: 'Создать копию' }).click();

  await expect(page).toHaveURL(
    new RegExp(
      `/modules/${String(workspace.module.id)}/launches/${String(workspace.sourceLaunch.id)}/copy/materials$`,
    ),
  );
  expect(copyPosts).toBe(0);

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
  await expect.poll(() => copyPosts, { timeout: 15_000 }).toBe(1);
  await expect(page).toHaveURL(new RegExp(`/modules/${String(workspace.module.id)}\\?view=table$`));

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

  const copiedRow = page.getByTestId(`launch-row-${copiedLaunch.id}`);

  await expect(copiedRow).toBeVisible();
  await expect(copiedRow).toContainText(copyTitle);
  await expect(copiedRow).toContainText(`Из «${workspace.sourceLaunch.title}»`);

  const destinationMaterials = Object.values(await listMaterials(account, copiedLaunch.id));

  expect(destinationMaterials).toHaveLength(1);

  const [destinationMaterial] = destinationMaterials;

  expect(destinationMaterial?.copied_from_material_id).toBe(workspace.plan.id);
  expect(destinationMaterial?.kind).toBe('plan');
  expect(destinationMaterial?.stored_file_id).toBe(workspace.plan.stored_file_id);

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

  const sourceAfterCopy = await getLaunchOrNull(account, workspace.sourceLaunch.id);

  expect(sourceAfterCopy).not.toBeNull();
  expect(sourceAfterCopy?.title).toBe(workspace.sourceLaunch.title);
  expect(sourceAfterCopy?.status).toBe('completed');
  expect(sourceAfterCopy?.participant_count).toBe(12);

  await page.reload();

  await expect(page.getByTestId(`launch-row-${copiedLaunch.id}`)).toBeVisible();
  await expect(page.getByText(`«${copyTitle}» успешно создан!`)).toHaveCount(0);
  expect(copyPosts).toBe(1);

  const launchesAfterReload = await listLaunches(account, workspace.module.id);

  expect(
    Object.values(launchesAfterReload).filter(
      (launch) => launch.copied_from_launch_id === workspace.sourceLaunch.id,
    ),
  ).toHaveLength(1);
});
