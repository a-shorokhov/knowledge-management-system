import { screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';

import { server } from '../server';
import {
  API,
  createRequestLog,
  makeLaunch,
  makeModule,
  openModuleDialog,
  renderModules,
  toLaunchMap,
  toModuleMap,
} from './moduleFixtures';

const ux = makeModule(1, { title: 'UX/UI', description: 'Проектирование интерфейсов' });

describe('module cache behaviour', () => {
  it('keeps the last confirmed cards and offers retry when the post-edit refresh fails', async () => {
    const user = userEvent.setup();
    let listCalls = 0;

    server.use(
      http.get(`${API}/modules`, () => {
        listCalls += 1;

        return listCalls === 1
          ? HttpResponse.json(toModuleMap([ux]))
          : HttpResponse.json({ detail: 'boom' }, { status: 500 });
      }),
      http.get(`${API}/modules/:moduleId/launches`, () => HttpResponse.json({})),
      http.patch(`${API}/modules/1`, () => HttpResponse.json({ ...ux, title: 'UX/UI 2' })),
    );

    renderModules();
    await screen.findByTestId('module-card-1');
    await waitFor(() =>
      expect(screen.getByTestId('module-card-1')).toHaveTextContent('Запуски: 0'),
    );

    const dialog = await openModuleDialog(user, 1, 'edit');
    const title = within(dialog).getByLabelText('Название модуля');
    await user.clear(title);
    await user.type(title, 'UX/UI 2');
    await user.click(within(dialog).getByRole('button', { name: /^Сохранить/ }));

    expect(await screen.findByRole('button', { name: 'Повторить' })).toBeInTheDocument();
    expect(screen.queryByText(/первый модуль/i)).not.toBeInTheDocument();
    const card = screen.getByTestId('module-card-1');
    expect(within(card).getByRole('link')).toBeInTheDocument();
    expect(card).toHaveTextContent(/Запуски/);
  });

  it('invalidates the module list after an edit without refetching launch counts', async () => {
    const user = userEvent.setup();
    const counts = createRequestLog();
    let listCalls = 0;

    server.use(
      http.get(`${API}/modules`, () => {
        listCalls += 1;

        return HttpResponse.json(toModuleMap([{ ...ux, title: listCalls === 1 ? 'UX/UI' : 'UX/UI 2' }]));
      }),
      http.get(`${API}/modules/:moduleId/launches`, async ({ request }) => {
        await counts.record(request);

        return HttpResponse.json(toLaunchMap([makeLaunch(1, 401)]));
      }),
      http.patch(`${API}/modules/1`, () => HttpResponse.json({ ...ux, title: 'UX/UI 2' })),
    );

    renderModules();
    await screen.findByTestId('module-card-1');
    await waitFor(() => expect(counts.requests).toHaveLength(1));

    const dialog = await openModuleDialog(user, 1, 'edit');
    const title = within(dialog).getByLabelText('Название модуля');
    await user.clear(title);
    await user.type(title, 'UX/UI 2');
    await user.click(within(dialog).getByRole('button', { name: /^Сохранить/ }));

    await waitFor(() => expect(listCalls).toBe(2));
    expect(await screen.findByRole('link', { name: 'UX/UI 2' })).toBeInTheDocument();
    expect(counts.requests).toHaveLength(1);
  });
});
