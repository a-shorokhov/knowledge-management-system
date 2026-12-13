import { expect, test } from '@playwright/test';

import { createLaunch, createModule } from '../seed/api';
import {
  createIsolatedAccount,
  getLaunchOrNull,
  type IsolatedAccount,
} from '../seed/assertions';
import {
  authenticatePage,
  chooseSemester,
  dialogDelete,
  dialogSubmit,
  fillYearIfEditable,
  openActionsMenu,
  waitForLaunchByTitle,
} from './support';

/** Screens 03–06: reloadable cards/table views and launch create/edit/delete. */
test.describe('запуски модуля', () => {
  test.describe.configure({ timeout: 60000 });

  let account: IsolatedAccount;

  test.beforeEach(async ({ page }) => {
    account = await createIsolatedAccount();
    await authenticatePage(page, account);
  });

  test('переключает карточки и таблицу через URL, сохраняет порядок и историю', async ({ page }) => {
    const module = await createModule(account.config, account.token, {
      title: 'E2E модуль: запуски',
      description: 'Модуль для проверки представлений запусков.',
    });
    const olderInput = {
      title: 'E2E запуск: завершённый',
      semester: 'autumn-2026',
      year: 2026,
      status: 'completed' as const,
      starts_on: '2026-09-01',
      ends_on: '2026-10-31',
      participant_count: 12,
      changes_summary: 'Обновлён план практики.',
    };
    const older = await createLaunch(account.config, account.token, module.id, olderInput);
    const newer = await createLaunch(account.config, account.token, module.id, {
      title: 'E2E запуск: черновик',
      semester: 'autumn-2026',
      year: 2026,
      status: 'draft',
    });

    let launchListRequests = 0;

    page.on('request', (request) => {
      const url = new URL(request.url());

      if (request.method() === 'GET' && url.pathname === `/modules/${String(module.id)}/launches`) {
        launchListRequests += 1;
      }
    });

    await page.goto(`/modules/${String(module.id)}?view=cards`);

    await expect(page.getByRole('heading', { level: 1, name: module.title })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Все модули' })).toBeVisible();

    const cards = page.getByTestId(/^launch-card-/);

    await expect(cards).toHaveCount(2);

    const newestCard = page.getByTestId(`launch-card-${newer.id}`);
    const oldestCard = page.getByTestId(`launch-card-${older.id}`);

    await expect(cards.first()).toHaveAttribute('data-testid', `launch-card-${newer.id}`);
    await expect(newestCard).toContainText('Черновик');
    await expect(newestCard).toContainText('Исходный запуск');
    await expect(newestCard).toContainText('Участники: —');
    await expect(newestCard).toContainText('Материалы: 0');
    await expect(newestCard).toContainText('Заметки: 0');

    await expect(oldestCard).toContainText('Завершён');
    await expect(oldestCard).toContainText(/01\.09\.2026.*31\.10\.2026/);
    await expect(oldestCard).toContainText('Участники: 12');
    await expect(oldestCard).toContainText('Обновлён план практики.');

    await expect(page.getByRole('link', { name: 'Карточки' })).toHaveAttribute('aria-current', 'true');
    await expect(page.getByRole('link', { name: 'Таблица' })).not.toHaveAttribute('aria-current', 'true');

    const requestsBeforeSwitch = launchListRequests;

    await page.getByRole('link', { name: 'Таблица' }).click();

    await expect(page).toHaveURL(new RegExp(`/modules/${String(module.id)}\\?view=table$`));
    await expect(page.getByRole('region', { name: 'Запуски: таблица' })).toBeVisible();
    await expect(page.getByRole('columnheader', { name: 'Название' })).toBeVisible();
    await expect(page.getByRole('columnheader', { name: 'Даты' })).toBeVisible();
    await expect(page.getByRole('columnheader', { name: 'Статус' })).toBeVisible();
    await expect(page.getByRole('columnheader', { name: 'Участники' })).toBeVisible();

    const newestRow = page.getByTestId(`launch-row-${newer.id}`);

    await expect(newestRow).toBeVisible();
    await expect(newestRow).toContainText(newer.title);
    await expect(newestRow).toContainText('Исходный запуск');
    await expect(page.getByTestId(`launch-row-${older.id}`).getByRole('cell').nth(3)).toHaveText('12');
    expect(launchListRequests).toBe(requestsBeforeSwitch);

    await page.reload();

    await expect(page.getByTestId(`launch-row-${newer.id}`)).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/modules/${String(module.id)}\\?view=table$`));

    await page.goBack();

    await expect(page).toHaveURL(new RegExp(`/modules/${String(module.id)}\\?view=cards$`));
    await expect(page.getByTestId(`launch-card-${newer.id}`)).toBeVisible();
    await expect(page.getByRole('link', { name: 'Карточки' })).toHaveAttribute('aria-current', 'true');
  });

  test('создаёт и редактирует запуск через диалог с проверкой API', async ({ page }) => {
    const module = await createModule(account.config, account.token, {
      title: 'E2E модуль: форма запуска',
      description: 'Модуль для проверки формы.',
    });
    const title = 'E2E запуск: создан из UI';
    const editedTitle = 'E2E запуск: отредактирован';

    await page.goto(`/modules/${String(module.id)}?view=cards`);
    await page.getByRole('button', { name: 'Создать запуск' }).click();

    const createDialog = page.getByRole('dialog');

    await expect(createDialog).toBeVisible();
    await createDialog.getByLabel('Название запуска').fill(title);

    const semester = await chooseSemester(page);

    await fillYearIfEditable(page, semester.year);
    await createDialog.getByLabel('Участники').fill('7');
    await dialogSubmit(page).click();
    await expect(createDialog).toBeHidden();

    const created = await waitForLaunchByTitle(account, module.id, title);

    expect(created.year).toBe(semester.year);
    expect(created.semester).toBe(semester.value);
    expect(created.status).toBe('draft');
    expect(created.participant_count).toBe(7);

    const card = page.getByTestId(`launch-card-${created.id}`);

    await expect(card).toBeVisible();
    await expect(card).toContainText(title);
    await expect(card).toContainText('Черновик');

    await openActionsMenu(page, `launch-actions-${created.id}`);
    await page.getByRole('menuitem', { name: 'Редактировать' }).click();

    const editDialog = page.getByRole('dialog');

    await expect(editDialog).toBeVisible();
    await expect(editDialog.getByLabel('Название запуска')).toHaveValue(title);
    await expect(editDialog.getByLabel('Участники')).toHaveValue('7');

    await editDialog.getByLabel('Название запуска').fill(editedTitle);
    await editDialog.getByLabel('Статус').selectOption('active');
    await dialogSubmit(page).click();
    await expect(editDialog).toBeHidden();

    const edited = await waitForLaunchByTitle(account, module.id, editedTitle);

    expect(edited.id).toBe(created.id);
    expect(edited.status).toBe('active');
    expect(edited.year).toBe(semester.year);
    expect(edited.participant_count).toBe(7);

    await expect(page.getByTestId(`launch-card-${created.id}`)).toContainText(editedTitle);
    await expect(page.getByTestId(`launch-card-${created.id}`)).toContainText('В процессе');
  });

  test('удаляет запуск только после подтверждения', async ({ page }) => {
    const module = await createModule(account.config, account.token, {
      title: 'E2E модуль: удаление запуска',
      description: 'Модуль для проверки удаления запуска.',
    });
    const launch = await createLaunch(account.config, account.token, module.id, {
      title: 'E2E запуск: удаляется',
      semester: 'autumn-2026',
      year: 2026,
      status: 'draft',
    });

    await page.goto(`/modules/${String(module.id)}?view=cards`);

    const card = page.getByTestId(`launch-card-${launch.id}`);

    await expect(card).toBeVisible();

    await openActionsMenu(page, `launch-actions-${launch.id}`);
    await page.getByRole('menuitem', { name: /^Удалить/ }).click();

    const dialog = page.getByRole('dialog');

    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText(launch.title);
    await expect(dialog).toContainText(/материал/i);

    await dialogDelete(page).click();
    await expect(card).toBeHidden({ timeout: 15_000 });
    await expect.poll(async () => (await getLaunchOrNull(account, launch.id)) === null, {
      timeout: 15_000,
    }).toBe(true);
  });
});
