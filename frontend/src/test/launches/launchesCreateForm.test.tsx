import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';

import { server } from '../server';
import {
  API,
  canonicalSemester,
  createRequestLog,
  currentLocation,
  fixtureLaunches,
  fixtureModule,
  launchCreatePath,
  makeLaunch,
  openCreateWizard,
  renderLaunches,
  returnToLaunchList,
  semesterSelectOptions,
  toLaunchMap,
} from './launchFixtures';

interface CreateServers {
  posts: Record<string, unknown>[];
  listCalls: () => number;
  log: ReturnType<typeof createRequestLog>;
}

function submitCreateButton(): HTMLElement {
  return screen.getByRole('button', { name: /^(Создать запуск|Создать|Сохранить)$/ });
}

function chooseCanonicalSemester(season: 'spring' | 'autumn' = 'autumn'): {
  value: string;
  season: 'spring' | 'autumn';
  year: string;
} {
  return canonicalSemester(season);
}

async function chooseSeasonInForm(
  user: ReturnType<typeof userEvent.setup>,
  season: 'spring' | 'autumn' = 'autumn',
  year: number = Number(chooseCanonicalSemester(season).year),
): Promise<{ value: string; season: 'spring' | 'autumn'; year: string }> {
  const choice = canonicalSemester(season, year);
  const yearInput = screen.getByLabelText('Год') as HTMLInputElement;

  await user.clear(yearInput);
  await user.type(yearInput, choice.year);
  await user.selectOptions(screen.getByLabelText('Семестр'), choice.season);

  return choice;
}

/** Module, launch list, workspace reads and create endpoint for the launch wizard tests. */
function serveCreateEndpoint(
  created = makeLaunch(1, 13, {
    title: 'Запуск 13',
    year: Number(chooseCanonicalSemester().year),
    semester: chooseCanonicalSemester().value,
  }),
): CreateServers {
  const posts: Record<string, unknown>[] = [];
  const log = createRequestLog();
  let listCalls = 0;
  const launchesById = new Map(
    [created, ...fixtureLaunches].map((launch) => [launch.id, launch]),
  );

  server.use(
    http.get(`${API}/modules/:moduleId`, async ({ request }) => {
      await log.record(request);

      return HttpResponse.json(fixtureModule);
    }),
    http.get(`${API}/modules/:moduleId/launches`, async ({ request }) => {
      await log.record(request);
      listCalls += 1;

      const rows = listCalls === 1 ? fixtureLaunches : [created, ...fixtureLaunches];

      return HttpResponse.json(toLaunchMap(rows.filter((row, index) => rows.findIndex((other) => other.id === row.id) === index)));
    }),
    http.get(`${API}/launches/:launchId`, async ({ params, request }) => {
      await log.record(request);
      const launch = launchesById.get(Number(params.launchId));

      return launch
        ? HttpResponse.json(launch)
        : HttpResponse.json(
            {
              error: {
                ErrorCode: 'LAUNCH_NOT_FOUND',
                ErrorMessage: 'Запуск не найден',
                ErrorField: null,
                ErrorContext: null,
              },
            },
            { status: 404 },
          );
    }),
    http.get(`${API}/launches/:launchId/materials`, async ({ request }) => {
      await log.record(request);

      return HttpResponse.json({});
    }),
    http.get(`${API}/launches/:launchId/notes`, async ({ request }) => {
      await log.record(request);

      return HttpResponse.json({});
    }),
    http.get(`${API}/launches/:launchId/sections`, async ({ request }) => {
      await log.record(request);

      return HttpResponse.json({});
    }),
    http.get(`${API}/launches/:launchId/design`, async ({ params, request }) => {
      await log.record(request);

      return HttpResponse.json({
        launch_id: Number(params.launchId),
        template_version: 1,
        data: {},
        created_at: null,
        updated_at: null,
      });
    }),
    http.get(`${API}/launches/:launchId/reflection`, async ({ params, request }) => {
      await log.record(request);

      return HttpResponse.json({
        launch_id: Number(params.launchId),
        what_went_well: null,
        recurring_problems: null,
        materials_to_update: null,
        decisions_to_keep: null,
        created_at: null,
        updated_at: null,
      });
    }),
    http.get(`${API}/launch-design/template`, async ({ request }) => {
      await log.record(request);

      return HttpResponse.json({ template_version: 1, description: '', data_schema: {} });
    }),
    http.get(`${API}/stored-files`, async ({ request }) => {
      await log.record(request);

      return HttpResponse.json({ detail: 'stored-files are not read by launch creation' }, { status: 503 });
    }),
    http.delete(`${API}/stored-files/:fileId`, async ({ request }) => {
      await log.record(request);

      return HttpResponse.json({ detail: 'launch creation must not delete stored files' }, { status: 500 });
    }),
    http.post(`${API}/modules/:moduleId/launches`, async ({ request }) => {
      await log.record(request);
      posts.push(JSON.parse(await request.clone().text()) as Record<string, unknown>);

      return HttpResponse.json(created, { status: 201 });
    }),
  );

  return { posts, listCalls: () => listCalls, log };
}

