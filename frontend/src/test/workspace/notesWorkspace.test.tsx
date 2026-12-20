import { screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';

import {
  LAUNCH_ID,
  MODULE_ID,
  OTHER_LAUNCH_ID,
  WORKSPACE_ROUTES,
  businessError,
  clickWorkspaceTab,
  fixtureLaunch,
  fixtureOtherLaunch,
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
} from './contentWorkspaceFixtures';

async function expectNotesReady(): Promise<void> {
  expect(await screen.findByRole('heading', { name: /Заметк/i })).toBeInTheDocument();
}

async function expectTextVisible(text: string | RegExp): Promise<void> {
  expect((await screen.findAllByText(text)).length).toBeGreaterThan(0);
}

function allNoteActionButtons(name: RegExp): HTMLButtonElement[] {
  return screen.queryAllByRole('button', { name }) as HTMLButtonElement[];
}

async function openNoteDetail(
  user: ReturnType<typeof userEvent.setup>,
  title: string,
): Promise<void> {
  const titleElements = await screen.findAllByText(title);

  await user.click(titleElements[0] as HTMLElement);
}

async function triggerNoteAction(
  user: ReturnType<typeof userEvent.setup>,
  title: string,
  action: 'edit' | 'delete',
): Promise<void> {
  const itemName = action === 'edit' ? /Редактировать|Изменить/ : /Удалить/i;

  await openNoteDetail(user, title);

  try {
    const menu = await openWorkspaceMenu(user, title);
    const item = within(menu).queryByRole('menuitem', { name: itemName });

    if (item) {
      await user.click(item);

      return;
    }
  } catch {
    // Some layouts expose direct detail actions instead of a row menu.
  }

  const direct = allNoteActionButtons(itemName).filter((button) => {
    const name = button.getAttribute('aria-label') ?? button.textContent ?? '';

    return !/запуск|раздел|материал|модул/i.test(name);
  });

  if (direct.length === 0) {
    throw new Error(`Не найдено действие заметки ${String(itemName)}`);
  }

  await user.click(direct[direct.length - 1] as HTMLElement);
}

async function openEditNote(
  user: ReturnType<typeof userEvent.setup>,
  title: string,
): Promise<HTMLElement> {
  await triggerNoteAction(user, title, 'edit');

  return screen.findByRole('dialog');
}

async function openCreateNote(user: ReturnType<typeof userEvent.setup>): Promise<HTMLElement> {
  const buttons = await screen.findAllByRole('button', {
    name: /Новая заметка|Создать заметку|Добавить заметку/i,
  });

  await user.click(buttons[0] as HTMLElement);

  return screen.findByRole('dialog');
}

function noteTitleInput(dialog: HTMLElement): HTMLInputElement {
  return labelledControl(dialog, [/Название/i, /Заголовок/i], 'textbox') as HTMLInputElement;
}

function noteContentField(dialog: HTMLElement): HTMLTextAreaElement {
  return labelledControl(
    dialog,
    [/Что произошло/i, /Содержание/i, /Текст заметки/i, /Текст/i],
    'textbox',
  ) as HTMLTextAreaElement;
}

function noteProblemField(dialog: HTMLElement): HTMLTextAreaElement {
  return labelledControl(
    dialog,
    [/Проблема/i, /Трудность/i],
    'textbox',
  ) as HTMLTextAreaElement;
}

function noteSolutionField(dialog: HTMLElement): HTMLTextAreaElement {
  return labelledControl(
    dialog,
    [/Предлагаемое решение/i, /Решение/i],
    'textbox',
  ) as HTMLTextAreaElement;
}

function notePrioritySelect(dialog: HTMLElement): HTMLSelectElement {
  return labelledControl(dialog, [/Приоритет/i], 'combobox') as HTMLSelectElement;
}

function noteStatusSelect(dialog: HTMLElement): HTMLSelectElement {
  return labelledControl(dialog, [/Статус/i], 'combobox') as HTMLSelectElement;
}

function noteMaterialSelect(dialog: HTMLElement): HTMLSelectElement {
  return labelledControl(dialog, [/Материал/i], 'combobox') as HTMLSelectElement;
}

function noteSectionSelect(dialog: HTMLElement): HTMLSelectElement {
  return labelledControl(dialog, [/Раздел/i], 'combobox') as HTMLSelectElement;
}

function noteSubmitButton(dialog: HTMLElement): HTMLButtonElement {
  return within(dialog).getByRole('button', {
    name: /Создать|Сохранить|Добавить|Обновить|Повторить/i,
  }) as HTMLButtonElement;
}

async function openFilters(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  const toggle = screen.getByRole('button', { name: 'Фильтры' });

  if (toggle.getAttribute('aria-expanded') !== 'true') {
    await user.click(toggle);
  }

  await screen.findByRole('button', { name: 'Применить' });
}

async function applyFilters(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  await user.click(screen.getByRole('button', { name: 'Применить' }));
  await waitFor(() =>
    expect(screen.queryByRole('button', { name: 'Применить' })).toBeNull(),
  );
}

async function clickFilterChip(
  user: ReturnType<typeof userEvent.setup>,
  name: string,
): Promise<void> {
  await user.click(screen.getByRole('button', { name }));
}

async function resetFilters(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  const emptyReset = screen.queryByRole('button', { name: 'Сбросить фильтры' });

  if (emptyReset) {
    await user.click(emptyReset);

    return;
  }

  await openFilters(user);
  await user.click(screen.getByRole('button', { name: 'Сбросить' }));
  await waitFor(() =>
    expect(screen.queryByRole('button', { name: 'Применить' })).toBeNull(),
  );
}

describe('notes workspace — read, create, edit, delete and safety (F09)', () => {
  it('F09 shows a labelled notes loading state, an empty CTA and a retryable read error', async () => {
    const controller = serveContentWorkspace({ notes: [] });
    const releaseNotes = controller.deferNext('GET', `/launches/${String(LAUNCH_ID)}/notes`);

    const loadingView = renderContentWorkspace(notesRoute);

    expect(await screen.findByText(/Загрузк/i)).toBeInTheDocument();
    expect(screen.queryByText(/Пока нет заметок|Нет заметок|Заметок пока нет/i)).toBeNull();

    releaseNotes();

    await expectNotesReady();
    expect(
      await screen.findByText(/Пока нет заметок|Нет заметок|Заметок пока нет/i),
    ).toBeInTheDocument();
    expect(
      screen.getAllByRole('button', { name: /Новая заметка|Создать заметку|Добавить заметку/i }).length,
    ).toBeGreaterThanOrEqual(2);

    loadingView.unmount();
    const user = userEvent.setup();

    const failedController = serveContentWorkspace({
      notes: [makeNote(LAUNCH_ID, 2001, { title: 'Заметка после повтора' })],
    });
    failedController.failNext('GET', `/launches/${String(LAUNCH_ID)}/notes`, () =>
      HttpResponse.json({ detail: 'boom' }, { status: 500 }),
    );

    renderContentWorkspace(notesRoute);

    await expectNotesReady();
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.queryByText(/Пока нет заметок|Нет заметок|Заметок пока нет/i)).toBeNull();

    await user.click(screen.getByRole('button', { name: /Повторить/i }));

    await expectTextVisible('Заметка после повтора');
    expect(failedController.log.count('GET', `/launches/${String(LAUNCH_ID)}/notes`)).toBe(2);
  });

  it('F09 creates notes with and without materials, maps priorities/statuses and omits cause', async () => {
    const user = userEvent.setup();
    const section = makeSection(LAUNCH_ID, 301, { title: 'Теория' });
    const material = makeMaterial(LAUNCH_ID, 1001, {
      section_id: section.id,
      title: 'Презентация для заметки',
    });
    const otherLaunchMaterial = makeMaterial(OTHER_LAUNCH_ID, 1002, {
      title: 'Чужой материал',
    });
    const controller = serveContentWorkspace({
      launches: [fixtureLaunch, fixtureOtherLaunch],
      sections: [section],
      materials: [material],
      extraMaterials: [otherLaunchMaterial],
      notes: [],
    });

    renderContentWorkspace(notesRoute);
    await expectNotesReady();

    let dialog = await openCreateNote(user);

    expect(within(dialog).queryByLabelText(/Причин|cause/i)).toBeNull();
    expect(dialog).not.toHaveTextContent(/\bcause\b/i);
    const priority = notePrioritySelect(dialog);
    const status = noteStatusSelect(dialog);
    expect(priority).toHaveValue('medium');
    expect(status).toHaveValue('open');
    for (const option of within(priority).getAllByRole('option') as HTMLOptionElement[]) {
      expect((option.textContent ?? '').trim()).not.toBe(option.value);
    }
    for (const option of within(status).getAllByRole('option') as HTMLOptionElement[]) {
      expect((option.textContent ?? '').trim()).not.toBe(option.value);
    }

    await user.click(noteSubmitButton(dialog));
    expect(controller.log.count('POST', `/launches/${String(LAUNCH_ID)}/notes`)).toBe(0);
    expect(dialog).toHaveTextContent(/обязательн|заполн|название|содержание|заголовок/i);

    await user.clear(noteTitleInput(dialog));
    await user.type(noteTitleInput(dialog), 'Заметка без материала');
    await user.type(noteContentField(dialog), 'Текст без материала');
    await user.type(noteProblemField(dialog), 'Проблема без материала');
    await user.type(noteSolutionField(dialog), 'Решение без материала');
    await user.click(noteSubmitButton(dialog));

    await waitFor(() => expect(controller.state.notes).toHaveLength(1));
    const first = controller.state.notes[0];
    expect(first).toMatchObject({
      title: 'Заметка без материала',
      content: 'Текст без материала',
      problem_or_practice: 'Проблема без материала',
      proposed_solution: 'Решение без материала',
      priority: 'medium',
      status: 'open',
      material_id: null,
      section_id: null,
    });
    const firstBody = controller.log.bodies('POST', `/launches/${String(LAUNCH_ID)}/notes`)[0];
    expect(firstBody).not.toHaveProperty('cause');
    expect(firstBody?.title).toBe('Заметка без материала');
    expect(firstBody?.content).toBe('Текст без материала');
    expect(firstBody?.priority === undefined || firstBody?.priority === 'medium').toBe(true);
    expect(firstBody?.status === undefined || firstBody?.status === 'open').toBe(true);
    expect(firstBody?.material_id === undefined || firstBody?.material_id === null).toBe(true);
    await expectTextVisible('Заметка без материала');

    dialog = await openCreateNote(user);
    const materialSelect = noteMaterialSelect(dialog);
    const materialValues = (within(materialSelect).getAllByRole('option') as HTMLOptionElement[]).map(
      (option) => option.value,
    );
    expect(materialValues).toContain(String(material.id));
    expect(materialValues).not.toContain(String(otherLaunchMaterial.id));
    expect(notePrioritySelect(dialog)).toHaveValue('medium');
    expect(noteStatusSelect(dialog)).toHaveValue('open');

    await user.type(noteTitleInput(dialog), 'Заметка с материалом');
    await user.type(noteContentField(dialog), 'Текст с материалом');
    await user.type(noteProblemField(dialog), 'Проблема с материалом');
    await user.type(noteSolutionField(dialog), 'Решение с материалом');
    await user.selectOptions(notePrioritySelect(dialog), 'high');
    await user.selectOptions(noteStatusSelect(dialog), 'in_progress');
    await user.selectOptions(materialSelect, String(material.id));
    await user.click(noteSubmitButton(dialog));

    await waitFor(() => expect(controller.state.notes).toHaveLength(2));
    const second = controller.state.notes[1];
    expect(second).toMatchObject({
      title: 'Заметка с материалом',
      content: 'Текст с материалом',
      problem_or_practice: 'Проблема с материалом',
      proposed_solution: 'Решение с материалом',
      priority: 'high',
      status: 'in_progress',
      material_id: material.id,
    });
    const secondBody = controller.log.bodies('POST', `/launches/${String(LAUNCH_ID)}/notes`)[1];
    expect(secondBody).not.toHaveProperty('cause');
    expect(secondBody?.material_id).toBe(material.id);
    expect(secondBody?.priority).toBe('high');
    expect(secondBody?.status).toBe('in_progress');
    expect(controller.log.count('GET', `/launches/${String(OTHER_LAUNCH_ID)}/materials`)).toBe(0);

    await expectTextVisible('Заметка с материалом');
    await user.click(await screen.findByText('Заметка с материалом'));
    await expectTextVisible('Проблема с материалом');
    await expectTextVisible('Решение с материалом');
    await expectTextVisible(material.title);
  });

  it('F09 retains the create draft, shows safe typed link feedback and retries the failed mutation', async () => {
    const user = userEvent.setup();
    const section = makeSection(LAUNCH_ID, 301, { title: 'Теория' });
    const material = makeMaterial(LAUNCH_ID, 1001, {
      section_id: section.id,
      title: 'Материал для ошибки',
    });
    const controller = serveContentWorkspace({
      sections: [section],
      materials: [material],
      notes: [],
    });

    controller.failNext('POST', `/launches/${String(LAUNCH_ID)}/notes`, () =>
      businessError(404, 'MATERIAL_NOT_FOUND_IN_LAUNCH', 'Материал не относится к этому запуску', {
        field: 'material_id',
      }),
    );

    renderContentWorkspace(notesRoute);
    await expectNotesReady();

    const dialog = await openCreateNote(user);
    await user.type(noteTitleInput(dialog), 'Заметка с ошибкой ссылки');
    await user.type(noteContentField(dialog), 'Черновик содержания');
    await user.selectOptions(noteMaterialSelect(dialog), String(material.id));
    await user.click(noteSubmitButton(dialog));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/материал|запуск|не найден/i);
    expect(alert).not.toHaveTextContent(/ErrorCode|MATERIAL_NOT_FOUND_IN_LAUNCH/);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(noteTitleInput(dialog)).toHaveValue('Заметка с ошибкой ссылки');
    expect(noteContentField(dialog)).toHaveValue('Черновик содержания');
    expect(noteMaterialSelect(dialog)).toHaveValue(String(material.id));
    expect(controller.state.notes).toHaveLength(0);

    await user.click(noteSubmitButton(dialog));

    await waitFor(() => expect(controller.state.notes).toHaveLength(1));
    expect(controller.log.count('POST', `/launches/${String(LAUNCH_ID)}/notes`)).toBe(2);
    expect(controller.state.notes[0]?.title).toBe('Заметка с ошибкой ссылки');
    expect(controller.state.notes[0]?.material_id).toBe(material.id);
  });

  it('F09 edits only omitted-safe fields, clears a material link with explicit null, deletes after confirmation and returns to empty', async () => {
    const user = userEvent.setup();
    const section = makeSection(LAUNCH_ID, 301, { title: 'Теория' });
    const material = makeMaterial(LAUNCH_ID, 1001, {
      section_id: section.id,
      title: 'Материал для правки',
      stored_file_id: 9001,
      file: makeStoredFileSummary(9001, 'note-material.txt', 1_024),
    });
    const note = makeNote(LAUNCH_ID, 2001, {
      title: 'Исходная заметка',
      content: 'Исходное содержание',
      problem_or_practice: 'Исходная проблема',
      proposed_solution: 'Исходное решение',
      priority: 'high',
      status: 'in_progress',
      material_id: material.id,
      section_id: section.id,
    });
    const controller = serveContentWorkspace({
      sections: [section],
      materials: [material],
      notes: [note],
    });

    renderContentWorkspace(notesRoute);
    await expectNotesReady();
    await expectTextVisible('Исходная заметка');

    let dialog = await openEditNote(user, 'Исходная заметка');

    expect(noteTitleInput(dialog)).toHaveValue('Исходная заметка');
    expect(noteContentField(dialog)).toHaveValue('Исходное содержание');
    expect(noteProblemField(dialog)).toHaveValue('Исходная проблема');
    expect(noteSolutionField(dialog)).toHaveValue('Исходное решение');
    expect(notePrioritySelect(dialog)).toHaveValue('high');
    expect(noteStatusSelect(dialog)).toHaveValue('in_progress');
    expect(noteMaterialSelect(dialog)).toHaveValue(String(material.id));
    expect(within(dialog).queryByLabelText(/Причин|cause/i)).toBeNull();
    await user.clear(noteTitleInput(dialog));
    await user.type(noteTitleInput(dialog), 'Заголовок после правки');
    await user.click(noteSubmitButton(dialog));

    await waitFor(() => expect(controller.state.notes[0]?.title).toBe('Заголовок после правки'));
    const firstPatch = controller.log.bodies('PATCH', '/notes/2001')[0];
    expect(Object.keys(firstPatch ?? {})).toEqual(['title']);
    expect(firstPatch?.title).toBe('Заголовок после правки');
    expect(firstPatch).not.toHaveProperty('cause');
    expect(controller.state.notes[0]).toMatchObject({
      content: 'Исходное содержание',
      problem_or_practice: 'Исходная проблема',
      proposed_solution: 'Исходное решение',
      priority: 'high',
      status: 'in_progress',
      material_id: material.id,
    });
    await expectTextVisible('Заголовок после правки');
    expect(screen.queryByText('Исходная заметка')).toBeNull();

    dialog = await openEditNote(user, 'Заголовок после правки');
    const materialSelect = noteMaterialSelect(dialog);
    const noneOption = (within(materialSelect).getAllByRole('option') as HTMLOptionElement[]).find(
      (option) => option.value === '' || /без|не выбран/i.test(option.textContent ?? ''),
    );
    expect(noneOption).toBeDefined();
    await user.selectOptions(materialSelect, (noneOption as HTMLOptionElement).value);
    await user.click(noteSubmitButton(dialog));

    await waitFor(() => expect(controller.state.notes[0]?.material_id).toBeNull());
    const secondPatch = controller.log.bodies('PATCH', '/notes/2001')[1];
    expect(Object.keys(secondPatch ?? {})).toEqual(['material_id']);
    expect(Object.prototype.hasOwnProperty.call(secondPatch, 'material_id')).toBe(true);
    expect(secondPatch?.material_id).toBeNull();
    expect(secondPatch).not.toHaveProperty('cause');
    expect(controller.state.notes[0]?.title).toBe('Заголовок после правки');
    expect(controller.state.notes[0]?.content).toBe('Исходное содержание');

    await triggerNoteAction(user, 'Заголовок после правки', 'delete');
    let confirmDialog = await screen.findByRole('dialog');
    expect(confirmDialog).toHaveTextContent(/Заголовок после правки/i);
    await user.click(within(confirmDialog).getByRole('button', { name: /Отмена/i }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(controller.log.count('DELETE', '/notes/2001')).toBe(0);
    expect(controller.state.notes).toHaveLength(1);

    await triggerNoteAction(user, 'Заголовок после правки', 'delete');
    confirmDialog = await screen.findByRole('dialog');
    await user.click(within(confirmDialog).getByRole('button', { name: /^Удалить/i }));

    await waitFor(() => expect(controller.state.notes).toHaveLength(0));
    expect(controller.log.count('DELETE', '/notes/2001')).toBe(1);
    expect(controller.log.count('DELETE', '/materials/1001')).toBe(0);
    expect(controller.log.count('DELETE', '/sections/301')).toBe(0);
    expect(controller.log.paths('DELETE').filter((path) => path.startsWith('/stored-files'))).toEqual([]);
    expect(controller.state.materials).toHaveLength(1);
    expect(controller.state.sections).toHaveLength(1);
    expect(controller.state.storedFiles.some((file) => file.id === 9001)).toBe(true);
    await waitFor(() => expect(screen.queryByText('Заголовок после правки')).toBeNull());
    expect(
      await screen.findByText(/Пока нет заметок|Нет заметок|Заметок пока нет/i),
    ).toBeInTheDocument();
  });
});

describe('notes workspace — combined filters, detached links and launch isolation (F10)', () => {
  it('F10 combines status and priority filters, keeps the total on filtered-empty, resets and never mutates', async () => {
    const user = userEvent.setup();
    const controller = serveContentWorkspace({
      launches: [fixtureLaunch, fixtureOtherLaunch],
      notes: [
        makeNote(LAUNCH_ID, 2001, {
          title: 'Низкий открытый',
          priority: 'low',
          status: 'open',
        }),
        makeNote(LAUNCH_ID, 2002, {
          title: 'Высокий открытый',
          priority: 'high',
          status: 'open',
        }),
        makeNote(LAUNCH_ID, 2003, {
          title: 'Высокий завершённый',
          priority: 'high',
          status: 'done',
        }),
        makeNote(LAUNCH_ID, 2004, {
          title: 'Средний в работе',
          priority: 'medium',
          status: 'in_progress',
        }),
        makeNote(OTHER_LAUNCH_ID, 3001, {
          title: 'Заметка другого запуска',
          priority: 'high',
          status: 'open',
        }),
      ],
    });

    renderContentWorkspace(notesRoute);
    await expectNotesReady();

    for (const title of ['Низкий открытый', 'Высокий открытый', 'Высокий завершённый', 'Средний в работе']) {
      await expectTextVisible(title);
    }
    expect(screen.queryByText('Заметка другого запуска')).toBeNull();

    const filterToggle = screen.getByRole('button', { name: 'Фильтры' });

    expect(filterToggle).toBeEnabled();
    expect(filterToggle).toHaveAttribute('aria-expanded', 'false');
    filterToggle.focus();
    expect(filterToggle).toHaveFocus();

    await openFilters(user);
    const openChip = screen.getByRole('button', { name: 'Открыта' });
    const highChip = screen.getByRole('button', { name: 'Высокий' });

    expect(openChip).toBeEnabled();
    expect(highChip).toBeEnabled();
    openChip.focus();
    expect(openChip).toHaveFocus();
    highChip.focus();
    expect(highChip).toHaveFocus();

    await clickFilterChip(user, 'Открыта');
    await clickFilterChip(user, 'Высокий');
    await applyFilters(user);

    await expectTextVisible('Высокий открытый');
    expect(screen.queryByText('Низкий открытый')).toBeNull();
    expect(screen.queryByText('Высокий завершённый')).toBeNull();
    expect(screen.queryByText('Средний в работе')).toBeNull();

    await openFilters(user);
    await clickFilterChip(user, 'Решена');
    await clickFilterChip(user, 'Низкий');
    await applyFilters(user);

    expect(
      await screen.findByRole('heading', { name: 'По фильтрам ничего не найдено' }),
    ).toBeInTheDocument();
    expect(screen.queryAllByTestId(/^note-row-/)).toHaveLength(0);
    expect(controller.state.notes.filter((note) => note.launch_id === LAUNCH_ID)).toHaveLength(4);
    expect(screen.queryByText('Пока нет заметок')).toBeNull();

    await resetFilters(user);

    for (const title of ['Низкий открытый', 'Высокий открытый', 'Высокий завершённый', 'Средний в работе']) {
      await expectTextVisible(title);
    }

    await openFilters(user);
    await clickFilterChip(user, 'Открыта');
    await clickFilterChip(user, 'Низкий');
    await applyFilters(user);
    await expectTextVisible('Низкий открытый');
    expect(screen.queryByText('Высокий открытый')).toBeNull();

    await resetFilters(user);
    await expectTextVisible('Высокий открытый');

    expect(controller.log.paths('POST')).toEqual([]);
    expect(controller.log.paths('PATCH')).toEqual([]);
    expect(controller.log.paths('PUT')).toEqual([]);
    expect(controller.log.paths('DELETE')).toEqual([]);
    expect(controller.log.count('GET', `/launches/${String(OTHER_LAUNCH_ID)}/notes`)).toBe(0);
    expect(controller.state.notes.find((note) => note.title === 'Заметка другого запуска')?.launch_id).toBe(
      OTHER_LAUNCH_ID,
    );
  });

  it('F10 keeps notes listed and editable with null dead refs after material/section removal and preserves another launch', async () => {
    const user = userEvent.setup();
    const section = makeSection(LAUNCH_ID, 301, { title: 'Практика' });
    const material = makeMaterial(LAUNCH_ID, 1001, {
      section_id: section.id,
      title: 'Материал для удаления',
      stored_file_id: 9001,
      file: makeStoredFileSummary(9001, 'detached.txt', 1_024),
    });
    const linkedNote = makeNote(LAUNCH_ID, 2001, {
      title: 'Связанная заметка',
      content: 'Содержимое связанной заметки',
      material_id: material.id,
      section_id: section.id,
    });
    const otherNote = makeNote(OTHER_LAUNCH_ID, 3001, {
      title: 'Заметка другого запуска',
    });
    const controller = serveContentWorkspace({
      launches: [fixtureLaunch, fixtureOtherLaunch],
      sections: [section],
      materials: [material],
      notes: [linkedNote, otherNote],
    });

    renderContentWorkspace(notesRoute);
    await expectNotesReady();
    await expectTextVisible('Связанная заметка');

    await clickWorkspaceTab(user, materialsRoute, /Материалы/i);
    await expectTextVisible(section.title);
    await expectTextVisible(material.title);

    const sectionMenu = await openWorkspaceMenu(user, section.title);
    await user.click(within(sectionMenu).getByRole('menuitem', { name: /Удалить/i }));
    const deleteDialog = await screen.findByRole('dialog');
    await user.click(within(deleteDialog).getByRole('button', { name: /^Удалить/i }));

    await waitFor(() => expect(controller.state.sections).toHaveLength(0));
    expect(controller.state.notes.find((note) => note.id === linkedNote.id)).toMatchObject({
      material_id: null,
      section_id: null,
    });

    await clickWorkspaceTab(user, notesRoute, /Заметки/i);
    await expectNotesReady();
    await expectTextVisible('Связанная заметка');

    const dialog = await openEditNote(user, 'Связанная заметка');
    expect(noteTitleInput(dialog)).toHaveValue('Связанная заметка');
    const materialSelect = noteMaterialSelect(dialog);
    expect(materialSelect).toHaveValue('');
    const sectionSelect = (() => {
      try {
        return noteSectionSelect(dialog);
      } catch {
        return null;
      }
    })();

    if (sectionSelect) {
      const sectionValues = (within(sectionSelect).getAllByRole('option') as HTMLOptionElement[]).map(
        (option) => option.value,
      );
      expect(sectionValues).not.toContain(String(section.id));
    }
    await user.clear(noteTitleInput(dialog));
    await user.type(noteTitleInput(dialog), 'Заметка после удаления раздела');
    await user.click(noteSubmitButton(dialog));

    await waitFor(() =>
      expect(controller.state.notes.find((note) => note.id === linkedNote.id)?.title).toBe(
        'Заметка после удаления раздела',
      ),
    );
    const patch = controller.log.bodies('PATCH', '/notes/2001')[0];
    expect(patch).not.toHaveProperty('material_id');
    expect(patch).not.toHaveProperty('section_id');
    expect(patch).not.toHaveProperty('cause');
    expect(controller.state.notes.find((note) => note.id === linkedNote.id)).toMatchObject({
      material_id: null,
      section_id: null,
      title: 'Заметка после удаления раздела',
    });
    expect(controller.state.notes.find((note) => note.id === otherNote.id)?.title).toBe(
      'Заметка другого запуска',
    );
    expect(controller.state.storedFiles.some((file) => file.id === 9001)).toBe(true);
    expect(controller.log.count('DELETE', '/notes/2001')).toBe(0);
    expect(controller.log.paths('DELETE').filter((path) => path.startsWith('/stored-files'))).toEqual([]);
    await expectTextVisible('Заметка после удаления раздела');
  });

  it('F10 never shows stale notes of one launch in another launch after deleting the first launch', async () => {
    const user = userEvent.setup();
    const removedNote = makeNote(LAUNCH_ID, 2001, { title: 'Заметка удаляемого запуска' });
    const survivingNote = makeNote(OTHER_LAUNCH_ID, 3001, {
      title: 'Заметка другого запуска',
    });
    const controller = serveContentWorkspace({
      launches: [fixtureLaunch, fixtureOtherLaunch],
      notes: [removedNote, survivingNote],
    });

    renderContentWorkspace(`/modules/${String(MODULE_ID)}?view=cards`);

    await screen.findByTestId(`launch-card-${LAUNCH_ID}`);
    const firstLaunchLink = (await screen.findAllByRole('link')).find((link) =>
      (link.getAttribute('href') ?? '').includes(`/launches/${String(LAUNCH_ID)}`),
    );
    expect(firstLaunchLink).toBeDefined();
    await user.click(firstLaunchLink as HTMLElement);
    await expectTextVisible('Запуск 10');

    const launchMenu = await openWorkspaceMenu(user, 'Запуск 10');
    await user.click(within(launchMenu).getByRole('menuitem', { name: /Удалить запуск/i }));
    const confirmDelete = await screen.findByRole('dialog');
    await user.click(within(confirmDelete).getByRole('button', { name: /^Удалить запуск/i }));

    await waitFor(() => expect(controller.state.launches.some((launch) => launch.id === LAUNCH_ID)).toBe(false));
    expect(controller.log.count('DELETE', `/launches/${String(LAUNCH_ID)}`)).toBe(1);
    expect(controller.log.paths('DELETE').filter((path) => path.startsWith('/stored-files'))).toEqual([]);

    let secondLaunchLink: HTMLElement | undefined;
    await waitFor(() => {
      secondLaunchLink = screen.queryAllByRole('link').find((link) =>
        (link.getAttribute('href') ?? '').includes(`/launches/${String(OTHER_LAUNCH_ID)}`),
      );
      expect(secondLaunchLink).toBeDefined();
    });
    await user.click(secondLaunchLink as HTMLElement);
    await expectTextVisible('Запуск 20');

    await clickWorkspaceTab(
      user,
      WORKSPACE_ROUTES.notes(MODULE_ID, OTHER_LAUNCH_ID),
      /Заметки/i,
    );
    await expectNotesReady();
    await expectTextVisible('Заметка другого запуска');
    expect(screen.queryByText('Заметка удаляемого запуска')).toBeNull();
    expect(controller.state.notes.some((note) => note.id === removedNote.id)).toBe(false);
    expect(controller.state.notes.some((note) => note.id === survivingNote.id)).toBe(true);
  });
});
