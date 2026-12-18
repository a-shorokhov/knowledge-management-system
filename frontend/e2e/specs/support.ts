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
 * Picks a canonical semester option and derives the matching calendar year from
 * the settled control value (falling back to the visible label for season-year
 * select shapes), never hard-coding a year or creating a mismatched pair.
 */
export async function chooseSemester(page: Page): Promise<SemesterChoice> {
  const select = page.getByLabel('Семестр');

  await expect(select).toBeVisible();

  const options = await select.locator('option').evaluateAll((nodes) =>
    nodes.map((node) => {
      const option = node as unknown as { value: string; textContent: string | null; disabled: boolean };

      return { value: option.value, label: option.textContent?.trim() ?? '', disabled: option.disabled };
    }),
  );
  const choice =
    options.find((option) => !option.disabled && /^(spring|autumn)-\d{4}$/.test(option.value)) ??
    options.find((option) => !option.disabled && option.value !== '');

  if (choice === undefined) {
    throw new Error('В форме запуска нет доступного варианта семестра');
  }

  await select.selectOption(choice.value);

  const rawValue = await select.inputValue();
  const rawLabel = await select.evaluate((element) => {
    const selectElement = element as unknown as {
      selectedOptions: ArrayLike<{ textContent: string | null }>;
    };
    const option = selectElement.selectedOptions[0];

    return option?.textContent?.trim() ?? '';
  });
  const canonical = /^(spring|autumn)-(\d{4})$/.exec(rawValue);
  const labelYear = /(\d{4})/.exec(rawLabel)?.[1];
  const labelSeason = /весн/i.test(rawLabel) ? 'spring' : /осен/i.test(rawLabel) ? 'autumn' : null;

  if (canonical !== null) {
    return { value: canonical[0], year: Number(canonical[2]) };
  }

  if (labelYear !== undefined && labelSeason !== null) {
    return { value: `${labelSeason}-${labelYear}`, year: Number(labelYear) };
  }

  throw new Error(`Не удалось определить канонический семестр и год из варианта «${rawLabel}»`);
}

/** Mirrors the contract rule: canonical year/semester must be consistent before commit. */
export async function fillYearIfEditable(page: Page, year: number): Promise<void> {
  const field = page.getByLabel(/^Год( запуска)?$/);

  if ((await field.count()) === 0) {
    return;
  }

  const first = field.first();

  if (await first.isEditable()) {
    await first.fill(String(year));
  }

  await expect(first).toHaveValue(String(year));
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

/** Top-level workspace tab/step control: links on routed tabs, buttons on local tabs. */
export function workspaceTabControl(page: Page, name: RegExp | string): Locator {
  return page.getByRole('link', { name }).or(page.getByRole('tab', { name })).or(page.getByRole('button', { name })).first();
}

export async function clickWorkspaceTab(page: Page, name: RegExp | string): Promise<void> {
  const control = workspaceTabControl(page, name);

  await expect(control).toBeVisible();
  await control.click();
}

/** Deepest row-like container holding the unique text and its named action control. */
export function itemRow(page: Page, text: string, actionName: RegExp): Locator {
  const action = page.getByRole('button', { name: actionName }).or(page.getByRole('link', { name: actionName }));

  return page
    .locator('article, li, tr, [role="listitem"], div, section')
    .filter({ hasText: text })
    .filter({ has: action })
    .last();
}

export function rowAction(page: Page, text: string, actionName: RegExp): Locator {
  return itemRow(page, text, actionName)
    .getByRole('button', { name: actionName })
    .or(itemRow(page, text, actionName).getByRole('link', { name: actionName }))
    .first();
}

export async function openItemMenu(
  page: Page,
  text: string,
  actionName: RegExp,
): Promise<{ trigger: Locator; menu: Locator }> {
  const trigger = rowAction(page, text, actionName);

  await expect(trigger).toBeVisible();
  await trigger.click();
  const menu = page.getByRole('menu').last();

  await expect(menu).toBeVisible();

  return { trigger, menu };
}

/** Selects by exact/contains label first, then by value (for id-backed options). */
export async function selectOptionByLabelOrValue(select: Locator, label: string, value: string): Promise<void> {
  const options = await select.locator('option').evaluateAll((nodes) =>
    nodes.map((node) => {
      const option = node as unknown as { value: string; textContent: string | null };

      return { value: option.value, label: option.textContent?.trim() ?? '' };
    }),
  );
  const byLabel = options.find((option) => option.label === label);
  const byContains = options.find((option) => option.label.includes(label));
  const byValue = options.find((option) => option.value === value);

  if (byLabel) {
    await select.selectOption(byLabel.value);

    return;
  }

  if (byContains) {
    await select.selectOption(byContains.value);

    return;
  }

  if (byValue) {
    await select.selectOption(byValue.value);

    return;
  }

  throw new Error(`В списке нет варианта «${label}» (${value})`);
}

export interface UiNoteInput {
  title: string;
  content: string;
  problem?: string;
  solution?: string;
  priority?: 'low' | 'medium' | 'high';
  status?: 'open' | 'in_progress' | 'done';
  material?: { id: number; title: string };
}

/** Fills and submits the real «Новая заметка» dialog, waiting for the mutation response. */
export async function createNoteViaUi(page: Page, input: UiNoteInput): Promise<void> {
  const createButtons = page
    .getByRole('button', { name: 'Новая заметка' })
    .or(page.getByRole('link', { name: 'Новая заметка' }));

  await expect(createButtons.first()).toBeVisible();
  await createButtons.first().click();
  const dialog = page.getByRole('dialog');

  await expect(dialog).toBeVisible();
  await dialog.getByLabel(/^Заголовок$/).fill(input.title);
  await dialog.getByLabel(/^(Что произошло|Содержание|Текст заметки)$/).fill(input.content);

  if (input.problem !== undefined) {
    await dialog.getByLabel(/^Проблема$/).fill(input.problem);
  }

  if (input.solution !== undefined) {
    await dialog.getByLabel(/^Предлагаемое решение$/).fill(input.solution);
  }

  if (input.priority !== undefined) {
    await dialog.getByLabel(/^Приоритет$/).selectOption(input.priority);
  }

  if (input.status !== undefined) {
    await dialog.getByLabel(/^Статус$/).selectOption(input.status);
  }

  if (input.material !== undefined) {
    await selectOptionByLabelOrValue(
      dialog.getByLabel(/^Материал$/),
      input.material.title,
      String(input.material.id),
    );
  }

  const response = page.waitForResponse((candidate) => {
    const url = new URL(candidate.url());

    return candidate.request().method() === 'POST' && /\/launches\/\d+\/notes$/.test(url.pathname);
  });

  await dialog.getByRole('button', { name: /^(Сохранить|Создать)$/ }).click();
  const resolved = await response;

  expect(resolved.status()).toBe(201);
  await expect(dialog).toBeHidden();
}
