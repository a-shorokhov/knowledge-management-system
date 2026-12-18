import { expect, test, type Locator, type Page } from '@playwright/test';

import { createLaunch, createModule, createNote } from '../seed/api';
import {
  apiCall,
  createIsolatedAccount,
  fetchPresignedObject,
  getMaterialOrNull,
  getNoteOrNull,
  getSectionOrNull,
  getStoredFileDownload,
  getStoredFileOrNull,
  listMaterials,
  listNotes,
  listSections,
  listStoredFiles,
  type IsolatedAccount,
} from '../seed/assertions';
import type { SeedMaterial, SeedNote, SeedSection, SeedStoredFile } from '../seed/types';
import {
  authenticatePage,
  clickWorkspaceTab,
  createNoteViaUi,
  openItemMenu,
  selectOptionByLabelOrValue,
} from './support';

interface Mutation {
  method: string;
  path: string;
}

async function waitForSectionByTitle(
  account: IsolatedAccount,
  launchId: number,
  title: string,
): Promise<SeedSection> {
  const deadline = Date.now() + 15_000;

  while (Date.now() < deadline) {
    const match = Object.values(await listSections(account, launchId)).find(
      (section) => section.title === title,
    );

    if (match) {
      return match;
    }

    await new Promise((resolve) => setTimeout(resolve, 100));
  }

  throw new Error(`Раздел «${title}» не появился в API`);
}

async function waitForNoteByTitle(
  account: IsolatedAccount,
  launchId: number,
  title: string,
): Promise<SeedNote> {
  const deadline = Date.now() + 15_000;

  while (Date.now() < deadline) {
    const match = Object.values(await listNotes(account, launchId)).find(
      (note) => note.title === title,
    );

    if (match) {
      return match;
    }

    await new Promise((resolve) => setTimeout(resolve, 100));
  }

  throw new Error(`Заметка «${title}» не появилась в API`);
}

function persistedStoredFile(path: string): boolean {
  return path.startsWith('/stored-files/');
}

interface CapturedStoredFileUpload {
  contentType: string;
  payload: string;
}

/**
 * Chromium does not expose browser-built multipart FormData bodies through
 * Playwright's request.postDataBuffer(). Capture the actual Request payload at
 * the fetch boundary before it is sent, without intercepting or changing it.
 */
async function installStoredFileUploadCapture(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const scope = globalThis as unknown as {
      fetch: typeof fetch;
      __kmsStoredFileUploads?: Array<{ contentType: string; payload: string }>;
    };
    const originalFetch = scope.fetch.bind(globalThis);
    const records: Array<{ contentType: string; payload: string }> = [];

    scope.__kmsStoredFileUploads = records;
    scope.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const requestUrl = input instanceof Request ? input.url : String(input);
      let path = '';

      try {
        path = new URL(requestUrl, globalThis.location.href).pathname;
      } catch {
        return originalFetch(input, init);
      }

      const method = (input instanceof Request ? input.method : init?.method ?? 'GET').toUpperCase();

      if (method === 'POST' && path === '/stored-files') {
        let request: Request | null = input instanceof Request ? input : null;

        if (request === null) {
          try {
            request = new Request(input, init);
          } catch {
            request = null;
          }
        }

        if (request !== null) {
          const clone = request.clone();
          const contentType = request.headers.get('content-type') ?? '';
          const [response, payload] = await Promise.all([originalFetch(request), clone.text()]);

          records.push({ contentType, payload });

          return response;
        }
      }

      return originalFetch(input, init);
    };
  });
}

async function capturedStoredFileUploads(page: Page): Promise<CapturedStoredFileUpload[]> {
  return page.evaluate(
    () =>
      (globalThis as unknown as { __kmsStoredFileUploads?: CapturedStoredFileUpload[] })
        .__kmsStoredFileUploads ?? [],
  );
}

async function setDialogFile(
  page: Page,
  dialog: Locator,
  file: { name: string; mimeType: string; buffer: Buffer },
): Promise<void> {
  const input = dialog.locator('input[type="file"]');

  if ((await input.count()) > 0) {
    await input.setInputFiles(file);

    return;
  }

  const chooserPromise = page.waitForEvent('filechooser');

  await dialog
    .getByRole('button', { name: /Выбрать файл|Загрузить файл|Заменить файл|Файл/i })
    .first()
    .click();
  const chooser = await chooserPromise;

  await chooser.setFiles(file);
}