async function reachLaunchListAfterCreate(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  await waitFor(() => expect(currentLocation()).not.toBe(launchCreatePath(1)));

  if (!/^\/modules\/1(\?view=(cards|table))?$/.test(currentLocation())) {
    await returnToLaunchList(user);
  }
}

describe('create launch wizard', () => {
  it('opens the labelled wizard route with required title and semester fields and cancel', async () => {
    const user = userEvent.setup();

    serveCreateEndpoint();
    renderLaunches();
    await openCreateWizard(user);

    expect(currentLocation()).toBe(launchCreatePath(1));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByLabelText('Название запуска')).toBeRequired();
    expect(screen.getByLabelText('Год')).toBeRequired();
    expect(screen.getByLabelText('Год')).toHaveValue('');
    expect(screen.getByLabelText('Семестр')).toBeRequired();
    expect(screen.getByLabelText('Семестр')).toHaveValue('');
    expect(screen.getByLabelText('Статус')).toHaveValue('draft');

    const cancel =
      screen.queryByRole('link', { name: 'Отмена' }) ??
      screen.getByRole('button', { name: 'Отмена' });

    expect(cancel).toBeInTheDocument();
  });

  it('offers a numeric year input and two season options with dynamic year labels and no custom semester', async () => {
    const user = userEvent.setup();

    serveCreateEndpoint();
    renderLaunches();
    await openCreateWizard(user);

    const yearInput = screen.getByLabelText('Год') as HTMLInputElement;
    const semester = screen.getByLabelText('Семестр') as HTMLSelectElement;

    expect(yearInput).toBeRequired();
    expect(yearInput).toHaveValue('');
    expect(yearInput).toHaveAttribute('inputmode', 'numeric');
    expect(yearInput).toHaveAttribute('maxlength', '4');
    expect(yearInput).toHaveAttribute('placeholder', 'ГГГГ');
    expect(semester).toBeRequired();
    expect(semester).toHaveValue('');
    expect(within(semester).getByRole('option', { name: 'Выберите семестр...' })).toHaveAttribute('value', '');
    expect(semesterSelectOptions(semester)).toEqual([
      { value: 'spring', label: 'Весна' },
      { value: 'autumn', label: 'Осень' },
    ]);

    fireEvent.change(yearInput, { target: { value: '2027' } });
    expect(yearInput).toHaveValue('2027');
    expect(semesterSelectOptions(semester)).toEqual([
      { value: 'spring', label: '2027 Весна' },
      { value: 'autumn', label: '2027 Осень' },
    ]);
    expect(semesterSelectOptions(semester).some((option) => option.value === 'custom')).toBe(false);
    expect(within(semester).queryByRole('option', { name: /Другой семестр/i })).toBeNull();
    expect(screen.queryByLabelText('Свой семестр')).toBeNull();

    await user.selectOptions(semester, 'autumn');
    expect(semester).toHaveValue('autumn');
    expect(yearInput).toHaveValue('2027');
  });

  it('rejects a blank or whitespace-only title locally without a request', async () => {
    const user = userEvent.setup();
    const { posts } = serveCreateEndpoint();

    renderLaunches();
    await openCreateWizard(user);

    const title = screen.getByLabelText('Название запуска');

    await user.type(title, '   ');
    await chooseSeasonInForm(user, 'autumn', 2027);
    await user.click(submitCreateButton());

    expect(title).toHaveAttribute('aria-invalid', 'true');
    expect(posts).toHaveLength(0);
    expect(currentLocation()).toBe(launchCreatePath(1));
  });

  it('rejects an end date before the start date locally without a request', async () => {
    const user = userEvent.setup();
    const { posts } = serveCreateEndpoint();

    renderLaunches();
    await openCreateWizard(user);

    const season = await chooseSeasonInForm(user, 'autumn', 2027);

    await user.type(screen.getByLabelText('Название запуска'), 'Запуск 13');
    fireEvent.change(screen.getByLabelText('Дата начала'), { target: { value: `10-09-${season.year}` } });
    fireEvent.change(screen.getByLabelText('Дата окончания'), { target: { value: `01-09-${season.year}` } });
    await user.click(submitCreateButton());

    expect(screen.getByLabelText('Дата окончания')).toHaveAttribute('aria-invalid', 'true');
    expect(posts).toHaveLength(0);
    expect(currentLocation()).toBe(launchCreatePath(1));
  });

  it('rejects negative and fractional participant counts locally', async () => {
    const user = userEvent.setup();
    const { posts } = serveCreateEndpoint();

    renderLaunches();
    await openCreateWizard(user);

    await user.type(screen.getByLabelText('Название запуска'), 'Запуск 13');
    await chooseSeasonInForm(user, 'autumn', 2027);

    const participants = screen.getByLabelText('Участники');

    fireEvent.change(participants, { target: { value: '-1' } });
    await user.click(submitCreateButton());
    expect(participants).toHaveAttribute('aria-invalid', 'true');
    expect(posts).toHaveLength(0);

    fireEvent.change(participants, { target: { value: '2.5' } });
    await user.click(submitCreateButton());
    expect(participants).toHaveAttribute('aria-invalid', 'true');
    expect(posts).toHaveLength(0);
  });

  it('posts the canonical create body with its paired year/semester and refreshes the launch list', async () => {
    const user = userEvent.setup();
    const desiredSeason = canonicalSemester('autumn', 2027);
    const created = makeLaunch(1, 13, {
      title: 'Запуск 13',
      year: Number(desiredSeason.year),
      semester: desiredSeason.value,
    });
    const { posts, listCalls, log } = serveCreateEndpoint(created);

    renderLaunches();
    await openCreateWizard(user);

    const yearInput = screen.getByLabelText('Год') as HTMLInputElement;
    const semester = screen.getByLabelText('Семестр') as HTMLSelectElement;

    await user.type(screen.getByLabelText('Название запуска'), 'Запуск 13');
    await user.type(yearInput, '2026');
    await user.selectOptions(semester, 'spring');
    expect(semester).toHaveValue('spring');
    fireEvent.change(yearInput, { target: { value: desiredSeason.year } });
    expect(yearInput).toHaveValue(desiredSeason.year);
    expect(semester).toHaveValue('spring');
    expect(semesterSelectOptions(semester)).toEqual([
      { value: 'spring', label: '2027 Весна' },
      { value: 'autumn', label: '2027 Осень' },
    ]);
    await user.selectOptions(semester, desiredSeason.season);
    expect(semester).toHaveValue('autumn');
    expect(yearInput).toHaveValue(desiredSeason.year);

    fireEvent.change(screen.getByLabelText('Дата начала'), { target: { value: `20-12-${desiredSeason.year}` } });
    fireEvent.change(screen.getByLabelText('Дата окончания'), { target: { value: `15-01-${String(Number(desiredSeason.year) + 1)}` } });
    fireEvent.change(screen.getByLabelText('Участники'), { target: { value: '0' } });
    await user.click(submitCreateButton());

    await waitFor(() => expect(posts).toHaveLength(1));

    const body = posts[0];

    if (!body) {
      throw new Error('create request body was not captured');
    }

    expect(body).toMatchObject({
      title: 'Запуск 13',
      semester: desiredSeason.value,
      year: Number(desiredSeason.year),
      status: 'draft',
      participant_count: 0,
      starts_on: `${desiredSeason.year}-12-20`,
      ends_on: `${String(Number(desiredSeason.year) + 1)}-01-15`,
    });

    for (const forbidden of [
      'id',
      'module_id',
      'owner_id',
      'copied_from_launch_id',
      'material_ids',
      'created_at',
      'updated_at',
    ]) {
      expect(body).not.toHaveProperty(forbidden);
    }

    await reachLaunchListAfterCreate(user);
    expect(await screen.findByTestId('launch-card-13')).toBeInTheDocument();
    expect(listCalls()).toBeGreaterThanOrEqual(2);
    expect(log.paths('DELETE')).toEqual([]);
    expect(log.paths('PATCH')).toEqual([]);
    expect(log.requests.some((entry) => entry.path.startsWith('/stored-files'))).toBe(false);
    expect(created.id).toBe(13);
  });

  it('maps a server INVALID_LAUNCH_SEMESTER error inline on the semester field', async () => {
    const user = userEvent.setup();
    const { log } = serveCreateEndpoint();
    let attempts = 0;
    const bodies: Record<string, unknown>[] = [];

    server.use(
      http.post(`${API}/modules/:moduleId/launches`, async ({ request }) => {
        attempts += 1;
        const body = JSON.parse(await request.clone().text()) as Record<string, unknown>;

        bodies.push(body);
        await log.record(request);

        return HttpResponse.json(
          {
            error: {
              ErrorCode: 'INVALID_LAUNCH_SEMESTER',
              ErrorMessage: 'Семестр не соответствует году запуска',
              ErrorField: 'semester',
              ErrorContext: null,
            },
          },
          { status: 422 },
        );
      }),
    );

    renderLaunches();
    await openCreateWizard(user);

    await user.type(screen.getByLabelText('Название запуска'), 'Запуск 13');
    const season = await chooseSeasonInForm(user, 'autumn', 2027);
    await user.click(submitCreateButton());

    await waitFor(() => expect(attempts).toBe(1));
    expect(
      await screen.findByText(/Семестр не соответствует году запуска|семестр.*год запуска/i),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Семестр')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByLabelText('Семестр')).toHaveValue(season.season);
    expect(screen.getByLabelText('Год')).toHaveValue(season.year);
    expect(screen.getByLabelText('Название запуска')).toHaveValue('Запуск 13');
    expect(currentLocation()).toBe(launchCreatePath(1));
    expect(bodies[0]).toMatchObject({ semester: season.value, year: Number(season.year) });
    expect(log.requests.some((entry) => entry.path.startsWith('/stored-files'))).toBe(false);
  });

  it('navigates back without writing to the API on cancel', async () => {
    const user = userEvent.setup();
    const { posts, log } = serveCreateEndpoint();

    renderLaunches();
    await openCreateWizard(user);

    await user.type(screen.getByLabelText('Название запуска'), 'Черновик');
    await chooseSeasonInForm(user, 'autumn', 2027);

    const cancel =
      screen.queryByRole('link', { name: 'Отмена' }) ??
      screen.getByRole('button', { name: 'Отмена' });

    await user.click(cancel);

    await waitFor(() =>
      expect(currentLocation()).toMatch(/^\/modules\/1(\?view=(cards|table))?$/),
    );
    expect(posts).toHaveLength(0);
    expect(log.paths('POST')).toEqual([]);
    expect(log.paths('PATCH')).toEqual([]);
    expect(log.paths('PUT')).toEqual([]);
    expect(log.paths('DELETE')).toEqual([]);
  });

  it('keeps the entered values and reports a failed create inline', async () => {
    const user = userEvent.setup();
    const { log } = serveCreateEndpoint();
    let attempts = 0;

    server.use(
      http.post(`${API}/modules/:moduleId/launches`, async ({ request }) => {
        attempts += 1;
        await log.record(request);

        return HttpResponse.json({ detail: 'boom' }, { status: 500 });
      }),
    );

    renderLaunches();
    await openCreateWizard(user);

    await user.type(screen.getByLabelText('Название запуска'), 'Запуск 13');
    const season = await chooseSeasonInForm(user, 'autumn', 2027);
    await user.click(submitCreateButton());

    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(attempts).toBe(1);
    expect(currentLocation()).toBe(launchCreatePath(1));
    expect(screen.getByLabelText('Название запуска')).toHaveValue('Запуск 13');
    expect(screen.getByLabelText('Семестр')).toHaveValue(season.season);
    expect(screen.getByLabelText('Год')).toHaveValue(season.year);
  });
});
