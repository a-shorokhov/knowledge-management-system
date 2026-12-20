import { act, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';

import { toastShown } from '../../redux/slices/uiSlice';
import { paths } from '../../routes/routes';
import { server } from '../server';
import {
  API,
  MODULE_ID,
  WORKSPACE_LAUNCH_ID,
  currentLocation,
  expectKeyboardReachable,
  fixtureLaunches,
  focusedElement,
  makeDesign,
  makeLaunch,
  makeMaterial,
  makeNote,
  makeReflection,
  makeSection,
  renderApp,
  serveModuleArea,
  workspacePaths,
} from './a11yFixtures';

const LAUNCH_TITLE = 'Запуск 11';
const SECTION_TITLE = 'Неделя 1. Основы';
const MATERIAL_TITLE = 'Тематический план';
const MATERIAL_FILENAME = 'syllabus.txt';

const workspaceLaunch = makeLaunch(MODULE_ID, WORKSPACE_LAUNCH_ID, {
  title: LAUNCH_TITLE,
  status: 'active',
  participant_count: 3,
  starts_on: '2026-03-01',
  ends_on: '2026-03-15',
});

function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });

  return { promise, resolve };
}

function serveWorkspace() {
  const section = makeSection(WORKSPACE_LAUNCH_ID, 501, {
    title: SECTION_TITLE,
    description: 'Вводный раздел',
    position: 0,
  });
  const material = makeMaterial(WORKSPACE_LAUNCH_ID, 1101, {
    title: MATERIAL_TITLE,
    description: 'План занятий',
    section_id: section.id,
    position: 0,
    file: {
      original_filename: MATERIAL_FILENAME,
      mime_type: 'application/pdf',
      size_bytes: 1536,
    },
  });
  const note = makeNote(WORKSPACE_LAUNCH_ID, 2101, {
    title: 'Наблюдение по первой неделе',
    content: 'Студенты быстро включились в работу',
    problem_or_practice: 'Не хватило времени на практику',
    proposed_solution: 'Добавить дополнительное упражнение',
    material_id: material.id,
    section_id: section.id,
    priority: 'high',
    status: 'in_progress',
  });
  const design = makeDesign(WORKSPACE_LAUNCH_ID, {
    passport: {
      category: 'Информационные технологии',
      module_type: 'project',
      annotation: 'Практический модуль',
      target_audience: 'Студенты 2 курса',
      duration_weeks: 8,
      duration_academic_hours: 72,
      delivery_format: 'mixed',
      language: 'Русский',
      planned_capacity: 30,
    },
    educational_concept: {
      relevance: 'Актуально для индустрии',
      goal: 'Сформировать практические навыки',
      learning_outcomes: ['Формулировать требования', 'Проверять результат'],
      prerequisites: 'Базовый Git',
      success_criteria: 'Рабочий прототип',
    },
    project: {
      task: 'Спроектировать MVP',
      context: 'Реальные кейсы',
      partner: 'Лаборатория продуктов',
      expected_output: 'Репозиторий и презентация',
      work_format: 'team',
      stages: [
        {
          position: 0,
          student_activity: 'Брифинг и спецификация',
          intermediate_result: 'Согласованное ТЗ',
        },
      ],
    },
  });
  const reflection = makeReflection(WORKSPACE_LAUNCH_ID, {
    what_went_well: 'Командный формат',
    recurring_problems: 'Нехватка времени',
    materials_to_update: 'Обновить задание',
    decisions_to_keep: 'Промежуточное демо',
  });

  serveModuleArea({
    launches: [workspaceLaunch, ...fixtureLaunches.filter((launch) => launch.id !== WORKSPACE_LAUNCH_ID)],
    sections: { [WORKSPACE_LAUNCH_ID]: [section] },
    materials: { [WORKSPACE_LAUNCH_ID]: [material] },
    notes: { [WORKSPACE_LAUNCH_ID]: [note] },
    designs: { [WORKSPACE_LAUNCH_ID]: design },
    reflections: { [WORKSPACE_LAUNCH_ID]: reflection },
  });

  return { section, material, note, design, reflection };
}

function accessibleName(element: HTMLElement): string {
  return (element.getAttribute('aria-label') ?? element.textContent ?? '')
    .replace(/\s+/g, ' ')
    .trim();
}

async function findTabsGroup(): Promise<HTMLElement> {
  let group: HTMLElement | null = null;

  await waitFor(() => {
    group =
      screen.queryByRole('navigation', { name: 'Разделы запуска' }) ??
      screen.queryByRole('tablist', { name: 'Разделы запуска' });
    expect(group).not.toBeNull();
  });

  return group as unknown as HTMLElement;
}

