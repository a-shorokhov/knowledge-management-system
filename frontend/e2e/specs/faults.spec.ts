import { expect, test } from '@playwright/test';

import {
  createLaunch,
  createMaterial,
  createModule,
  createNote,
  createSection,
  createStoredFile,
  uploadMaterial,
} from '../seed/api';
import {
  apiCall,
  createIsolatedAccount,
  fetchPresignedObject,
  getLaunchOrNull,
  getMaterialOrNull,
  getModuleOrNull,
  getNoteOrNull,
  getSectionOrNull,
  getStoredFileDownload,
  getStoredFileOrNull,
  listMaterials,
  listStoredFileReferences,
  type IsolatedAccount,
} from '../seed/assertions';

interface ErrorEnvelopeLike {
  error?: {
    ErrorCode?: string;
    ErrorMessage?: string;
    ErrorField?: string | null;
    ErrorContext?: unknown;
  };
}

async function expectTyped404(
  account: IsolatedAccount,
  path: string,
  expectedCode = 'FILE_NOT_FOUND',
): Promise<void> {
  const response = await apiCall<ErrorEnvelopeLike>(account, path, { allowStatuses: [404] });

  expect(response.status).toBe(404);
  expect(response.data.error?.ErrorCode).toBe(expectedCode);
  expect(typeof response.data.error?.ErrorMessage).toBe('string');
}

/**
 * G03: real stored-file lifecycle against PostgreSQL and Garage. No PR2 library
 * UI is used; the strict/cascade endpoints and parent deletes are exercised via
 * the real REST API, with real object bytes checked through presigned URLs.
 */
