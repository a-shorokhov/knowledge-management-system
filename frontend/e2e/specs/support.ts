import { expect, type Locator, type Page } from '@playwright/test';

import { listLaunches, listModules, type IsolatedAccount } from '../seed/assertions';
import type { SeedLaunch, SeedModule } from '../seed/types';

/**
 * Shared browser-suite helpers. They only wrap real UI interactions and the
 * REST API; no request interception happens here.
 */

/** Tab-scoped JWT key owned by the scaffold (`src/utils/sessionToken.ts`). */
export const SESSION_TOKEN_KEY = 'kms.session-token';

/** Injects a verified API token before the app boots, then navigates normally. */
export async function authenticatePage(page: Page, account: IsolatedAccount): Promise<void> {
  await page.addInitScript(
    ({ key, value }: { key: string; value: string }) => {
      const storage = (globalThis as unknown as { sessionStorage: { setItem(k: string, v: string): void } })
        .sessionStorage;

      storage.setItem(key, value);
    },
    { key: SESSION_TOKEN_KEY, value: account.token },
  );
}

interface SessionStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export async function readStoredToken(page: Page): Promise<string | null> {
  return page.evaluate(
    (key) =>
      (globalThis as unknown as { sessionStorage: SessionStorageLike }).sessionStorage.getItem(key),
    SESSION_TOKEN_KEY,
  );
}

export async function writeStoredToken(page: Page, token: string): Promise<void> {
  await page.evaluate(
    ({ key, value }) =>
      (globalThis as unknown as { sessionStorage: SessionStorageLike }).sessionStorage.setItem(key, value),
    { key: SESSION_TOKEN_KEY, value: token },
  );
}

/** Header account control: the scaffold uses a link, a button is equally valid. */
export function accountControl(page: Page): Locator {
  return page
    .getByRole('link', { name: /профиль/i })
    .or(page.getByRole('button', { name: /профиль/i }));
}

export async function signInThroughUi(page: Page, account: IsolatedAccount): Promise<void> {
  await page.goto('/login');
  await page.getByLabel('Имя пользователя').fill(account.user.username);
  await page.getByLabel('Пароль').fill(account.config.password);
  await page.getByRole('button', { name: 'Войти' }).click();
  await expect(page).toHaveURL(/\/modules$/);
}

export interface SemesterChoice {
  value: string;
  year: number;
}

/**
 * Picks the first offered semester (spring/autumn with a year) and derives the
 * year the client must submit from its visible label, not from a hard-coded year.
 */
export async function chooseSemester(page: Page): Promise<SemesterChoice> {
  const select = page.getByLabel('Семестр');

  await expect(select).toBeVisible();
  await select.selectOption({ index: 1 });

  const value = await select.inputValue();
  const label = await select.evaluate((element) => {
    const selectElement = element as unknown as {
      selectedOptions: ArrayLike<{ textContent: string | null }>;
    };
    const option = selectElement.selectedOptions[0];

    return option?.textContent?.trim() ?? '';
  });
  const match = /(\d{4})/.exec(label);
  const rawYear = match?.[1];

  if (rawYear === undefined) {
    throw new Error(`Не удалось определить год из варианта семестра «${label}»`);
  }

  return { value, year: Number(rawYear) };
}

/** Mirrors the contract rule: a year must be reviewable before commit. */
export async function fillYearIfEditable(page: Page, year: number): Promise<void> {
  const field = page.getByLabel('Год', { exact: true });

  if ((await field.count()) === 0) {
    return;
  }

  if (await field.isEditable()) {
    await field.fill(String(year));
  }

  await expect(field).toHaveValue(String(year));
}

export async function openActionsMenu(page: Page, triggerTestId: string): Promise<Locator> {
  const trigger = page.getByTestId(triggerTestId);

  await trigger.click();
  await expect(trigger).toHaveAttribute('aria-expanded', 'true');

  const menu = page.getByRole('menu');

  await expect(menu).toBeVisible();

  return menu;
}

export function dialogSubmit(page: Page): Locator {
  return page.getByRole('dialog').getByRole('button', { name: /^(Создать|Сохранить)/ });
}

export function dialogCancel(page: Page): Locator {
  return page.getByRole('dialog').getByRole('button', { name: 'Отмена' });
}

export function dialogDelete(page: Page): Locator {
  return page.getByRole('dialog').getByRole('button', { name: /^Удалить/ });
}

/** Bounded API follow-up: waits for a committed row instead of a fixed sleep. */
export async function waitForModuleByTitle(
  account: IsolatedAccount,
  title: string,
  timeoutMs = 15_000,
): Promise<SeedModule> {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    const match = Object.values(await listModules(account)).find((module) => module.title === title);

    if (match) {
      return match;
    }

    await new Promise((resolve) => setTimeout(resolve, 100));
  }

  throw new Error(`Модуль «${title}» не появился в API за ${String(timeoutMs)} мс`);
}

/** Bounded API follow-up for a launch created or edited through the UI. */
export async function waitForLaunchByTitle(
  account: IsolatedAccount,
  moduleId: number,
  title: string,
  timeoutMs = 15_000,
): Promise<SeedLaunch> {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    const match = Object.values(await listLaunches(account, moduleId)).find(
      (launch) => launch.title === title,
    );

    if (match) {
      return match;
    }

    await new Promise((resolve) => setTimeout(resolve, 100));
  }

  throw new Error(`Запуск «${title}» не появился в API за ${String(timeoutMs)} мс`);
}
