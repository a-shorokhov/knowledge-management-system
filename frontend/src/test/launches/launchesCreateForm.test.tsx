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
  year: string;
} {
  return canonicalSemester(season);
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
    expect(screen.getByLabelText('Семестр')).toBeRequired();
    expect(screen.getByLabelText('Статус')).toHaveValue('draft');

    const cancel =
      screen.queryByRole('link', { name: 'Отмена' }) ??
      screen.getByRole('button', { name: 'Отмена' });

    expect(cancel).toBeInTheDocument();
  });

  it('offers canonical spring and autumn options backed by explicit years without a custom semester', async () => {
    const user = userEvent.setup();

    serveCreateEndpoint();
    renderLaunches();
    await openCreateWizard(user);

    const semester = screen.getByLabelText('Семестр');
    const options = semesterSelectOptions(semester);

    expect(options.length).toBeGreaterThanOrEqual(2);

    for (const option of options) {
      expect(option.value).toMatch(/^(spring|autumn)-\d{4}$/);
      expect(option.label).toMatch(/^(Весна|Осень) \d{4}$/);

      const [season, year] = option.label.split(' ');

      expect(option.value).toBe(`${season === 'Весна' ? 'spring' : 'autumn'}-${year}`);
    }

    const years = options.map((option) => Number(option.value.split('-')[1]));

    expect(new Set(years).size).toBeGreaterThan(1);
    expect(options.some((option) => option.value.startsWith('spring-'))).toBe(true);
    expect(options.some((option) => option.value.startsWith('autumn-'))).toBe(true);
    expect(within(semester).queryByRole('option', { name: /Другой семестр/i })).toBeNull();
    expect(screen.queryByLabelText('Свой семестр')).toBeNull();

    const autumn = options.find((option) => option.value.startsWith('autumn-'))!;
    const year = autumn.value.split('-')[1];

    await user.selectOptions(semester, autumn.value);

    const yearInput = screen.queryByLabelText('Год');

    if (yearInput) {
      expect(yearInput).toHaveValue(year);
    }
  });

  it('rejects a blank or whitespace-only title locally without a request', async () => {
    const user = userEvent.setup();
    const { posts } = serveCreateEndpoint();

    renderLaunches();
    await openCreateWizard(user);

    const title = screen.getByLabelText('Название запуска');
    const season = chooseCanonicalSemester();

    await user.type(title, '   ');
    await user.selectOptions(screen.getByLabelText('Семестр'), season.value);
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

    const season = chooseCanonicalSemester();

    await user.type(screen.getByLabelText('Название запуска'), 'Запуск 13');
    await user.selectOptions(screen.getByLabelText('Семестр'), season.value);
    fireEvent.change(screen.getByLabelText('Дата начала'), { target: { value: `${season.year}-09-10` } });
    fireEvent.change(screen.getByLabelText('Дата окончания'), { target: { value: `${season.year}-09-01` } });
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

    const season = chooseCanonicalSemester();

    await user.type(screen.getByLabelText('Название запуска'), 'Запуск 13');
    await user.selectOptions(screen.getByLabelText('Семестр'), season.value);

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
    const desiredSeason = chooseCanonicalSemester('autumn');
    const created = makeLaunch(1, 13, {
      title: 'Запуск 13',
      year: Number(desiredSeason.year),
      semester: desiredSeason.value,
    });
    const { posts, listCalls, log } = serveCreateEndpoint(created);

    renderLaunches();
    await openCreateWizard(user);

    const options = semesterSelectOptions(screen.getByLabelText('Семестр'));
    const spring = options.find((option) => option.value.startsWith('spring-'))!;
    const autumnSameYear = options.find(
      (option) =>
        option.value.startsWith('autumn-') &&
        option.value.split('-')[1] === spring.value.split('-')[1],
    )!;

    await user.type(screen.getByLabelText('Название запуска'), 'Запуск 13');
    await user.selectOptions(screen.getByLabelText('Семестр'), spring.value);
    await user.selectOptions(screen.getByLabelText('Семестр'), autumnSameYear.value);

    const year = autumnSameYear.value.split('-')[1];

    if (screen.queryByLabelText('Год')) {
      expect(screen.getByLabelText('Год')).toHaveValue(year);
    }

    fireEvent.change(screen.getByLabelText('Дата начала'), { target: { value: `${year}-12-20` } });
    fireEvent.change(screen.getByLabelText('Дата окончания'), { target: { value: `${String(Number(year) + 1)}-01-15` } });
    fireEvent.change(screen.getByLabelText('Участники'), { target: { value: '0' } });
    await user.click(submitCreateButton());

    await waitFor(() => expect(posts).toHaveLength(1));

    const body = posts[0];

    if (!body) {
      throw new Error('create request body was not captured');
    }

    expect(body).toMatchObject({
      title: 'Запуск 13',
      semester: autumnSameYear.value,
      year: Number(year),
      status: 'draft',
      participant_count: 0,
      starts_on: `${year}-12-20`,
      ends_on: `${String(Number(year) + 1)}-01-15`,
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

    const season = chooseCanonicalSemester();

    await user.type(screen.getByLabelText('Название запуска'), 'Запуск 13');
    await user.selectOptions(screen.getByLabelText('Семестр'), season.value);
    await user.click(submitCreateButton());

    await waitFor(() => expect(attempts).toBe(1));
    expect(
      await screen.findByText(/Семестр не соответствует году запуска|семестр.*год запуска/i),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Семестр')).toHaveAttribute('aria-invalid', 'true');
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
    await user.selectOptions(screen.getByLabelText('Семестр'), chooseCanonicalSemester().value);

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

    const season = chooseCanonicalSemester();

    await user.type(screen.getByLabelText('Название запуска'), 'Запуск 13');
    await user.selectOptions(screen.getByLabelText('Семестр'), season.value);
    await user.click(submitCreateButton());

    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(attempts).toBe(1);
    expect(currentLocation()).toBe(launchCreatePath(1));
    expect(screen.getByLabelText('Название запуска')).toHaveValue('Запуск 13');
    expect(screen.getByLabelText('Семестр')).toHaveValue(season.value);
  });
});
