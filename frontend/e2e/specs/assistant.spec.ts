import { expect, test, type Page } from '@playwright/test';

import { createLaunch, createModule, uploadMaterial } from '../seed/api';
import { createIsolatedAccount, listStoredFiles, type IsolatedAccount } from '../seed/assertions';
import type { SeedStoredFile } from '../seed/types';
import { authenticatePage } from './support';

interface AskPayload {
  module_id: number;
  launch_id?: number | null;
  question: string;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });

  return { promise, resolve };
}

/**
 * Waits for the real indexing worker to mark the seeded material ready before
 * asking questions, using a bounded API poll rather than fixed sleeps.
 */
async function waitForIndexedFile(
  account: IsolatedAccount,
  storedFileId: number,
): Promise<SeedStoredFile> {
  const deadline = Date.now() + 60_000;
  let lastStatus = 'missing';

  while (Date.now() < deadline) {
    const files = await listStoredFiles(account);
    const file = Object.values(files).find((candidate) => candidate.id === storedFileId);

    if (file?.indexing_status === 'ready') {
      return file;
    }

    if (file?.indexing_status === 'failed') {
      throw new Error(
        `Индексация материала завершилась ошибкой: ${file.indexing_error_code ?? 'unknown'}`,
      );
    }

    lastStatus = file?.indexing_status ?? 'missing';
    await new Promise((resolve) => setTimeout(resolve, 250));
  }

  throw new Error(
    `Материал не проиндексирован за отведённое время (stored_file_id=${String(storedFileId)}, status=${lastStatus})`,
  );
}

async function selectLaunch(page: Page, title: string): Promise<void> {
  await page.getByTestId('assistant-launch-trigger').click();
  const listbox = page.getByRole('listbox', { name: 'Область поиска' });

  await expect(listbox).toBeVisible();
  await listbox.getByRole('option', { name: title, exact: true }).click();
  await expect(page.getByTestId('assistant-launch-trigger')).toHaveAccessibleName(title);
}

