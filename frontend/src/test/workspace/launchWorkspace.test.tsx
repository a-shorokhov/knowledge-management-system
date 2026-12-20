import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';

import { paths } from '../../routes/routes';
import { server } from '../server';
import {
  API,
  CREATED_LAUNCH_ID,
  FOREIGN_LAUNCH_ID,
  LAUNCH_ID,
  MISSING_ID,
  MODULE_ID,
  SOURCE_LAUNCH_ID,
  businessError,
  createRoute,
  currentLocation,
  deferred,
  editRoute,
  fixtureLaunch,
  fixtureModule,
  formRoute,
  makeDesignResponse,
  overviewRoute,
  renderWorkspace,
  serveWorkspace,
} from './workspaceFixtures';

const MAIN_TAB_NAMES = [
  'Основные сведения',
  'Форма запуска',
  'Разделы и материалы',
  'Заметки',
  'Рефлексия',
] as const;

function main(): HTMLElement {
  return screen.getByRole('main');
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
  const tab = await findTab(name);

  await user.click(tab);
}

function fieldByLabel(pattern: RegExp): HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement {
  const element = screen.getByLabelText(pattern);

  if (
    !(
      element instanceof HTMLInputElement ||
      element instanceof HTMLTextAreaElement ||
      element instanceof HTMLSelectElement
    )
  ) {
    throw new Error(`label ${String(pattern)} does not point at a form control`);
  }

  return element;
}

async function fillField(
  user: ReturnType<typeof userEvent.setup>,
  pattern: RegExp,
  value: string,
): Promise<void> {
  const field = fieldByLabel(pattern);

  await user.clear(field);
  await user.type(field, value);
}

async function chooseSemester(
  user: ReturnType<typeof userEvent.setup>,
  preferredValue = 'autumn-2027',
): Promise<{ value: string; year: number }> {
  const match = /^(spring|autumn)-(\d{4})$/.exec(preferredValue);
  const season = match?.[1] === 'spring' ? 'spring' : 'autumn';
  const year = match?.[2] ?? '2027';
  const yearInput = fieldByLabel(/^Год/) as HTMLInputElement;
  const select = fieldByLabel(/^Семестр/) as HTMLSelectElement;

  await user.clear(yearInput);
  await user.type(yearInput, year);
  await user.selectOptions(select, season);

  return { value: `${season}-${year}`, year: Number(year) };
}

function createSubmitButton(): HTMLButtonElement {
  const button = within(main())
    .getAllByRole('button')
    .find((candidate) => /^(Создать запуск|Создать)$/.test((candidate.textContent ?? '').trim()));

  if (!(button instanceof HTMLButtonElement)) {
    throw new Error('create submit button is missing');
  }

  return button;
}

function editSubmitButton(): HTMLButtonElement {
  const button = within(main())
    .getAllByRole('button')
    .find((candidate) => /^Сохранить/.test((candidate.textContent ?? '').trim()));

  if (!(button instanceof HTMLButtonElement)) {
    throw new Error('edit submit button is missing');
  }

  return button;
}

async function openCreateWizard(
  user: ReturnType<typeof userEvent.setup>,
): Promise<{ moduleTitle: string; view: ReturnType<typeof renderWorkspace> }> {
  const view = renderWorkspace(paths.launches(MODULE_ID, 'cards'));

  await user.click(await screen.findByRole('button', { name: 'Создать запуск' }));
  await waitFor(() => expect(currentLocation()).toBe(createRoute()));

  for (const tab of ['Основные сведения', 'Паспорт', 'Образовательный замысел', 'Проект']) {
    expect(await findTab(tab)).toBeInTheDocument();
  }

  return { moduleTitle: fixtureModule.title, view };
}

function overviewActionsTrigger(): HTMLElement {
  const mainElement = main();
  const byTestId = mainElement.querySelector<HTMLElement>(
    `[data-testid="launch-actions-${LAUNCH_ID}"]`,
  );

  if (byTestId) {
    return byTestId;
  }

  const trigger = within(mainElement)
    .getAllByRole('button')
    .find((button) =>
      /Меню|Действия/i.test(button.getAttribute('aria-label') ?? button.textContent ?? ''),
    );

  if (!trigger) {
    throw new Error('launch actions trigger is missing on the overview');
  }

  return trigger;
}

async function openOverviewActions(user: ReturnType<typeof userEvent.setup>): Promise<HTMLElement> {
  await user.click(overviewActionsTrigger());

  return screen.findByRole('menu');
}

async function confirmDeleteDialog(dialog: HTMLElement): Promise<HTMLButtonElement> {
  const confirm = within(dialog)
    .getAllByRole('button')
    .find((button) => /^Удалить/.test((button.textContent ?? '').trim()));

  if (!(confirm instanceof HTMLButtonElement)) {
    throw new Error('delete confirmation button is missing');
  }

  return confirm;
}

