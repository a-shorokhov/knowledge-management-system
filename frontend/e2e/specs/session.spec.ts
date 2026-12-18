import { expect, test } from '@playwright/test';

import { createIsolatedAccount } from '../seed/assertions';
import { accountControl, readStoredToken, signInThroughUi, writeStoredToken } from './support';

/**
 * Session contract: a protected `401` clears the tab token and returns to the
 * login form without a false credential error, while explicit logout clears the
 * session and blocks direct protected navigation.
 */
test.describe('сессия', () => {
  test.describe.configure({ timeout: 60000 });

  test('выход из профиля очищает сессию и закрывает защищённые маршруты', async ({ page }) => {
    const account = await createIsolatedAccount();

    await signInThroughUi(page, account);
    await accountControl(page).click();

    await expect(page.getByRole('heading', { level: 1, name: 'Профиль' })).toBeVisible();

    const profile = page.getByTestId('profile-page');

    await expect(profile.getByText(account.user.username, { exact: true })).toBeVisible();
    await expect(profile.getByText(account.user.email, { exact: true })).toBeVisible();

    await page.getByRole('button', { name: 'Выйти' }).click();

    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByRole('heading', { level: 1, name: /С возвращением/ })).toBeVisible();

    expect(await readStoredToken(page)).toBeNull();

    await page.goto('/modules');

    await expect(page).toHaveURL(/\/login$/);
  });

  test('защищённый 401 разлогинивает, сохраняет возврат и не показывает ложную ошибку пароля', async ({ page }) => {
    const account = await createIsolatedAccount();

    await signInThroughUi(page, account);
    await expect(page.getByRole('heading', { level: 1, name: 'Модули' })).toBeVisible();

    await writeStoredToken(page, 'invalid.jwt.token');
    await page.reload();

    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByRole('heading', { level: 1, name: /С возвращением/ })).toBeVisible();
    await expect(page.getByRole('alert')).toHaveCount(0);

    expect(await readStoredToken(page)).toBeNull();

    await page.getByLabel('Имя пользователя').fill(account.user.username);
    await page.getByLabel('Пароль').fill(account.config.password);
    await page.getByRole('button', { name: 'Войти' }).click();

    // The validated internal return location from the protected 401 is honored.
    await expect(page).toHaveURL(/\/modules$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Модули' })).toBeVisible();
  });
});
