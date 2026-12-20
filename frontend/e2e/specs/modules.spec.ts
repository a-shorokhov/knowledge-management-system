import { expect, test } from '@playwright/test';

import { createModule } from '../seed/api';
import {
  createIsolatedAccount,
  getModuleOrNull,
  type IsolatedAccount,
} from '../seed/assertions';
import {
  authenticatePage,
  dialogCancel,
  dialogDelete,
  dialogSubmit,
  openActionsMenu,
  waitForModuleByTitle,
} from './support';

/** Screen 02 contract: module create/edit dialogs and a confirmed delete. */
test.describe('модули', () => {
  test.describe.configure({ timeout: 60000 });

  let account: IsolatedAccount;

  test.beforeEach(async ({ page }) => {
    account = await createIsolatedAccount();
    await authenticatePage(page, account);
  });

  test('создаёт и редактирует модуль через диалоги с сохранением в API', async ({ page }) => {
    const title = 'E2E модуль: создание';
    const editedTitle = 'E2E модуль: переименован';
    const description = 'Модуль, созданный через интерфейс.';

    await page.goto('/modules');
    await expect(page.getByRole('heading', { level: 1, name: 'Модули' })).toBeVisible();

    await page.getByRole('button', { name: 'Создать модуль' }).click();

    const createDialog = page.getByRole('dialog');

    await expect(createDialog).toBeVisible();
    await createDialog.getByLabel('Название модуля').fill(title);
    await createDialog.getByLabel('Описание модуля').fill(description);
    await dialogSubmit(page).click();
    await expect(createDialog).toBeHidden();

    const created = await waitForModuleByTitle(account, title);
    const card = page.getByTestId(`module-card-${created.id}`);

    await expect(card).toBeVisible();
    await expect(card.getByRole('link', { name: title })).toBeVisible();
    await expect(card.getByText(description, { exact: true })).toBeVisible();

    await openActionsMenu(page, `module-actions-${created.id}`);
    await page.getByRole('menuitem', { name: 'Редактировать' }).click();

    const editDialog = page.getByRole('dialog');

    await expect(editDialog).toBeVisible();
    await expect(editDialog.getByLabel('Название модуля')).toHaveValue(title);
    await expect(editDialog.getByLabel('Описание модуля')).toHaveValue(description);

    await editDialog.getByLabel('Название модуля').fill(editedTitle);
    await dialogSubmit(page).click();
    await expect(editDialog).toBeHidden();

    const edited = await waitForModuleByTitle(account, editedTitle);

    expect(edited.id).toBe(created.id);
    expect(edited.description).toBe(description);
    await expect(page.getByTestId(`module-card-${created.id}`).getByRole('link', { name: editedTitle })).toBeVisible();

    await page
      .getByTestId(`module-card-${String(created.id)}`)
      .click({ position: { x: 40, y: 120 } });
    await expect(page).toHaveURL(new RegExp(`/modules/${String(created.id)}$`));
  });

  test('удаляет модуль только после подтверждения с названием и описанием каскада', async ({ page }) => {
    const created = await createModule(account.config, account.token, {
      title: 'E2E модуль: удаление',
      description: 'Модуль для подтверждённого удаления.',
    });
    const libraryWrites: string[] = [];

    page.on('request', (request) => {
      const url = new URL(request.url());
      const isLibraryDelete =
        request.method() === 'DELETE' && url.pathname.startsWith('/stored-files/');
      const isExplicitCascade =
        request.method() === 'POST' && /^\/stored-files\/\d+\/deletions$/.test(url.pathname);

      if (isLibraryDelete || isExplicitCascade) {
        libraryWrites.push(`${request.method()} ${url.pathname}`);
      }
    });

    await page.goto('/modules');

    const card = page.getByTestId(`module-card-${created.id}`);

    await expect(card).toBeVisible();

    await openActionsMenu(page, `module-actions-${created.id}`);
    await page.getByRole('menuitem', { name: /^Удалить/ }).click();

    const dialog = page.getByRole('dialog');

    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText(created.title);
    await expect(dialog).toContainText(/запуск/i);

    await dialogCancel(page).click();
    await expect(dialog).toBeHidden();
    await expect(card).toBeVisible();
    expect(await getModuleOrNull(account, created.id)).not.toBeNull();

    await openActionsMenu(page, `module-actions-${created.id}`);
    await page.getByRole('menuitem', { name: /^Удалить/ }).click();
    await dialogDelete(page).click();

    await expect(card).toBeHidden({ timeout: 15_000 });
    await expect.poll(async () => (await getModuleOrNull(account, created.id)) === null, {
      timeout: 15_000,
    }).toBe(true);
    expect(libraryWrites).toEqual([]);
  });
});
