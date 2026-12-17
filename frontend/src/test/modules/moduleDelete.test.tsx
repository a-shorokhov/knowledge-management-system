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
  monitorStoredFileRequests,
  openModuleDialog,
  renderModules,
  toLaunchMap,
  toModuleMap,
} from './moduleFixtures';

const ux = makeModule(1, { title: 'UX/UI', description: 'Проектирование интерфейсов' });

function storedFileRequests(log: ReturnType<typeof createRequestLog>): string[] {
  return log.requests
    .filter((entry) => entry.path.startsWith('/stored-files'))
    .map((entry) => `${entry.method} ${entry.path}`);
}

describe('module delete', () => {
  it('names the module and its content cascade before deleting, and cancels without a write', async () => {
    const user = userEvent.setup();
    const log = createRequestLog();

    monitorStoredFileRequests(log);
    server.use(
      http.get(`${API}/modules`, async ({ request }) => {
        await log.record(request);

        return HttpResponse.json(toModuleMap([ux]));
      }),
      http.get(`${API}/modules/:moduleId/launches`, async ({ request }) => {
        await log.record(request);

        return HttpResponse.json({});
      }),
      http.delete(`${API}/modules/1`, async ({ request }) => {
        await log.record(request);

        return HttpResponse.json({ success: true, message: 'Модуль удалён' });
      }),
    );

    renderModules();
    await screen.findByTestId('module-card-1');

    const dialog = await openModuleDialog(user, 1, 'delete');

    expect(dialog).toHaveTextContent('UX/UI');
    expect(dialog).toHaveTextContent(/запуск/i);
    expect(dialog).toHaveTextContent(/материал/i);
    expect(dialog).toHaveTextContent(/заметк/i);
    expect(dialog).not.toHaveTextContent(/связанные файлы/i);

    await user.click(within(dialog).getByRole('button', { name: /Отмена|Закрыть/ }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(log.requests.filter((entry) => entry.method !== 'GET')).toHaveLength(0);
    expect(screen.getByTestId('module-card-1')).toBeInTheDocument();
    expect(storedFileRequests(log)).toEqual([]);
  });

  it('removes the module and refetches the list after a confirmed delete', async () => {
    const user = userEvent.setup();
    const log = createRequestLog();
    let listCalls = 0;

    monitorStoredFileRequests(log);
    server.use(
      http.get(`${API}/modules`, async ({ request }) => {
        await log.record(request);
        listCalls += 1;

        return HttpResponse.json(listCalls === 1 ? toModuleMap([ux]) : {});
      }),
      http.get(`${API}/modules/:moduleId/launches`, async ({ request }) => {
        await log.record(request);

        return HttpResponse.json({});
      }),
      http.delete(`${API}/modules/1`, async ({ request }) => {
        await log.record(request);

        return HttpResponse.json({ success: true, message: 'Модуль удалён' });
      }),
    );

    renderModules();
    await screen.findByTestId('module-card-1');

    const dialog = await openModuleDialog(user, 1, 'delete');
    await user.click(within(dialog).getByRole('button', { name: /^Удалить/ }));

    await waitFor(() => expect(screen.queryByTestId('module-card-1')).not.toBeInTheDocument());
    expect(listCalls).toBe(2);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(
      log.requests
        .filter((entry) => entry.method !== 'GET')
        .map((entry) => `${entry.method} ${entry.path}`),
    ).toEqual(['DELETE /modules/1']);
    expect(storedFileRequests(log)).toEqual([]);
  });

  it('updates the remaining module list and launch count without any stored-file cleanup', async () => {
    const user = userEvent.setup();
    const log = createRequestLog();
    const other = makeModule(2, { title: 'Backend', description: 'Серверная часть' });
    let listCalls = 0;

    monitorStoredFileRequests(log);
    server.use(
      http.get(`${API}/modules`, async ({ request }) => {
        await log.record(request);
        listCalls += 1;

        return HttpResponse.json(toModuleMap(listCalls === 1 ? [ux, other] : [other]));
      }),
      http.get(`${API}/modules/:moduleId/launches`, async ({ params, request }) => {
        await log.record(request);

        return HttpResponse.json(
          String(params.moduleId) === '2' ? toLaunchMap([makeLaunch(2, 201)]) : {},
        );
      }),
      http.delete(`${API}/modules/1`, async ({ request }) => {
        await log.record(request);

        return HttpResponse.json({ success: true, message: 'Модуль удалён' });
      }),
    );

    renderModules();
    await screen.findByTestId('module-card-1');
    await waitFor(() => expect(screen.getByTestId('module-card-2')).toHaveTextContent('Запуски: 1'));

    const dialog = await openModuleDialog(user, 1, 'delete');
    await user.click(within(dialog).getByRole('button', { name: /^Удалить/ }));

    await waitFor(() => expect(screen.queryByTestId('module-card-1')).not.toBeInTheDocument());
    expect(await screen.findByTestId('module-card-2')).toHaveTextContent('Запуски: 1');
    expect(listCalls).toBe(2);
    expect(storedFileRequests(log)).toEqual([]);
    expect(screen.queryByText(/очистк.*файл|очистка файлов/i)).toBeNull();
    expect(
      log.requests
        .filter((entry) => entry.method !== 'GET')
        .map((entry) => `${entry.method} ${entry.path}`),
    ).toEqual(['DELETE /modules/1']);
  });
});
