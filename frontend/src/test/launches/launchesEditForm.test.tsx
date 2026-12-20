import { fireEvent, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';

import type { LaunchResponse } from '../../redux/api';
import { server } from '../server';
import {
  API,
  EDIT_SUBMIT,
  createRequestLog,
  fixtureLaunch,
  currentLocation,
  fixtureLaunches,
  fixtureModule,
  launchEditPath,
  openLaunchEdit,
  renderLaunches,
  returnToLaunchList,
  semesterSelectOptions,
  toLaunchMap,
} from './launchFixtures';

interface EditServers {
  patches: Record<string, unknown>[];
  listCalls: () => number;
  log: ReturnType<typeof createRequestLog>;
}

/** Module, launch reads and PATCH endpoint for the edit wizard. */
function serveEditEndpoint(updated: LaunchResponse): EditServers {
  const patches: Record<string, unknown>[] = [];
  const log = createRequestLog();
  const launches = new Map(fixtureLaunches.map((launch) => [launch.id, launch]));
  launches.set(updated.id, fixtureLaunch(updated.id));
  let listCalls = 0;

  server.use(
    http.get(`${API}/modules/:moduleId`, async ({ request }) => {
      await log.record(request);

      return HttpResponse.json(fixtureModule);
    }),
    http.get(`${API}/modules/:moduleId/launches`, async ({ request }) => {
      await log.record(request);
      listCalls += 1;

      return HttpResponse.json(toLaunchMap([...launches.values()]));
    }),
    http.get(`${API}/launches/:launchId`, async ({ params, request }) => {
      await log.record(request);
      const launch = launches.get(Number(params.launchId));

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
    http.get(`${API}/stored-files`, async ({ request }) => {
      await log.record(request);

      return HttpResponse.json({ detail: 'stored-files are not read by launch editing' }, { status: 503 });
    }),
    http.delete(`${API}/stored-files/:fileId`, async ({ request }) => {
      await log.record(request);

      return HttpResponse.json({ detail: 'launch editing must not delete stored files' }, { status: 500 });
    }),
    http.patch(`${API}/launches/:launchId`, async ({ params, request }) => {
      await log.record(request);
      const patch = JSON.parse(await request.clone().text()) as Record<string, unknown>;

      patches.push(patch);
      const previous = launches.get(Number(params.launchId)) ?? fixtureLaunch(Number(params.launchId));
      const next = { ...previous, ...patch } as LaunchResponse;

      launches.set(next.id, next);

      return HttpResponse.json(next);
    }),
  );

  return { patches, listCalls: () => listCalls, log };
}

async function saveEdit(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  await user.click(screen.getByRole('button', { name: EDIT_SUBMIT }));
}

async function settleRequests(): Promise<void> {
  for (let turn = 0; turn < 6; turn += 1) {
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    });
  }
}

describe('edit launch form', () => {
  it('opens the edit route with the server values of the chosen launch', async () => {
    const user = userEvent.setup();

    serveEditEndpoint(fixtureLaunch(10));
    renderLaunches();

    await openLaunchEdit(user, 10);

    expect(currentLocation()).toBe(launchEditPath(1, 10));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByLabelText('Название запуска')).toHaveValue('Запуск 10');
    expect(screen.getByLabelText('Год')).toHaveValue('2026');
    expect(screen.getByLabelText('Семестр')).toHaveValue('spring');
    expect(screen.getByLabelText('Дата начала')).toHaveValue('01-02-2026');
    expect(screen.getByLabelText('Дата окончания')).toHaveValue('15-03-2026');
    expect(screen.getByLabelText('Участники')).toHaveValue(0);
    expect(screen.getByLabelText('Статус')).toHaveValue('active');
    expect(screen.getByLabelText('Что изменилось')).toHaveValue('Добавили проектную работу');
    expect(screen.getByLabelText('Причина изменений')).toHaveValue('Изменили программу');
  });

  it('sends no request when the form is unchanged', async () => {
    const user = userEvent.setup();
    const { patches, log } = serveEditEndpoint(fixtureLaunch(10));

    renderLaunches();
    await openLaunchEdit(user, 10);
    await saveEdit(user);
    await settleRequests();

    expect(patches).toHaveLength(0);
    expect(log.paths('PATCH')).toHaveLength(0);
    expect(log.paths('PUT')).toHaveLength(0);
    expect(log.paths('DELETE')).toHaveLength(0);
    expect(log.requests.some((entry) => entry.path.startsWith('/stored-files'))).toBe(false);
  });

  it('patches only the changed title and refreshes the launch list', async () => {
    const user = userEvent.setup();
    const { patches, listCalls } = serveEditEndpoint({
      ...fixtureLaunch(10),
      title: 'Запуск 10 (обновлён)',
    });

    renderLaunches();
    await openLaunchEdit(user, 10);

    const title = screen.getByLabelText('Название запуска');

    await user.clear(title);
    await user.type(title, 'Запуск 10 (обновлён)');
    await saveEdit(user);

    await waitFor(() => expect(patches).toHaveLength(1));
    expect(patches[0]).toEqual({ title: 'Запуск 10 (обновлён)' });
    await settleRequests();
    await returnToLaunchList(user);

    expect(await screen.findByText('Запуск 10 (обновлён)')).toBeInTheDocument();
    expect(listCalls()).toBeGreaterThanOrEqual(2);
  });

  it('sends an explicit null for a cleared date and omits the untouched date', async () => {
    const user = userEvent.setup();
    const { patches } = serveEditEndpoint(fixtureLaunch(10));

    renderLaunches();
    await openLaunchEdit(user, 10);
    fireEvent.change(screen.getByLabelText('Дата окончания'), { target: { value: '' } });
    await saveEdit(user);

    await waitFor(() => expect(patches).toHaveLength(1));
    expect(patches[0]).toEqual({ ends_on: null });
  });

  it('sends an explicit null for a cleared participant count', async () => {
    const user = userEvent.setup();
    const { patches } = serveEditEndpoint(fixtureLaunch(10));

    renderLaunches();
    await openLaunchEdit(user, 10);
    fireEvent.change(screen.getByLabelText('Участники'), { target: { value: '' } });
    await saveEdit(user);

    await waitFor(() => expect(patches).toHaveLength(1));
    expect(patches[0]).toEqual({ participant_count: null });
  });

  it('sends an explicit null for cleared change text', async () => {
    const user = userEvent.setup();
    const { patches } = serveEditEndpoint(fixtureLaunch(10));

    renderLaunches();
    await openLaunchEdit(user, 10);
    await user.clear(screen.getByLabelText('Что изменилось'));
    await user.clear(screen.getByLabelText('Причина изменений'));
    await saveEdit(user);

    await waitFor(() => expect(patches).toHaveLength(1));
    expect(patches[0]).toEqual({ changes_summary: null, changes_reason: null });
  });

  it('clears a description to an empty string rather than null', async () => {
    const user = userEvent.setup();
    const { patches } = serveEditEndpoint({ ...fixtureLaunch(9), description: '' });

    renderLaunches();
    await openLaunchEdit(user, 9);

    const description = screen.getByLabelText('Описание запуска');

    expect(description).toHaveValue('Базовый запуск');
    await user.clear(description);
    await saveEdit(user);

    await waitFor(() => expect(patches).toHaveLength(1));
    expect(patches[0]).toEqual({ description: '' });
  });

  it('validates merged dates including the unchanged field before patching', async () => {
    const user = userEvent.setup();
    const { patches } = serveEditEndpoint(fixtureLaunch(10));

    renderLaunches();
    await openLaunchEdit(user, 10);

    const startsOn = screen.getByLabelText('Дата начала');
    const endsOn = screen.getByLabelText('Дата окончания');

    fireEvent.change(startsOn, { target: { value: '01-04-2026' } });
    await saveEdit(user);

    expect([startsOn, endsOn].some((input) => input.getAttribute('aria-invalid') === 'true')).toBe(true);
    expect(patches).toHaveLength(0);
  });

  it('places a server INVALID_LAUNCH_DATES error on the reported date field', async () => {
    const user = userEvent.setup();
    let attempts = 0;

    serveEditEndpoint(fixtureLaunch(10));
    server.use(
      http.patch(`${API}/launches/10`, () => {
        attempts += 1;

        return HttpResponse.json(
          {
            error: {
              ErrorCode: 'INVALID_LAUNCH_DATES',
              ErrorMessage: 'Дата окончания не может быть раньше даты начала',
              ErrorField: 'ends_on',
              ErrorContext: null,
            },
          },
          { status: 422 },
        );
      }),
    );

    renderLaunches();
    await openLaunchEdit(user, 10);
    fireEvent.change(screen.getByLabelText('Дата окончания'), { target: { value: '20-02-2026' } });
    await saveEdit(user);

    expect(
      await screen.findByText('Дата окончания не может быть раньше даты начала'),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Дата окончания')).toHaveAttribute('aria-invalid', 'true');
    expect(attempts).toBe(1);
    expect(currentLocation()).toBe(launchEditPath(1, 10));
  });

  it('rejects negative and fractional participant counts before patching', async () => {
    const user = userEvent.setup();
    const { patches } = serveEditEndpoint(fixtureLaunch(10));

    renderLaunches();
    await openLaunchEdit(user, 10);

    const participants = screen.getByLabelText('Участники');

    fireEvent.change(participants, { target: { value: '-3' } });
    await saveEdit(user);
    expect(participants).toHaveAttribute('aria-invalid', 'true');
    expect(patches).toHaveLength(0);

    fireEvent.change(participants, { target: { value: '1.5' } });
    await saveEdit(user);
    expect(participants).toHaveAttribute('aria-invalid', 'true');
    expect(patches).toHaveLength(0);
  });

  it('patches only the semester when switching spring to autumn in the same year', async () => {
    const user = userEvent.setup();
    const launch = fixtureLaunch(10);
    const { patches } = serveEditEndpoint(launch);

    renderLaunches();
    await openLaunchEdit(user, 10);

    const semester = screen.getByLabelText('Семестр') as HTMLSelectElement;

    await user.selectOptions(semester, 'autumn');
    expect(semester).toHaveValue('autumn');
    expect(screen.getByLabelText('Год')).toHaveValue(String(launch.year));
    await saveEdit(user);

    await waitFor(() => expect(patches).toHaveLength(1));
    expect(patches[0]).toEqual({ semester: `autumn-${String(launch.year)}` });
  });

  it('patches a paired semester and year without extraneous fields when changing year', async () => {
    const user = userEvent.setup();
    const launch = fixtureLaunch(10);
    const { patches } = serveEditEndpoint(launch);

    renderLaunches();
    await openLaunchEdit(user, 10);

    const yearInput = screen.getByLabelText('Год') as HTMLInputElement;
    const semester = screen.getByLabelText('Семестр') as HTMLSelectElement;
    const targetYear = String(launch.year + 1);

    await user.clear(yearInput);
    await user.type(yearInput, targetYear);
    expect(yearInput).toHaveValue(targetYear);
    expect(semester).toHaveValue('spring');
    expect(semesterSelectOptions(semester)).toEqual([
      { value: 'spring', label: `${targetYear} Весна` },
      { value: 'autumn', label: `${targetYear} Осень` },
    ]);
    await saveEdit(user);

    await waitFor(() => expect(patches).toHaveLength(1));
    expect(patches[0]).toEqual({
      semester: `spring-${targetYear}`,
      year: Number(targetYear),
    });
  });

  it('does not allow arbitrary legacy semesters and offers only two season options for the year', async () => {
    const user = userEvent.setup();

    serveEditEndpoint(fixtureLaunch(10));
    renderLaunches();
    await openLaunchEdit(user, 10);

    const yearInput = screen.getByLabelText('Год') as HTMLInputElement;
    const semester = screen.getByLabelText('Семестр') as HTMLSelectElement;

    expect(yearInput).toHaveValue('2026');
    expect(semesterSelectOptions(semester)).toEqual([
      { value: 'spring', label: '2026 Весна' },
      { value: 'autumn', label: '2026 Осень' },
    ]);
    expect(semesterSelectOptions(semester).some((option) => option.value === 'custom')).toBe(false);
    expect(screen.queryByRole('option', { name: /Другой семестр/i })).toBeNull();
    expect(screen.queryByLabelText('Свой семестр')).toBeNull();

    fireEvent.change(yearInput, { target: { value: '2027' } });
    expect(yearInput).toHaveValue('2027');
    expect(semester).toHaveValue('spring');
    expect(semesterSelectOptions(semester)).toEqual([
      { value: 'spring', label: '2027 Весна' },
      { value: 'autumn', label: '2027 Осень' },
    ]);
  });

  it('keeps the year and semester fixed when cross-year dates are entered', async () => {
    const user = userEvent.setup();
    const launch = fixtureLaunch(10);
    const { patches } = serveEditEndpoint(launch);

    renderLaunches();
    await openLaunchEdit(user, 10);

    const startsOn = `${String(launch.year)}-12-20`;
    const endsOn = `${String(launch.year + 1)}-01-15`;

    fireEvent.change(screen.getByLabelText('Дата начала'), { target: { value: '20-12-2026' } });
    fireEvent.change(screen.getByLabelText('Дата окончания'), { target: { value: '15-01-2027' } });

    expect(screen.getByLabelText('Дата начала')).toHaveValue('20-12-2026');
    expect(screen.getByLabelText('Дата окончания')).toHaveValue('15-01-2027');
    expect(screen.getByLabelText('Год')).toHaveValue(String(launch.year));
    expect(screen.getByLabelText('Семестр')).toHaveValue('spring');
    await saveEdit(user);

    await waitFor(() => expect(patches).toHaveLength(1));
    expect(patches[0]).toEqual({ starts_on: startsOn, ends_on: endsOn });
  });

  it('displays a server INVALID_LAUNCH_SEMESTER error inline on the semester field via ErrorField', async () => {
    const user = userEvent.setup();
    const launch = fixtureLaunch(10);
    serveEditEndpoint(launch);
    let attempts = 0;

    server.use(
      http.patch(`${API}/launches/10`, () => {
        attempts += 1;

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
    await openLaunchEdit(user, 10);

    const semester = screen.getByLabelText('Семестр') as HTMLSelectElement;

    await user.selectOptions(semester, 'autumn');
    await saveEdit(user);

    await waitFor(() => expect(attempts).toBe(1));
    expect(
      await screen.findByText(/Семестр не соответствует году запуска|семестр.*год запуска/i),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Семестр')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByLabelText('Название запуска')).toHaveValue('Запуск 10');
    expect(screen.getByLabelText('Год')).toHaveValue(String(launch.year));
    expect(screen.getByLabelText('Семестр')).toHaveValue('autumn');
    expect(currentLocation()).toBe(launchEditPath(1, 10));
  });
});
