import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';

import type { LaunchResponse } from '../../redux/api';
import { server } from '../server';
import {
  API,
  EDIT_SUBMIT,
  fixtureLaunch,
  fixtureLaunches,
  fixtureModule,
  openLaunchDialog,
  renderLaunches,
  toLaunchMap,
} from './launchFixtures';

interface EditServers {
  patches: Record<string, unknown>[];
  listCalls: () => number;
}

/** Module, launch collection/detail and PATCH endpoints for the edit dialog. */
function serveEditEndpoint(updated: LaunchResponse): EditServers {
  const patches: Record<string, unknown>[] = [];
  const launches = new Map(fixtureLaunches.map((launch) => [launch.id, launch]));
  let listCalls = 0;

  server.use(
    http.get(`${API}/modules/:moduleId`, () => HttpResponse.json(fixtureModule)),
    http.get(`${API}/modules/:moduleId/launches`, () => {
      listCalls += 1;

      return HttpResponse.json(toLaunchMap([...launches.values()]));
    }),
    http.get(`${API}/launches/:launchId`, ({ params }) =>
      HttpResponse.json(launches.get(Number(params.launchId)) ?? fixtureLaunch(Number(params.launchId))),
    ),
    http.get(`${API}/launches/:launchId/materials`, () => HttpResponse.json({})),
    http.get(`${API}/launches/:launchId/notes`, () => HttpResponse.json({})),
    http.patch(`${API}/launches/:launchId`, async ({ params, request }) => {
      patches.push(JSON.parse(await request.text()) as Record<string, unknown>);
      launches.set(Number(params.launchId), updated);

      return HttpResponse.json(updated);
    }),
  );

  return { patches, listCalls: () => listCalls };
}

