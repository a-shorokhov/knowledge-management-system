import { expect, test, type Page } from '@playwright/test';

import {
  createLaunch,
  createMaterial,
  createModule,
  createNote,
  createSection,
  createStoredFile,
} from '../seed/api';
import {
  createIsolatedAccount,
  fetchPresignedObject,
  getMaterialOrNull,
  getNoteOrNull,
  getStoredFileDownload,
  getStoredFileOrNull,
  listMaterials,
  listStoredFiles,
} from '../seed/assertions';
import { authenticatePage } from './support';

interface RecordedMutation {
  method: string;
  path: string;
}

async function installWindowOpenCapture(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const scope = globalThis as unknown as {
      open: (url?: unknown, target?: unknown, features?: unknown) => unknown;
      __kmsOpenedUrls?: string[];
    };

    scope.__kmsOpenedUrls = [];
    scope.open = (url?: unknown) => {
      if (typeof url === 'string') {
        scope.__kmsOpenedUrls?.push(url);
      }

      return null;
    };
  });
}

async function openedUrls(page: Page): Promise<string[]> {
  return page.evaluate(
    () =>
      (globalThis as unknown as { __kmsOpenedUrls?: string[] }).__kmsOpenedUrls ?? [],
  );
}

function recordMutations(page: Page): RecordedMutation[] {
  const mutations: RecordedMutation[] = [];

  page.on('request', (request) => {
    mutations.push({ method: request.method(), path: new URL(request.url()).pathname });
  });

  return mutations;
}

function fileRow(page: Page, fileId: number) {
  return page.getByTestId(`library-row-${String(fileId)}`);
}