function navItem(nav: HTMLElement, name: string): HTMLElement {
  return (
    within(nav).queryByRole('link', { name }) ?? within(nav).getByRole('tab', { name })
  ) as HTMLElement;
}

function isActiveTab(element: HTMLElement): boolean {
  return element.getAttribute('aria-current') !== null || element.getAttribute('aria-selected') === 'true';
}

function menuTriggers(): HTMLElement[] {
  return screen
    .getAllByRole('button')
    .filter((button) => button.getAttribute('aria-haspopup') === 'menu');
}

function menuTrigger(pattern: RegExp): HTMLElement {
  const trigger = menuTriggers().find((button) => pattern.test(accessibleName(button)));

  if (!trigger) {
    throw new Error(`No menu trigger matching ${String(pattern)}`);
  }

  return trigger;
}

function expectVisibleFocus(): HTMLElement {
  const focused = focusedElement();

  expect(focused).not.toBeNull();
  expect(focused?.closest('[hidden], [aria-hidden="true"], [inert]')).toBeNull();

  return focused as HTMLElement;
}

function describedMessage(element: HTMLElement): string {
  const ids = (element.getAttribute('aria-describedby') ?? '')
    .split(/\s+/)
    .filter(Boolean);

  return ids
    .map((id) => document.getElementById(id)?.textContent?.trim() ?? '')
    .join(' ')
    .trim();
}