describe('launch workspace overview (F01)', () => {
  it('loads_overview_and_isolates_launch_by_module', async () => {
    const user = userEvent.setup();
    const controller = serveWorkspace();

    renderWorkspace(paths.launches(MODULE_ID, 'cards'));

    const card = await screen.findByTestId(`launch-card-${LAUNCH_ID}`);
    await user.click(within(card).getByRole('link', { name: fixtureLaunch.title }));

    await waitFor(() => expect(currentLocation()).toBe(overviewRoute()));
    expect(
      await screen.findByRole('heading', { level: 1, name: fixtureLaunch.title }),
    ).toBeInTheDocument();

    expect(main()).toHaveTextContent(/10\.02\.2026/);
    expect(main()).toHaveTextContent(/20\.05\.2026/);
    expect(within(main()).getByText('В процессе')).toBeInTheDocument();
    expect(main()).toHaveTextContent(/Участники[:\s]*3/);
    expect(main()).toHaveTextContent(/Из «Запуск 100 — исходный»/);
    expect(await within(main()).findByText(/Материалы[:\s]*2/)).toBeInTheDocument();
    expect(await within(main()).findByText(/Заметки[:\s]*2/)).toBeInTheDocument();

    const overviewLink = await findTab('Основные сведения');
    const formLink = await findTab('Форма запуска');
    const materialsLink = await findTab('Разделы и материалы');
    const notesLink = await findTab('Заметки');
    const reflectionLink = await findTab('Рефлексия');

    expect(overviewLink).toHaveAttribute('href', overviewRoute());
    expect(formLink).toHaveAttribute('href', formRoute());
    expect(materialsLink).toHaveAttribute('href', paths.launchMaterials(MODULE_ID, LAUNCH_ID));
    expect(notesLink).toHaveAttribute('href', paths.launchNotes(MODULE_ID, LAUNCH_ID));
    expect(reflectionLink).toHaveAttribute('href', paths.launchReflection(MODULE_ID, LAUNCH_ID));
    if (overviewLink.tagName === 'A') {
      expect(overviewLink).toHaveAttribute('aria-current', expect.stringMatching(/page|true/));
    } else {
      expect(overviewLink).toHaveAttribute('aria-selected', 'true');
    }

    const returnLinks = within(main())
      .getAllByRole('link')
      .filter((link) => {
        const href = link.getAttribute('href') ?? '';

        return href === paths.launches(MODULE_ID) || href.startsWith(`${paths.module(MODULE_ID)}?`);
      });

    expect(returnLinks.length).toBeGreaterThan(0);
    await user.click(returnLinks[0] as HTMLElement);

    await waitFor(() =>
      expect(currentLocation()).toMatch(new RegExp(`^/modules/${String(MODULE_ID)}(\\?view=(cards|table))?$`)),
    );

    await user.click(await screen.findByRole('link', { name: 'Таблица' }));
    const row = await screen.findByTestId(`launch-row-${LAUNCH_ID}`);
    await user.click(within(row).getByRole('link', { name: fixtureLaunch.title }));

    await waitFor(() => expect(currentLocation()).toBe(overviewRoute()));
    expect(
      await screen.findByRole('heading', { level: 1, name: fixtureLaunch.title }),
    ).toBeInTheDocument();
    expect(controller.launchPatches).toHaveLength(0);
    expect(controller.launchPosts).toHaveLength(0);
  });

  it('shows a labelled loading state while getLaunch is deferred', async () => {
    const gate = deferred<Response>();
    serveWorkspace();
    server.use(
      http.get(`${API}/launches/${LAUNCH_ID}`, async () => gate.promise),
    );

    renderWorkspace(overviewRoute());

    const loading = await within(main()).findByText(/Загрузка запуска/i);
    expect(loading.closest('[role="status"]')).not.toBeNull();
    expect(screen.queryByRole('heading', { level: 1, name: fixtureLaunch.title })).toBeNull();

    await act(async () => {
      gate.resolve(HttpResponse.json(fixtureLaunch));
      await gate.promise;
    });

    expect(
      await screen.findByRole('heading', { level: 1, name: fixtureLaunch.title }),
    ).toBeInTheDocument();
  });

  it('shows a neutral not-found state and retries a non-404 overview read failure', async () => {
    const user = userEvent.setup();
    const controller = serveWorkspace();

    server.use(
      http.get(`${API}/launches/${LAUNCH_ID}`, () =>
        businessError(404, 'LAUNCH_NOT_FOUND', 'Запуск не найден'),
      ),
    );
    const missing = renderWorkspace(overviewRoute());

    expect(await screen.findByText('Не найдено')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: fixtureLaunch.title })).toBeNull();
    expect(screen.getByRole('link', { name: /К списку модулей|Все запуски|К запускам/ })).toBeInTheDocument();
    missing.unmount();

    let attempts = 0;
    server.use(
      http.get(`${API}/launches/${LAUNCH_ID}`, () => {
        attempts += 1;

        if (attempts === 1) {
          return HttpResponse.json({ detail: 'temporary outage' }, { status: 503 });
        }

        return HttpResponse.json(fixtureLaunch);
      }),
    );

    renderWorkspace(overviewRoute());

    expect(await screen.findByRole('alert')).toBeInTheDocument();
    const retry = screen.getByRole('button', { name: 'Повторить' });
    await user.click(retry);

    expect(
      await screen.findByRole('heading', { level: 1, name: fixtureLaunch.title }),
    ).toBeInTheDocument();
    expect(attempts).toBe(2);
    expect(controller.log.paths('DELETE')).toEqual([]);
  });

  it('does_not_issue_resource_reads_for_invalid_ids', async () => {
    const controller = serveWorkspace();

    const first = renderWorkspace('/modules/abc/launches/101');
    expect(await screen.findByText('Не найдено')).toBeInTheDocument();
    expect(controller.log.requests).toEqual([]);
    first.unmount();

    renderWorkspace(`/modules/${String(MODULE_ID)}/launches/0`);
    expect(await screen.findByText('Не найдено')).toBeInTheDocument();
    expect(controller.log.requests).toEqual([]);
  });

  it('does_not_render_foreign_launch_or_module_content_on_path_mismatch', async () => {
    serveWorkspace();

    const wrongLaunchInModule = renderWorkspace(overviewRoute(MODULE_ID, FOREIGN_LAUNCH_ID));

    expect(await screen.findByText('Не найдено')).toBeInTheDocument();
    expect(screen.queryByText('Чужой запуск 202')).not.toBeInTheDocument();
    expect(screen.queryByText(/Аналитика данных/)).not.toBeInTheDocument();
    wrongLaunchInModule.unmount();

    renderWorkspace(overviewRoute(MISSING_ID, LAUNCH_ID));

    expect(await screen.findByText('Не найдено')).toBeInTheDocument();
    expect(screen.queryByText(fixtureLaunch.title)).not.toBeInTheDocument();
  });

  it('keeps an authenticated deep link on the requested workspace route', async () => {
    serveWorkspace();

    renderWorkspace(overviewRoute());

    expect(
      await screen.findByRole('heading', { level: 1, name: fixtureLaunch.title }),
    ).toBeInTheDocument();
    expect(currentLocation()).toBe(overviewRoute());
  });

  it('opens the launch menu with the keyboard, maps exact IDs and does not mutate on open', async () => {
    const user = userEvent.setup();
    const controller = serveWorkspace();

    renderWorkspace(paths.launches(MODULE_ID, 'cards'));

    const trigger = await screen.findByTestId(`launch-actions-${LAUNCH_ID}`);
    trigger.focus();
    expect(trigger).toHaveFocus();
    await user.keyboard('{Enter}');

    const menu = await screen.findByRole('menu');

    expect(within(menu).getByRole('menuitem', { name: 'Редактировать' })).toBeInTheDocument();
    expect(within(menu).getByRole('menuitem', { name: 'Скопировать запуск' })).toBeInTheDocument();
    expect(within(menu).getByRole('menuitem', { name: 'Удалить запуск' })).toBeInTheDocument();
    expect(controller.log.paths('POST')).toEqual([]);
    expect(controller.log.paths('PATCH')).toEqual([]);
    expect(controller.log.paths('DELETE')).toEqual([]);

    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument());
    expect(trigger).toHaveFocus();

    await user.click(trigger);
    const reopened = await screen.findByRole('menu');
    await user.click(within(reopened).getByRole('menuitem', { name: 'Скопировать запуск' }));

    await waitFor(() =>
      expect(currentLocation()).toBe(paths.copyFields(MODULE_ID, LAUNCH_ID)),
    );
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Скопировать запуск' }),
    ).toBeInTheDocument();
    expect(controller.log.paths('POST')).toEqual([]);
    expect(controller.log.paths('DELETE')).toEqual([]);
  });

  it('uses the full overview tab routes and keyboard-reachable actions', async () => {
    const user = userEvent.setup();
    serveWorkspace();

    renderWorkspace(overviewRoute());

    await screen.findByRole('heading', { level: 1, name: fixtureLaunch.title });

    for (const name of MAIN_TAB_NAMES) {
      const tab = await findTab(name);
      expect(tab).not.toHaveAttribute('aria-disabled', 'true');
    }

    const form = await findTab('Форма запуска');
    await user.click(form);

    await waitFor(() => expect(currentLocation()).toBe(formRoute()));
    expect(await findTab('Форма запуска')).toHaveAttribute('href', formRoute());
  });
});