test('ассистент: область поиска, поиск, ответ с источниками, нет результатов и новый диалог', async ({
  page,
}) => {
  test.setTimeout(240_000);

  const account = await createIsolatedAccount();
  const moduleTitle = 'E2E модуль G06: ассистент';
  const module = await createModule(account.config, account.token, {
    title: moduleTitle,
    description: 'Модуль для сквозной проверки ассистента по материалам.',
  });
  const launchWithMaterial = await createLaunch(account.config, account.token, module.id, {
    title: 'E2E запуск G06: с материалами',
    semester: 'autumn-2026',
    year: 2026,
    status: 'active',
    description: 'Запуск с проиндексированным материалом для ответа ассистента.',
  });
  const emptyLaunch = await createLaunch(account.config, account.token, module.id, {
    title: 'E2E запуск G06: без материалов',
    semester: 'spring-2027',
    year: 2027,
    status: 'draft',
    description: 'Запуск без материалов для проверки отсутствия источников.',
  });
  const material = await uploadMaterial(account.config, account.token, launchWithMaterial.id, {
    title: 'Требования к защите MVP',
    kind: 'plan',
    filename: 'mvp-defense-requirements.txt',
    content:
      'Требования к защите MVP: работающий репозиторий, автотесты с покрытием не менее 70 процентов и презентация архитектуры. Основные трудности студентов: настройка Docker Compose на macOS ARM64 и нехватка времени на проверку безопасности кода.',
    position: 0,
  });

  await waitForIndexedFile(account, material.stored_file_id);

  await authenticatePage(page, account);
  await page.goto('/assistant');

  await expect(
    page.getByRole('heading', {
      level: 1,
      name: `Чем могу помочь, ${account.user.username}?`,
    }),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: moduleTitle, exact: true })).toBeVisible();

  const prompt = 'Какие требования к защите MVP и что вызывало трудности у студентов?';
  const promptLink = page.getByRole('link', { name: prompt, exact: true });

  await expect(promptLink).toBeVisible();
  await selectLaunch(page, launchWithMaterial.title);

  // Hold only the first real /ai/ask request long enough to observe the
  // transient searching screen, then forward it unchanged to the real API.
  const askHeld = deferred<void>();
  const requestSeen = deferred<AskPayload>();
  const releaseAsk = deferred<void>();
  let heldFirstAsk = false;

  await page.route((url) => url.pathname === '/ai/ask', async (route) => {
    if (route.request().method() === 'OPTIONS') {
      await route.continue();

      return;
    }

    if (!heldFirstAsk) {
      heldFirstAsk = true;
      requestSeen.resolve(route.request().postDataJSON() as AskPayload);
      askHeld.resolve();
      await releaseAsk.promise;
    }

    await route.continue();
  });

  await promptLink.click();
  await askHeld.promise;

  expect(await requestSeen.promise).toEqual({
    module_id: module.id,
    launch_id: launchWithMaterial.id,
    question: prompt,
  });
  await expect(page.getByText(prompt, { exact: true })).toBeVisible();
  await expect(page.getByText('Ищу по материалам...', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Новый диалог', exact: true })).toBeVisible();

  releaseAsk.resolve();

  const sourceGrid = page.getByTestId('assistant-source-grid');

  await expect(page.getByText('Ищу по материалам...', { exact: true })).toBeHidden();
  await expect(
    page.getByTestId('assistant-reply-1').getByText('Ассистент', { exact: true }),
  ).toBeVisible();
  await expect(sourceGrid).toBeVisible();

  const sourceCards = sourceGrid.getByRole('article');
  const answerLinks = page.getByTestId('assistant-reply-1').locator('a[href^="#src-"]');

  await expect(sourceCards.first()).toBeVisible();
  await expect(answerLinks.first()).toBeVisible();
  expect(await sourceCards.count()).toBeGreaterThan(0);
  expect(await answerLinks.count()).toBeGreaterThan(0);

  const firstSourceId = (await sourceCards.first().getByText(/^S\d+$/).first().textContent())?.trim();

  expect(firstSourceId).toMatch(/^S\d+$/);
  await expect(
    sourceCards.first().getByRole('button', { name: `Скачать источник ${firstSourceId ?? 'S1'}` }),
  ).toBeVisible();
  await expect(page.getByLabel('Вопрос ассистенту')).toHaveAttribute(
    'placeholder',
    'Задайте уточняющий вопрос...',
  );

  await page.getByRole('button', { name: 'Новый диалог', exact: true }).click();

  await expect(
    page.getByRole('heading', {
      level: 1,
      name: `Чем могу помочь, ${account.user.username}?`,
    }),
  ).toBeVisible();
  await expect(page.getByTestId('assistant-messages')).toHaveCount(0);
  await expect(page.getByLabel('Вопрос ассистенту')).toHaveValue('');
  await expect(page.getByLabel('Вопрос ассистенту')).toHaveAttribute(
    'placeholder',
    'Спросите что-нибудь по содержимому модулей...',
  );
  await expect(page.getByTestId('assistant-launch-trigger')).toHaveAccessibleName(
    launchWithMaterial.title,
  );

  await selectLaunch(page, emptyLaunch.title);

  const noSourcesQuestion = 'Какие билеты были на экзамене по алгоритмам?';

  await page.getByLabel('Вопрос ассистенту').fill(noSourcesQuestion);
  await page.getByRole('button', { name: 'Отправить', exact: true }).click();

  await expect(
    page.getByText(
      `В проиндексированных материалах выбранной области («${moduleTitle} • ${emptyLaunch.title}») не нашлось фрагментов по этому запросу. Попробуйте расширить область поиска до «Все запуски модуля» или выбрать другой модуль.`,
      { exact: true },
    ),
  ).toBeVisible();
  await expect(page.getByTestId('assistant-source-grid')).toHaveCount(0);
  await expect(page.getByLabel('Вопрос ассистенту')).toHaveAttribute(
    'placeholder',
    'Задайте другой вопрос...',
  );
  await expect(page.getByRole('button', { name: 'Новый диалог', exact: true })).toBeVisible();
});
