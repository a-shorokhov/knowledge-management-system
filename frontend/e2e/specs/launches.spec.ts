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
  dialogCancel,
  dialogDelete,
  displayDateToIso,
  fillYearIfEditable,
  isoDateToDisplay,
  openActionsMenu,
  selectSeason,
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

    await page.getByTestId(`launch-card-${newer.id}`).click({ position: { x: 40, y: 140 } });
    await expect(page).toHaveURL(
      new RegExp(`/modules/${String(module.id)}/launches/${String(newer.id)}$`),
    );
  });

  test('создаёт и редактирует запуск через мастер и обзор с проверкой API', async ({ page }) => {
    const module = await createModule(account.config, account.token, {
      title: 'E2E модуль: форма запуска',
      description: 'Модуль для проверки формы.',
    });
    const title = 'E2E запуск: создан из UI';
    const editedTitle = 'E2E запуск: отредактирован';

    await page.goto(`/modules/${String(module.id)}?view=cards`);
    await page
      .getByRole('button', { name: 'Создать запуск' })
      .or(page.getByRole('link', { name: 'Создать запуск' }))
      .first()
      .click();
    await expect(page).toHaveURL(new RegExp(`/modules/${String(module.id)}/launches/new$`));

    const createRequests: Record<string, unknown>[] = [];

    page.on('request', (request) => {
      const url = new URL(request.url());

      if (
        request.method() === 'POST' &&
        url.pathname === `/modules/${String(module.id)}/launches`
      ) {
        createRequests.push(request.postDataJSON() as Record<string, unknown>);
      }
    });

    const startsInput = page.getByLabel('Дата начала', { exact: true });
    const endsInput = page.getByLabel('Дата окончания', { exact: true });

    await expect(startsInput).toHaveAttribute('type', 'text');
    await expect(startsInput).toHaveAttribute('placeholder', 'ДД-ММ-ГГГГ');
    await expect(startsInput).toHaveValue('');
    await expect(endsInput).toHaveAttribute('type', 'text');
    await expect(endsInput).toHaveAttribute('placeholder', 'ДД-ММ-ГГГГ');
    await expect(endsInput).toHaveValue('');

    const calendarButton = page
      .getByRole('button', { name: 'Открыть календарь', exact: true })
      .first();

    await expect(calendarButton).toBeVisible();

    const calendarDialog = page.getByRole('dialog', {
      name: 'Календарь: Дата начала',
      exact: true,
    });

    await startsInput.click();
    await expect(page.getByRole('dialog')).toHaveCount(0);

    await calendarButton.click();
    await expect(calendarDialog).toBeVisible();

    const dayButton = calendarDialog
      .getByRole('button', { name: /^\d{2}-\d{2}-\d{4}$/ })
      .first();

    await expect(dayButton).toBeVisible();
    const selectedDisplay = await dayButton.getAttribute('aria-label');

    if (selectedDisplay === null) {
      throw new Error('Кнопка дня календаря не содержит дату в формате ДД-ММ-ГГГГ');
    }

    await dayButton.click();
    await expect(calendarDialog).toBeHidden();
    await expect(startsInput).toHaveValue(selectedDisplay);

    const startsOnIso = displayDateToIso(selectedDisplay);
    const endsOnIso = `${String(Number(selectedDisplay.slice(6)) + 1)}-12-31`;
    const endsDisplay = isoDateToDisplay(endsOnIso);

    await endsInput.fill(endsDisplay);
    await expect(endsInput).toHaveValue(endsDisplay);

    await page.getByLabel('Название запуска').fill(title);
    await expect(page.getByLabel('Год', { exact: true })).toHaveValue('');
    await expect(page.getByLabel('Год', { exact: true })).toBeEditable();
    await expect(page.getByLabel('Семестр', { exact: true })).toHaveValue('');

    await page.getByRole('button', { name: 'Создать запуск' }).click();
    await expect(page).toHaveURL(new RegExp(`/modules/${String(module.id)}/launches/new$`));
    await expect(page.getByLabel('Год', { exact: true })).toHaveAttribute('aria-invalid', 'true');
    await expect(page.getByLabel('Семестр', { exact: true })).toHaveAttribute('aria-invalid', 'true');
    await expect(
      page.getByText('Год должен быть целым числом от 1000 до 9999', { exact: true }),
    ).toBeVisible();
    await expect(page.getByText('Выберите семестр', { exact: true })).toBeVisible();
    expect(createRequests).toHaveLength(0);

    const yearInput = page.getByLabel('Год', { exact: true });

    await yearInput.fill('999');
    await expect(yearInput).toHaveValue('999');
    await page.getByLabel('Семестр', { exact: true }).selectOption('spring');
    await page.getByRole('button', { name: 'Создать запуск' }).click();
    await expect(yearInput).toHaveAttribute('aria-invalid', 'true');
    expect(createRequests).toHaveLength(0);

    const initialSemester = await chooseSemester(page);
    const yearSemester = await fillYearIfEditable(page, initialSemester.year + 1);
    const semester = await selectSeason(page, 'autumn');

    expect(semester.year).toBe(yearSemester.year);
    expect(semester.value).toBe(`autumn-${String(yearSemester.year)}`);

    await page.getByLabel('Участники').fill('7');

    const createResponsePromise = page.waitForResponse((response) => {
      const url = new URL(response.url());

      return response.request().method() === 'POST' && url.pathname === `/modules/${String(module.id)}/launches`;
    });

    await page.getByRole('button', { name: 'Создать запуск' }).click();
    const createResponse = await createResponsePromise;

    expect(createResponse.status()).toBe(201);
    expect(createRequests).toHaveLength(1);
    expect(createRequests[0]).toMatchObject({ starts_on: startsOnIso, ends_on: endsOnIso });
    const createBody = createResponse.request().postDataJSON() as Record<string, unknown>;

    expect(createBody).toMatchObject({
      title,
      semester: semester.value,
      year: semester.year,
      starts_on: startsOnIso,
      ends_on: endsOnIso,
    });
    expect(createBody).not.toHaveProperty('passport');
    expect(createBody).not.toHaveProperty('module_id');

    const created = (await createResponse.json()) as Awaited<ReturnType<typeof waitForLaunchByTitle>>;

    await expect(page).toHaveURL(
      new RegExp(`/modules/${String(module.id)}/launches/${String(created.id)}$`),
    );
    await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();

    expect(created.year).toBe(semester.year);
    expect(created.semester).toBe(semester.value);
    expect(created.status).toBe('draft');
    expect(created.participant_count).toBe(7);
    expect(created.starts_on).toBe(startsOnIso);
    expect(created.ends_on).toBe(endsOnIso);

    await page.goto(`/modules/${String(module.id)}?view=cards`);

    const card = page.getByTestId(`launch-card-${created.id}`);

    await expect(card).toBeVisible();
    await expect(card).toContainText(title);
    await expect(card).toContainText('Черновик');

    await openActionsMenu(page, `launch-actions-${created.id}`);
    await page.getByRole('menuitem', { name: 'Редактировать' }).click();
    await expect(page).toHaveURL(
      new RegExp(`/modules/${String(module.id)}/launches/${String(created.id)}/edit$`),
    );
    await expect(page.getByLabel('Название запуска')).toHaveValue(title);
    await expect(page.getByLabel('Участники')).toHaveValue('7');
    await expect(page.getByLabel('Дата начала', { exact: true })).toHaveValue(
      isoDateToDisplay(startsOnIso),
    );
    await expect(page.getByLabel('Дата окончания', { exact: true })).toHaveValue(
      isoDateToDisplay(endsOnIso),
    );
    await expect(page.getByLabel('Год', { exact: true })).toHaveValue(String(semester.year));
    await expect(page.getByLabel('Семестр', { exact: true })).toHaveValue('autumn');

    await page.getByLabel('Название запуска').fill(editedTitle);
    await page.getByLabel('Статус').selectOption('active');

    const patchResponsePromise = page.waitForResponse((response) => {
      const url = new URL(response.url());

      return (
        response.request().method() === 'PATCH' && url.pathname === `/launches/${String(created.id)}`
      );
    });

    await page.getByRole('button', { name: 'Сохранить' }).click();
    const patchResponse = await patchResponsePromise;

    expect(patchResponse.status()).toBe(200);
    const patchBody = patchResponse.request().postDataJSON() as Record<string, unknown>;

    expect(patchBody).toMatchObject({ title: editedTitle, status: 'active' });
    expect(patchBody).not.toHaveProperty('module_id');
    expect(patchBody).not.toHaveProperty('starts_on');
    expect(patchBody).not.toHaveProperty('ends_on');

    const edited = await waitForLaunchByTitle(account, module.id, editedTitle);

    expect(edited.id).toBe(created.id);
    expect(edited.status).toBe('active');
    expect(edited.year).toBe(semester.year);
    expect(edited.semester).toBe(semester.value);
    expect(edited.starts_on).toBe(startsOnIso);
    expect(edited.ends_on).toBe(endsOnIso);
    expect(edited.participant_count).toBe(7);

    await expect(page).toHaveURL(
      new RegExp(`/modules/${String(module.id)}/launches/${String(created.id)}$`),
    );
    await expect(page.getByRole('heading', { level: 1, name: editedTitle })).toBeVisible();

    await page.goto(`/modules/${String(module.id)}?view=cards`);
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
    const storedFileDeletes: string[] = [];

    page.on('request', (request) => {
      const url = new URL(request.url());

      if (
        request.method() === 'DELETE' &&
        (url.pathname.startsWith('/stored-files/') || url.pathname.startsWith('/materials/'))
      ) {
        storedFileDeletes.push(url.pathname);
      }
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

    await dialogCancel(page).click();
    await expect(dialog).toBeHidden();
    await expect(card).toBeVisible();
    expect(await getLaunchOrNull(account, launch.id)).not.toBeNull();

    await openActionsMenu(page, `launch-actions-${launch.id}`);
    await page.getByRole('menuitem', { name: /^Удалить/ }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await dialogDelete(page).click();
    await expect(card).toBeHidden({ timeout: 15_000 });
    await expect.poll(async () => (await getLaunchOrNull(account, launch.id)) === null, {
      timeout: 15_000,
    }).toBe(true);
    expect(storedFileDeletes).toEqual([]);
  });
});