describe('new launch wizard (F02)', () => {
  it('new_launch_wizard_creates_card_and_saves_entered_design', async () => {
    const user = userEvent.setup();
    const controller = serveWorkspace();

    await openCreateWizard(user);

    await fillField(user, /^Название запуска/, 'Новый запуск 130');
    const semester = await chooseSemester(user, 'autumn-2027');
    await user.selectOptions(fieldByLabel(/^Статус/), 'active');
    await fillField(user, /^Участники/, '0');
    fireEvent.change(fieldByLabel(/^Дата начала/), { target: { value: '01-09-2026' } });
    fireEvent.change(fieldByLabel(/^Дата окончания/), { target: { value: '15-10-2026' } });
    await fillField(user, /^Описание запуска/, 'Описание нового запуска');
    await fillField(user, /^Что изменилось/, 'Новые изменения');
    await fillField(user, /^Причина изменений/, 'Причина изменений');

    await clickMainTab(user, 'Паспорт');
    await fillField(user, /^Категория|Категория/, 'Проектная работа');
    await fillField(user, /Аннотация/, 'Аннотация нового запуска');

    await clickMainTab(user, 'Образовательный замысел');
    await fillField(user, /^(Образовательная цель|Цель обучения)$/, 'Цель нового запуска');

    await clickMainTab(user, 'Паспорт');
    expect(await screen.findByLabelText(/Аннотация/)).toHaveValue('Аннотация нового запуска');
    expect(fieldByLabel(/^Категория|Категория/)).toHaveValue('Проектная работа');

    await clickMainTab(user, 'Проект');
    await fillField(user, /Проектная задача|^Задача/, 'Собрать прототип');

    await clickMainTab(user, 'Основные сведения');

    expect(controller.launchPosts).toHaveLength(0);
    expect(controller.designPuts).toHaveLength(0);
    expect(currentLocation()).toBe(createRoute());

    expect(fieldByLabel(/^Название запуска/)).toHaveValue('Новый запуск 130');
    await user.click(createSubmitButton());

    await waitFor(() =>
      expect(currentLocation()).toBe(overviewRoute(MODULE_ID, CREATED_LAUNCH_ID)),
    );
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Новый запуск 130' }),
    ).toBeInTheDocument();

    expect(controller.launchPosts).toHaveLength(1);
    expect(controller.designPuts).toHaveLength(1);

    const createBody = controller.launchPosts[0];

    expect(createBody).toEqual({
      title: 'Новый запуск 130',
      description: 'Описание нового запуска',
      year: semester.year,
      semester: semester.value,
      status: 'active',
      starts_on: '2026-09-01',
      ends_on: '2026-10-15',
      participant_count: 0,
      changes_summary: 'Новые изменения',
      changes_reason: 'Причина изменений',
    });
    expect(createBody).not.toHaveProperty('data');
    expect(createBody).not.toHaveProperty('design');
    expect(createBody).not.toHaveProperty('id');
    expect(createBody).not.toHaveProperty('module_id');
    expect(createBody).not.toHaveProperty('copied_from_launch_id');

    const designPut = controller.designPuts[0];

    expect(designPut?.launchId).toBe(CREATED_LAUNCH_ID);
    expect(designPut?.launchId).not.toBe(LAUNCH_ID);
    expect(designPut?.launchId).not.toBe(SOURCE_LAUNCH_ID);
    expect(designPut?.body).toEqual({
      template_version: 1,
      data: {
        passport: {
          category: 'Проектная работа',
          annotation: 'Аннотация нового запуска',
        },
        educational_concept: { goal: 'Цель нового запуска' },
        project: { task: 'Собрать прототип' },
      },
    });
    expect(controller.log.bodies('PATCH', `/launches/${String(CREATED_LAUNCH_ID)}`)).toEqual([]);

    const created = controller.launch(CREATED_LAUNCH_ID);

    expect(created).toMatchObject({
      module_id: MODULE_ID,
      title: 'Новый запуск 130',
      semester: semester.value,
      year: semester.year,
      status: 'active',
      participant_count: 0,
      copied_from_launch_id: null,
    });

    expect(main()).toHaveTextContent(/В процессе/);
    expect(main()).toHaveTextContent(/Участники[:\s]*0/);
  });

  it('reopens the created launch with persisted overview and all entered fields', async () => {
    const user = userEvent.setup();
    const controller = serveWorkspace();
    const { view } = await openCreateWizard(user);

    await fillField(user, /^Название запуска/, 'Сохранённый запуск');
    const semester = await chooseSemester(user, 'autumn-2027');
    await fillField(user, /^Участники/, '0');
    fireEvent.change(fieldByLabel(/^Дата начала/), { target: { value: '' } });
    fireEvent.change(fieldByLabel(/^Дата окончания/), { target: { value: '' } });
    await clickMainTab(user, 'Паспорт');
    await fillField(user, /^Категория|Категория/, 'Сохранённая категория');
    await user.click(createSubmitButton());

    await waitFor(() =>
      expect(currentLocation()).toBe(overviewRoute(MODULE_ID, CREATED_LAUNCH_ID)),
    );

    const created = controller.launch(CREATED_LAUNCH_ID);

    expect(created).toMatchObject({
      title: 'Сохранённый запуск',
      semester: semester.value,
      year: semester.year,
      participant_count: 0,
      starts_on: null,
      ends_on: null,
    });
    expect(controller.launchPosts).toHaveLength(1);
    expect(controller.designPuts).toHaveLength(1);

    view.unmount();

    const reopened = renderWorkspace(overviewRoute(MODULE_ID, CREATED_LAUNCH_ID));
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Сохранённый запуск' }),
    ).toBeInTheDocument();
    expect(reopened.getByTestId('location-probe')).toBeInTheDocument();
    reopened.unmount();

    renderWorkspace(formRoute(MODULE_ID, CREATED_LAUNCH_ID));

    await screen.findByText('Сохранённый запуск');
    expect(await findTab('Паспорт')).toHaveAttribute('aria-selected', 'true');
    expect(await within(main()).findByText('Сохранённая категория')).toBeInTheDocument();
  });

  it('cancel returns from the wizard to the module launch list without POST or PUT', async () => {
    const user = userEvent.setup();
    const controller = serveWorkspace();

    await openCreateWizard(user);
    await fillField(user, /^Название запуска/, 'Отменённый запуск');
    await chooseSemester(user, 'autumn-2027');
    await clickMainTab(user, 'Паспорт');
    await fillField(user, /Аннотация/, 'Несохранённая аннотация');

    const cancel =
      within(main()).queryByRole('link', { name: 'Отмена' }) ??
      within(main()).getByRole('button', { name: 'Отмена' });
    await user.click(cancel);

    await waitFor(() =>
      expect(currentLocation()).toMatch(
        new RegExp(`^/modules/${String(MODULE_ID)}(\\?view=(cards|table))?$`),
      ),
    );
    expect(controller.launchPosts).toHaveLength(0);
    expect(controller.designPuts).toHaveLength(0);
    expect(controller.log.paths('POST')).toEqual([]);
    expect(controller.log.paths('PUT')).toEqual([]);
  });

  it('minimal creation does not copy previous design or contents', async () => {
    const user = userEvent.setup();
    const controller = serveWorkspace();

    await openCreateWizard(user);
    await fillField(user, /^Название запуска/, 'Минимальный запуск');
    const semester = await chooseSemester(user, 'spring-2026');
    await user.click(createSubmitButton());

    await waitFor(() =>
      expect(currentLocation()).toBe(overviewRoute(MODULE_ID, CREATED_LAUNCH_ID)),
    );

    expect(controller.launchPosts).toHaveLength(1);
    expect(controller.launchPosts[0]).toMatchObject({
      title: 'Минимальный запуск',
      semester: semester.value,
      year: semester.year,
    });
    expect(controller.designPuts).toHaveLength(0);
    expect(controller.launch(CREATED_LAUNCH_ID)?.copied_from_launch_id).toBeNull();
    expect(controller.design(CREATED_LAUNCH_ID)).toBeUndefined();
    expect(controller.materials(CREATED_LAUNCH_ID)).toEqual([]);
    expect(controller.notes(CREATED_LAUNCH_ID)).toEqual([]);
    expect(controller.log.paths('POST')).toEqual([`/modules/${String(MODULE_ID)}/launches`]);
  });

  it('validates required title, dates, participant bounds and year/season controls locally', async () => {
    const user = userEvent.setup();
    const controller = serveWorkspace();

    await openCreateWizard(user);

    const yearInput = fieldByLabel(/^Год/) as HTMLInputElement;
    const semesterSelect = fieldByLabel(/^Семестр/) as HTMLSelectElement;
    const seasonOptions = within(semesterSelect)
      .getAllByRole('option')
      .map((option) => ({
        value: (option as HTMLOptionElement).value,
        label: (option.textContent ?? '').trim(),
      }));

    expect(yearInput).toBeRequired();
    expect(yearInput).toHaveValue('');
    expect(yearInput).toHaveAttribute('inputmode', 'numeric');
    expect(yearInput).toHaveAttribute('maxlength', '4');
    expect(yearInput).toHaveAttribute('placeholder', 'ГГГГ');
    expect(seasonOptions).toEqual([
      { value: '', label: 'Выберите семестр...' },
      { value: 'spring', label: 'Весна' },
      { value: 'autumn', label: 'Осень' },
    ]);
    expect(seasonOptions.some((option) => /Другой семестр|Свой семестр/i.test(option.label))).toBe(false);

    fireEvent.change(yearInput, { target: { value: '20a27' } });
    expect(yearInput).toHaveValue('2027');
    expect(
      within(semesterSelect)
        .getAllByRole('option')
        .map((option) => (option.textContent ?? '').trim()),
    ).toEqual(['Выберите семестр...', '2027 Весна', '2027 Осень']);

    fireEvent.change(fieldByLabel(/^Дата начала/), { target: { value: '01-10-2026' } });
    fireEvent.change(fieldByLabel(/^Дата окончания/), { target: { value: '01-09-2026' } });
    await user.click(createSubmitButton());

    const title = fieldByLabel(/^Название запуска/);

    expect(title).toHaveAttribute('aria-invalid', 'true');
    expect(title).toHaveFocus();
    expect(controller.launchPosts).toHaveLength(0);

    await fillField(user, /^Название запуска/, 'Запуск с ошибками');
    fireEvent.change(fieldByLabel(/^Дата окончания/), { target: { value: '01-11-2026' } });
    await user.click(createSubmitButton());

    expect(semesterSelect).toHaveAttribute('aria-invalid', 'true');
    expect(yearInput).not.toHaveAttribute('aria-invalid', 'true');
    expect(controller.launchPosts).toHaveLength(0);

    await user.selectOptions(semesterSelect, 'autumn');
    fireEvent.change(yearInput, { target: { value: '999' } });
    await user.click(createSubmitButton());

    expect(yearInput).toHaveAttribute('aria-invalid', 'true');
    expect(semesterSelect).not.toHaveAttribute('aria-invalid', 'true');
    expect(controller.launchPosts).toHaveLength(0);

    fireEvent.change(yearInput, { target: { value: '1000' } });
    const participants = fieldByLabel(/^Участники/);

    fireEvent.change(participants, { target: { value: '2147483648' } });
    await user.click(createSubmitButton());
    expect(participants).toHaveAttribute('aria-invalid', 'true');
    expect(yearInput).not.toHaveAttribute('aria-invalid', 'true');
    expect(controller.launchPosts).toHaveLength(0);

    fireEvent.change(participants, { target: { value: '-1' } });
    await user.click(createSubmitButton());
    expect(participants).toHaveAttribute('aria-invalid', 'true');
    expect(controller.launchPosts).toHaveLength(0);
  });

  it('shows a server semester mismatch inline without creating a launch', async () => {
    const user = userEvent.setup();
    const controller = serveWorkspace();

    server.use(
      http.post(`${API}/modules/${MODULE_ID}/launches`, async ({ request }) => {
        controller.launchPosts.push(JSON.parse(await request.text()) as Record<string, unknown>);

        return businessError(422, 'INVALID_LAUNCH_SEMESTER', 'Семестр не соответствует году', {
          field: 'semester',
        });
      }),
    );

    await openCreateWizard(user);
    await fillField(user, /^Название запуска/, 'Несовпадающий семестр');
    await chooseSemester(user, 'autumn-2027');
    await user.click(createSubmitButton());

    const semester = fieldByLabel(/^Семестр/);

    expect(await screen.findByText('Семестр не соответствует году')).toBeInTheDocument();
    expect(semester).toHaveAttribute('aria-invalid', 'true');
    expect(currentLocation()).toBe(createRoute());
    expect(controller.launchPosts).toHaveLength(1);
    expect(screen.getByLabelText(/^Название запуска/)).toHaveValue('Несовпадающий семестр');
  });

  it('disables duplicate submit while pending and preserves the draft on failure', async () => {
    const user = userEvent.setup();
    let posts = 0;
    const gate = deferred<Response>();

    serveWorkspace();
    server.use(
      http.post(`${API}/modules/${MODULE_ID}/launches`, () => {
        posts += 1;

        return gate.promise;
      }),
    );

    await openCreateWizard(user);
    await fillField(user, /^Название запуска/, 'Незавершённый запуск');
    await chooseSemester(user, 'autumn-2027');

    const submit = createSubmitButton();

    await user.click(submit);
    await waitFor(() => expect(posts).toBe(1));
    expect(submit).toBeDisabled();

    await user.click(submit);
    await user.type(fieldByLabel(/^Название запуска/), '{Enter}');
    expect(posts).toBe(1);

    await act(async () => {
      gate.resolve(HttpResponse.json({ detail: 'boom' }, { status: 500 }));
      await gate.promise;
    });

    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(fieldByLabel(/^Название запуска/)).toHaveValue('Незавершённый запуск');
    expect(currentLocation()).toBe(createRoute());
    expect(posts).toBe(1);
  });

  it('retries only the design save after POST already created the launch', async () => {
    const user = userEvent.setup();
    const controller = serveWorkspace();
    const designBodies: Record<string, unknown>[] = [];

    server.use(
      http.put(`${API}/launches/${CREATED_LAUNCH_ID}/design`, async ({ request }) => {
        await controller.log.record(request.clone());
        const body = JSON.parse(await request.text()) as Record<string, unknown>;

        designBodies.push(body);

        if (designBodies.length === 1) {
          return businessError(503, 'SERVICE_UNAVAILABLE', 'Сохранение формы временно недоступно');
        }

        return HttpResponse.json(makeDesignResponse(CREATED_LAUNCH_ID));
      }),
    );

    await openCreateWizard(user);
    await fillField(user, /^Название запуска/, 'Запуск с отказом сохранения формы');
    await chooseSemester(user, 'autumn-2027');
    await clickMainTab(user, 'Паспорт');
    await fillField(user, /Аннотация/, 'Черновик, который нельзя потерять');

    await user.click(createSubmitButton());

    await waitFor(() => expect(designBodies).toHaveLength(1));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(controller.launchPosts).toHaveLength(1);
    expect(currentLocation()).toBe(createRoute());
    expect(await screen.findByLabelText(/Аннотация/)).toHaveValue('Черновик, который нельзя потерять');

    const retry = within(main())
      .getAllByRole('button')
      .find((button) =>
        /^(Повторить|Создать запуск|Сохранить)/.test((button.textContent ?? '').trim()) && !button.hasAttribute('disabled'),
      );

    if (!retry) {
      throw new Error('retry/save button is missing after the design failure');
    }

    await user.click(retry);

    await waitFor(() => expect(designBodies).toHaveLength(2));
    expect(controller.launchPosts).toHaveLength(1);
    expect(controller.designPuts).toHaveLength(0);
    expect(designBodies[0]).toMatchObject({
      template_version: 1,
      data: { passport: { annotation: 'Черновик, который нельзя потерять' } },
    });
    expect(designBodies[1]).toMatchObject({
      template_version: 1,
      data: { passport: { annotation: 'Черновик, который нельзя потерять' } },
    });
    expect(controller.log.paths('PUT').filter((path) => path.endsWith('/design'))).toEqual([
      `/launches/${String(CREATED_LAUNCH_ID)}/design`,
      `/launches/${String(CREATED_LAUNCH_ID)}/design`,
    ]);
  });
});