test('strict_delete_and_explicit_cascade_use_real_storage', async () => {
  test.setTimeout(120_000);

  const account = await createIsolatedAccount();
  const module = await createModule(account.config, account.token, {
    title: 'E2E модуль: жизненный цикл файлов G03',
    description: 'Модуль для проверки строгого и каскадного удаления физических файлов.',
  });
  const launch = await createLaunch(account.config, account.token, module.id, {
    title: 'E2E запуск G03: основной',
    semester: 'autumn-2026',
    year: 2026,
    status: 'active',
    description: 'Запуск с общим файлом и заметкой.',
  });
  const secondLaunch = await createLaunch(account.config, account.token, module.id, {
    title: 'E2E запуск G03: второй',
    semester: 'spring-2026',
    year: 2026,
    status: 'draft',
    description: 'Второй запуск, ссылающийся на тот же физический файл.',
  });
  const noteSection = await createSection(account.config, account.token, launch.id, {
    title: 'E2E раздел G03: заметка и материалы',
    position: 0,
  });
  const unrelatedSection = await createSection(account.config, account.token, launch.id, {
    title: 'E2E раздел G03: несвязанные данные',
    position: 1,
  });

  const sharedContent = 'G03 общий физический файл: содержимое для двух запусков.';
  const sharedFile = await createStoredFile(account.config, account.token, {
    filename: 'g03-shared-file.txt',
    content: sharedContent,
    mimeType: 'text/plain',
  });

  expect(sharedFile).toMatchObject({
    original_filename: 'g03-shared-file.txt',
    mime_type: 'text/plain',
    size_bytes: Buffer.byteLength(sharedContent),
    usage_count: 0,
    deletion_pending: false,
    indexing_status: 'pending',
  });

  const firstMaterial = await createMaterial(account.config, account.token, launch.id, {
    storedFileId: sharedFile.id,
    title: 'E2E материал G03: первый в разделе',
    kind: 'plan',
    sectionId: noteSection.id,
    position: 0,
  });
  const secondMaterial = await createMaterial(account.config, account.token, launch.id, {
    storedFileId: sharedFile.id,
    title: 'E2E материал G03: второй в том же разделе',
    kind: 'reading',
    sectionId: noteSection.id,
    position: 1,
  });
  const otherLaunchMaterial = await createMaterial(
    account.config,
    account.token,
    secondLaunch.id,
    {
      storedFileId: sharedFile.id,
      title: 'E2E материал G03: во втором запуске',
      kind: 'assignment',
      position: 0,
    },
  );

  expect(firstMaterial.file).toEqual({
    id: sharedFile.id,
    original_filename: 'g03-shared-file.txt',
    mime_type: 'text/plain',
    size_bytes: Buffer.byteLength(sharedContent),
  });
  expect(secondMaterial.stored_file_id).toBe(sharedFile.id);
  expect(otherLaunchMaterial.stored_file_id).toBe(sharedFile.id);

  const unrelatedContent = 'G03 несвязанный физический файл должен уцелеть.';
  const unrelatedFile = await createStoredFile(account.config, account.token, {
    filename: 'g03-unrelated-file.txt',
    content: unrelatedContent,
    mimeType: 'text/plain',
  });
  const unrelatedMaterial = await createMaterial(account.config, account.token, launch.id, {
    storedFileId: unrelatedFile.id,
    title: 'E2E материал G03: несвязанный',
    kind: 'other',
    sectionId: unrelatedSection.id,
    position: 0,
  });

  const note = await createNote(account.config, account.token, launch.id, {
    title: 'E2E заметка G03: раздел и материал',
    content: 'Заметка о материале, который будет удалён каскадно.',
    problem_or_practice: 'Проблема при использовании материала.',
    proposed_solution: 'Предлагаемое решение для заметки.',
    priority: 'high',
    status: 'in_progress',
    material_id: firstMaterial.id,
    section_id: noteSection.id,
  });

  const sharedBefore = await getStoredFileOrNull(account, sharedFile.id);

  expect(sharedBefore).toMatchObject({
    id: sharedFile.id,
    usage_count: 2,
    deletion_pending: false,
  });

  const referencesBefore = await listStoredFileReferences(account, sharedFile.id);

  expect(referencesBefore).toHaveLength(3);
  expect(referencesBefore.map((reference) => reference.material_id).sort((a, b) => a - b)).toEqual(
    [firstMaterial.id, secondMaterial.id, otherLaunchMaterial.id].sort((a, b) => a - b),
  );
  expect(
    referencesBefore.every((reference) => reference.module_id === module.id),
  ).toBe(true);

  const initialDownload = await getStoredFileDownload(account, sharedFile.id);

  expect(initialDownload.expires_in).toBe(3600);

  const initialObject = await fetchPresignedObject(initialDownload.url);

  expect(initialObject.status).toBe(200);
  expect(initialObject.bytes.equals(Buffer.from(sharedContent))).toBe(true);

  const strictInUse = await apiCall<ErrorEnvelopeLike>(account, `/stored-files/${String(sharedFile.id)}`, {
    method: 'DELETE',
    allowStatuses: [409],
  });

  expect(strictInUse.status).toBe(409);
  expect(strictInUse.data.error?.ErrorCode).toBe('FILE_IN_USE');
  expect(typeof strictInUse.data.error?.ErrorMessage).toBe('string');

  const afterStrict = await getStoredFileOrNull(account, sharedFile.id);

  expect(afterStrict).toMatchObject({
    id: sharedFile.id,
    usage_count: 2,
    deletion_pending: false,
  });
  expect(await listStoredFileReferences(account, sharedFile.id)).toHaveLength(3);
  expect(await getMaterialOrNull(account, firstMaterial.id)).not.toBeNull();
  expect(await getNoteOrNull(account, note.id)).toMatchObject({
    material_id: firstMaterial.id,
    section_id: noteSection.id,
  });
  expect((await fetchPresignedObject(initialDownload.url)).status).toBe(200);

  const falseCascade = await apiCall<{ detail?: unknown }>(
    account,
    `/stored-files/${String(sharedFile.id)}/deletions`,
    {
      method: 'POST',
      json: { include_referencing_materials: false },
      allowStatuses: [422],
    },
  );

  expect(falseCascade.status).toBe(422);
  expect(Array.isArray(falseCascade.data.detail)).toBe(true);
  expect(await getStoredFileOrNull(account, sharedFile.id)).toMatchObject({
    id: sharedFile.id,
    usage_count: 2,
    deletion_pending: false,
  });
  expect((await fetchPresignedObject(initialDownload.url)).status).toBe(200);

  const cascade = await apiCall<{ success: boolean; message: string }>(
    account,
    `/stored-files/${String(sharedFile.id)}/deletions`,
    {
      method: 'POST',
      json: { include_referencing_materials: true },
    },
  );

  expect(cascade.status).toBe(200);
  expect(cascade.data.success).toBe(true);
  expect(typeof cascade.data.message).toBe('string');

  expect(await getMaterialOrNull(account, firstMaterial.id)).toBeNull();
  expect(await getMaterialOrNull(account, secondMaterial.id)).toBeNull();
  expect(await getMaterialOrNull(account, otherLaunchMaterial.id)).toBeNull();
  expect(Object.values(await listMaterials(account, launch.id)).map((material) => material.id)).toEqual([
    unrelatedMaterial.id,
  ]);
  expect(await listMaterials(account, secondLaunch.id)).toEqual({});

  const preservedNote = await getNoteOrNull(account, note.id);

  expect(preservedNote).not.toBeNull();
  expect(preservedNote).toMatchObject({
    id: note.id,
    launch_id: launch.id,
    material_id: null,
    section_id: noteSection.id,
    author_id: note.author_id,
    title: note.title,
    content: note.content,
    problem_or_practice: note.problem_or_practice,
    proposed_solution: note.proposed_solution,
    priority: note.priority,
    status: note.status,
  });
  expect(await getSectionOrNull(account, noteSection.id)).toMatchObject({
    id: noteSection.id,
    launch_id: launch.id,
    title: noteSection.title,
  });

  await expectTyped404(account, `/stored-files/${String(sharedFile.id)}`);
  await expectTyped404(account, `/stored-files/${String(sharedFile.id)}/references`);
  await expectTyped404(account, `/stored-files/${String(sharedFile.id)}/download`);

  const revokedObject = await fetchPresignedObject(initialDownload.url);

  expect(revokedObject.status).toBe(404);
  expect(revokedObject.text).toMatch(/NoSuchKey|NotFound|not found/i);

  const repeatedCascade = await apiCall<ErrorEnvelopeLike>(
    account,
    `/stored-files/${String(sharedFile.id)}/deletions`,
    {
      method: 'POST',
      json: { include_referencing_materials: true },
      allowStatuses: [404],
    },
  );

  expect(repeatedCascade.status).toBe(404);
  expect(repeatedCascade.data.error?.ErrorCode).toBe('FILE_NOT_FOUND');

  const unrelatedAfter = await getStoredFileOrNull(account, unrelatedFile.id);

  expect(unrelatedAfter).toMatchObject({
    id: unrelatedFile.id,
    usage_count: 1,
    deletion_pending: false,
  });
  expect(await getMaterialOrNull(account, unrelatedMaterial.id)).not.toBeNull();
  const unrelatedReferences = await listStoredFileReferences(account, unrelatedFile.id);

  expect(unrelatedReferences).toHaveLength(1);
  expect(unrelatedReferences[0]?.material_id).toBe(unrelatedMaterial.id);
  const unrelatedDownload = await getStoredFileDownload(account, unrelatedFile.id);
  const unrelatedObject = await fetchPresignedObject(unrelatedDownload.url);

  expect(unrelatedObject.status).toBe(200);
  expect(unrelatedObject.bytes.equals(Buffer.from(unrelatedContent))).toBe(true);

  // Separate seeded content: real module deletion must leave the library file
  // intact until an explicit unused-file DELETE removes the object.
  const removableModule = await createModule(account.config, account.token, {
    title: 'E2E модуль: удаление с файлом G03',
    description: 'Отдельный модуль для проверки сохранности библиотечного файла.',
  });
  const removableLaunch = await createLaunch(account.config, account.token, removableModule.id, {
    title: 'E2E запуск G03: удаляется вместе с модулем',
    semester: 'spring-2026',
    year: 2026,
    status: 'draft',
  });
  const removableSection = await createSection(
    account.config,
    account.token,
    removableLaunch.id,
    { title: 'E2E раздел G03: удаляется', position: 0 },
  );
  const parentContent = 'G03 файл удаляемого модуля должен пережить удаление родителя.';
  const parentMaterial = await uploadMaterial(
    account.config,
    account.token,
    removableLaunch.id,
    {
      title: 'E2E материал G03: в удаляемом модуле',
      kind: 'plan',
      filename: 'g03-parent-content.txt',
      content: parentContent,
      sectionId: removableSection.id,
      position: 0,
    },
  );
  const parentDownload = await getStoredFileDownload(account, parentMaterial.stored_file_id);
  const parentObjectBefore = await fetchPresignedObject(parentDownload.url);

  expect(parentObjectBefore.status).toBe(200);
  expect(parentObjectBefore.bytes.equals(Buffer.from(parentContent))).toBe(true);

  const deletedModule = await apiCall<{ success: boolean; message: string }>(
    account,
    `/modules/${String(removableModule.id)}`,
    { method: 'DELETE' },
  );

  expect(deletedModule.status).toBe(200);
  expect(deletedModule.data.success).toBe(true);
  expect(await getModuleOrNull(account, removableModule.id)).toBeNull();
  expect(await getLaunchOrNull(account, removableLaunch.id)).toBeNull();
  expect(await getMaterialOrNull(account, parentMaterial.id)).toBeNull();

  const survivingFile = await getStoredFileOrNull(account, parentMaterial.stored_file_id);

  expect(survivingFile).toMatchObject({
    id: parentMaterial.stored_file_id,
    original_filename: 'g03-parent-content.txt',
    size_bytes: Buffer.byteLength(parentContent),
    usage_count: 0,
    deletion_pending: false,
  });
  const parentObjectAfterParentDelete = await fetchPresignedObject(parentDownload.url);

  expect(parentObjectAfterParentDelete.status).toBe(200);
  expect(parentObjectAfterParentDelete.bytes.equals(Buffer.from(parentContent))).toBe(true);
  expect(await listStoredFileReferences(account, parentMaterial.stored_file_id)).toEqual([]);

  const deletedUnusedFile = await apiCall<{ success: boolean; message: string }>(
    account,
    `/stored-files/${String(parentMaterial.stored_file_id)}`,
    { method: 'DELETE' },
  );

  expect(deletedUnusedFile.status).toBe(200);
  expect(deletedUnusedFile.data.success).toBe(true);
  expect(await getStoredFileOrNull(account, parentMaterial.stored_file_id)).toBeNull();

  const parentObjectAfterExplicitDelete = await fetchPresignedObject(parentDownload.url);

  expect(parentObjectAfterExplicitDelete.status).toBe(404);
  expect(parentObjectAfterExplicitDelete.text).toMatch(/NoSuchKey|NotFound|not found/i);
  await expectTyped404(account, `/stored-files/${String(parentMaterial.stored_file_id)}/download`);
});