describe('edit launch form', () => {
  it('opens with the server values of the chosen launch', async () => {
    const user = userEvent.setup();

    serveEditEndpoint(fixtureLaunch(10));
    renderLaunches();

    const dialog = await openLaunchDialog(user, 10, 'edit');

    expect(dialog).toHaveAccessibleName(/Редактировать/);
    expect(within(dialog).getByLabelText('Название запуска')).toHaveValue('Запуск 10');
    expect(within(dialog).getByLabelText('Семестр')).toHaveValue('spring-2026');
    expect(within(dialog).getByLabelText('Дата начала')).toHaveValue('2026-02-01');
    expect(within(dialog).getByLabelText('Дата окончания')).toHaveValue('2026-03-15');
    expect(within(dialog).getByLabelText('Участники')).toHaveValue(0);
    expect(within(dialog).getByLabelText('Статус')).toHaveValue('active');
    expect(within(dialog).getByLabelText('Что изменилось')).toHaveValue('Добавили проектную работу');
    expect(within(dialog).getByLabelText('Причина изменений')).toHaveValue('Изменили программу');
  });

  it('sends no request when the form is unchanged', async () => {
    const user = userEvent.setup();
    const { patches } = serveEditEndpoint(fixtureLaunch(10));

    renderLaunches();

    const dialog = await openLaunchDialog(user, 10, 'edit');
    await user.click(within(dialog).getByRole('button', { name: EDIT_SUBMIT }));

    expect(patches).toHaveLength(0);
  });

  it('patches only the changed title and refreshes the launch list', async () => {
    const user = userEvent.setup();
    const { patches, listCalls } = serveEditEndpoint({ ...fixtureLaunch(10), title: 'Запуск 10 (обновлён)' });

    renderLaunches();

    const dialog = await openLaunchDialog(user, 10, 'edit');
    const title = within(dialog).getByLabelText('Название запуска');

    await user.clear(title);
    await user.type(title, 'Запуск 10 (обновлён)');
    await user.click(within(dialog).getByRole('button', { name: EDIT_SUBMIT }));

    await waitFor(() => expect(patches).toHaveLength(1));
    expect(patches[0]).toEqual({ title: 'Запуск 10 (обновлён)' });
    expect(await screen.findByText('Запуск 10 (обновлён)')).toBeInTheDocument();
    expect(listCalls()).toBe(2);
  });

  it('sends an explicit null for a cleared date and omits the untouched date', async () => {
    const user = userEvent.setup();
    const { patches } = serveEditEndpoint(fixtureLaunch(10));

    renderLaunches();

    const dialog = await openLaunchDialog(user, 10, 'edit');
    fireEvent.change(within(dialog).getByLabelText('Дата окончания'), { target: { value: '' } });
    await user.click(within(dialog).getByRole('button', { name: EDIT_SUBMIT }));

    await waitFor(() => expect(patches).toHaveLength(1));
    expect(patches[0]).toEqual({ ends_on: null });
  });

  it('sends an explicit null for a cleared participant count', async () => {
    const user = userEvent.setup();
    const { patches } = serveEditEndpoint(fixtureLaunch(10));

    renderLaunches();

    const dialog = await openLaunchDialog(user, 10, 'edit');
    fireEvent.change(within(dialog).getByLabelText('Участники'), { target: { value: '' } });
    await user.click(within(dialog).getByRole('button', { name: EDIT_SUBMIT }));

    await waitFor(() => expect(patches).toHaveLength(1));
    expect(patches[0]).toEqual({ participant_count: null });
  });

  it('sends an explicit null for cleared change text', async () => {
    const user = userEvent.setup();
    const { patches } = serveEditEndpoint(fixtureLaunch(10));

    renderLaunches();

    const dialog = await openLaunchDialog(user, 10, 'edit');
    await user.clear(within(dialog).getByLabelText('Что изменилось'));
    await user.clear(within(dialog).getByLabelText('Причина изменений'));
    await user.click(within(dialog).getByRole('button', { name: EDIT_SUBMIT }));

    await waitFor(() => expect(patches).toHaveLength(1));
    expect(patches[0]).toEqual({ changes_summary: null, changes_reason: null });
  });

  it('clears a description to an empty string rather than null', async () => {
    const user = userEvent.setup();
    const { patches } = serveEditEndpoint({ ...fixtureLaunch(9), description: '' });

    renderLaunches();

    const dialog = await openLaunchDialog(user, 9, 'edit');
    const description = within(dialog).getByLabelText('Описание запуска');

    expect(description).toHaveValue('Базовый запуск');
    await user.clear(description);
    await user.click(within(dialog).getByRole('button', { name: EDIT_SUBMIT }));

    await waitFor(() => expect(patches).toHaveLength(1));
    expect(patches[0]).toEqual({ description: '' });
  });

  it('validates merged dates including the unchanged field before patching', async () => {
    const user = userEvent.setup();
    const { patches } = serveEditEndpoint(fixtureLaunch(10));

    renderLaunches();

    const dialog = await openLaunchDialog(user, 10, 'edit');
    const startsOn = within(dialog).getByLabelText('Дата начала');
    const endsOn = within(dialog).getByLabelText('Дата окончания');

    fireEvent.change(startsOn, { target: { value: '2026-04-01' } });
    await user.click(within(dialog).getByRole('button', { name: EDIT_SUBMIT }));

    expect([startsOn, endsOn].some((input) => input.getAttribute('aria-invalid') === 'true')).toBe(true);
    expect(patches).toHaveLength(0);
  });

  it('places a server INVALID_LAUNCH_DATES error on the reported date field', async () => {
    const user = userEvent.setup();

    serveEditEndpoint(fixtureLaunch(10));
    server.use(
      http.patch(`${API}/launches/10`, () =>
        HttpResponse.json(
          {
            error: {
              ErrorCode: 'INVALID_LAUNCH_DATES',
              ErrorMessage: 'Дата окончания не может быть раньше даты начала',
              ErrorField: 'ends_on',
              ErrorContext: null,
            },
          },
          { status: 422 },
        ),
      ),
    );

    renderLaunches();

    const dialog = await openLaunchDialog(user, 10, 'edit');
    fireEvent.change(within(dialog).getByLabelText('Дата окончания'), { target: { value: '2026-02-20' } });
    await user.click(within(dialog).getByRole('button', { name: EDIT_SUBMIT }));

    expect(
      await within(dialog).findByText('Дата окончания не может быть раньше даты начала'),
    ).toBeInTheDocument();
    expect(within(dialog).getByLabelText('Дата окончания')).toHaveAttribute('aria-invalid', 'true');
  });

  it('rejects negative and fractional participant counts before patching', async () => {
    const user = userEvent.setup();
    const { patches } = serveEditEndpoint(fixtureLaunch(10));

    renderLaunches();

    const dialog = await openLaunchDialog(user, 10, 'edit');
    const participants = within(dialog).getByLabelText('Участники');

    fireEvent.change(participants, { target: { value: '-3' } });
    await user.click(within(dialog).getByRole('button', { name: EDIT_SUBMIT }));
    expect(participants).toHaveAttribute('aria-invalid', 'true');
    expect(patches).toHaveLength(0);

    fireEvent.change(participants, { target: { value: '1.5' } });
    await user.click(within(dialog).getByRole('button', { name: EDIT_SUBMIT }));
    expect(participants).toHaveAttribute('aria-invalid', 'true');
    expect(patches).toHaveLength(0);
  });
});
