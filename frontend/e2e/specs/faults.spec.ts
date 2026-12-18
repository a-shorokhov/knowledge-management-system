import { expect, test, type Route } from '@playwright/test';

import {
  createIsolatedAccount,
  getModuleOrNull,
} from '../seed/assertions';
import { seedCopyWorkspace } from '../seed/workspace';
import { authenticatePage, dialogDelete, openActionsMenu } from './support';

/**
 * The single permitted network interception in this suite (documented for
 * `frontend/TEST_MATRIX.md`).
 *
 * S3 cleanup cannot be made to fail against the shared disposable Garage stack without
 * breaking the stack for other tests, so `DELETE /modules/{id}` is executed for
 * real with `route.fetch()` (the module is committed as deleted) and only its
 * `200` body is replaced by the contract's post-commit `503 FILE_CLEANUP_FAILED`
 * with the fixture's known `file_ids`. Everything else in the flow is real.
 */
async function failModuleCleanupOnce(route: Route, fileIds: number[]): Promise<void> {
  if (route.request().method() !== 'DELETE') {
    await route.fallback();

    return;
  }

  const response = await route.fetch();

  if (response.status() !== 200) {
    await route.fulfill({ response, body: await response.body() });

    return;
  }

  const headers = { ...response.headers() };

  delete headers['content-length'];
  delete headers['content-encoding'];
  delete headers['transfer-encoding'];

  await route.fulfill({
    status: 503,
    headers: { ...headers, 'content-type': 'application/json; charset=utf-8' },
    body: JSON.stringify({
      error: {
        ErrorCode: 'FILE_CLEANUP_FAILED',
        ErrorMessage: 'Модуль и его содержимое удалены. Не удалось завершить очистку файлов.',
        ErrorField: null,
        ErrorContext: { file_ids: fileIds },
      },
    }),
  });
}

test('после подтверждённого удаления показывает предупреждение об очистке файлов и повторяет только её', async ({
  page,
}) => {
  test.setTimeout(90_000);

  const account = await createIsolatedAccount();
  const workspace = await seedCopyWorkspace(account);
  const fileIds = workspace.sourceMaterials.map((material) => material.stored_file_id);

  await authenticatePage(page, account);
  await page.goto('/modules');

  const card = page.getByTestId(`module-card-${workspace.module.id}`);

  await expect(card).toBeVisible();

  const storedFileDeletes: string[] = [];

  page.on('request', (request) => {
    const url = new URL(request.url());

    if (request.method() === 'DELETE' && url.pathname.startsWith('/stored-files/')) {
      storedFileDeletes.push(url.pathname);
    }
  });

  await page.route(`**/modules/${String(workspace.module.id)}`, (route) => failModuleCleanupOnce(route, fileIds));

  await openActionsMenu(page, `module-actions-${workspace.module.id}`);
  await page.getByRole('menuitem', { name: /^Удалить/ }).click();

  const dialog = page.getByRole('dialog');

  await expect(dialog).toContainText(workspace.module.title);
  await dialogDelete(page).click();

  const warning = page.getByText('Ресурс удалён, но очистка файлов не завершена');

  await expect(warning).toBeVisible({ timeout: 15_000 });
  await expect(card).toBeHidden({ timeout: 15_000 });
  await expect.poll(async () => (await getModuleOrNull(account, workspace.module.id)) === null, {
    timeout: 15_000,
  }).toBe(true);

  const retry = page.getByRole('button', { name: /Повторить/ });

  if ((await retry.count()) > 0 && (await retry.first().isVisible())) {
    await retry.first().click();
  }

  await expect
    .poll(
      () => fileIds.every((fileId) => storedFileDeletes.includes(`/stored-files/${String(fileId)}`)),
      { timeout: 15_000 },
    )
    .toBe(true);
  await expect(warning).toBeHidden({ timeout: 15_000 });
});
