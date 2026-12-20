import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';

import { server } from '../server';
import {
  API,
  LAUNCH_ID,
  businessError,
  currentLocation,
  deferred,
  formRoute,
  makeDesignDocument,
  makeDesignResponse,
  renderWorkspace,
  serveWorkspace,
} from './workspaceFixtures';

function main(): HTMLElement {
  return screen.getByRole('main');
}

type FormControl = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;

function isFormControl(element: HTMLElement): element is FormControl {
  return (
    element instanceof HTMLInputElement ||
    element instanceof HTMLTextAreaElement ||
    element instanceof HTMLSelectElement
  );
}

function fieldByAnyLabel(patterns: RegExp[]): FormControl {
  for (const pattern of patterns) {
    const matches = screen.queryAllByLabelText(pattern);

    if (matches.length > 0) {
      const element = matches[0];

      if (element && isFormControl(element)) {
        return element;
      }
    }
  }

  throw new Error(`no field matched ${patterns.map((pattern) => pattern.source).join(', ')}`);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

async function findTab(name: string | RegExp): Promise<HTMLElement> {
  const matcher =
    typeof name === 'string' ? new RegExp(`^(?:\\d+\\.\\s*)?${escapeRegExp(name)}$`) : name;

  await waitFor(() => {
    expect(screen.queryByRole('tab', { name: matcher }) ?? screen.queryByRole('link', { name: matcher })).not.toBeNull();
  });

  return screen.queryByRole('tab', { name: matcher }) ?? screen.getByRole('link', { name: matcher });
}

async function clickMainTab(user: ReturnType<typeof userEvent.setup>, name: string): Promise<void> {
  await user.click(await findTab(name));
}

async function startEditing(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  await user.click(await within(main()).findByRole('button', { name: 'Редактировать' }));
  await waitFor(() =>
    expect(within(main()).getByRole('button', { name: 'Сохранить' })).toBeInTheDocument(),
  );
}

async function fillControl(
  user: ReturnType<typeof userEvent.setup>,
  control: FormControl,
  value: string,
): Promise<void> {
  await user.clear(control);
  await user.type(control, value);
}

function saveButton(): HTMLButtonElement {
  const button = within(main())
    .getAllByRole('button')
    .find(
      (candidate) =>
        /^(Сохранить|Повторить)/.test((candidate.textContent ?? '').trim()) &&
        !candidate.hasAttribute('disabled'),
    );

  if (!(button instanceof HTMLButtonElement)) {
    throw new Error('design save button is missing');
  }

  return button;
}

function retryOrSaveButton(): HTMLButtonElement {
  const button = within(main())
    .getAllByRole('button')
    .find(
      (candidate) =>
        /^(Повторить|Сохранить)/.test((candidate.textContent ?? '').trim()) &&
        !candidate.hasAttribute('disabled'),
    );

  if (!(button instanceof HTMLButtonElement)) {
    throw new Error('design retry/save button is missing');
  }

  return button;
}

function learningOutcomeControls(): FormControl[] {
  const matches = screen
    .queryAllByLabelText(/Результат обучения/i)
    .filter((element): element is FormControl => isFormControl(element));

  if (matches.length > 0) {
    return matches;
  }

  return [fieldByAnyLabel([/Результаты обучения/i])];
}

async function setLearningOutcomes(
  user: ReturnType<typeof userEvent.setup>,
  values: [string, string],
): Promise<void> {
  const controls = learningOutcomeControls();

  if (controls.length >= 2) {
    await fillControl(user, controls[0] as FormControl, values[0]);
    await fillControl(user, controls[1] as FormControl, values[1]);

    return;
  }

  const [control] = controls;

  if (!control) {
    throw new Error('learning outcome control is missing');
  }

  fireEvent.change(control, { target: { value: values.join('\n') } });
}

async function addStage(
  user: ReturnType<typeof userEvent.setup>,
  activity: string,
  result: string,
): Promise<void> {
  const addButton = within(main()).getByRole('button', { name: /^(Этап|Добавить этап)$/ });

  await user.click(addButton);

  const dialog = await screen.findByRole('dialog', { name: /этап/i });
  const activityField = within(dialog).getByLabelText(/Деятельность|Студенческая активность|Активность/i);
  const resultField = within(dialog).getByLabelText(/Ожидаемый результат|Промежуточный результат/i);

  await user.type(activityField, activity);
  await user.type(resultField, result);

  const confirm = within(dialog).getByRole('button', {
    name: /^(Добавить|Сохранить|Готово|Применить)( этап)?$/i,
  });

  await user.click(confirm);
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
}

const BASE_DESIGN = makeDesignDocument();

describe('launch design document (F04)', () => {
  it('shows a labelled read state and accessible tabs for template version 1', async () => {
    const gate = deferred<Response>();
    const controller = serveWorkspace({
      design: { [LAUNCH_ID]: makeDesignResponse(LAUNCH_ID, makeDesignDocument()) },
    });

    server.use(http.get(`${API}/launches/${LAUNCH_ID}/design`, async () => gate.promise));

    renderWorkspace(formRoute());

    const loading = await within(main()).findByText(/Загрузка.*формы|Загрузка формы/i);

    expect(loading.closest('[role="status"]')).not.toBeNull();

    for (const tab of [
      'Основные сведения',
      'Форма запуска',
      'Разделы и материалы',
      'Заметки',
      'Рефлексия',
      'Паспорт',
      'Образовательный замысел',
      'Проект',
    ]) {
      await findTab(tab);
    }

    await act(async () => {
      gate.resolve(HttpResponse.json(makeDesignResponse(LAUNCH_ID, makeDesignDocument())));
      await gate.promise;
    });

    expect(await findTab('Паспорт')).toHaveAttribute('aria-selected', 'true');
    expect(await within(main()).findByText('Дополнительное образование')).toBeInTheDocument();
    expect(within(main()).getByText('Студенты 2 курса')).toBeInTheDocument();
    expect(within(main()).getByRole('button', { name: 'Редактировать' })).toBeInTheDocument();
    expect(within(main()).queryByRole('textbox')).toBeNull();
    expect(within(main()).queryByRole('combobox')).toBeNull();
    expect(within(main()).queryByRole('spinbutton')).toBeNull();
    expect(controller.log.paths('PATCH')).toEqual([]);
    expect(controller.designPuts).toHaveLength(0);
    expect(controller.log.count('GET', '/launch-design/template')).toBeLessThanOrEqual(1);
  });

  it('full_document_save_preserves_other_tabs_and_stage_order', async () => {
    const user = userEvent.setup();
    const controller = serveWorkspace({
      design: { [LAUNCH_ID]: makeDesignResponse(LAUNCH_ID, makeDesignDocument()) },
    });
    const view = renderWorkspace(formRoute());

    await findTab('Паспорт');
    expect(await within(main()).findByText('Дополнительное образование')).toBeInTheDocument();
    await startEditing(user);

    // Save the first tab before ever visiting the other two: their loaded server
    // values must not be replaced by empty, uninitialized tab drafts.
    await user.selectOptions(fieldByAnyLabel([/Тип модуля/]), 'mixed');
    await fillControl(user, fieldByAnyLabel([/Продолжительность.*недел|Недель/i]), '10');
    await fillControl(user, fieldByAnyLabel([/Целевая аудитория/i]), 'Обновлённая аудитория');
    await fillControl(user, fieldByAnyLabel([/Категория/]), '');
    await user.click(saveButton());

    await waitFor(() => expect(controller.designPuts).toHaveLength(1));
    expect(controller.designPuts[0]?.launchId).toBe(LAUNCH_ID);
    expect(controller.designPuts[0]?.body).toEqual({
      template_version: 1,
      data: {
        passport: {
          module_type: 'mixed',
          annotation: BASE_DESIGN.passport?.annotation,
          target_audience: 'Обновлённая аудитория',
          duration_weeks: 10,
          duration_academic_hours: BASE_DESIGN.passport?.duration_academic_hours,
          delivery_format: BASE_DESIGN.passport?.delivery_format,
          language: BASE_DESIGN.passport?.language,
          planned_capacity: BASE_DESIGN.passport?.planned_capacity,
        },
        educational_concept: BASE_DESIGN.educational_concept,
        project: BASE_DESIGN.project,
      },
    });
    expect(controller.designPuts[0]?.body).not.toMatchObject({
      data: { passport: { category: expect.anything() } },
    });
    expect(controller.log.paths('PATCH')).toEqual([]);

    // Tab navigation alone must not persist data or mutate the last saved document.
    await clickMainTab(user, 'Образовательный замысел');
    await clickMainTab(user, 'Проект');
    await clickMainTab(user, 'Паспорт');
    expect(controller.designPuts).toHaveLength(1);
    expect(controller.log.paths('PUT')).toHaveLength(1);

    // Concept: edit text and two ordered learning outcomes.
    await clickMainTab(user, 'Образовательный замысел');
    await startEditing(user);
    await fillControl(user, fieldByAnyLabel([/^(Образовательная цель|Цель обучения)$/]), 'Новая цель запуска');
    await setLearningOutcomes(user, ['Яблоко — первый результат', 'Абрикос — второй результат']);
    await user.click(saveButton());

    await waitFor(() => expect(controller.designPuts).toHaveLength(2));
    expect(controller.designPuts[1]?.body).toEqual({
      template_version: 1,
      data: {
        passport: {
          module_type: 'mixed',
          annotation: BASE_DESIGN.passport?.annotation,
          target_audience: 'Обновлённая аудитория',
          duration_weeks: 10,
          duration_academic_hours: BASE_DESIGN.passport?.duration_academic_hours,
          delivery_format: BASE_DESIGN.passport?.delivery_format,
          language: BASE_DESIGN.passport?.language,
          planned_capacity: BASE_DESIGN.passport?.planned_capacity,
        },
        educational_concept: {
          relevance: BASE_DESIGN.educational_concept?.relevance,
          goal: 'Новая цель запуска',
          learning_outcomes: ['Яблоко — первый результат', 'Абрикос — второй результат'],
          prerequisites: BASE_DESIGN.educational_concept?.prerequisites,
          success_criteria: BASE_DESIGN.educational_concept?.success_criteria,
        },
        project: BASE_DESIGN.project,
      },
    });
    expect(controller.log.paths('PATCH')).toEqual([]);

    // Project: nullable partner cleared to null, work format changed, stage modal
    // cancel cancels without changing data, then confirming adds an ordered stage.
    await clickMainTab(user, 'Проект');
    await startEditing(user);
    await fillControl(user, fieldByAnyLabel([/Партн[её]р/i]), '');
    await user.selectOptions(fieldByAnyLabel([/Формат работы/i]), 'team');

    await user.click(within(main()).getByRole('button', { name: 'Меню этапа 1' }));
    const stageMenu = await screen.findByRole('menu');
    await user.click(
      within(stageMenu).getByRole('menuitem', { name: 'Редактировать этап' }),
    );

    const cancelDialog = await screen.findByRole('dialog', { name: /этап/i });
    const activity = within(cancelDialog).getByLabelText(/Деятельность|Студенческая активность|Активность/i);
    await user.clear(activity);
    await user.type(activity, 'Отменённое изменение этапа');
    await user.click(within(cancelDialog).getByRole('button', { name: 'Отмена' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(controller.designPuts).toHaveLength(2);
    expect(main()).not.toHaveTextContent('Отменённое изменение этапа');

    await addStage(user, 'Финальная защита', 'Презентация решения');
    await user.click(saveButton());

    await waitFor(() => expect(controller.designPuts).toHaveLength(3));
    expect(controller.designPuts[2]?.body).toEqual({
      template_version: 1,
      data: {
        passport: {
          module_type: 'mixed',
          annotation: BASE_DESIGN.passport?.annotation,
          target_audience: 'Обновлённая аудитория',
          duration_weeks: 10,
          duration_academic_hours: BASE_DESIGN.passport?.duration_academic_hours,
          delivery_format: BASE_DESIGN.passport?.delivery_format,
          language: BASE_DESIGN.passport?.language,
          planned_capacity: BASE_DESIGN.passport?.planned_capacity,
        },
        educational_concept: {
          relevance: BASE_DESIGN.educational_concept?.relevance,
          goal: 'Новая цель запуска',
          learning_outcomes: ['Яблоко — первый результат', 'Абрикос — второй результат'],
          prerequisites: BASE_DESIGN.educational_concept?.prerequisites,
          success_criteria: BASE_DESIGN.educational_concept?.success_criteria,
        },
        project: {
          task: BASE_DESIGN.project?.task,
          context: BASE_DESIGN.project?.context,
          partner: null,
          expected_output: BASE_DESIGN.project?.expected_output,
          work_format: 'team',
          stages: [
            {
              position: 0,
              student_activity: 'Исследование',
              intermediate_result: 'Аналитическая записка',
            },
            {
              position: 1,
              student_activity: 'Прототипирование',
              intermediate_result: 'Демонстрация',
            },
            {
              position: 2,
              student_activity: 'Финальная защита',
              intermediate_result: 'Презентация решения',
            },
          ],
        },
      },
    });
    expect(controller.log.paths('PATCH')).toEqual([]);

    // Reload from the persisted server document and verify every tab sees saves.
    view.unmount();
    renderWorkspace(formRoute());
    await findTab('Паспорт');

    expect(await within(main()).findByText('Обновлённая аудитория')).toBeInTheDocument();
    await startEditing(user);
    expect(fieldByAnyLabel([/Тип модуля/i])).toHaveValue('mixed');
    expect(fieldByAnyLabel([/Продолжительность.*недел|Недель/i])).toHaveValue(10);
    expect(fieldByAnyLabel([/Целевая аудитория/i])).toHaveValue('Обновлённая аудитория');

    await clickMainTab(user, 'Образовательный замысел');
    expect(fieldByAnyLabel([/^(Образовательная цель|Цель обучения)$/])).toHaveValue('Новая цель запуска');

    const reloadedOutcomes = learningOutcomeControls();

    expect(reloadedOutcomes[0]).toHaveValue('Яблоко — первый результат');
    expect(reloadedOutcomes[1]).toHaveValue('Абрикос — второй результат');

    await clickMainTab(user, 'Проект');
    expect(fieldByAnyLabel([/Партн[её]р/i])).toHaveValue('');
    expect(fieldByAnyLabel([/Формат работы/i])).toHaveValue('team');
    expect(main()).toHaveTextContent('Финальная защита');
    expect(main()).toHaveTextContent('Презентация решения');
  });

  it('renders the empty form path and saves only entered fields without phantom sections', async () => {
    const user = userEvent.setup();
    const controller = serveWorkspace({ design: {} });

    renderWorkspace(formRoute());

    await findTab('Паспорт');
    expect(await within(main()).findByRole('button', { name: 'Редактировать' })).toBeInTheDocument();
    expect(within(main()).queryByRole('textbox')).toBeNull();
    expect(controller.designPuts).toHaveLength(0);

    await startEditing(user);
    expect(fieldByAnyLabel([/Категория/])).toHaveValue('');
    expect(fieldByAnyLabel([/Целевая аудитория/i])).toHaveValue('');
    expect(controller.designPuts).toHaveLength(0);

    await fillControl(user, fieldByAnyLabel([/Категория/]), 'Только категория');
    await user.click(saveButton());

    await waitFor(() => expect(controller.designPuts).toHaveLength(1));
    expect(controller.designPuts[0]?.body).toEqual({
      template_version: 1,
      data: { passport: { category: 'Только категория' } },
    });
    expect(controller.log.paths('PATCH')).toEqual([]);
  });

  it('validates numeric bounds locally and focuses the first invalid field without saving', async () => {
    const user = userEvent.setup();
    const controller = serveWorkspace({
      design: { [LAUNCH_ID]: makeDesignResponse(LAUNCH_ID, makeDesignDocument()) },
    });

    renderWorkspace(formRoute());
    await findTab('Паспорт');
    await startEditing(user);

    const weeks = fieldByAnyLabel([/Продолжительность.*недел|Недель/i]);
    const hours = fieldByAnyLabel([/Объём.*час|Длительность.*час/i]);
    const capacity = fieldByAnyLabel([/Плановая вместимость|Планируемая вместимость|Вместимость/i]);

    fireEvent.change(weeks, { target: { value: '0' } });
    fireEvent.change(hours, { target: { value: '0' } });
    fireEvent.change(capacity, { target: { value: '-1' } });
    await user.click(saveButton());

    expect(weeks).toHaveAttribute('aria-invalid', 'true');
    expect(hours).toHaveAttribute('aria-invalid', 'true');
    expect(capacity).toHaveAttribute('aria-invalid', 'true');
    expect(weeks).toHaveFocus();
    expect(controller.designPuts).toHaveLength(0);

    fireEvent.change(weeks, { target: { value: '8' } });
    fireEvent.change(hours, { target: { value: '-2' } });
    fireEvent.change(capacity, { target: { value: '-1' } });
    await user.click(saveButton());
    expect(hours).toHaveAttribute('aria-invalid', 'true');
    expect(hours).toHaveFocus();
    expect(controller.designPuts).toHaveLength(0);

    fireEvent.change(hours, { target: { value: '64' } });
    fireEvent.change(capacity, { target: { value: '2147483648' } });
    await user.click(saveButton());
    expect(capacity).toHaveAttribute('aria-invalid', 'true');
    expect(capacity).toHaveFocus();
    expect(controller.designPuts).toHaveLength(0);
  });

  it('shows server validation errors for array positions and preserves the draft', async () => {
    const user = userEvent.setup();
    const controller = serveWorkspace({
      design: { [LAUNCH_ID]: makeDesignResponse(LAUNCH_ID, makeDesignDocument()) },
    });

    server.use(
      http.put(`${API}/launches/${LAUNCH_ID}/design`, () =>
        HttpResponse.json(
          {
            detail: [
              {
                loc: ['body', 'data', 'passport', 'duration_weeks'],
                msg: 'Input should be greater than 0',
                type: 'greater_than',
              },
              {
                loc: ['body', 'data', 'educational_concept', 'learning_outcomes', 1],
                msg: 'Input should be a valid string',
                type: 'string_type',
              },
            ],
          },
          { status: 422 },
        ),
      ),
    );

    renderWorkspace(formRoute());
    await findTab('Паспорт');
    await startEditing(user);

    await fillControl(user, fieldByAnyLabel([/Продолжительность.*недел|Недель/i]), '9');
    await fillControl(user, fieldByAnyLabel([/Целевая аудитория/i]), 'Черновик при ошибке сервера');
    await user.click(saveButton());

    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(fieldByAnyLabel([/Продолжительность.*недел|Недель/i])).toHaveValue(9);
    expect(fieldByAnyLabel([/Целевая аудитория/i])).toHaveValue('Черновик при ошибке сервера');
    expect(currentLocation()).toBe(formRoute());
    expect(controller.design(LAUNCH_ID)?.data.passport?.target_audience).toBe('Студенты 2 курса');
    expect(controller.log.paths('PATCH')).toEqual([]);
  });

  it('retains the draft and last saved server document on save failure, then retries once', async () => {
    const user = userEvent.setup();
    const controller = serveWorkspace({
      design: { [LAUNCH_ID]: makeDesignResponse(LAUNCH_ID, makeDesignDocument()) },
    });
    const puts: Record<string, unknown>[] = [];

    server.use(
      http.put(`${API}/launches/${LAUNCH_ID}/design`, async ({ request }) => {
        await controller.log.record(request.clone());
        const body = JSON.parse(await request.text()) as Record<string, unknown>;

        puts.push(body);

        if (puts.length === 1) {
          return businessError(503, 'SERVICE_UNAVAILABLE', 'Сохранение формы временно недоступно');
        }

        const data = (body.data as ReturnType<typeof makeDesignDocument> | undefined) ?? {};

        return HttpResponse.json(makeDesignResponse(LAUNCH_ID, data));
      }),
    );

    renderWorkspace(formRoute());
    await findTab('Паспорт');
    await startEditing(user);

    await fillControl(user, fieldByAnyLabel([/Целевая аудитория/i]), 'Черновик после отказа сохранения');
    await user.click(saveButton());

    await waitFor(() => expect(puts).toHaveLength(1));
    expect(await screen.findByRole('alert')).toHaveTextContent('Сохранение формы временно недоступно');
    expect(fieldByAnyLabel([/Целевая аудитория/i])).toHaveValue('Черновик после отказа сохранения');
    expect(controller.design(LAUNCH_ID)?.data.passport?.target_audience).toBe('Студенты 2 курса');
    expect(currentLocation()).toBe(formRoute());

    await user.click(retryOrSaveButton());

    await waitFor(() => expect(puts).toHaveLength(2));
    expect(puts[0]).toEqual(puts[1]);
    expect(puts[1]).toMatchObject({
      template_version: 1,
      data: { passport: { target_audience: 'Черновик после отказа сохранения' } },
    });
    expect(controller.log.paths('POST')).toEqual([]);
    expect(controller.log.paths('PATCH')).toEqual([]);
    expect(controller.log.paths('PUT').filter((path) => path.endsWith('/design'))).toEqual([
      `/launches/${String(LAUNCH_ID)}/design`,
      `/launches/${String(LAUNCH_ID)}/design`,
    ]);
  });

  it('keeps template version 1 in every save and never issues PATCH for the design document', async () => {
    const user = userEvent.setup();
    const controller = serveWorkspace({
      design: { [LAUNCH_ID]: makeDesignResponse(LAUNCH_ID, makeDesignDocument()) },
    });

    renderWorkspace(formRoute());
    await findTab('Паспорт');
    await startEditing(user);

    await fillControl(user, fieldByAnyLabel([/Целевая аудитория/i]), 'Аудитория для версии шаблона');
    await user.click(saveButton());

    await waitFor(() => expect(controller.designPuts).toHaveLength(1));
    expect(controller.designPuts[0]?.body.template_version).toBe(1);
    expect(controller.designPuts[0]?.body).toMatchObject({
      data: { passport: { target_audience: 'Аудитория для версии шаблона' } },
    });
    expect(controller.log.paths('PATCH')).toEqual([]);
    expect(controller.log.paths('PUT')).toEqual([`/launches/${String(LAUNCH_ID)}/design`]);
  });
});
