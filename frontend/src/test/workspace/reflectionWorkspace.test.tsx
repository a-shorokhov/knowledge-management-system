import { screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';

import {
  LAUNCH_ID,
  fixtureLaunch,
  labelledControl,
  makeMaterial,
  makeNote,
  makeReflection,
  makeSection,
  makeStoredFileSummary,
  openWorkspaceMenu,
  reflectionRoute,
  renderContentWorkspace,
  serveContentWorkspace,
  validationError,
} from './contentWorkspaceFixtures';

async function expectReflectionReady(): Promise<void> {
  expect(await screen.findByRole('heading', { name: /Рефлекси/i })).toBeInTheDocument();
}

async function expectTextVisible(text: string | RegExp): Promise<void> {
  expect((await screen.findAllByText(text)).length).toBeGreaterThan(0);
}

function mainRegion(): HTMLElement {
  return screen.getByRole('main') as HTMLElement;
}

function reflectionTextareas(): HTMLTextAreaElement[] {
  return screen
    .queryAllByRole('textbox')
    .filter((element) => element.tagName === 'TEXTAREA') as HTMLTextAreaElement[];
}

function reflectionField(pattern: RegExp, index: number): HTMLTextAreaElement {
  try {
    return labelledControl(mainRegion(), [pattern], 'textbox') as HTMLTextAreaElement;
  } catch {
    const fields = reflectionTextareas();

    expect(fields).toHaveLength(4);

    return fields[index] as HTMLTextAreaElement;
  }
}

function whatWentWellField(): HTMLTextAreaElement {
  return reflectionField(/Что.*(получилось|удалось|прошло)|Успех|Хорошо/i, 0);
}

function recurringProblemsField(): HTMLTextAreaElement {
  return reflectionField(/Проблем/i, 1);
}

function materialsToUpdateField(): HTMLTextAreaElement {
  return reflectionField(/Материал/i, 2);
}

function decisionsToKeepField(): HTMLTextAreaElement {
  return reflectionField(/Решен/i, 3);
}

async function openReflectionEdit(
  user: ReturnType<typeof userEvent.setup>,
): Promise<void> {
  const editButton = await screen.findByRole('button', {
    name: /Редактировать|Заполнить/i,
  });

  await user.click(editButton);
  await screen.findByRole('button', { name: /Сохранить|Обновить/i });
}

function saveReflectionButton(): HTMLButtonElement {
  return screen.getByRole('button', {
    name: /Сохранить|Обновить|Повторить/i,
  }) as HTMLButtonElement;
}

describe('reflection workspace — read, full replace, cancel, retry and header delete (F11)', () => {
  it('F11 reads an all-null empty reflection with an edit action and writes nothing on GET', async () => {
    const controller = serveContentWorkspace({ reflections: {} });

    renderContentWorkspace(reflectionRoute);
    await expectReflectionReady();

    expect(
      await screen.findByText(/Пока нет рефлексии|Рефлексия ещё не заполнена|Рефлексия не заполнена|Нет записей|Заполните рефлексию/i),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /Редактировать|Заполнить/i }),
    ).toBeInTheDocument();
    expect(controller.log.count('GET', `/launches/${String(LAUNCH_ID)}/reflection`)).toBe(1);
    expect(controller.log.paths('POST')).toEqual([]);
    expect(controller.log.paths('PUT')).toEqual([]);
    expect(controller.log.paths('PATCH')).toEqual([]);
    expect(controller.log.paths('DELETE')).toEqual([]);
    expect(controller.state.reflections).toEqual({});
  });

  it('F11 renders all four values, preserves untouched fields in a full PUT, clears one intentionally and survives reload', async () => {
    const user = userEvent.setup();
    const original = makeReflection(LAUNCH_ID, {
      what_went_well: 'Получилось: студенты были активны',
      recurring_problems: 'Проблема: не хватило времени',
      materials_to_update: 'Обновить презентацию',
      decisions_to_keep: 'Сохранить проектную работу',
      created_at: '2026-02-01T10:00:00Z',
      updated_at: '2026-02-01T10:00:00Z',
    });
    const controller = serveContentWorkspace({
      reflections: { [LAUNCH_ID]: original },
    });

    const view = renderContentWorkspace(reflectionRoute);
    await expectReflectionReady();

    await expectTextVisible(original.what_went_well as string);
    await expectTextVisible(original.recurring_problems as string);
    await expectTextVisible(original.materials_to_update as string);
    await expectTextVisible(original.decisions_to_keep as string);

    await openReflectionEdit(user);
    expect(whatWentWellField()).toHaveValue(original.what_went_well);
    expect(recurringProblemsField()).toHaveValue(original.recurring_problems);
    expect(materialsToUpdateField()).toHaveValue(original.materials_to_update);
    expect(decisionsToKeepField()).toHaveValue(original.decisions_to_keep);

    await user.clear(recurringProblemsField());
    await user.type(recurringProblemsField(), 'Черновик, который отменяем');
    await user.click(screen.getByRole('button', { name: /Отмена/i }));

    await waitFor(() =>
      expect(screen.queryByRole('button', { name: /Отмена/i })).not.toBeInTheDocument(),
    );
    expect(controller.log.count('PUT', `/launches/${String(LAUNCH_ID)}/reflection`)).toBe(0);
    await expectTextVisible(original.recurring_problems as string);

    await openReflectionEdit(user);
    await user.clear(recurringProblemsField());
    await user.type(recurringProblemsField(), 'Проблема: не хватило времени и темпа');
    await user.clear(decisionsToKeepField());
    await user.click(saveReflectionButton());

    await waitFor(() =>
      expect(controller.state.reflections[LAUNCH_ID]?.recurring_problems).toBe(
        'Проблема: не хватило времени и темпа',
      ),
    );
    const putBodies = controller.log.bodies(
      'PUT',
      `/launches/${String(LAUNCH_ID)}/reflection`,
    );
    expect(putBodies).toHaveLength(1);
    const body = putBodies[0];
    expect(Object.keys(body ?? {}).sort()).toEqual([
      'decisions_to_keep',
      'materials_to_update',
      'recurring_problems',
      'what_went_well',
    ]);
    expect(body?.what_went_well).toBe(original.what_went_well);
    expect(body?.materials_to_update).toBe(original.materials_to_update);
    expect(body?.recurring_problems).toBe('Проблема: не хватило времени и темпа');
    expect(body?.decisions_to_keep).toBeNull();
    expect(controller.log.paths('POST')).toEqual([]);
    expect(controller.log.paths('PATCH')).toEqual([]);
    await expectTextVisible('Проблема: не хватило времени и темпа');
    expect(screen.queryByText(original.decisions_to_keep as string)).toBeNull();

    view.unmount();
    renderContentWorkspace(reflectionRoute);
    await expectReflectionReady();

    await expectTextVisible(original.what_went_well as string);
    await expectTextVisible(original.materials_to_update as string);
    await expectTextVisible('Проблема: не хватило времени и темпа');
    expect(screen.queryByText(original.decisions_to_keep as string)).toBeNull();
    expect(controller.log.count('GET', `/launches/${String(LAUNCH_ID)}/reflection`)).toBe(2);
    expect(controller.log.count('PUT', `/launches/${String(LAUNCH_ID)}/reflection`)).toBe(1);
    expect(controller.log.paths('POST')).toEqual([]);
    expect(controller.log.paths('PATCH')).toEqual([]);
  });

  it('F11 retains the draft after validation and 503 failures, then retries the full PUT without POST or PATCH', async () => {
    const user = userEvent.setup();
    const original = makeReflection(LAUNCH_ID, {
      what_went_well: 'Исходное достижение',
      recurring_problems: 'Исходная проблема',
      materials_to_update: 'Исходные материалы',
      decisions_to_keep: 'Исходное решение',
    });
    const controller = serveContentWorkspace({
      reflections: { [LAUNCH_ID]: original },
    });

    controller.failNext('PUT', `/launches/${String(LAUNCH_ID)}/reflection`, () =>
      validationError(422, [
        {
          loc: ['body', 'what_went_well'],
          msg: 'Некорректное значение',
          type: 'string_type',
        },
      ]),
    );
    controller.failNext('PUT', `/launches/${String(LAUNCH_ID)}/reflection`, () =>
      HttpResponse.json({ detail: 'service unavailable' }, { status: 503 }),
    );

    renderContentWorkspace(reflectionRoute);
    await expectReflectionReady();
    await openReflectionEdit(user);

    await user.clear(whatWentWellField());
    await user.type(whatWentWellField(), 'Черновик, который сохранится после повторов');
    await user.click(saveReflectionButton());

    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(whatWentWellField()).toHaveValue('Черновик, который сохранится после повторов');
    expect(controller.log.count('PUT', `/launches/${String(LAUNCH_ID)}/reflection`)).toBe(1);
    expect(controller.state.reflections[LAUNCH_ID]?.what_went_well).toBe(original.what_went_well);
    expect(controller.log.paths('POST')).toEqual([]);
    expect(controller.log.paths('PATCH')).toEqual([]);

    await user.click(saveReflectionButton());

    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(whatWentWellField()).toHaveValue('Черновик, который сохранится после повторов');
    expect(controller.log.count('PUT', `/launches/${String(LAUNCH_ID)}/reflection`)).toBe(2);
    expect(controller.state.reflections[LAUNCH_ID]?.what_went_well).toBe(original.what_went_well);
    expect(controller.log.paths('POST')).toEqual([]);
    expect(controller.log.paths('PATCH')).toEqual([]);

    await user.click(saveReflectionButton());

    await waitFor(() =>
      expect(controller.state.reflections[LAUNCH_ID]?.what_went_well).toBe(
        'Черновик, который сохранится после повторов',
      ),
    );
    expect(controller.log.count('PUT', `/launches/${String(LAUNCH_ID)}/reflection`)).toBe(3);
    const bodies = controller.log.bodies('PUT', `/launches/${String(LAUNCH_ID)}/reflection`);
    expect(bodies).toHaveLength(3);
    expect(bodies[0]?.recurring_problems).toBe(original.recurring_problems);
    expect(bodies[1]?.recurring_problems).toBe(original.recurring_problems);
    expect(bodies[2]?.recurring_problems).toBe(original.recurring_problems);
    expect(bodies[2]?.what_went_well).toBe('Черновик, который сохранится после повторов');
    expect(controller.log.paths('POST')).toEqual([]);
    expect(controller.log.paths('PATCH')).toEqual([]);
  });

  it('F11 deletes the launch from the reflection tab through the real launch cascade without physical file deletion', async () => {
    const user = userEvent.setup();
    const section = makeSection(LAUNCH_ID, 301, { title: 'Раздел запуска' });
    const material = makeMaterial(LAUNCH_ID, 1001, {
      section_id: section.id,
      title: 'Материал запуска',
      stored_file_id: 9001,
      file: makeStoredFileSummary(9001, 'keep-me.txt', 2_048),
    });
    const note = makeNote(LAUNCH_ID, 2001, {
      title: 'Заметка запуска',
      material_id: material.id,
      section_id: section.id,
    });
    const controller = serveContentWorkspace({
      launches: [fixtureLaunch],
      sections: [section],
      materials: [material],
      notes: [note],
      reflections: {
        [LAUNCH_ID]: makeReflection(LAUNCH_ID, {
          what_went_well: 'Будет удалено вместе с запуском',
        }),
      },
    });

    renderContentWorkspace(reflectionRoute);
    await expectReflectionReady();
    await expectTextVisible('Будет удалено вместе с запуском');

    const menu = await openWorkspaceMenu(user, 'Запуск 10');
    await user.click(within(menu).getByRole('menuitem', { name: /Удалить запуск/i }));
    const dialog = await screen.findByRole('dialog');

    expect(dialog).toHaveTextContent('Запуск 10');
    expect(dialog).toHaveTextContent(/заметк/i);
    await user.click(within(dialog).getByRole('button', { name: /^Удалить запуск/i }));

    await waitFor(() =>
      expect(controller.state.launches.some((launch) => launch.id === LAUNCH_ID)).toBe(false),
    );
    expect(controller.log.paths('DELETE')).toEqual([`/launches/${String(LAUNCH_ID)}`]);
    expect(controller.log.paths('POST')).toEqual([]);
    expect(controller.log.paths('PATCH')).toEqual([]);
    expect(controller.state.sections).toHaveLength(0);
    expect(controller.state.materials).toHaveLength(0);
    expect(controller.state.notes).toHaveLength(0);
    expect(controller.state.reflections[LAUNCH_ID]).toBeUndefined();
    expect(controller.state.storedFiles.some((file) => file.id === 9001)).toBe(true);
  });
});
