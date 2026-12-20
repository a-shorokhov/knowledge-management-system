import { screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';

import {
  LAUNCH_ID,
  MAX_UPLOAD_BYTES,
  MODULE_ID,
  OTHER_LAUNCH_ID,
  businessError,
  clickWorkspaceTab,
  currentLocation,
  downloadUrlFor,
  fixtureLaunch,
  labelledControl,
  makeMaterial,
  makeNote,
  makeSection,
  makeStoredFileSummary,
  materialsRoute,
  notesRoute,
  openWorkspaceMenu,
  renderContentWorkspace,
  serveContentWorkspace,
  transportError,
  validationError,
} from './contentWorkspaceFixtures';

async function expectMaterialsReady(): Promise<void> {
  expect(
    await screen.findByRole('heading', { name: 'Разделы и материалы' }),
  ).toBeInTheDocument();
}

async function expectTextVisible(text: string | RegExp): Promise<void> {
  expect((await screen.findAllByText(text)).length).toBeGreaterThan(0);
}

function searchControl(): HTMLInputElement {
  const byRole = screen.queryByRole('searchbox');

  if (byRole) {
    return byRole as HTMLInputElement;
  }

  return screen.getByLabelText(/Поиск/i) as HTMLInputElement;
}

async function openUploadDialog(user: ReturnType<typeof userEvent.setup>): Promise<HTMLElement> {
  const button = await screen.findByRole('button', {
    name: /Загрузить материал|Добавить материал|Загрузить/i,
  });

  await user.click(button);

  return screen.findByRole('dialog');
}

function uploadTitleInput(dialog: HTMLElement): HTMLInputElement {
  return labelledControl(dialog, [/Название/i, /Заголовок/i], 'textbox') as HTMLInputElement;
}

function uploadKindSelect(dialog: HTMLElement): HTMLSelectElement {
  return labelledControl(dialog, [/Вид/i], 'combobox') as HTMLSelectElement;
}

function uploadSectionSelect(dialog: HTMLElement): HTMLSelectElement {
  return labelledControl(dialog, [/Раздел/i], 'combobox') as HTMLSelectElement;
}

function uploadDescriptionField(dialog: HTMLElement): HTMLTextAreaElement {
  return labelledControl(dialog, [/Описание/i], 'textbox') as HTMLTextAreaElement;
}

function uploadFileInput(dialog: HTMLElement): HTMLInputElement {
  return within(dialog).getByLabelText(/Файл/i) as HTMLInputElement;
}

function primaryUploadButton(dialog: HTMLElement): HTMLButtonElement {
  return within(dialog).getByRole('button', {
    name: /Загрузить|Прикрепить|Сохранить|Повторить/i,
  }) as HTMLButtonElement;
}

function saveMaterialButton(dialog: HTMLElement): HTMLButtonElement {
  return within(dialog).getByRole('button', {
    name: /Сохранить|Изменить|Обновить|Повторить/i,
  }) as HTMLButtonElement;
}

async function fillUploadForm(
  user: ReturnType<typeof userEvent.setup>,
  dialog: HTMLElement,
  options: {
    title: string;
    fileName: string;
    bytes: string;
    kind?: string;
    sectionId?: number;
    description?: string;
  },
): Promise<File> {
  const file = new File([options.bytes], options.fileName, { type: 'text/plain' });

  await user.upload(uploadFileInput(dialog), file);
  await user.clear(uploadTitleInput(dialog));
  await user.type(uploadTitleInput(dialog), options.title);

  if (options.description !== undefined) {
    await user.type(uploadDescriptionField(dialog), options.description);
  }

  if (options.kind !== undefined) {
    await user.selectOptions(uploadKindSelect(dialog), options.kind);
  }

  if (options.sectionId !== undefined) {
    await user.selectOptions(uploadSectionSelect(dialog), String(options.sectionId));
  }

  return file;
}


function expectDialogShowsCurrentFile(dialog: HTMLElement, filename: string): void {
  const textMatch = (dialog.textContent ?? '').includes(filename);
  const textboxMatch = (within(dialog).queryAllByRole('textbox') as HTMLInputElement[]).some((input) =>
    (input.value ?? '').includes(filename),
  );

  expect(textMatch || textboxMatch).toBe(true);
}

async function openEditMaterialDialog(
  user: ReturnType<typeof userEvent.setup>,
  title: string,
): Promise<HTMLElement> {
  const menu = await openWorkspaceMenu(user, title);

  await user.click(within(menu).getByRole('menuitem', { name: /Редактировать|Изменить/i }));

  return screen.findByRole('dialog');
}

describe('materials workspace — reads, sections and filters (F05/F06)', () => {
  it('F05 shows labelled busy states for sections and materials without a premature empty state', async () => {
    const section = makeSection(LAUNCH_ID, 301, { title: 'Теория' });
    const material = makeMaterial(LAUNCH_ID, 1001, {
      section_id: section.id,
      title: 'Конспект',
    });
    const controller = serveContentWorkspace({
      sections: [section],
      materials: [material],
    });
    const releaseSections = controller.deferNext('GET', `/launches/${LAUNCH_ID}/sections`);
    const releaseMaterials = controller.deferNext('GET', `/launches/${LAUNCH_ID}/materials`);

    renderContentWorkspace(materialsRoute);

    expect(await within(screen.getByRole('main')).findByRole('status')).toHaveTextContent(
      /Загрузка разделов и материалов/i,
    );
    expect(screen.queryByText(/Разделов и материалов пока нет|Пока нет материалов|Нет материалов|Материалов пока нет/i)).toBeNull();

    releaseSections();

    await waitFor(() =>
      expect(within(screen.getByRole('main')).getByRole('status')).toHaveTextContent(
        /Загрузка разделов и материалов/i,
      ),
    );
    expect(screen.queryByText('Теория')).toBeNull();
    expect(screen.queryByText(/Разделов и материалов пока нет|Пока нет материалов|Нет материалов|Материалов пока нет/i)).toBeNull();

    releaseMaterials();

    await expectTextVisible('Теория');
    await expectTextVisible('Конспект');
    await waitFor(() => expect(within(screen.getByRole('main')).queryByRole('status')).toBeNull());
  });

  it('F05 shows a distinct empty launch state and an empty section state with the upload action', async () => {
    const emptyController = serveContentWorkspace();
    const emptyView = renderContentWorkspace(materialsRoute);

    await expectMaterialsReady();
    expect(
      await screen.findByText(/Пока нет материалов|Нет материалов|Материалов пока нет/i),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Загрузить|Добавить материал/i })).toBeInTheDocument();
    expect(emptyController.log.count('GET', '/stored-files')).toBe(0);

    emptyView.unmount();

    const section = makeSection(LAUNCH_ID, 301, { title: 'Пустой раздел' });
    serveContentWorkspace({ sections: [section], materials: [] });
    renderContentWorkspace(materialsRoute);

    await expectMaterialsReady();
    await expectTextVisible('Пустой раздел');
    expect(
      await screen.findByText(/Пока нет материалов|Нет материалов|Материалов пока нет/i),
    ).toBeInTheDocument();
  });

  it('F05 renders sectioned/unsectioned rows, nested file metadata and title search with no-result recovery', async () => {
    const user = userEvent.setup();
    const theory = makeSection(LAUNCH_ID, 301, { title: 'Теория', position: 0 });
    const practice = makeSection(LAUNCH_ID, 302, { title: 'Практика', position: 1 });
    const sharedFile = makeStoredFileSummary(9002, 'assignment-brief.pdf', 2_097_152, 'application/pdf');
    const controller = serveContentWorkspace({
      sections: [theory, practice],
      materials: [
        makeMaterial(LAUNCH_ID, 1001, {
          title: 'Общий конспект',
          stored_file_id: 9001,
          file: makeStoredFileSummary(9001, 'general-notes.txt', 2_097_152),
          kind: 'reading',
        }),
        makeMaterial(LAUNCH_ID, 1002, {
          section_id: theory.id,
          title: 'Презентация курса',
          stored_file_id: 9002,
          file: sharedFile,
          kind: 'presentation',
          position: 1,
        }),
        makeMaterial(LAUNCH_ID, 1003, {
          section_id: practice.id,
          title: 'Практическое задание',
          stored_file_id: 9002,
          file: sharedFile,
          kind: 'assignment',
          position: 2,
        }),
      ],
    });

    renderContentWorkspace(materialsRoute);

    await expectMaterialsReady();
    await expectTextVisible('Теория');
    await expectTextVisible('Практика');
    await expectTextVisible('Общий конспект');
    await expectTextVisible('Презентация курса');
    await expectTextVisible('Практическое задание');

    expect((await screen.findAllByText('general-notes.txt')).length).toBeGreaterThan(0);
    expect((await screen.findAllByText('assignment-brief.pdf')).length).toBeGreaterThanOrEqual(2);
    expect((await screen.findAllByText(/2(?:[.,]0+)?\s*МБ/i)).length).toBeGreaterThan(0);

    expect(controller.log.count('GET', '/stored-files')).toBe(0);
    expect(controller.log.count('GET', '/stored-files/9001')).toBe(0);
    expect(controller.log.count('GET', '/stored-files/9002')).toBe(0);

    const search = searchControl();

    await user.type(search, 'курс');
    await expectTextVisible('Презентация курса');
    expect(screen.queryByText('Общий конспект')).toBeNull();
    expect(screen.queryByText('Практическое задание')).toBeNull();

    await user.clear(search);
    await user.type(search, 'конспект');
    await expectTextVisible('Общий конспект');
    expect(screen.queryByText('Презентация курса')).toBeNull();

    await user.clear(search);
    await user.type(search, 'нет-такого-названия');
    expect(
      await screen.findByRole('heading', { name: 'Ничего не найдено' }),
    ).toBeInTheDocument();
    expect(screen.queryByText('Общий конспект')).toBeNull();

    await user.clear(search);
    await expectTextVisible('Общий конспект');
    await expectTextVisible('Презентация курса');
  });

  it('F05 reports a read error with retry and keeps cached rows when a refresh fails', async () => {
    const user = userEvent.setup();
    const material = makeMaterial(LAUNCH_ID, 1001, { title: 'Кэшированный материал' });
    const controller = serveContentWorkspace({ materials: [material] });

    controller.failNext('GET', `/launches/${String(LAUNCH_ID)}/materials`, () =>
      HttpResponse.json({ detail: 'boom' }, { status: 500 }),
    );

    renderContentWorkspace(materialsRoute);

    await expectMaterialsReady();
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.queryByText(/Пока нет материалов|Нет материалов|Материалов пока нет/i)).toBeNull();

    await user.click(screen.getByRole('button', { name: /Повторить/i }));
    await expectTextVisible('Кэшированный материал');
    expect(controller.log.count('GET', `/launches/${String(LAUNCH_ID)}/materials`)).toBe(2);

    const dialog = await openEditMaterialDialog(user, 'Кэшированный материал');
    await user.selectOptions(uploadKindSelect(dialog), 'assignment');
    controller.failNext('GET', `/launches/${String(LAUNCH_ID)}/materials`, () =>
      HttpResponse.json({ detail: 'refresh failed' }, { status: 500 }),
    );
    await user.click(saveMaterialButton(dialog));

    await waitFor(() =>
      expect(controller.log.count('GET', `/launches/${String(LAUNCH_ID)}/materials`)).toBe(3),
    );
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.getByText('Кэшированный материал')).toBeInTheDocument();
    expect(screen.queryByText(/Пока нет материалов|Нет материалов|Материалов пока нет/i)).toBeNull();
  });

  it('F05 refreshes counters after deleting a material and revisiting the launch list', async () => {
    const user = userEvent.setup();
    const material = makeMaterial(LAUNCH_ID, 1001, { title: 'Удаляемый материал' });
    serveContentWorkspace({ launches: [fixtureLaunch], materials: [material], notes: [] });

    renderContentWorkspace(`/modules/${String(MODULE_ID)}?view=cards`);

    const card = await screen.findByTestId(`launch-card-${LAUNCH_ID}`);
    await waitFor(() => expect(card).toHaveTextContent('Материалы: 1'));

    const launchLink = (await screen.findAllByRole('link')).find((link) =>
      (link.getAttribute('href') ?? '').includes(`/launches/${String(LAUNCH_ID)}`),
    );

    expect(launchLink).toBeDefined();
    await user.click(launchLink as HTMLElement);
    await expectTextVisible('Запуск 10');

    await clickWorkspaceTab(user, materialsRoute, /Материалы/i);
    await expectMaterialsReady();
    await expectTextVisible('Удаляемый материал');

    const menu = await openWorkspaceMenu(user, 'Удаляемый материал');
    await user.click(within(menu).getByRole('menuitem', { name: /Удалить/i }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: /^Удалить/i }));

    await waitFor(() => expect(screen.queryByText('Удаляемый материал')).toBeNull());

    const listLink = (await screen.findAllByRole('link')).find((link) => {
      const href = link.getAttribute('href') ?? '';

      return href === `/modules/${String(MODULE_ID)}?view=cards` || href === `/modules/${String(MODULE_ID)}`;
    });

    expect(listLink).toBeDefined();
    await user.click(listLink as HTMLElement);

    const revisited = await screen.findByTestId(`launch-card-${LAUNCH_ID}`);
    await waitFor(() => expect(revisited).toHaveTextContent('Материалы: 0'));
  });

  it('F06 creates a section after validating its title, records only the section POST and retries failures', async () => {
    const user = userEvent.setup();
    const controller = serveContentWorkspace({ sections: [] });

    renderContentWorkspace(materialsRoute);
    await expectMaterialsReady();

    await user.click(await screen.findByRole('button', { name: /Создать раздел|Добавить раздел/i }));
    const dialog = await screen.findByRole('dialog');
    const titleInput = labelledControl(dialog, [/Название/i], 'textbox');

    await user.type(titleInput, '   ');
    await user.click(within(dialog).getByRole('button', { name: /Создать|Сохранить/i }));

    expect(controller.log.count('POST', `/launches/${String(LAUNCH_ID)}/sections`)).toBe(0);
    expect(
      titleInput.getAttribute('aria-invalid') === 'true' ||
        /назван|заполн|обязательн|не может/i.test(dialog.textContent ?? ''),
    ).toBe(true);

    controller.failNext('POST', `/launches/${String(LAUNCH_ID)}/sections`, () =>
      businessError(409, 'RELATED_DATA_CHANGED', 'Данные изменились'),
    );
    await user.clear(titleInput);
    await user.type(titleInput, 'Новый раздел');
    await user.click(within(dialog).getByRole('button', { name: /Создать|Сохранить/i }));

    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(titleInput).toHaveValue('Новый раздел');
    expect(controller.state.sections).toHaveLength(0);

    await user.click(within(dialog).getByRole('button', { name: /Создать|Сохранить|Повторить/i }));

    await waitFor(() => expect(controller.state.sections).toHaveLength(1));
    const posts = controller.log.bodies('POST', `/launches/${String(LAUNCH_ID)}/sections`);
    expect(posts).toHaveLength(2);
    expect(posts[0]?.title).toBe('Новый раздел');
    expect(posts[1]?.title).toBe('Новый раздел');
    expect(controller.state.sections[0]?.title).toBe('Новый раздел');
    await expectTextVisible('Новый раздел');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('F06 renames a section with a prefilled dialog, cancel does nothing and PATCH sends only updated fields', async () => {
    const user = userEvent.setup();
    const section = makeSection(LAUNCH_ID, 301, { title: 'Старое имя' });
    const controller = serveContentWorkspace({ sections: [section] });

    renderContentWorkspace(materialsRoute);
    await expectMaterialsReady();
    await expectTextVisible('Старое имя');

    let menu = await openWorkspaceMenu(user, 'Старое имя');
    await user.click(within(menu).getByRole('menuitem', { name: /Переименовать|Редактировать/i }));
    let dialog = await screen.findByRole('dialog');
    let titleInput = labelledControl(dialog, [/Название/i], 'textbox');

    expect(titleInput).toHaveValue('Старое имя');
    await user.clear(titleInput);
    await user.type(titleInput, 'Новое имя');
    await user.click(within(dialog).getByRole('button', { name: /Отмена/i }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(controller.log.count('PATCH', '/sections/301')).toBe(0);
    expect(controller.state.sections[0]?.title).toBe('Старое имя');

    menu = await openWorkspaceMenu(user, 'Старое имя');
    await user.click(within(menu).getByRole('menuitem', { name: /Переименовать|Редактировать/i }));
    dialog = await screen.findByRole('dialog');
    titleInput = labelledControl(dialog, [/Название/i], 'textbox');
    await user.clear(titleInput);
    await user.type(titleInput, 'Новое имя');
    await user.click(within(dialog).getByRole('button', { name: /Сохранить|Переименовать/i }));

    await waitFor(() => expect(controller.state.sections[0]?.title).toBe('Новое имя'));
    const patches = controller.log.bodies('PATCH', '/sections/301');
    expect(patches).toHaveLength(1);
    expect(Object.keys(patches[0] ?? {})).toEqual(['title']);
    expect(patches[0]?.title).toBe('Новое имя');
    await expectTextVisible('Новое имя');
  });

  it('F06 keeps the rename dialog and typed title on failure and retries the same section', async () => {
    const user = userEvent.setup();
    const section = makeSection(LAUNCH_ID, 301, { title: 'Раздел для переименования' });
    const controller = serveContentWorkspace({ sections: [section] });

    controller.failNext('PATCH', '/sections/301', () =>
      businessError(409, 'RELATED_DATA_CHANGED', 'Данные изменились'),
    );

    renderContentWorkspace(materialsRoute);
    await expectMaterialsReady();
    await expectTextVisible(section.title);

    const menu = await openWorkspaceMenu(user, section.title);
    await user.click(within(menu).getByRole('menuitem', { name: /Переименовать|Редактировать/i }));
    const dialog = await screen.findByRole('dialog');
    const titleInput = labelledControl(dialog, [/Название/i], 'textbox');
    await user.clear(titleInput);
    await user.type(titleInput, 'Новое имя после ошибки');
    await user.click(within(dialog).getByRole('button', { name: /Сохранить|Переименовать/i }));

    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(titleInput).toHaveValue('Новое имя после ошибки');
    expect(controller.state.sections[0]?.title).toBe(section.title);

    await user.click(within(dialog).getByRole('button', { name: /Сохранить|Переименовать|Повторить/i }));

    await waitFor(() => expect(controller.state.sections[0]?.title).toBe('Новое имя после ошибки'));
    expect(controller.log.count('PATCH', '/sections/301')).toBe(2);
  });

  it('F06 deletes a section with an explained confirmation, preserves notes/files and shows detached notes on return', async () => {
    const user = userEvent.setup();
    const section = makeSection(LAUNCH_ID, 301, { title: 'Удаляемый раздел' });
    const material = makeMaterial(LAUNCH_ID, 1001, {
      section_id: section.id,
      title: 'Материал раздела',
      stored_file_id: 9001,
      file: makeStoredFileSummary(9001, 'section-file.txt', 512),
    });
    const linkedNote = makeNote(LAUNCH_ID, 2001, {
      title: 'Сохранённая заметка',
      material_id: material.id,
      section_id: section.id,
    });
    const otherLaunchNote = makeNote(OTHER_LAUNCH_ID, 2002, {
      title: 'Заметка другого запуска',
    });
    const controller = serveContentWorkspace({
      launches: [fixtureLaunch],
      sections: [section],
      materials: [material],
      notes: [linkedNote, otherLaunchNote],
    });

    renderContentWorkspace(materialsRoute);
    await expectMaterialsReady();
    await expectTextVisible(section.title);
    await expectTextVisible(material.title);

    let menu = await openWorkspaceMenu(user, section.title);
    await user.click(within(menu).getByRole('menuitem', { name: /Удалить/i }));
    let dialog = await screen.findByRole('dialog');

    expect(dialog).toHaveTextContent(section.title);
    expect(dialog).toHaveTextContent(/материал/i);
    expect(dialog).toHaveTextContent(/заметк/i);
    await user.click(within(dialog).getByRole('button', { name: /Отмена/i }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(controller.log.count('DELETE', '/sections/301')).toBe(0);
    expect(controller.state.sections).toHaveLength(1);

    menu = await openWorkspaceMenu(user, section.title);
    await user.click(within(menu).getByRole('menuitem', { name: /Удалить/i }));
    dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: /^Удалить/i }));

    await waitFor(() => expect(controller.state.sections).toHaveLength(0));
    expect(controller.state.materials).toHaveLength(0);
    expect(controller.log.count('DELETE', '/sections/301')).toBe(1);
    expect(controller.log.count('DELETE', '/materials/1001')).toBe(0);
    expect(controller.log.paths('DELETE').filter((path) => path.startsWith('/stored-files'))).toEqual([]);

    const preserved = controller.state.notes.find((note) => note.id === linkedNote.id);
    expect(preserved).toMatchObject({ material_id: null, section_id: null, title: 'Сохранённая заметка' });
    expect(controller.state.notes.find((note) => note.id === otherLaunchNote.id)?.title).toBe(
      'Заметка другого запуска',
    );
    expect(controller.state.storedFiles.some((file) => file.id === 9001)).toBe(true);
    await waitFor(() =>
      expect(controller.log.count('GET', `/launches/${String(LAUNCH_ID)}/materials`)).toBeGreaterThanOrEqual(2),
    );

    await clickWorkspaceTab(user, notesRoute, /Заметки/i);
    await expectTextVisible('Сохранённая заметка');
    expect(screen.queryByText(section.title)).toBeNull();
    expect(screen.queryByText(material.title)).toBeNull();
  });

  it('F06 keeps the delete dialog and section on failure and retries only after confirmation', async () => {
    const user = userEvent.setup();
    const section = makeSection(LAUNCH_ID, 301, { title: 'Раздел с ошибкой удаления' });
    const controller = serveContentWorkspace({ sections: [section] });

    controller.failNext('DELETE', '/sections/301', () =>
      businessError(503, 'CONTENT_DELETION_FAILED', 'Не удалось удалить ресурс'),
    );

    renderContentWorkspace(materialsRoute);
    await expectMaterialsReady();
    await expectTextVisible(section.title);

    const menu = await openWorkspaceMenu(user, section.title);
    await user.click(within(menu).getByRole('menuitem', { name: /Удалить/i }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: /^Удалить/i }));

    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(controller.state.sections).toHaveLength(1);
    expect(controller.log.count('DELETE', '/sections/301')).toBe(1);

    await user.click(within(dialog).getByRole('button', { name: /^Удалить/i }));

    await waitFor(() => expect(controller.state.sections).toHaveLength(0));
    expect(controller.log.count('DELETE', '/sections/301')).toBe(2);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
});

describe('materials workspace — upload, attach, edit, replace, download and delete (F07/F08)', () => {
  it('F07 uploads from the computer, sends one multipart file part and then attaches the exact returned ID', async () => {
    const user = userEvent.setup();
    const section = makeSection(LAUNCH_ID, 301, { title: 'Теория' });
    const controller = serveContentWorkspace({ sections: [section], materials: [] });

    renderContentWorkspace(materialsRoute);
    await expectMaterialsReady();

    const dialog = await openUploadDialog(user);

    expect(within(dialog).getByRole('tab', { name: 'С компьютера' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(within(dialog).getByRole('tab', { name: 'Из библиотеки' })).toHaveAttribute(
      'aria-selected',
      'false',
    );
    expect(within(dialog).getAllByText(/25\s*МБ/i).length).toBeGreaterThan(0);

    const submit = primaryUploadButton(dialog);
    await user.click(submit);
    expect(controller.log.count('POST', '/stored-files')).toBe(0);
    expect(controller.log.count('POST', `/launches/${String(LAUNCH_ID)}/materials`)).toBe(0);
    expect(dialog).toHaveTextContent(/файл|назван|заголов|обязательн|выбер/i);

    const uploadedFile = await fillUploadForm(user, dialog, {
      title: 'Конспект лекции',
      fileName: 'lecture-notes.txt',
      bytes: 'lecture notes body',
      kind: 'reading',
      sectionId: section.id,
      description: 'Описание конспекта',
    });

    await user.click(primaryUploadButton(dialog));

    await waitFor(() => expect(controller.state.materials).toHaveLength(1));
    expect(controller.uploads).toHaveLength(1);
    const upload = controller.uploads[0];
    expect(upload?.fieldNames).toEqual(['file']);
    expect(upload?.contentType).toMatch(/^multipart\/form-data;\s*boundary=/i);
    expect(upload?.files).toHaveLength(1);
    expect(upload?.files[0]).toMatchObject({
      name: 'lecture-notes.txt',
      type: 'text/plain',
      bytes: 'lecture notes body',
      size: uploadedFile.size,
    });

    expect(controller.log.paths('POST')).toEqual([
      '/stored-files',
      `/launches/${String(LAUNCH_ID)}/materials`,
    ]);
    const createdFile = controller.state.storedFiles.find(
      (file) => file.original_filename === 'lecture-notes.txt',
    );
    expect(createdFile).toBeDefined();

    const attachBody = controller.log.bodies(
      'POST',
      `/launches/${String(LAUNCH_ID)}/materials`,
    )[0];
    expect(attachBody?.stored_file_id).toBe(createdFile?.id);
    expect(attachBody?.title).toBe('Конспект лекции');
    expect(attachBody?.kind).toBe('reading');
    expect(attachBody?.section_id).toBe(section.id);
    expect(attachBody?.description).toBe('Описание конспекта');
    expect(attachBody).not.toHaveProperty('file');
    expect(attachBody).not.toHaveProperty('cause');
    expect(controller.log.paths('PUT')).toEqual([]);
    expect(controller.log.paths('DELETE')).toEqual([]);
    expect(controller.state.materials[0]).toMatchObject({
      stored_file_id: createdFile?.id,
      title: 'Конспект лекции',
      kind: 'reading',
    });
    await expectTextVisible('Конспект лекции');
    await expectTextVisible('lecture-notes.txt');
  });

  it('F07 locks the submit while upload is pending and never sends a duplicate upload', async () => {
    const user = userEvent.setup();
    const controller = serveContentWorkspace({ sections: [], materials: [] });
    const releaseUpload = controller.deferNext('POST', '/stored-files');

    renderContentWorkspace(materialsRoute);
    await expectMaterialsReady();

    const dialog = await openUploadDialog(user);
    await fillUploadForm(user, dialog, {
      title: 'Заблокированная загрузка',
      fileName: 'locked.txt',
      bytes: 'locked body',
      kind: 'other',
    });

    await user.click(primaryUploadButton(dialog));

    await waitFor(() => expect(controller.log.count('POST', '/stored-files')).toBe(1));
    const busyButton = primaryUploadButton(dialog);
    expect(busyButton).toBeDisabled();

    await user.click(busyButton);
    expect(controller.log.count('POST', '/stored-files')).toBe(1);

    releaseUpload();

    await waitFor(() => expect(controller.state.materials).toHaveLength(1));
    expect(controller.uploads).toHaveLength(1);
    expect(controller.log.count('POST', '/stored-files')).toBe(1);
    expect(controller.log.count('POST', `/launches/${String(LAUNCH_ID)}/materials`)).toBe(1);
  });

  it('F07 surfaces 413, validation and transport upload errors without attaching, then retries once', async () => {
    const user = userEvent.setup();
    const controller = serveContentWorkspace({ sections: [], materials: [] });

    controller.failNext('POST', '/stored-files', () =>
      businessError(413, 'FILE_TOO_LARGE', 'Файл больше 25 МБ'),
    );

    renderContentWorkspace(materialsRoute);
    await expectMaterialsReady();

    const dialog = await openUploadDialog(user);
    await fillUploadForm(user, dialog, {
      title: 'Материал после ошибки',
      fileName: 'retry.txt',
      bytes: 'retry body',
      kind: 'plan',
    });
    await user.click(primaryUploadButton(dialog));

    const failureAlert = await screen.findByRole('alert');
    expect(failureAlert).toHaveTextContent(/25\s*МБ/i);
    expect(failureAlert).not.toHaveTextContent(/5\s*МиБ/i);
    expect(dialog).not.toHaveTextContent(/5\s*МиБ/i);
    expect(uploadTitleInput(dialog)).toHaveValue('Материал после ошибки');
    expect(controller.log.count('POST', `/launches/${String(LAUNCH_ID)}/materials`)).toBe(0);
    expect(controller.log.paths('DELETE')).toEqual([]);

    controller.failNext('POST', '/stored-files', () =>
      validationError(422, [{ loc: ['body', 'file'], msg: 'Некорректный файл', type: 'value_error' }]),
    );
    await user.click(primaryUploadButton(dialog));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(controller.log.count('POST', `/launches/${String(LAUNCH_ID)}/materials`)).toBe(0);

    controller.failNext('POST', '/stored-files', () =>
      transportError(400, 'Некорректный multipart'),
    );
    await user.click(primaryUploadButton(dialog));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(controller.log.count('POST', `/launches/${String(LAUNCH_ID)}/materials`)).toBe(0);

    await user.click(primaryUploadButton(dialog));

    await waitFor(() => expect(controller.state.materials).toHaveLength(1));
    expect(controller.log.count('POST', '/stored-files')).toBe(4);
    expect(controller.log.count('POST', `/launches/${String(LAUNCH_ID)}/materials`)).toBe(1);
    expect(controller.log.paths('DELETE')).toEqual([]);
  });

  it('F07 retains the draft and retries only attachment with the same returned file ID after the second step fails', async () => {
    const user = userEvent.setup();
    const controller = serveContentWorkspace({ sections: [], materials: [] });

    controller.failNext('POST', `/launches/${String(LAUNCH_ID)}/materials`, () =>
      businessError(503, 'MATERIAL_SAVE_FAILED', 'Не удалось сохранить материал'),
    );

    renderContentWorkspace(materialsRoute);
    await expectMaterialsReady();

    const dialog = await openUploadDialog(user);
    await fillUploadForm(user, dialog, {
      title: 'Материал с повторным прикреплением',
      fileName: 'attach-retry.txt',
      bytes: 'attach retry body',
      kind: 'other',
    });
    await user.click(primaryUploadButton(dialog));

    await waitFor(() =>
      expect(controller.log.count('POST', `/launches/${String(LAUNCH_ID)}/materials`)).toBe(1),
    );
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(uploadTitleInput(dialog)).toHaveValue('Материал с повторным прикреплением');
    expect(controller.uploads).toHaveLength(1);
    expect(controller.state.materials).toHaveLength(0);
    expect(controller.log.paths('DELETE')).toEqual([]);

    await user.click(primaryUploadButton(dialog));

    await waitFor(() => expect(controller.state.materials).toHaveLength(1));
    expect(controller.log.count('POST', '/stored-files')).toBe(1);
    expect(controller.log.count('POST', `/launches/${String(LAUNCH_ID)}/materials`)).toBe(2);
    const attachBodies = controller.log.bodies(
      'POST',
      `/launches/${String(LAUNCH_ID)}/materials`,
    );
    expect(attachBodies[0]?.stored_file_id).toBe(attachBodies[1]?.stored_file_id);
    expect(attachBodies[1]?.stored_file_id).toBe(controller.state.materials[0]?.stored_file_id);
    expect(controller.log.paths('DELETE')).toEqual([]);
  });

  it('F07 accepts exactly 25 МБ and rejects one byte over through local validation or API 413', async () => {
    const user = userEvent.setup();
    const controller = serveContentWorkspace({ sections: [], materials: [] });

    renderContentWorkspace(materialsRoute);
    await expectMaterialsReady();

    const dialog = await openUploadDialog(user);
    const titleInput = uploadTitleInput(dialog);

    await user.type(titleInput, 'Граница размера');
    const overflow = new File(
      [new Uint8Array(MAX_UPLOAD_BYTES + 1)],
      'overflow.txt',
      { type: 'text/plain' },
    );
    await user.upload(uploadFileInput(dialog), overflow);
    await user.click(primaryUploadButton(dialog));

    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect((await screen.findAllByText(/25\s*МБ/i)).length).toBeGreaterThan(0);
    expect(controller.log.count('POST', `/launches/${String(LAUNCH_ID)}/materials`)).toBe(0);
    expect(controller.state.materials).toHaveLength(0);
    const acceptedUploads = controller.uploads.filter((upload) => upload.accepted);
    expect(acceptedUploads).toHaveLength(0);

    const exact = new File(
      [new Uint8Array(MAX_UPLOAD_BYTES)],
      'exact-limit.txt',
      { type: 'text/plain' },
    );
    await user.upload(uploadFileInput(dialog), exact);
    await user.click(primaryUploadButton(dialog));

    await waitFor(() => expect(controller.state.materials).toHaveLength(1), { timeout: 5000 });
    expect(controller.uploads.some((upload) => upload.accepted)).toBe(true);
    const accepted = controller.uploads.find((upload) => upload.accepted);
    expect(accepted?.files[0]?.size).toBe(MAX_UPLOAD_BYTES);
    const createdFile = controller.state.storedFiles.find(
      (file) => file.original_filename === 'exact-limit.txt',
    );
    expect(controller.state.materials[0]?.stored_file_id).toBe(createdFile?.id);
  });

  it('F08 prefills row metadata, patches kind alone without upload, then uploads and PATCHes replacement stored_file_id', async () => {
    const user = userEvent.setup();
    const firstSection = makeSection(LAUNCH_ID, 301, { title: 'Первый раздел', position: 0 });
    const secondSection = makeSection(LAUNCH_ID, 302, { title: 'Второй раздел', position: 1 });
    const material = makeMaterial(LAUNCH_ID, 1001, {
      section_id: firstSection.id,
      title: 'Старый материал',
      kind: 'plan',
      stored_file_id: 9001,
      file: makeStoredFileSummary(9001, 'old-notes.txt', 2_048),
    });
    const controller = serveContentWorkspace({
      sections: [firstSection, secondSection],
      materials: [material],
    });

    renderContentWorkspace(materialsRoute);
    await expectMaterialsReady();
    await expectTextVisible('Старый материал');

    let dialog = await openEditMaterialDialog(user, 'Старый материал');

    expect(uploadTitleInput(dialog)).toHaveValue('Старый материал');
    expect(uploadKindSelect(dialog)).toHaveValue('plan');
    expect(uploadSectionSelect(dialog)).toHaveValue(String(firstSection.id));
    expectDialogShowsCurrentFile(dialog, 'old-notes.txt');

    await user.selectOptions(uploadKindSelect(dialog), 'assignment');
    await user.click(saveMaterialButton(dialog));

    await waitFor(() => expect(controller.state.materials[0]?.kind).toBe('assignment'));
    expect(controller.log.count('POST', '/stored-files')).toBe(0);
    expect(controller.log.count('PUT', '/materials/1001')).toBe(0);
    expect(controller.log.paths('PUT')).toEqual([]);
    const kindPatch = controller.log.bodies('PATCH', '/materials/1001');
    expect(kindPatch).toHaveLength(1);
    expect(Object.keys(kindPatch[0] ?? {})).toEqual(['kind']);
    expect(kindPatch[0]?.kind).toBe('assignment');

    dialog = await openEditMaterialDialog(user, 'Старый материал');
    expect(uploadKindSelect(dialog)).toHaveValue('assignment');
    await user.selectOptions(uploadKindSelect(dialog), 'reading');
    await user.selectOptions(uploadSectionSelect(dialog), String(secondSection.id));
    await user.clear(uploadTitleInput(dialog));
    await user.type(uploadTitleInput(dialog), 'Обновлённый материал');
    const replacement = new File(['replacement body'], 'replacement.txt', { type: 'text/plain' });
    await user.upload(uploadFileInput(dialog), replacement);
    await user.click(saveMaterialButton(dialog));

    await waitFor(() => expect(controller.state.materials[0]?.title).toBe('Обновлённый материал'));
    expect(controller.log.count('POST', '/stored-files')).toBe(1);
    expect(controller.uploads).toHaveLength(1);
    expect(controller.uploads[0]?.fieldNames).toEqual(['file']);
    expect(controller.uploads[0]?.files[0]).toMatchObject({
      name: 'replacement.txt',
      type: 'text/plain',
      bytes: 'replacement body',
      size: replacement.size,
    });

    const replacementFile = controller.state.storedFiles.find(
      (file) => file.original_filename === 'replacement.txt',
    );
    expect(replacementFile).toBeDefined();
    const patches = controller.log.bodies('PATCH', '/materials/1001');
    expect(patches).toHaveLength(2);
    const replacementPatch = patches[1];
    expect(replacementPatch?.stored_file_id).toBe(replacementFile?.id);
    expect(replacementPatch?.kind).toBe('reading');
    expect(replacementPatch?.title).toBe('Обновлённый материал');
    expect(replacementPatch?.section_id).toBe(secondSection.id);
    expect(replacementPatch).not.toHaveProperty('file');
    expect(replacementPatch).not.toHaveProperty('cause');
    expect(controller.log.paths('PUT')).toEqual([]);
    expect(controller.log.paths('DELETE')).toEqual([]);

    expect(controller.state.materials).toHaveLength(1);
    expect(controller.state.materials[0]?.id).toBe(1001);
    expect(controller.state.materials[0]?.stored_file_id).toBe(replacementFile?.id);
    expect(controller.state.materials[0]?.file.original_filename).toBe('replacement.txt');
    expect(controller.state.storedFiles.some((file) => file.id === 9001)).toBe(true);
    expect(controller.state.storedFiles.some((file) => file.id === replacementFile?.id)).toBe(true);
    await waitFor(() =>
      expect(controller.log.count('GET', `/launches/${String(LAUNCH_ID)}/materials`)).toBeGreaterThanOrEqual(2),
    );
    await expectTextVisible('replacement.txt');
  });

  it('F08 keeps the original material and draft when replacement upload fails without PATCHing metadata', async () => {
    const user = userEvent.setup();
    const material = makeMaterial(LAUNCH_ID, 1001, {
      title: 'Исходный материал',
      stored_file_id: 9001,
      file: makeStoredFileSummary(9001, 'original.txt', 2_048),
    });
    const controller = serveContentWorkspace({ materials: [material] });

    controller.failNext('POST', '/stored-files', () =>
      businessError(503, 'FILE_UPLOAD_FAILED', 'Не удалось загрузить файл'),
    );

    renderContentWorkspace(materialsRoute);
    await expectMaterialsReady();
    await expectTextVisible('Исходный материал');

    const dialog = await openEditMaterialDialog(user, 'Исходный материал');
    await user.clear(uploadTitleInput(dialog));
    await user.type(uploadTitleInput(dialog), 'Черновик замены');
    await user.upload(
      uploadFileInput(dialog),
      new File(['new body'], 'new-file.txt', { type: 'text/plain' }),
    );
    await user.click(saveMaterialButton(dialog));

    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(uploadTitleInput(dialog)).toHaveValue('Черновик замены');
    expect(controller.log.count('PATCH', '/materials/1001')).toBe(0);
    expect(controller.state.materials[0]).toMatchObject({
      title: 'Исходный материал',
      stored_file_id: 9001,
    });
    expect(controller.state.materials[0]?.file.original_filename).toBe('original.txt');
    expect(controller.log.paths('DELETE')).toEqual([]);
  });

  it('F08 leaves the old row and draft on second-step PATCH rejection without deleting the uploaded file', async () => {
    const user = userEvent.setup();
    const material = makeMaterial(LAUNCH_ID, 1001, {
      title: 'Исходный материал',
      stored_file_id: 9001,
      file: makeStoredFileSummary(9001, 'original.txt', 2_048),
    });
    const controller = serveContentWorkspace({ materials: [material] });

    controller.failNext('PATCH', '/materials/1001', () =>
      businessError(409, 'FILE_DELETION_PENDING', 'Файл находится в процессе удаления'),
    );

    renderContentWorkspace(materialsRoute);
    await expectMaterialsReady();
    await expectTextVisible('Исходный материал');

    const dialog = await openEditMaterialDialog(user, 'Исходный материал');
    await user.clear(uploadTitleInput(dialog));
    await user.type(uploadTitleInput(dialog), 'Материал после ошибки PATCH');
    await user.upload(
      uploadFileInput(dialog),
      new File(['replacement body'], 'replacement.txt', { type: 'text/plain' }),
    );
    await user.click(saveMaterialButton(dialog));

    await waitFor(() => expect(controller.log.count('PATCH', '/materials/1001')).toBe(1));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(uploadTitleInput(dialog)).toHaveValue('Материал после ошибки PATCH');
    expect(controller.state.materials[0]).toMatchObject({
      title: 'Исходный материал',
      stored_file_id: 9001,
    });
    expect(controller.state.materials[0]?.file.original_filename).toBe('original.txt');
    expect(controller.log.count('POST', '/stored-files')).toBe(1);
    expect(controller.state.storedFiles.find((file) => file.original_filename === 'replacement.txt')).toBeDefined();
    expect(controller.log.paths('DELETE')).toEqual([]);
    const firstPatch = controller.log.bodies('PATCH', '/materials/1001')[0];
    expect(firstPatch?.stored_file_id).toBe(
      controller.state.storedFiles.find((file) => file.original_filename === 'replacement.txt')?.id,
    );

    await user.click(within(dialog).getByRole('button', { name: /Отмена/i }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await expectTextVisible('Исходный материал');
    expect(controller.state.materials[0]?.file.original_filename).toBe('original.txt');
  });

  it('F08 downloads through the material endpoint and opens the returned URL in the browser seam', async () => {
    const user = userEvent.setup();
    const material = makeMaterial(LAUNCH_ID, 1001, { title: 'Скачиваемый материал' });
    const controller = serveContentWorkspace({ materials: [material] });
    const opened: string[] = [];

    vi.spyOn(window, 'open').mockImplementation((url) => {
      if (url) {
        opened.push(String(url));
      }

      return null;
    });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function capture(this: HTMLAnchorElement) {
      if (this.href) {
        opened.push(this.href);
      }
    });

    renderContentWorkspace(materialsRoute);
    await expectMaterialsReady();
    await expectTextVisible('Скачиваемый материал');

    const menu = await openWorkspaceMenu(user, 'Скачиваемый материал');
    await user.click(within(menu).getByRole('menuitem', { name: /Скачать|Загрузить файл/i }));

    await waitFor(() =>
      expect(controller.log.count('GET', '/materials/1001/download')).toBe(1),
    );
    await waitFor(() => expect(opened).toContain(downloadUrlFor(1001)));
    expect(controller.log.count('GET', `/stored-files/9001/download`)).toBe(0);
    expect(currentLocation()).toBe(materialsRoute);
  });

  it('F08 shows download failure and performs no browser navigation for an invalid response', async () => {
    const user = userEvent.setup();
    const material = makeMaterial(LAUNCH_ID, 1001, { title: 'Материал с ошибкой скачивания' });
    const controller = serveContentWorkspace({ materials: [material] });
    const opened: string[] = [];

    vi.spyOn(window, 'open').mockImplementation((url) => {
      if (url) {
        opened.push(String(url));
      }

      return null;
    });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function capture(this: HTMLAnchorElement) {
      if (this.href) {
        opened.push(this.href);
      }
    });
    controller.failNext('GET', '/materials/1001/download', () =>
      HttpResponse.json({ expires_in: 3600 }, { status: 200 }),
    );

    renderContentWorkspace(materialsRoute);
    await expectMaterialsReady();
    await expectTextVisible('Материал с ошибкой скачивания');

    const menu = await openWorkspaceMenu(user, 'Материал с ошибкой скачивания');
    await user.click(within(menu).getByRole('menuitem', { name: /Скачать|Загрузить файл/i }));

    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(controller.log.count('GET', '/materials/1001/download')).toBe(1);
    expect(opened).toEqual([]);
    expect(currentLocation()).toBe(materialsRoute);
  });

  it('F08 deletes a material after confirmation, preserves linked note context and never deletes files, sections or notes', async () => {
    const user = userEvent.setup();
    const section = makeSection(LAUNCH_ID, 301, { title: 'Теория' });
    const material = makeMaterial(LAUNCH_ID, 1001, {
      section_id: section.id,
      title: 'Лекция для удаления',
      stored_file_id: 9001,
      file: makeStoredFileSummary(9001, 'lecture.txt', 1_024),
    });
    const linkedNote = makeNote(LAUNCH_ID, 2001, {
      title: 'Заметка о лекции',
      material_id: material.id,
      section_id: section.id,
    });
    const controller = serveContentWorkspace({
      sections: [section],
      materials: [material],
      notes: [linkedNote],
    });

    renderContentWorkspace(materialsRoute);
    await expectMaterialsReady();
    await expectTextVisible('Лекция для удаления');

    let menu = await openWorkspaceMenu(user, 'Лекция для удаления');
    await user.click(within(menu).getByRole('menuitem', { name: /Удалить/i }));
    let dialog = await screen.findByRole('dialog');

    expect(dialog).toHaveTextContent('Лекция для удаления');
    expect(dialog).toHaveTextContent(/заметк/i);
    await user.click(within(dialog).getByRole('button', { name: /Отмена/i }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(controller.log.count('DELETE', '/materials/1001')).toBe(0);
    expect(controller.state.materials).toHaveLength(1);

    menu = await openWorkspaceMenu(user, 'Лекция для удаления');
    await user.click(within(menu).getByRole('menuitem', { name: /Удалить/i }));
    dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: /^Удалить/i }));

    await waitFor(() => expect(controller.state.materials).toHaveLength(0));
    expect(controller.log.count('DELETE', '/materials/1001')).toBe(1);
    expect(controller.log.count('DELETE', '/sections/301')).toBe(0);
    expect(controller.log.count('DELETE', '/notes/2001')).toBe(0);
    expect(controller.log.paths('DELETE').filter((path) => path.startsWith('/stored-files'))).toEqual([]);
    expect(controller.state.sections).toHaveLength(1);
    expect(controller.state.storedFiles.some((file) => file.id === 9001)).toBe(true);
    expect(controller.state.notes[0]).toMatchObject({ material_id: null, section_id: section.id });

    await clickWorkspaceTab(user, notesRoute, /Заметки/i);
    await expectTextVisible('Заметка о лекции');
    await user.click(await screen.findByText('Заметка о лекции'));
    await expectTextVisible('Теория');
    expect(screen.queryByText('Лекция для удаления')).toBeNull();
  });
});