describe('workspace accessibility and keyboard contract', () => {
  it('focuses the deferred overview heading and does not steal focus after a later interaction', async () => {
    const user = userEvent.setup();
    serveWorkspace();

    const gate = deferred();
    server.use(
      http.get(`${API}/launches/${WORKSPACE_LAUNCH_ID}`, async () => {
        await gate.promise;

        return HttpResponse.json(workspaceLaunch);
      }),
    );

    renderApp(paths.launches(MODULE_ID, 'table'));

    const launchLink = (await screen.findAllByRole('link', { name: new RegExp(LAUNCH_TITLE) }))[0];
    expect(launchLink).toBeDefined();
    await user.click(launchLink as HTMLElement);

    expect(currentLocation()).toBe(workspacePaths.overview(MODULE_ID, WORKSPACE_LAUNCH_ID));
    expect(await screen.findByText(/Загрузка/i)).toBeInTheDocument();

    gate.resolve();

    const heading = await screen.findByRole('heading', { level: 1, name: LAUNCH_TITLE });
    await waitFor(() => {
      expect(heading).toHaveFocus();
    });

    const trigger = menuTrigger(/Действия|Меню запуска|Меню Запуск/i);
    trigger.focus();
    await user.keyboard('{ArrowDown}');

    const menu = await screen.findByRole('menu');
    const focusedItem = expectVisibleFocus();

    expect(menu).toContainElement(focusedItem);
    expect(focusedItem).not.toBe(heading);
  });

  it('exposes the active workspace tab and supports its keyboard pattern', async () => {
    const user = userEvent.setup();
    serveWorkspace();
    renderApp(workspacePaths.overview(MODULE_ID, WORKSPACE_LAUNCH_ID));

    const tabs = await findTabsGroup();
    const overview = navItem(tabs, 'Основные сведения');
    const form = navItem(tabs, 'Форма запуска');

    expect(isActiveTab(overview)).toBe(true);
    expect(isActiveTab(form)).toBe(false);
    expectKeyboardReachable(form);

    const roleTabs = within(tabs).queryAllByRole('tab');

    if (roleTabs.length > 0) {
      expect(overview).toHaveAttribute('role', 'tab');
      overview.focus();
      await user.keyboard('{ArrowRight}');
      await waitFor(() => {
        expect(form).toHaveFocus();
      });

      if (!isActiveTab(form)) {
        await user.keyboard('{Enter}');
      }

      await waitFor(() => {
        expect(
          isActiveTab(form) ||
            currentLocation() === workspacePaths.form(MODULE_ID, WORKSPACE_LAUNCH_ID),
        ).toBe(true);
      });
    } else {
      expect(overview).toHaveAttribute('aria-current');
      form.focus();
      await user.keyboard('{Enter}');
      await waitFor(() => {
        expect(currentLocation()).toBe(workspacePaths.form(MODULE_ID, WORKSPACE_LAUNCH_ID));
      });
    }
  });

  it('names the launch actions menu and supports Enter, Space, arrows and Escape', async () => {
    const user = userEvent.setup();
    serveWorkspace();
    renderApp(workspacePaths.overview(MODULE_ID, WORKSPACE_LAUNCH_ID));

    await screen.findByRole('heading', { level: 1, name: LAUNCH_TITLE });

    const trigger = menuTrigger(/Действия|Меню запуска|Меню Запуск/i);
    expect(accessibleName(trigger)).not.toBe('');
    expect(trigger).toHaveAttribute('aria-expanded', 'false');

    trigger.focus();
    await user.keyboard('{Enter}');

    const menu = await screen.findByRole('menu');
    expect(trigger).toHaveAttribute('aria-expanded', 'true');

    const itemLabels = within(menu)
      .getAllByRole('menuitem')
      .map((item) => accessibleName(item));
    expect(itemLabels.some((label) => /Редактировать/i.test(label))).toBe(true);
    expect(itemLabels.some((label) => /Скопировать запуск/i.test(label))).toBe(true);
    expect(itemLabels.some((label) => /Удалить запуск/i.test(label))).toBe(true);

    await user.keyboard('{ArrowDown}');
    const first = expectVisibleFocus();
    expect(first).toHaveAttribute('role', 'menuitem');

    await user.keyboard('{ArrowDown}');
    const second = expectVisibleFocus();
    expect(menu).toContainElement(second);
    expect(second).not.toBe(first);

    await user.keyboard('{ArrowUp}');
    expect(focusedElement()).toBe(first);

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();

    await user.keyboard(' ');
    await screen.findByRole('menu');
    await user.keyboard('{Escape}');
    expect(trigger).toHaveFocus();
  });

  it('names section and material action menus and keeps their actions keyboard operable', async () => {
    const user = userEvent.setup();
    serveWorkspace();
    renderApp(workspacePaths.materials(MODULE_ID, WORKSPACE_LAUNCH_ID));

    await screen.findByText(SECTION_TITLE);

    const sectionTrigger = menuTriggers().find((button) => /раздел/i.test(accessibleName(button)));
    const materialTrigger = menuTriggers().find((button) => /материал/i.test(accessibleName(button)));

    expect(sectionTrigger).toBeDefined();
    expect(materialTrigger).toBeDefined();
    expect(accessibleName(sectionTrigger as HTMLElement)).not.toBe('');
    expect(accessibleName(materialTrigger as HTMLElement)).not.toBe('');
    expect(sectionTrigger).not.toBe(materialTrigger);

    const materialMenuTrigger = materialTrigger as HTMLElement;
    materialMenuTrigger.focus();
    await user.keyboard('{Enter}');

    const materialMenu = await screen.findByRole('menu');
    const materialItems = within(materialMenu)
      .getAllByRole('menuitem')
      .map((item) => accessibleName(item));
    expect(materialItems.some((label) => /Скачать/i.test(label))).toBe(true);
    expect(materialItems.some((label) => /Редактировать/i.test(label))).toBe(true);
    expect(materialItems.some((label) => /Удалить материал/i.test(label))).toBe(true);

    await user.keyboard('{Escape}');
    expect(materialMenuTrigger).toHaveFocus();

    const sectionMenuTrigger = sectionTrigger as HTMLElement;
    sectionMenuTrigger.focus();
    await user.keyboard('{Enter}');

    const sectionMenu = await screen.findByRole('menu');
    expect(
      within(sectionMenu).getByRole('menuitem', { name: /Переименовать раздел/i }),
    ).toBeInTheDocument();
    expect(
      within(sectionMenu).getByRole('menuitem', { name: /Удалить раздел/i }),
    ).toBeInTheDocument();

    await user.keyboard('{Escape}');
    expect(sectionMenuTrigger).toHaveFocus();
  });

  it('labels the upload dialog with source tabs and local file, title, section and kind controls', async () => {
    const user = userEvent.setup();
    serveWorkspace();
    renderApp(workspacePaths.materials(MODULE_ID, WORKSPACE_LAUNCH_ID));

    await user.click(await screen.findByRole('button', { name: /Загрузить материал/i }));

    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveAccessibleName(/Загрузить материал/i);

    expect(within(dialog).getByLabelText(/Название материала/i)).toBeInTheDocument();
    expect(within(dialog).getByLabelText(/Раздел/i)).toBeInTheDocument();
    expect(within(dialog).getByLabelText(/Описание/i)).toBeInTheDocument();

    const kind = within(dialog).getByLabelText(/^Вид/);
    expect(kind.tagName === 'SELECT' || kind.getAttribute('role') === 'combobox').toBe(true);

    const chooser =
      within(dialog).queryByLabelText(/файл/i) ??
      within(dialog).getByRole('button', { name: /Выбрать файл|Файл/i });
    expect(chooser).toHaveAccessibleName(/файл/i);

    expect(within(dialog).getByRole('tab', { name: 'С компьютера' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(within(dialog).getByRole('tab', { name: 'Из библиотеки' })).toHaveAttribute(
      'aria-selected',
      'false',
    );
  });

  it('labels the note editor controls and omits the retired cause field', async () => {
    const user = userEvent.setup();
    serveWorkspace();
    renderApp(workspacePaths.notes(MODULE_ID, WORKSPACE_LAUNCH_ID));

    await user.click(await screen.findByRole('button', { name: /Новая заметка/i }));

    const dialog = await screen.findByRole('dialog', { name: /Создать заметку/i });

    for (const label of [
      /^Заголовок/i,
      /^Приоритет/i,
      /^Статус/i,
      /^Материал/i,
      /Что произошло|Содержание/i,
      /Проблема/i,
      /Предлагаемое решение/i,
    ]) {
      expect(within(dialog).getByLabelText(label)).toBeInTheDocument();
    }

    expect(within(dialog).queryByLabelText(/Причина/i)).not.toBeInTheDocument();
    expect(within(dialog).queryByText(/Причина изменений/i)).not.toBeInTheDocument();
  });

  it('labels design subtabs and the stage editor controls', async () => {
    const user = userEvent.setup();
    serveWorkspace();
    renderApp(workspacePaths.form(MODULE_ID, WORKSPACE_LAUNCH_ID));

    await screen.findByRole('heading', { level: 1, name: LAUNCH_TITLE });
    await screen.findByText('Информационные технологии');

    const projectTab =
      screen.queryByRole('tab', { name: /Проект/i }) ??
      screen.getByRole('link', { name: /Проект/i });
    await user.click(projectTab);

    const projectTask = await screen.findByText(/Проектная задача/i);
    expect(projectTask).toBeInTheDocument();

    const editButton = screen
      .getAllByRole('button')
      .find((button) => /^Редактировать/i.test(accessibleName(button)));
    expect(editButton).toBeDefined();
    await user.click(editButton as HTMLElement);

    const addStageButton = screen
      .getAllByRole('button')
      .find((button) =>
        /^(добавить\s+)?этап$|^новый этап$|^добавить этап$/i.test(accessibleName(button)),
      );
    expect(addStageButton).toBeDefined();
    await user.click(addStageButton as HTMLElement);

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByLabelText(/Деятельность|Активность/i)).toBeInTheDocument();
    expect(within(dialog).getByLabelText(/Ожидаемый результат|Результат/i)).toBeInTheDocument();
  }, 15_000);

  it('marks invalid create fields, describes the error and focuses the first invalid control', async () => {
    const user = userEvent.setup();
    serveWorkspace();
    renderApp(workspacePaths.create(MODULE_ID));

    await screen.findByRole('heading', { level: 1, name: /Новый запуск/i });
    await user.click(screen.getByRole('button', { name: /Создать запуск/i }));

    const title = await screen.findByLabelText('Название запуска');

    expect(title).toHaveAttribute('aria-invalid', 'true');
    await waitFor(() => {
      expect(title).toHaveFocus();
    });

    const message = describedMessage(title);
    expect(message).not.toBe('');
  });

  it('traps focus in labelled create and rename section dialogs and restores the invoker on Escape or cancel', async () => {
    const user = userEvent.setup();
    serveWorkspace();
    renderApp(workspacePaths.materials(MODULE_ID, WORKSPACE_LAUNCH_ID));

    const addButton = await screen.findByRole('button', { name: /Добавить раздел/i });
    await user.click(addButton);

    const createDialog = await screen.findByRole('dialog', { name: /Новый раздел/i });
    expect(within(createDialog).getByLabelText('Название раздела')).toBeInTheDocument();
    expect(createDialog).toContainElement(expectVisibleFocus());

    for (let press = 0; press < 5; press += 1) {
      await user.tab();
      expect(createDialog).toContainElement(expectVisibleFocus());
    }

    for (let press = 0; press < 3; press += 1) {
      await user.tab({ shift: true });
      expect(createDialog).toContainElement(expectVisibleFocus());
    }

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(addButton).toHaveFocus();

    const sectionTrigger = menuTriggers().find((button) => /раздел/i.test(accessibleName(button))) as HTMLElement;
    sectionTrigger.focus();
    await user.keyboard('{Enter}');

    const menu = await screen.findByRole('menu');
    await user.click(within(menu).getByRole('menuitem', { name: /Переименовать раздел/i }));

    const renameDialog = await screen.findByRole('dialog', { name: /Переименовать раздел/i });
    expect(within(renameDialog).getByLabelText('Название раздела')).toHaveValue(SECTION_TITLE);

    await user.click(within(renameDialog).getByRole('button', { name: /Отмена/i }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    const restored = expectVisibleFocus();
    expect(restored).not.toBe(document.body);
  });

  it('keeps a pending section creation dialog open with a disabled submit', async () => {
    const user = userEvent.setup();
    const { section } = serveWorkspace();

    const gate = deferred();
    server.use(
      http.post(`${API}/launches/${WORKSPACE_LAUNCH_ID}/sections`, async () => {
        await gate.promise;

        return HttpResponse.json(
          makeSection(WORKSPACE_LAUNCH_ID, 502, { title: 'Новый раздел', position: section.position + 1 }),
          { status: 201 },
        );
      }),
    );

    renderApp(workspacePaths.materials(MODULE_ID, WORKSPACE_LAUNCH_ID));
    await user.click(await screen.findByRole('button', { name: /Добавить раздел/i }));

    const dialog = await screen.findByRole('dialog', { name: /Новый раздел/i });
    await user.type(within(dialog).getByLabelText('Название раздела'), 'Новый раздел');

    const submit = within(dialog).getByRole('button', { name: /Создать|Сохранить/i });
    await user.click(submit);

    await waitFor(() => {
      expect(within(dialog).getByRole('button', { name: /Создать|Сохранить/i })).toBeDisabled();
    });

    await user.keyboard('{Escape}');

    expect(screen.getByRole('dialog', { name: /Новый раздел/i })).toBeInTheDocument();
    expect(within(dialog).getByLabelText('Название раздела')).toHaveValue('Новый раздел');

    gate.resolve();

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
  });

  it('announces a failed workspace read urgently, retries, and keeps toast announcements from stealing focus', async () => {
    const user = userEvent.setup();
    const { section } = serveWorkspace();
    let reads = 0;

    server.use(
      http.get(`${API}/launches/${WORKSPACE_LAUNCH_ID}/sections`, () => {
        reads += 1;

        return reads === 1
          ? HttpResponse.json(
              {
                error: {
                  ErrorCode: 'CONTENT_READ_FAILED',
                  ErrorMessage: 'Не удалось загрузить разделы',
                  ErrorField: null,
                  ErrorContext: null,
                },
              },
              { status: 503 },
            )
          : HttpResponse.json({ [String(section.id)]: section });
      }),
    );

    const { store } = renderApp(workspacePaths.materials(MODULE_ID, WORKSPACE_LAUNCH_ID));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent?.trim()).not.toBe('');

    const retry = within(alert).getByRole('button', { name: 'Повторить' });
    expectKeyboardReachable(retry);
    await user.click(retry);

    expect(await screen.findByText(SECTION_TITLE)).toBeInTheDocument();
    expect(reads).toBe(2);

    const addButton = await screen.findByRole('button', { name: /Добавить раздел/i });
    addButton.focus();

    act(() => {
      store.dispatch(toastShown({ message: 'Раздел создан', tone: 'success' }));
    });

    expect(await screen.findByText('Раздел создан')).toBeInTheDocument();
    expect(addButton).toHaveFocus();
  });

  it('keeps focus on visible controls when search has no results or is reset', async () => {
    const user = userEvent.setup();
    serveWorkspace();
    renderApp(workspacePaths.materials(MODULE_ID, WORKSPACE_LAUNCH_ID));

    const search = await screen.findByRole('searchbox', { name: /Поиск/i });
    await user.click(search);
    await user.type(search, 'docker');

    expect(await screen.findByText(/Ничего не найдено/i)).toBeInTheDocument();
    expect(search).toHaveFocus();
    expectVisibleFocus();

    const reset = await screen.findByRole('button', { name: /Сбросить поиск/i });
    expectKeyboardReachable(reset);
    await user.click(reset);

    expect(await screen.findByText(SECTION_TITLE)).toBeInTheDocument();
    expectVisibleFocus();
  });
});