test.describe('библиотека', () => {
  test.describe.configure({ timeout: 120_000 });

  test('список, фильтры, поиск и скачивание показывают реальные метаданные файлов', async ({
    page,
  }) => {
    const account = await createIsolatedAccount();
    const module = await createModule(account.config, account.token, {
      title: 'E2E модуль: библиотека',
      description: 'Модуль для проверки списка библиотеки.',
    });
    const firstLaunch = await createLaunch(account.config, account.token, module.id, {
      title: 'E2E запуск библиотеки 1',
      semester: 'autumn-2026',
      year: 2026,
      status: 'active',
      description: 'Первый запуск.',
    });
    const secondLaunch = await createLaunch(account.config, account.token, module.id, {
      title: 'E2E запуск библиотеки 2',
      semester: 'spring-2027',
      year: 2027,
      status: 'draft',
      description: 'Второй запуск.',
    });
    const usedOnceContent = 'E2E файл библиотеки, используемый один раз.';
    const usedTwiceContent = 'E2E файл библиотеки, используемый в двух запусках.';
    const unusedContent = 'E2E неиспользуемый файл библиотеки.';
    const usedOnce = await createStoredFile(account.config, account.token, {
      filename: 'e2e-scan-prototypes.txt',
      content: usedOnceContent,
      mimeType: 'text/plain',
    });
    const usedTwice = await createStoredFile(account.config, account.token, {
      filename: 'e2e-lab-task.txt',
      content: usedTwiceContent,
      mimeType: 'text/plain',
    });
    const unused = await createStoredFile(account.config, account.token, {
      filename: 'e2e-draft-rubric.txt',
      content: unusedContent,
      mimeType: 'text/plain',
    });

    await createMaterial(account.config, account.token, firstLaunch.id, {
      storedFileId: usedOnce.id,
      title: 'E2E скан прототипов',
      kind: 'reading',
    });
    await createMaterial(account.config, account.token, firstLaunch.id, {
      storedFileId: usedTwice.id,
      title: 'E2E задание 1',
      kind: 'assignment',
    });
    await createMaterial(account.config, account.token, secondLaunch.id, {
      storedFileId: usedTwice.id,
      title: 'E2E задание 2',
      kind: 'assignment',
    });

    await installWindowOpenCapture(page);
    await authenticatePage(page, account);
    await page.goto('/library');
    await expect(page.getByRole('heading', { level: 1, name: 'Библиотека' })).toBeVisible();

    const usedOnceRow = fileRow(page, usedOnce.id);
    const usedTwiceRow = fileRow(page, usedTwice.id);
    const unusedRow = fileRow(page, unused.id);

    await expect(usedOnceRow).toContainText(usedOnce.original_filename);
    await expect(usedOnceRow).toContainText('TXT •');
    await expect(usedOnceRow).toContainText(`${String(Buffer.byteLength(usedOnceContent))} Б`);
    await expect(usedOnceRow).toContainText('1 запуск');
    await expect(usedOnceRow).toContainText(/\d{2}\.\d{2}\.\d{4}/);
    await expect(usedTwiceRow).toContainText('2 запуска');
    await expect(unusedRow).toContainText('Не используется');
    await expect(
      usedOnceRow.getByRole('button', {
        name: `Скачать ${usedOnce.original_filename}`,
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      usedOnceRow.getByRole('button', {
        name: `Удалить ${usedOnce.original_filename}`,
        exact: true,
      }),
    ).toBeVisible();

    const downloadResponsePromise = page.waitForResponse((response) => {
      const url = new URL(response.url());

      return (
        response.request().method() === 'GET' &&
        url.pathname === `/stored-files/${String(usedOnce.id)}/download`
      );
    });

    await usedOnceRow
      .getByRole('button', { name: `Скачать ${usedOnce.original_filename}`, exact: true })
      .click();
    const downloadResponse = await downloadResponsePromise;

    expect(downloadResponse.status()).toBe(200);
    const downloadPayload = (await downloadResponse.json()) as { url: string; expires_in: number };

    expect(downloadPayload.expires_in).toBe(3600);
    await expect.poll(async () => openedUrls(page)).toContain(downloadPayload.url);
    const apiDownload = await getStoredFileDownload(account, usedOnce.id);
    const object = await fetchPresignedObject(apiDownload.url);

    expect(object.status).toBe(200);
    expect(object.bytes.equals(Buffer.from(usedOnceContent))).toBe(true);

    await page.getByRole('button', { name: 'Используются', exact: true }).click();
    await expect(usedOnceRow).toBeVisible();
    await expect(usedTwiceRow).toBeVisible();
    await expect(unusedRow).toBeHidden();

    await page.getByRole('button', { name: 'Не используются', exact: true }).click();
    await expect(unusedRow).toBeVisible();
    await expect(usedOnceRow).toBeHidden();
    await expect(usedTwiceRow).toBeHidden();

    await page.getByRole('button', { name: 'Все', exact: true }).click();
    const search = page.getByRole('searchbox', { name: 'Поиск файлов' });

    await search.fill('lab-task');
    await expect(usedTwiceRow).toBeVisible();
    await expect(usedOnceRow).toBeHidden();
    await expect(unusedRow).toBeHidden();

    await search.fill('нет-такого-файла');
    await expect(page.getByRole('heading', { level: 2, name: 'Ничего не найдено' })).toBeVisible();
    await expect(
      page.getByText(/По запросу «нет-такого-файла» файлы не найдены/),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Сбросить поиск', exact: true }).click();
    await expect(search).toHaveValue('');
    await expect(usedOnceRow).toBeVisible();
    await expect(usedTwiceRow).toBeVisible();
    await expect(unusedRow).toBeVisible();

    await search.fill('draft');
    await expect(unusedRow).toBeVisible();
    await page.getByRole('button', { name: 'Очистить', exact: true }).click();
    await expect(search).toHaveValue('');
    await expect(usedOnceRow).toBeVisible();
  });

  test('строгое и каскадное удаление используют разные эндпоинты и сохраняют заметки', async ({
    page,
  }) => {
    const account = await createIsolatedAccount();
    const module = await createModule(account.config, account.token, {
      title: 'E2E модуль: удаление из библиотеки',
      description: 'Модуль для проверки строгого и каскадного удаления.',
    });
    const firstLaunch = await createLaunch(account.config, account.token, module.id, {
      title: 'E2E запуск удаления 1',
      semester: 'autumn-2026',
      year: 2026,
      status: 'active',
      description: 'Первый запуск.',
    });
    const secondLaunch = await createLaunch(account.config, account.token, module.id, {
      title: 'E2E запуск удаления 2',
      semester: 'spring-2027',
      year: 2027,
      status: 'draft',
      description: 'Второй запуск.',
    });
    const section = await createSection(account.config, account.token, firstLaunch.id, {
      title: 'E2E раздел удаления',
      position: 0,
    });
    const unused = await createStoredFile(account.config, account.token, {
      filename: 'e2e-unused-file.txt',
      content: 'E2E неиспользуемый файл для строгого удаления.',
    });
    const shared = await createStoredFile(account.config, account.token, {
      filename: 'e2e-shared-file.txt',
      content: 'E2E общий файл для каскадного удаления.',
    });
    const firstSharedMaterial = await createMaterial(account.config, account.token, firstLaunch.id, {
      storedFileId: shared.id,
      title: 'E2E общий материал 1',
      kind: 'plan',
      sectionId: section.id,
      position: 0,
    });
    const secondSharedMaterial = await createMaterial(account.config, account.token, firstLaunch.id, {
      storedFileId: shared.id,
      title: 'E2E общий материал 2',
      kind: 'reading',
      sectionId: section.id,
      position: 1,
    });
    const otherLaunchMaterial = await createMaterial(
      account.config,
      account.token,
      secondLaunch.id,
      {
        storedFileId: shared.id,
        title: 'E2E общий материал 3',
        kind: 'assignment',
        position: 0,
      },
    );
    const note = await createNote(account.config, account.token, firstLaunch.id, {
      title: 'E2E заметка о каскадно удаляемом материале',
      content: 'Заметка должна сохраниться после каскадного удаления файла.',
      priority: 'high',
      status: 'in_progress',
      material_id: firstSharedMaterial.id,
      section_id: section.id,
    });
    const unrelated = await createStoredFile(account.config, account.token, {
      filename: 'e2e-unrelated-file.txt',
      content: 'E2E посторонний файл должен остаться.',
    });
    const unrelatedMaterial = await createMaterial(account.config, account.token, firstLaunch.id, {
      storedFileId: unrelated.id,
      title: 'E2E посторонний материал',
      kind: 'other',
      sectionId: section.id,
      position: 2,
    });

    const mutations = recordMutations(page);

    await authenticatePage(page, account);
    await page.goto('/library');
    await expect(page.getByRole('heading', { level: 1, name: 'Библиотека' })).toBeVisible();

    const unusedRow = fileRow(page, unused.id);
    const sharedRow = fileRow(page, shared.id);

    await expect(unusedRow).toContainText(unused.original_filename);
    await expect(sharedRow).toContainText(shared.original_filename);
    await expect(sharedRow).toContainText('2 запуска');

    await unusedRow
      .getByRole('button', { name: `Удалить ${unused.original_filename}`, exact: true })
      .click();
    const strictDialog = page.getByRole('dialog', { name: 'Удалить файл?' });

    await expect(strictDialog).toBeVisible();
    await expect(strictDialog).toContainText(
      `Файл ${unused.original_filename} будет удалён из библиотеки.`,
    );
    await expect(strictDialog).not.toContainText('следующих запусков');
    await strictDialog.getByRole('button', { name: 'Отмена', exact: true }).click();
    await expect(strictDialog).toBeHidden();
    expect(await getStoredFileOrNull(account, unused.id)).not.toBeNull();
    expect(mutations.filter((mutation) => mutation.path.startsWith('/stored-files/'))).toEqual([]);

    await unusedRow
      .getByRole('button', { name: `Удалить ${unused.original_filename}`, exact: true })
      .click();
    const strictDialogAgain = page.getByRole('dialog', { name: 'Удалить файл?' });
    const strictResponsePromise = page.waitForResponse((response) => {
      const url = new URL(response.url());

      return (
        response.request().method() === 'DELETE' &&
        url.pathname === `/stored-files/${String(unused.id)}`
      );
    });

    await strictDialogAgain
      .getByRole('button', { name: 'Удалить файл', exact: true })
      .click();
    const strictResponse = await strictResponsePromise;

    expect(strictResponse.status()).toBe(200);
    await expect(strictDialogAgain).toBeHidden();
    await expect(unusedRow).toHaveCount(0);
    await expect
      .poll(async () => (await getStoredFileOrNull(account, unused.id)) === null, {
        timeout: 15_000,
      })
      .toBe(true);
    expect(
      mutations.some(
        (mutation) =>
          mutation.method === 'POST' &&
          mutation.path === `/stored-files/${String(unused.id)}/deletions`,
      ),
    ).toBe(false);

    await sharedRow
      .getByRole('button', { name: `Удалить ${shared.original_filename}`, exact: true })
      .click();
    const cascadeDialog = page.getByRole('dialog', { name: 'Удалить файл?' });

    await expect(cascadeDialog).toBeVisible();
    await expect(cascadeDialog).toContainText(
      `Файл ${shared.original_filename} будет удалён из библиотеки и из материалов следующих запусков:`,
    );
    await expect(
      cascadeDialog.getByText(`${module.title} • ${firstLaunch.title}`, { exact: true }),
    ).toHaveCount(1);
    await expect(
      cascadeDialog.getByText(`${module.title} • ${secondLaunch.title}`, { exact: true }),
    ).toHaveCount(1);

    const cascadeResponsePromise = page.waitForResponse((response) => {
      const url = new URL(response.url());

      return (
        response.request().method() === 'POST' &&
        url.pathname === `/stored-files/${String(shared.id)}/deletions`
      );
    });

    await cascadeDialog.getByRole('button', { name: 'Удалить файл', exact: true }).click();
    const cascadeResponse = await cascadeResponsePromise;

    expect(cascadeResponse.status()).toBe(200);
    expect(cascadeResponse.request().postDataJSON()).toEqual({
      include_referencing_materials: true,
    });
    await expect(cascadeDialog).toBeHidden();
    await expect(sharedRow).toHaveCount(0);
    await expect
      .poll(async () => (await getStoredFileOrNull(account, shared.id)) === null, {
        timeout: 15_000,
      })
      .toBe(true);
    expect(
      mutations.some(
        (mutation) =>
          mutation.method === 'DELETE' &&
          mutation.path === `/stored-files/${String(shared.id)}`,
      ),
    ).toBe(false);

    expect(await getMaterialOrNull(account, firstSharedMaterial.id)).toBeNull();
    expect(await getMaterialOrNull(account, secondSharedMaterial.id)).toBeNull();
    expect(await getMaterialOrNull(account, otherLaunchMaterial.id)).toBeNull();
    expect(await getMaterialOrNull(account, unrelatedMaterial.id)).not.toBeNull();
    expect(Object.values(await listMaterials(account, firstLaunch.id)).map((material) => material.id)).toEqual([
      unrelatedMaterial.id,
    ]);
    expect(await listMaterials(account, secondLaunch.id)).toEqual({});

    const preservedNote = await getNoteOrNull(account, note.id);

    expect(preservedNote).toMatchObject({
      id: note.id,
      title: note.title,
      content: note.content,
      material_id: null,
      section_id: section.id,
    });
    expect((await listStoredFiles(account))[String(unrelated.id)]).toMatchObject({
      id: unrelated.id,
      usage_count: 1,
    });
    await expect(fileRow(page, unrelated.id)).toBeVisible();
  });

  test('прикрепляет материал из библиотеки JSON-запросом без повторной загрузки файла', async ({
    page,
  }) => {
    const account = await createIsolatedAccount();
    const module = await createModule(account.config, account.token, {
      title: 'E2E модуль: прикрепление из библиотеки',
      description: 'Модуль для проверки вкладки «Из библиотеки».',
    });
    const launch = await createLaunch(account.config, account.token, module.id, {
      title: 'E2E запуск прикрепления',
      semester: 'autumn-2026',
      year: 2026,
      status: 'active',
      description: 'Запуск для прикрепления файла из библиотеки.',
    });
    const section = await createSection(account.config, account.token, launch.id, {
      title: 'E2E раздел прикрепления',
      position: 0,
    });
    const libraryFile = await createStoredFile(account.config, account.token, {
      filename: 'e2e-library-source.txt',
      content: 'E2E содержимое файла для прикрепления из библиотеки.',
      mimeType: 'text/plain',
    });
    const mutations = recordMutations(page);

    await authenticatePage(page, account);
    await page.goto(`/modules/${String(module.id)}/launches/${String(launch.id)}/materials`);
    await expect(page.getByRole('heading', { level: 1, name: launch.title })).toBeVisible();
    expect(
      mutations.some((mutation) => mutation.method === 'GET' && mutation.path === '/stored-files'),
    ).toBe(false);
    expect(await page.getByRole('dialog').count()).toBe(0);

    await page.getByTestId('upload-material').click();
    const dialog = page.getByRole('dialog', { name: 'Загрузить материал' });

    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('tab', { name: 'С компьютера', exact: true })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(dialog.getByRole('tab', { name: 'Из библиотеки', exact: true })).toHaveAttribute(
      'aria-selected',
      'false',
    );

    await dialog.getByRole('tab', { name: 'Из библиотеки', exact: true }).click();
    const fileOption = dialog.getByRole('button', { name: /e2e-library-source\.txt/ });

    await expect(fileOption).toBeVisible();
    expect(
      mutations.some((mutation) => mutation.method === 'GET' && mutation.path === '/stored-files'),
    ).toBe(true);
    await fileOption.click();
    await expect(fileOption).toHaveAttribute('aria-pressed', 'true');
    await expect(dialog.getByLabel('Название материала', { exact: true })).toHaveValue(
      'e2e-library-source',
    );
    await dialog.getByLabel('Название материала', { exact: true }).fill('E2E материал из библиотеки');
    await dialog
      .getByLabel('Раздел', { exact: true })
      .selectOption(String(section.id));
    await expect(dialog.getByRole('button', { name: 'Добавить', exact: true })).toBeVisible();

    const attachResponsePromise = page.waitForResponse((response) => {
      const url = new URL(response.url());

      return (
        response.request().method() === 'POST' &&
        url.pathname === `/launches/${String(launch.id)}/materials`
      );
    });

    await dialog.getByRole('button', { name: 'Добавить', exact: true }).click();
    const attachResponse = await attachResponsePromise;

    expect(attachResponse.status()).toBe(201);
    const attachBody = attachResponse.request().postDataJSON() as Record<string, unknown>;

    expect(attachBody).toEqual({
      stored_file_id: libraryFile.id,
      title: 'E2E материал из библиотеки',
      section_id: section.id,
    });
    await expect(dialog).toBeHidden();
    expect(mutations.some((mutation) => mutation.method === 'POST' && mutation.path === '/stored-files')).toBe(
      false,
    );
    expect(mutations.some((mutation) => mutation.method === 'PATCH')).toBe(false);
    expect(mutations.some((mutation) => mutation.method === 'PUT')).toBe(false);

    const materials = Object.values(await listMaterials(account, launch.id));

    expect(materials).toHaveLength(1);
    expect(materials[0]).toMatchObject({
      stored_file_id: libraryFile.id,
      title: 'E2E материал из библиотеки',
      section_id: section.id,
      file: {
        id: libraryFile.id,
        original_filename: libraryFile.original_filename,
        mime_type: 'text/plain',
      },
    });
    expect((await getStoredFileOrNull(account, libraryFile.id))?.usage_count).toBe(1);
    await expect(page.getByText('E2E материал из библиотеки', { exact: true })).toBeVisible();
    await expect(page.getByText(libraryFile.original_filename, { exact: true })).toBeVisible();
  });
});
