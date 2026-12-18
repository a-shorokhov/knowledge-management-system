import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';

import { server } from '../server';
import {
  API,
  CREATE_SUBMIT,
  fixtureLaunch,
  fixtureLaunches,
  fixtureModule,
  makeLaunch,
  renderLaunches,
  serveLaunchesPage,
  toLaunchMap,
} from './launchFixtures';

interface CreateDialogServers {
  posts: Record<string, unknown>[];
  listCalls: () => number;
}

/** Module, launch list and create endpoint for the launch dialog tests. */
function serveCreateEndpoint(created = makeLaunch(1, 13, { title: 'Запуск 13' })): CreateDialogServers {
  const posts: Record<string, unknown>[] = [];
  let listCalls = 0;

  server.use(
    http.get(`${API}/modules/:moduleId`, () => HttpResponse.json(fixtureModule)),
    http.get(`${API}/modules/:moduleId/launches`, () => {
      listCalls += 1;

      return HttpResponse.json(toLaunchMap(listCalls === 1 ? fixtureLaunches : [created, ...fixtureLaunches]));
    }),
    http.get(`${API}/launches/:launchId`, ({ params }) =>
      HttpResponse.json(fixtureLaunch(Number(params.launchId))),
    ),
    http.get(`${API}/launches/:launchId/materials`, () => HttpResponse.json({})),
    http.get(`${API}/launches/:launchId/notes`, () => HttpResponse.json({})),
    http.post(`${API}/modules/:moduleId/launches`, async ({ request }) => {
      posts.push(JSON.parse(await request.text()) as Record<string, unknown>);

      return HttpResponse.json(created, { status: 201 });
    }),
  );

  return { posts, listCalls: () => listCalls };
}

async function openCreateDialog(user: ReturnType<typeof userEvent.setup>): Promise<HTMLElement> {
  await user.click(await screen.findByRole('button', { name: 'Создать запуск' }));

  return screen.findByRole('dialog', { name: /Создать запуск/ });
}

