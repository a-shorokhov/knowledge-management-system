import { expect, test } from '@playwright/test';

/**
 * Browser harness smoke: proves Playwright starts Vite on the configured origin
 * and the app shell is served. Screen flows against the disposable API stack are
 * added with the test phase; they run with the same webServer/baseURL.
 */
test('serves the login screen', async ({ page }) => {
  await page.goto('/login');

  await expect(page.getByRole('heading', { level: 1, name: 'С возвращением в Модуль!' })).toBeVisible();
  await expect(page.getByLabel('Имя пользователя')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Войти' })).toBeVisible();
});