test('uploads_replaces_downloads_and_keeps_notes_when_content_is_removed', async ({ page }) => {
  test.setTimeout(240_000);

  const account = await createIsolatedAccount();
  const module = await createModule(account.config, account.token, {
    title: 'E2E модуль G02: материалы и заметки',
    description: 'Модуль для проверки двухшаговой загрузки, замены и заметок.',
  });
  const launch = await createLaunch(account.config, account.token, module.id, {
    title: 'E2E запуск G02: материалы и заметки',
    semester: 'autumn-2026',
    year: 2026,
    status: 'active',
    description: 'Запуск для рабочего пространства материалов и заметок.',
  });
  const mutations: Mutation[] = [];
  const libraryWrites: string[] = [];

  page.on('request', (request) => {
    const url = new URL(request.url());
    const method = request.method();
    const path = url.pathname;

    if (['POST', 'PATCH', 'PUT', 'DELETE'].includes(method)) {
      mutations.push({ method, path });
    }

    if (
      (method === 'DELETE' && persistedStoredFile(path)) ||
      (method === 'POST' && /^\/stored-files\/\d+\/deletions$/.test(path))
    ) {
      libraryWrites.push(`${method} ${path}`);
    }
  });

  await installStoredFileUploadCapture(page);
  await authenticatePage(page, account);

  await page.goto(`/modules/${String(module.id)}/launches/${String(launch.id)}`);
  await clickWorkspaceTab(page, /Разделы и материалы/);
  await expect(page).toHaveURL(
    new RegExp(`/modules/${String(module.id)}/launches/${String(launch.id)}/materials$`),
  );

  const initialSectionTitle = 'E2E раздел G02: неделя 1';
  const renamedSectionTitle = 'E2E раздел G02: переименован';

  await page.getByRole('button', { name: 'Добавить раздел' }).click();
  const sectionDialog = page.getByRole('dialog');

  await expect(sectionDialog).toBeVisible();
  await sectionDialog.getByLabel(/^Название раздела$/).fill(initialSectionTitle);
  await sectionDialog.getByRole('button', { name: /^(Создать|Сохранить)$/ }).click();
  await expect(sectionDialog).toBeHidden();

  const createdSection = await waitForSectionByTitle(account, launch.id, initialSectionTitle);

  const renameMenu = await openItemMenu(page, initialSectionTitle, /Меню раздела/i);

  await renameMenu.menu.getByRole('menuitem', { name: /Переименовать раздел/i }).click();
  const renameDialog = page.getByRole('dialog');

  await expect(renameDialog).toBeVisible();
  await expect(renameDialog.getByLabel(/^Название раздела$/)).toHaveValue(initialSectionTitle);
  await renameDialog.getByLabel(/^Название раздела$/).fill(renamedSectionTitle);
  await renameDialog.getByRole('button', { name: /^(Сохранить|Переименовать)$/ }).click();
  await expect(renameDialog).toBeHidden();
  await expect
    .poll(async () => (await getSectionOrNull(account, createdSection.id))?.title, { timeout: 15_000 })
    .toBe(renamedSectionTitle);
  await expect(page.getByText(renamedSectionTitle)).toBeVisible();

  const materialTitle = 'E2E материал G02: загруженный из UI';
  const originalFilename = 'g02-original.txt';
  const originalContent = 'G02 исходное содержимое файла материала.';
  const replacementFilename = 'g02-replacement-longer-name.txt';
  const replacementContent =
    'G02 заменённое содержимое файла материала — заметно длиннее исходного текста.';

  await page.getByRole('button', { name: 'Загрузить материал' }).click();
  const uploadDialog = page.getByRole('dialog');

  await expect(uploadDialog).toBeVisible();
  await setDialogFile(page, uploadDialog, {
    name: originalFilename,
    mimeType: 'text/plain',
    buffer: Buffer.from(originalContent),
  });
  await uploadDialog.getByLabel(/^Название материала$/).fill(materialTitle);
  await selectOptionByLabelOrValue(
    uploadDialog.getByLabel(/^Раздел$/),
    renamedSectionTitle,
    String(createdSection.id),
  );
  await uploadDialog.getByLabel(/^Вид/).selectOption('reading');

  const storedFileResponsePromise = page.waitForResponse((response) => {
    const url = new URL(response.url());

    return response.request().method() === 'POST' && url.pathname === '/stored-files';
  });
  const attachResponsePromise = page.waitForResponse((response) => {
    const url = new URL(response.url());

    return (
      response.request().method() === 'POST' &&
      url.pathname === `/launches/${String(launch.id)}/materials`
    );
  });

  await uploadDialog.getByRole('button', { name: /^(Загрузить|Сохранить)$/ }).click();
  const storedFileResponse = await storedFileResponsePromise;

  expect(storedFileResponse.status()).toBe(201);
  const originalStoredFile = (await storedFileResponse.json()) as SeedStoredFile;
  const uploadRequest = storedFileResponse.request();
  const uploadContentType = uploadRequest.headers()['content-type'] ?? '';
  const uploadCaptures = await capturedStoredFileUploads(page);
  const originalUpload = uploadCaptures[0];

  expect(originalUpload).toBeDefined();
  if (originalUpload === undefined) {
    throw new Error('Загрузка файла не перехвачена на границе fetch');
  }

  expect(uploadContentType).toMatch(/^multipart\/form-data; boundary=/i);
  expect(originalUpload.contentType).toMatch(/^multipart\/form-data; boundary=/i);
  expect(originalUpload.payload).toContain('name="file"');
  expect(originalUpload.payload).toContain(`filename="${originalFilename}"`);
  expect(originalUpload.payload).toMatch(/content-type:\s*text\/plain/i);
  expect(originalUpload.payload.match(/\bname="/g) ?? []).toHaveLength(1);
  expect(originalUpload.payload).not.toContain('name="title"');
  expect(originalUpload.payload).not.toContain('name="kind"');

  const attachResponse = await attachResponsePromise;

  expect(attachResponse.status()).toBe(201);
  const createdMaterial = (await attachResponse.json()) as SeedMaterial;
  const attachBody = attachResponse.request().postDataJSON() as Record<string, unknown>;

  expect(attachBody).toMatchObject({
    stored_file_id: originalStoredFile.id,
    title: materialTitle,
    kind: 'reading',
    section_id: createdSection.id,
  });
  expect(attachBody).not.toHaveProperty('file');
  expect(attachBody).not.toHaveProperty('filename');
  expect(createdMaterial.stored_file_id).toBe(originalStoredFile.id);
  expect(createdMaterial.file).toEqual({
    id: originalStoredFile.id,
    original_filename: originalFilename,
    mime_type: 'text/plain',
    size_bytes: Buffer.byteLength(originalContent),
  });
  await expect(uploadDialog).toBeHidden();

  const uploadIndex = mutations.findIndex(
    (mutation) => mutation.method === 'POST' && mutation.path === '/stored-files',
  );
  const attachIndex = mutations.findIndex(
    (mutation) =>
      mutation.method === 'POST' && mutation.path === `/launches/${String(launch.id)}/materials`,
  );

  expect(uploadIndex).toBeGreaterThanOrEqual(0);
  expect(attachIndex).toBeGreaterThan(uploadIndex);
  expect(
    Object.values(await listMaterials(account, launch.id)).some(
      (material) => material.title === materialTitle,
    ),
  ).toBe(true);
  await expect(page.getByText(materialTitle)).toBeVisible();

  const firstMaterialDownload = await apiCall<{ url: string; expires_in: number }>(
    account,
    `/materials/${String(createdMaterial.id)}/download`,
  );

  expect(firstMaterialDownload.data.expires_in).toBe(3600);
  const firstObject = await fetchPresignedObject(firstMaterialDownload.data.url);

  expect(firstObject.status).toBe(200);
  expect(firstObject.bytes.equals(Buffer.from(originalContent))).toBe(true);
  expect((await getStoredFileOrNull(account, originalStoredFile.id))?.usage_count).toBe(1);

  const materialMenu = await openItemMenu(page, materialTitle, /Меню материала/i);

  await materialMenu.menu.getByRole('menuitem', { name: /^Редактировать$/ }).click();
  const editDialog = page.getByRole('dialog');

  await expect(editDialog).toBeVisible();
  await expect(editDialog).toContainText(originalFilename);
  await editDialog.getByLabel(/^Вид/).selectOption('assignment');
  await setDialogFile(page, editDialog, {
    name: replacementFilename,
    mimeType: 'text/plain',
    buffer: Buffer.from(replacementContent),
  });

  const replacementUploadPromise = page.waitForResponse((response) => {
    const url = new URL(response.url());

    return response.request().method() === 'POST' && url.pathname === '/stored-files';
  });
  const materialPatchPromise = page.waitForResponse((response) => {
    const url = new URL(response.url());

    return (
      response.request().method() === 'PATCH' &&
      url.pathname === `/materials/${String(createdMaterial.id)}`
    );
  });

  await editDialog.getByRole('button', { name: /^Сохранить$/ }).click();
  const replacementUploadResponse = await replacementUploadPromise;

  expect(replacementUploadResponse.status()).toBe(201);
  const replacementStoredFile = (await replacementUploadResponse.json()) as SeedStoredFile;
  const materialPatchResponse = await materialPatchPromise;

  expect(materialPatchResponse.status()).toBe(200);
  const updatedMaterial = (await materialPatchResponse.json()) as SeedMaterial;
  const patchBody = materialPatchResponse.request().postDataJSON() as Record<string, unknown>;

  expect(patchBody).toMatchObject({
    stored_file_id: replacementStoredFile.id,
    kind: 'assignment',
  });
  expect(patchBody).not.toHaveProperty('file');
  expect(patchBody).not.toHaveProperty('filename');
  expect(updatedMaterial.id).toBe(createdMaterial.id);
  expect(updatedMaterial.stored_file_id).toBe(replacementStoredFile.id);
  expect(updatedMaterial.stored_file_id).not.toBe(originalStoredFile.id);
  expect(updatedMaterial.kind).toBe('assignment');
  expect(updatedMaterial.file).toEqual({
    id: replacementStoredFile.id,
    original_filename: replacementFilename,
    mime_type: 'text/plain',
    size_bytes: Buffer.byteLength(replacementContent),
  });
  await expect(editDialog).toBeHidden();

  const replacementUploadIndex = mutations.findIndex(
    (mutation, index) =>
      index > attachIndex && mutation.method === 'POST' && mutation.path === '/stored-files',
  );
  const patchIndex = mutations.findIndex(
    (mutation, index) =>
      index > replacementUploadIndex &&
      mutation.method === 'PATCH' &&
      mutation.path === `/materials/${String(createdMaterial.id)}`,
  );

  expect(replacementUploadIndex).toBeGreaterThan(attachIndex);
  expect(patchIndex).toBeGreaterThan(replacementUploadIndex);
  expect(mutations.some((mutation) => mutation.method === 'PUT')).toBe(false);

  const replacementDownload = await apiCall<{ url: string; expires_in: number }>(
    account,
    `/materials/${String(updatedMaterial.id)}/download`,
  );
  const replacementObject = await fetchPresignedObject(replacementDownload.data.url);

  expect(replacementObject.status).toBe(200);
  expect(replacementObject.bytes.equals(Buffer.from(replacementContent))).toBe(true);

  const oldFileAfterReplace = await getStoredFileOrNull(account, originalStoredFile.id);

  expect(oldFileAfterReplace).toMatchObject({
    id: originalStoredFile.id,
    original_filename: originalFilename,
    usage_count: 0,
    deletion_pending: false,
  });
  const oldFileDownload = await getStoredFileDownload(account, originalStoredFile.id);
  const oldObjectAfterReplace = await fetchPresignedObject(oldFileDownload.url);

  expect(oldObjectAfterReplace.status).toBe(200);
  expect(oldObjectAfterReplace.bytes.equals(Buffer.from(originalContent))).toBe(true);
  await expect(page.getByText(materialTitle)).toBeVisible();
  await expect(page.getByText(replacementFilename)).toBeVisible();

  const sectionLinkedNote = await createNote(account.config, account.token, launch.id, {
    title: 'E2E заметка G02: раздел и материал',
    content: 'Заметка, созданная с явными ссылками на раздел и материал.',
    problem_or_practice: 'Практика, требующая наблюдения.',
    proposed_solution: 'Предлагаемое изменение материала.',
    priority: 'high',
    status: 'in_progress',
    material_id: updatedMaterial.id,
    section_id: createdSection.id,
  });

  expect(Object.prototype.hasOwnProperty.call(sectionLinkedNote, 'cause')).toBe(false);

  await clickWorkspaceTab(page, /^Заметки$/);
  await expect(page).toHaveURL(
    new RegExp(`/modules/${String(module.id)}/launches/${String(launch.id)}/notes$`),
  );

  const linkedTitle = 'E2E заметка G02: связанная с материалом';
  const linkedContent = 'Первичный текст связанной заметки G02.';
  const linkedEditedContent = 'Обновлённый текст связанной заметки G02 без причины.';

  await createNoteViaUi(page, {
    title: linkedTitle,
    content: linkedContent,
    problem: 'Проблема связанной заметки G02.',
    solution: 'Решение связанной заметки G02.',
    priority: 'high',
    status: 'in_progress',
    material: { id: updatedMaterial.id, title: updatedMaterial.title },
  });
  const linkedNote = await waitForNoteByTitle(account, launch.id, linkedTitle);

  expect(linkedNote.material_id).toBe(updatedMaterial.id);
  expect(linkedNote.content).toBe(linkedContent);
  expect(Object.prototype.hasOwnProperty.call(linkedNote, 'cause')).toBe(false);

  const unlinkedTitle = 'E2E заметка G02: без материала';

  await createNoteViaUi(page, {
    title: unlinkedTitle,
    content: 'Текст заметки G02 без привязки к материалу.',
    problem: 'Проблема заметки без материала.',
    solution: 'Решение заметки без материала.',
    priority: 'medium',
    status: 'open',
  });
  const unlinkedNote = await waitForNoteByTitle(account, launch.id, unlinkedTitle);

  expect(unlinkedNote.material_id).toBeNull();
  expect(unlinkedNote.section_id).toBeNull();

  const deletableTitle = 'E2E заметка G02: удаляемая';

  await createNoteViaUi(page, {
    title: deletableTitle,
    content: 'Текст удаляемой заметки G02.',
    problem: 'Проблема удаляемой заметки.',
    solution: 'Решение удаляемой заметки.',
    priority: 'medium',
    status: 'open',
  });
  const deletableNote = await waitForNoteByTitle(account, launch.id, deletableTitle);

  await page.getByText(linkedTitle, { exact: true }).first().click();
  await page.getByRole('button', { name: /^Редактировать$/ }).first().click();
  const noteEditDialog = page.getByRole('dialog');

  await expect(noteEditDialog).toBeVisible();
  await expect(noteEditDialog.getByLabel(/причин/i)).toHaveCount(0);
  await noteEditDialog
    .getByLabel(/^(Что произошло|Содержание|Текст заметки)$/)
    .fill(linkedEditedContent);
  await noteEditDialog.getByLabel(/^Приоритет$/).selectOption('low');
  await noteEditDialog.getByLabel(/^Статус$/).selectOption('done');

  const notePatchPromise = page.waitForResponse((response) => {
    const url = new URL(response.url());

    return (
      response.request().method() === 'PATCH' &&
      url.pathname === `/notes/${String(linkedNote.id)}`
    );
  });

  await noteEditDialog.getByRole('button', { name: /^Сохранить$/ }).click();
  const notePatchResponse = await notePatchPromise;

  expect(notePatchResponse.status()).toBe(200);
  const notePatchBody = notePatchResponse.request().postDataJSON() as Record<string, unknown>;

  expect(notePatchBody).toMatchObject({
    content: linkedEditedContent,
    priority: 'low',
    status: 'done',
  });
  expect(notePatchBody).not.toHaveProperty('cause');
  expect(JSON.stringify(notePatchBody)).not.toContain('cause');

  const editedLinkedNote = (await notePatchResponse.json()) as SeedNote;

  expect(editedLinkedNote).toMatchObject({
    id: linkedNote.id,
    content: linkedEditedContent,
    priority: 'low',
    status: 'done',
    material_id: updatedMaterial.id,
  });
  expect(Object.prototype.hasOwnProperty.call(editedLinkedNote, 'cause')).toBe(false);
  await expect(noteEditDialog).toBeHidden();

  await page.getByText(deletableTitle, { exact: true }).first().click();
  await page.getByRole('button', { name: /Удалить заметку/i }).click();
  const noteDeleteDialog = page.getByRole('dialog');

  await expect(noteDeleteDialog).toBeVisible();
  await expect(noteDeleteDialog).toContainText(deletableTitle);
  await noteDeleteDialog.getByRole('button', { name: /^(Удалить заметку|Удалить)$/ }).click();
  await expect
    .poll(async () => (await getNoteOrNull(account, deletableNote.id)) === null, { timeout: 15_000 })
    .toBe(true);
  expect(await getNoteOrNull(account, linkedNote.id)).not.toBeNull();
  expect(await getNoteOrNull(account, unlinkedNote.id)).not.toBeNull();

  const filterButton = page.getByRole('button', { name: /^Фильтры$/ });

  await filterButton.click();
  await page.getByRole('button', { name: 'Решена' }).click();
  await page.getByRole('button', { name: 'Высокий' }).click();
  const applyFilters = page.getByRole('button', { name: /^Применить$/ });

  if ((await applyFilters.count()) > 0 && (await applyFilters.first().isVisible())) {
    await applyFilters.first().click();
  }

  await expect(page.getByText(/По фильтрам ничего не найдено|Ничего не найдено/i)).toBeVisible();
  expect(Object.values(await listNotes(account, launch.id))).toHaveLength(3);

  const resetEmpty = page.getByRole('button', { name: /Сбросить фильтры/i });

  if ((await resetEmpty.count()) > 0 && (await resetEmpty.first().isVisible())) {
    await resetEmpty.first().click();
  } else {
    const resetInside = page.getByRole('button', { name: /^Сбросить$/ });

    if ((await resetInside.count()) > 0 && (await resetInside.first().isVisible())) {
      await resetInside.first().click();
    } else {
      await filterButton.click();
      await page.getByRole('button', { name: /^Сбросить$/ }).click();
    }
  }

  await expect(page.getByText(linkedTitle, { exact: true })).toBeVisible();
  await expect(page.getByText(unlinkedTitle, { exact: true })).toBeVisible();
  await expect(page.getByText(sectionLinkedNote.title, { exact: true })).toBeVisible();

  await clickWorkspaceTab(page, /Разделы и материалы/);
  await expect(page).toHaveURL(
    new RegExp(`/modules/${String(module.id)}/launches/${String(launch.id)}/materials$`),
  );

  const deleteMaterialMenu = await openItemMenu(page, materialTitle, /Меню материала/i);

  await deleteMaterialMenu.menu.getByRole('menuitem', { name: /Удалить материал/i }).click();
  const materialDeleteDialog = page.getByRole('dialog');

  await expect(materialDeleteDialog).toBeVisible();
  await expect(materialDeleteDialog).toContainText(materialTitle);
  await materialDeleteDialog.getByRole('button', { name: /^(Удалить материал|Удалить)$/ }).click();
  await expect
    .poll(async () => (await getMaterialOrNull(account, updatedMaterial.id)) === null, {
      timeout: 15_000,
    })
    .toBe(true);
  await expect(page.getByText(materialTitle, { exact: true })).toHaveCount(0);

  const linkedAfterMaterialDelete = await getNoteOrNull(account, linkedNote.id);
  const sectionLinkedAfterMaterialDelete = await getNoteOrNull(account, sectionLinkedNote.id);
  const unlinkedAfterMaterialDelete = await getNoteOrNull(account, unlinkedNote.id);

  expect(linkedAfterMaterialDelete).not.toBeNull();
  expect(linkedAfterMaterialDelete?.material_id).toBeNull();
  expect(sectionLinkedAfterMaterialDelete).not.toBeNull();
  expect(sectionLinkedAfterMaterialDelete?.material_id).toBeNull();
  expect(sectionLinkedAfterMaterialDelete?.section_id).toBe(createdSection.id);
  expect(unlinkedAfterMaterialDelete).toMatchObject({
    id: unlinkedNote.id,
    material_id: null,
    section_id: null,
  });
  expect(await getSectionOrNull(account, createdSection.id)).not.toBeNull();

  const filesAfterMaterialDelete = await listStoredFiles(account);

  expect(filesAfterMaterialDelete[String(originalStoredFile.id)]).toMatchObject({
    id: originalStoredFile.id,
    usage_count: 0,
    deletion_pending: false,
  });
  expect(filesAfterMaterialDelete[String(replacementStoredFile.id)]).toMatchObject({
    id: replacementStoredFile.id,
    usage_count: 0,
    deletion_pending: false,
  });
  const oldFileDownloadAfterDelete = await getStoredFileDownload(account, originalStoredFile.id);
  const oldObjectAfterDelete = await fetchPresignedObject(oldFileDownloadAfterDelete.url);
  const replacementDownloadAfterDelete = await getStoredFileDownload(
    account,
    replacementStoredFile.id,
  );
  const replacementObjectAfterDelete = await fetchPresignedObject(
    replacementDownloadAfterDelete.url,
  );

  expect(oldObjectAfterDelete.status).toBe(200);
  expect(oldObjectAfterDelete.bytes.equals(Buffer.from(originalContent))).toBe(true);
  expect(replacementObjectAfterDelete.status).toBe(200);
  expect(replacementObjectAfterDelete.bytes.equals(Buffer.from(replacementContent))).toBe(true);
  expect(libraryWrites).toEqual([]);

  await clickWorkspaceTab(page, /^Заметки$/);
  await expect(page).toHaveURL(
    new RegExp(`/modules/${String(module.id)}/launches/${String(launch.id)}/notes$`),
  );
  await page.reload();
  await expect(page.getByText(linkedTitle, { exact: true })).toBeVisible();
  await page.getByText(linkedTitle, { exact: true }).first().click();
  await expect(page.getByText(linkedEditedContent)).toBeVisible();
  await expect(page.getByText(updatedMaterial.title, { exact: true })).toHaveCount(0);
  await expect(page.getByText(replacementFilename, { exact: true })).toHaveCount(0);

  await clickWorkspaceTab(page, /Разделы и материалы/);
  await expect(page.getByText(renamedSectionTitle)).toBeVisible();
  const deleteSectionMenu = await openItemMenu(page, renamedSectionTitle, /Меню раздела/i);

  await deleteSectionMenu.menu.getByRole('menuitem', { name: /Удалить раздел/i }).click();
  const sectionDeleteDialog = page.getByRole('dialog');

  await expect(sectionDeleteDialog).toBeVisible();
  await expect(sectionDeleteDialog).toContainText(renamedSectionTitle);
  await sectionDeleteDialog.getByRole('button', { name: /^(Удалить раздел|Удалить)$/ }).click();
  await expect
    .poll(async () => (await getSectionOrNull(account, createdSection.id)) === null, {
      timeout: 15_000,
    })
    .toBe(true);

  const sectionLinkedAfterSectionDelete = await getNoteOrNull(account, sectionLinkedNote.id);
  const linkedAfterSectionDelete = await getNoteOrNull(account, linkedNote.id);
  const unlinkedAfterSectionDelete = await getNoteOrNull(account, unlinkedNote.id);

  expect(sectionLinkedAfterSectionDelete).toMatchObject({
    id: sectionLinkedNote.id,
    title: sectionLinkedNote.title,
    content: sectionLinkedNote.content,
    problem_or_practice: sectionLinkedNote.problem_or_practice,
    proposed_solution: sectionLinkedNote.proposed_solution,
    priority: sectionLinkedNote.priority,
    status: sectionLinkedNote.status,
    material_id: null,
    section_id: null,
  });
  expect(linkedAfterSectionDelete).toMatchObject({
    id: linkedNote.id,
    content: linkedEditedContent,
    material_id: null,
    section_id: null,
  });
  expect(unlinkedAfterSectionDelete).toMatchObject({
    id: unlinkedNote.id,
    material_id: null,
    section_id: null,
  });

  const filesAfterSectionDelete = await listStoredFiles(account);

  expect(filesAfterSectionDelete[String(originalStoredFile.id)]).toMatchObject({
    id: originalStoredFile.id,
    usage_count: 0,
    deletion_pending: false,
  });
  expect(filesAfterSectionDelete[String(replacementStoredFile.id)]).toMatchObject({
    id: replacementStoredFile.id,
    usage_count: 0,
    deletion_pending: false,
  });
  expect(libraryWrites).toEqual([]);

  await clickWorkspaceTab(page, /^Заметки$/);
  await page.reload();
  await expect(page.getByText(sectionLinkedNote.title, { exact: true })).toBeVisible();
  await expect(page.getByText(linkedTitle, { exact: true })).toBeVisible();
  await expect(page.getByText(unlinkedTitle, { exact: true })).toBeVisible();
  await page.getByText(sectionLinkedNote.title, { exact: true }).first().click();
  await expect(page.getByText(sectionLinkedNote.content)).toBeVisible();
  await expect(page.getByText(renamedSectionTitle, { exact: true })).toHaveCount(0);
  await expect(page.getByText(updatedMaterial.title, { exact: true })).toHaveCount(0);
});