describe('create launch form', () => {
  it('opens a labelled dialog with required title, semester and year fields', async () => {
    const user = userEvent.setup();

    serveLaunchesPage();
    renderLaunches();

    const dialog = await openCreateDialog(user);

    expect(within(dialog).getByLabelText('Название запуска')).toBeRequired();
    expect(within(dialog).getByLabelText('Семестр')).toBeRequired();
    expect(within(dialog).getByLabelText('Год')).toBeRequired();
    expect(within(dialog).getByRole('button', { name: 'Отмена' })).toBeInTheDocument();
  });

  it('offers semester codes backed by explicit years instead of a hard-coded year', async () => {
    const user = userEvent.setup();

    serveLaunchesPage();
    renderLaunches();

    const dialog = await openCreateDialog(user);
    const semester = within(dialog).getByLabelText('Семестр');
    const options = within(semester)
      .getAllByRole('option')
      .map((option) => ({
        value: (option as HTMLOptionElement).value,
        label: (option.textContent ?? '').trim(),
      }))
      .filter((option) => /^(Весна|Осень) \d{4}$/.test(option.label));

    expect(options.length).toBeGreaterThanOrEqual(2);

    for (const option of options) {
      const [season, year] = option.label.split(' ');

      expect(option.value).toBe(`${season === 'Весна' ? 'spring' : 'autumn'}-${year}`);
    }

    const years = options.map((option) => Number(option.label.split(' ')[1]));

    expect(new Set(years).size).toBeGreaterThan(1);
    expect(years).toContain(new Date().getFullYear());
  });

  it('rejects a blank or whitespace-only title locally without a request', async () => {
    const user = userEvent.setup();
    const { posts } = serveCreateEndpoint();

    renderLaunches();

    const dialog = await openCreateDialog(user);
    const title = within(dialog).getByLabelText('Название запуска');

    await user.type(title, '   ');
    await user.selectOptions(within(dialog).getByLabelText('Семестр'), 'autumn-2026');
    await user.click(within(dialog).getByRole('button', { name: CREATE_SUBMIT }));

    expect(title).toHaveAttribute('aria-invalid', 'true');
    expect(posts).toHaveLength(0);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('rejects an end date before the start date locally without a request', async () => {
    const user = userEvent.setup();
    const { posts } = serveCreateEndpoint();

    renderLaunches();

    const dialog = await openCreateDialog(user);
    await user.type(within(dialog).getByLabelText('Название запуска'), 'Запуск 13');
    await user.selectOptions(within(dialog).getByLabelText('Семестр'), 'autumn-2026');
    fireEvent.change(within(dialog).getByLabelText('Дата начала'), { target: { value: '2026-09-10' } });
    fireEvent.change(within(dialog).getByLabelText('Дата окончания'), { target: { value: '2026-09-01' } });
    await user.click(within(dialog).getByRole('button', { name: CREATE_SUBMIT }));

    expect(within(dialog).getByLabelText('Дата окончания')).toHaveAttribute('aria-invalid', 'true');
    expect(posts).toHaveLength(0);
  });

  it('rejects negative and fractional participant counts locally', async () => {
    const user = userEvent.setup();
    const { posts } = serveCreateEndpoint();

    renderLaunches();

    const dialog = await openCreateDialog(user);
    await user.type(within(dialog).getByLabelText('Название запуска'), 'Запуск 13');
    await user.selectOptions(within(dialog).getByLabelText('Семестр'), 'autumn-2026');

    const participants = within(dialog).getByLabelText('Участники');

    fireEvent.change(participants, { target: { value: '-1' } });
    await user.click(within(dialog).getByRole('button', { name: CREATE_SUBMIT }));
    expect(participants).toHaveAttribute('aria-invalid', 'true');
    expect(posts).toHaveLength(0);

    fireEvent.change(participants, { target: { value: '2.5' } });
    await user.click(within(dialog).getByRole('button', { name: CREATE_SUBMIT }));
    expect(participants).toHaveAttribute('aria-invalid', 'true');
    expect(posts).toHaveLength(0);
  });

  it('posts the canonical create body, closes and refreshes the launch list', async () => {
    const user = userEvent.setup();
    const { posts, listCalls } = serveCreateEndpoint();

    renderLaunches();

    const dialog = await openCreateDialog(user);
    await user.type(within(dialog).getByLabelText('Название запуска'), 'Запуск 13');
    await user.selectOptions(within(dialog).getByLabelText('Семестр'), 'autumn-2026');
    fireEvent.change(within(dialog).getByLabelText('Участники'), { target: { value: '0' } });
    await user.click(within(dialog).getByRole('button', { name: CREATE_SUBMIT }));

    expect(await screen.findByTestId('launch-card-13')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(posts).toHaveLength(1);

    const body = posts[0];

    if (!body) {
      throw new Error('create request body was not captured');
    }

    expect(body).toMatchObject({ title: 'Запуск 13', semester: 'autumn-2026', year: 2026 });
    expect(body.participant_count).toBe(0);

    for (const forbidden of ['id', 'module_id', 'owner_id', 'copied_from_launch_id', 'created_at', 'updated_at']) {
      expect(body).not.toHaveProperty(forbidden);
    }

    expect(listCalls()).toBe(2);
  });

  it('cancel closes the dialog without writing to the API', async () => {
    const user = userEvent.setup();
    const { posts } = serveCreateEndpoint();

    renderLaunches();

    const dialog = await openCreateDialog(user);
    await user.type(within(dialog).getByLabelText('Название запуска'), 'Запуск 13');
    await user.click(within(dialog).getByRole('button', { name: 'Отмена' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(posts).toHaveLength(0);
  });

  it('keeps the entered values and reports a failed create inline', async () => {
    const user = userEvent.setup();

    serveLaunchesPage();
    server.use(
      http.post(`${API}/modules/:moduleId/launches`, () => HttpResponse.json({ detail: 'boom' }, { status: 500 })),
    );

    renderLaunches();

    const dialog = await openCreateDialog(user);
    await user.type(within(dialog).getByLabelText('Название запуска'), 'Запуск 13');
    await user.selectOptions(within(dialog).getByLabelText('Семестр'), 'autumn-2026');
    await user.click(within(dialog).getByRole('button', { name: CREATE_SUBMIT }));

    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(within(screen.getByRole('dialog')).getByLabelText('Название запуска')).toHaveValue('Запуск 13');
  });
});