describe('launch overview edit and delete (F03)', () => {
  it('edits_and_deletes_from_launch_overview with prefill, minimal PATCH and cached read-back', async () => {
    const user = userEvent.setup();
    const controller = serveWorkspace();

    renderWorkspace(overviewRoute());
    await screen.findByRole('heading', { level: 1, name: fixtureLaunch.title });

    const menu = await openOverviewActions(user);
    await user.click(within(menu).getByRole('menuitem', { name: /^Редактировать/ }));

    await waitFor(() => expect(currentLocation()).toBe(editRoute()));
    expect(await screen.findByRole('heading', { level: 1, name: fixtureLaunch.title })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'Обзор' })).toBeInTheDocument();
    expect(fieldByLabel(/^Название запуска/)).toHaveValue(fixtureLaunch.title);
    expect(fieldByLabel(/^Год/)).toHaveValue(String(fixtureLaunch.year));
    expect(fieldByLabel(/^Семестр/)).toHaveValue('spring');
    expect(fieldByLabel(/^Дата начала/)).toHaveValue('10-02-2026');
    expect(fieldByLabel(/^Дата окончания/)).toHaveValue('20-05-2026');
    expect(fieldByLabel(/^Участники/)).toHaveValue(fixtureLaunch.participant_count);
    expect(fieldByLabel(/^Статус/)).toHaveValue(fixtureLaunch.status);
    expect(fieldByLabel(/^Описание запуска/)).toHaveValue(fixtureLaunch.description);
    expect(fieldByLabel(/^Что изменилось/)).toHaveValue(fixtureLaunch.changes_summary);
    expect(fieldByLabel(/^Причина изменений/)).toHaveValue(fixtureLaunch.changes_reason);

    await fillField(user, /^Название запуска/, 'Запуск 101 — обновлённый');
    await fillField(user, /^Год/, '2027');
    await user.selectOptions(fieldByLabel(/^Семестр/), 'autumn');
    fireEvent.change(fieldByLabel(/^Дата начала/), { target: { value: '' } });
    await user.click(editSubmitButton());

    await waitFor(() => expect(controller.launchPatches).toHaveLength(1));
    expect(controller.launchPatches[0]).toEqual({
      launchId: LAUNCH_ID,
      body: {
        title: 'Запуск 101 — обновлённый',
        semester: 'autumn-2027',
        year: 2027,
        starts_on: null,
      },
    });

    await waitFor(() =>
      expect(currentLocation()).toMatch(
        new RegExp(`^/modules/${String(MODULE_ID)}(/launches/${String(LAUNCH_ID)})?$`),
      ),
    );
    expect((await screen.findAllByText('Запуск 101 — обновлённый')).length).toBeGreaterThan(0);
    expect(controller.launch(LAUNCH_ID)).toMatchObject({
      title: 'Запуск 101 — обновлённый',
      semester: 'autumn-2027',
      year: 2027,
      starts_on: null,
      participant_count: 3,
    });

    const returnLink = within(main())
      .getAllByRole('link')
      .find((link) => {
        const href = link.getAttribute('href') ?? '';

        return href === paths.launches(MODULE_ID) || href.startsWith(`${paths.module(MODULE_ID)}?`);
      });

    if (returnLink) {
      await user.click(returnLink);
      const card = await screen.findByTestId(`launch-card-${LAUNCH_ID}`);
      expect(within(card).getByText('Запуск 101 — обновлённый')).toBeInTheDocument();
    }
  });

  it('sends no PATCH when the edit form is unchanged, including after clearing and restoring values', async () => {
    const user = userEvent.setup();
    const controller = serveWorkspace();

    renderWorkspace(overviewRoute());
    await screen.findByRole('heading', { level: 1, name: fixtureLaunch.title });

    const menu = await openOverviewActions(user);
    await user.click(within(menu).getByRole('menuitem', { name: /^Редактировать/ }));
    await waitFor(() => expect(currentLocation()).toBe(editRoute()));

    const title = fieldByLabel(/^Название запуска/);

    await user.clear(title);
    await user.type(title, 'Временное значение');
    await user.clear(title);
    await user.type(title, fixtureLaunch.title);
    await user.click(editSubmitButton());

    await waitFor(() => expect(controller.launchPatches).toHaveLength(0));
  });

  it('deletes from overview with named note-aware confirmation, cancel safe, no file cleanup and updated parent list', async () => {
    const user = userEvent.setup();
    const controller = serveWorkspace();

    renderWorkspace(overviewRoute());
    await screen.findByRole('heading', { level: 1, name: fixtureLaunch.title });

    const menu = await openOverviewActions(user);
    await user.click(within(menu).getByRole('menuitem', { name: 'Удалить запуск' }));

    const dialog = await screen.findByRole('dialog', { name: /Удалить/ });

    expect(dialog).toHaveTextContent(fixtureLaunch.title);
    expect(dialog).toHaveTextContent(/заметк/i);
    expect(dialog).toHaveTextContent(/файл/i);
    expect(dialog).toHaveTextContent(/не удаля|сохран|остан|библиотек/i);

    await user.click(within(dialog).getByRole('button', { name: 'Отмена' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(controller.log.paths('DELETE')).toEqual([]);
    expect(currentLocation()).toBe(overviewRoute());
    expect(screen.getByRole('heading', { level: 1, name: fixtureLaunch.title })).toBeInTheDocument();

    const reopenedMenu = await openOverviewActions(user);
    await user.click(within(reopenedMenu).getByRole('menuitem', { name: 'Удалить запуск' }));
    const reopenedDialog = await screen.findByRole('dialog', { name: /Удалить/ });
    await user.click(await confirmDeleteDialog(reopenedDialog));

    await waitFor(() =>
      expect(currentLocation()).toMatch(
        new RegExp(`^/modules/${String(MODULE_ID)}(\\?view=(cards|table))?$`),
      ),
    );

    expect(controller.log.paths('DELETE')).toEqual([`/launches/${String(LAUNCH_ID)}`]);
    expect(controller.log.paths('DELETE').some((path) => path.startsWith('/stored-files'))).toBe(false);
    expect(controller.log.paths('DELETE').some((path) => path.startsWith('/materials'))).toBe(false);
    expect(await screen.findByTestId('launch-card-100')).toBeInTheDocument();
    expect(screen.queryByTestId(`launch-card-${LAUNCH_ID}`)).not.toBeInTheDocument();
    expect(await screen.findByRole('heading', { level: 1, name: fixtureModule.title })).toBeInTheDocument();
    expect(controller.log.count('GET', `/modules/${String(MODULE_ID)}/launches`)).toBeGreaterThanOrEqual(2);
  });

  it('prevents a duplicate DELETE while pending and then returns to the parent list', async () => {
    const user = userEvent.setup();
    const controller = serveWorkspace();
    const gate = deferred<Response>();
    let deleteCalls = 0;

    server.use(
      http.delete(`${API}/launches/${LAUNCH_ID}`, async ({ request }) => {
        await controller.log.record(request.clone());
        deleteCalls += 1;

        return gate.promise;
      }),
    );

    renderWorkspace(overviewRoute());
    await screen.findByRole('heading', { level: 1, name: fixtureLaunch.title });

    const menu = await openOverviewActions(user);
    await user.click(within(menu).getByRole('menuitem', { name: 'Удалить запуск' }));
    const dialog = await screen.findByRole('dialog', { name: /Удалить/ });
    const confirm = await confirmDeleteDialog(dialog);

    await user.click(confirm);
    await waitFor(() => expect(deleteCalls).toBe(1));
    expect(confirm).toBeDisabled();

    await user.click(confirm);
    await user.keyboard('{Enter}');
    expect(deleteCalls).toBe(1);

    await act(async () => {
      controller.removeLaunch(LAUNCH_ID);
      gate.resolve(HttpResponse.json({ success: true, message: 'Запуск удалён' }));
      await gate.promise;
    });

    await waitFor(() =>
      expect(currentLocation()).toMatch(
        new RegExp(`^/modules/${String(MODULE_ID)}(\\?view=(cards|table))?$`),
      ),
    );
    expect(await screen.findByTestId('launch-card-100')).toBeInTheDocument();
    expect(screen.queryByTestId(`launch-card-${LAUNCH_ID}`)).not.toBeInTheDocument();
    expect(controller.log.paths('DELETE').some((path) => path.startsWith('/stored-files'))).toBe(false);
  });

  it.each([
    [409, 'RELATED_DATA_CHANGED', 'Связанные данные изменились'],
    [503, 'CONTENT_DELETION_FAILED', 'Не удалось удалить содержимое запуска'],
  ])('keeps the overview and reports a %s delete failure without cleanup', async (status, code, message) => {
    const user = userEvent.setup();
    const controller = serveWorkspace();

    server.use(
      http.delete(`${API}/launches/${LAUNCH_ID}`, async ({ request }) => {
        await controller.log.record(request.clone());

        return businessError(status, code, message);
      }),
    );

    renderWorkspace(overviewRoute());
    await screen.findByRole('heading', { level: 1, name: fixtureLaunch.title });

    const menu = await openOverviewActions(user);
    await user.click(within(menu).getByRole('menuitem', { name: 'Удалить запуск' }));
    const dialog = await screen.findByRole('dialog', { name: /Удалить/ });
    await user.click(await confirmDeleteDialog(dialog));

    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(currentLocation()).toBe(overviewRoute());
    expect(screen.getByRole('heading', { level: 1, name: fixtureLaunch.title })).toBeInTheDocument();
    expect(controller.log.paths('DELETE')).toEqual([`/launches/${String(LAUNCH_ID)}`]);
  });
});
