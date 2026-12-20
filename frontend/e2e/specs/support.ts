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

type Season = 'spring' | 'autumn';

interface SeasonOption {
  value: string;
  label: string;
  disabled: boolean;
}

function yearField(page: Page): Locator {
  return page.getByLabel(/^Год( запуска)?$/).first();
}

function seasonSelect(page: Page): Locator {
  return page.getByLabel('Семестр');
}

function seasonOptionLabel(season: Season, yearValue: string): string {
  const prefix = /^\d{4}$/.test(yearValue) ? `${yearValue} ` : '';

  return `${prefix}${season === 'spring' ? 'Весна' : 'Осень'}`;
}

async function readSeasonOptions(select: Locator): Promise<SeasonOption[]> {
  return select.locator('option').evaluateAll((nodes) =>
    nodes.map((node) => {
      const option = node as unknown as { value: string; textContent: string | null; disabled: boolean };

      return { value: option.value, label: option.textContent?.trim() ?? '', disabled: option.disabled };
    }),
  );
}

async function readSelectedOptionLabel(select: Locator): Promise<string> {
  return select.evaluate((element) => {
    const selectElement = element as unknown as {
      selectedOptions: ArrayLike<{ textContent: string | null }>;
    };

    return selectElement.selectedOptions[0]?.textContent?.trim() ?? '';
  });
}

async function expectSeasonOptions(select: Locator, yearValue: string): Promise<void> {
  await expect
    .poll(async () =>
      (await readSeasonOptions(select)).map(({ value, label, disabled }) => ({ value, label, disabled })),
    )
    .toEqual([
      { value: '', label: 'Выберите семестр...', disabled: false },
      { value: 'spring', label: seasonOptionLabel('spring', yearValue), disabled: false },
      { value: 'autumn', label: seasonOptionLabel('autumn', yearValue), disabled: false },
    ]);
}

/**
 * Fills the independent numeric year input and season select, verifying the
 * placeholder plus two dynamic season labels and returning the canonical
 * `spring-YYYY`/`autumn-YYYY` pair. The season is chosen first so the year input
 * composes its suffix in both the create/edit state and the copy draft.
 */
export async function chooseSemester(page: Page): Promise<SemesterChoice> {
  const yearInput = yearField(page);
  const select = seasonSelect(page);

  await expect(yearInput).toBeVisible();
  await expect(yearInput).toBeEditable();
  await expect(yearInput).toHaveAttribute('inputmode', 'numeric');
  await expect(yearInput).toHaveAttribute('maxlength', '4');
  await expect(yearInput).toHaveAttribute('placeholder', 'ГГГГ');
  await expect(select).toBeVisible();

  const currentYearValue = await yearInput.inputValue();

  await expectSeasonOptions(select, currentYearValue);

  const season: Season = 'spring';

  await select.selectOption(season);
  await expect(select).toHaveValue(season);
  await expect.poll(() => readSelectedOptionLabel(select)).toBe(
    seasonOptionLabel(season, currentYearValue),
  );

  const year = new Date().getFullYear();

  await yearInput.fill(String(year));
  await expect(yearInput).toHaveValue(String(year));
  await expectSeasonOptions(select, String(year));
  await expect.poll(() => readSelectedOptionLabel(select)).toBe(
    seasonOptionLabel(season, String(year)),
  );

  return { value: `${season}-${String(year)}`, year };
}

/** Selects a season for the current four-digit year and checks its dynamic label. */
export async function selectSeason(page: Page, season: Season): Promise<SemesterChoice> {
  const yearInput = yearField(page);
  const select = seasonSelect(page);
  const yearValue = await yearInput.inputValue();

  if (!/^\d{4}$/.test(yearValue)) {
    throw new Error(`Перед выбором семестра нужен четырёхзначный год, получено «${yearValue}»`);
  }

  await expect(select).toBeVisible();
  await select.selectOption(season);
  await expect(select).toHaveValue(season);

  const year = Number(yearValue);

  await expect.poll(() => readSelectedOptionLabel(select)).toBe(seasonOptionLabel(season, yearValue));

  return { value: `${season}-${yearValue}`, year };
}

/**
 * Updates the explicit year input after a season is selected and returns the
 * automatically recomposed canonical semester so callers assert the API pair.
 */
export async function fillYearIfEditable(page: Page, year: number): Promise<SemesterChoice> {
  const field = yearField(page);

  await expect(field).toBeVisible();
  await expect(field).toBeEditable();
  await field.fill(String(year));
  await expect(field).toHaveValue(String(year));

  const select = seasonSelect(page);
  const season = await select.inputValue();

  if (season !== 'spring' && season !== 'autumn') {
    throw new Error(`После ввода года ${String(year)} семестр не выбран`);
  }

  await expect.poll(() => readSelectedOptionLabel(select)).toBe(
    seasonOptionLabel(season, String(year)),
  );

  return { value: `${season}-${String(year)}`, year };
}

/** Converts a contract ISO date (`YYYY-MM-DD`) to the DD-MM-YYYY input display. */
export function isoDateToDisplay(iso: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);

  if (match === null) {
    throw new Error(`Ожидалась дата ISO YYYY-MM-DD, получено «${iso}»`);
  }

  return `${match[3]}-${match[2]}-${match[1]}`;
}

/** Converts a DD-MM-YYYY date input display to the ISO API value. */
export function displayDateToIso(display: string): string {
  const match = /^(\d{2})-(\d{2})-(\d{4})$/.exec(display);

  if (match === null) {
    throw new Error(`Ожидалась дата ДД-ММ-ГГГГ, получено «${display}»`);
  }

  return `${match[3]}-${match[2]}-${match[1]}`;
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
