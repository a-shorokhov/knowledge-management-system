import { expect, test } from '@playwright/test';

import { createIsolatedAccount } from '../seed/assertions';
import { accountControl, readStoredToken } from './support';

/**
 * Screen 01 contract: rejected credentials stay on the form, accepted
 * credentials open the protected module area and survive a tab reload.
 */
test.describe('вход в аккаунт', () => {
  test('неверный пароль показывает ошибку и оставляет форму рабочей', async ({ page }) => {
    const account = await createIsolatedAccount();

    await page.goto('/login');
    await page.getByLabel('Имя пользователя').fill(account.user.username);
    await page.getByLabel('Пароль').fill('WrongPassword1');
    await page.getByRole('button', { name: 'Войти' }).click();

    await expect(page.getByRole('alert')).toHaveText('Неверный логин или пароль');
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByLabel('Имя пользователя')).toHaveValue(account.user.username);
    await expect(page.getByLabel('Пароль')).toHaveValue('WrongPassword1');
    await expect(page.getByRole('button', { name: 'Войти' })).toBeEnabled();

    expect(await readStoredToken(page)).toBeNull();
  });

  test('вход открывает модули и восстанавливает проверенную сессию после перезагрузки', async ({ page }) => {
    const account = await createIsolatedAccount();

    await page.goto('/login');
    await page.getByLabel('Имя пользователя').fill(account.user.username);
    await page.getByLabel('Пароль').fill(account.config.password);
    await page.getByRole('button', { name: 'Войти' }).click();

    await expect(page).toHaveURL(/\/modules$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Модули' })).toBeVisible();

    expect(await readStoredToken(page)).toBe(account.token);

    await page.reload();

    await expect(page.getByRole('heading', { level: 1, name: 'Модули' })).toBeVisible();
    await expect(page).toHaveURL(/\/modules$/);
    await expect(accountControl(page)).toBeVisible();
  });
});
