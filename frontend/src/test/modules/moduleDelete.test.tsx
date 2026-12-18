import { screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';

import { server } from '../server';
import {
  API,
  createRequestLog,
  makeModule,
  openModuleDialog,
  renderModules,
  toModuleMap,
} from './moduleFixtures';

const ux = makeModule(1, { title: 'UX/UI', description: 'Проектирование интерфейсов' });

describe('module delete', () => {
  it('names the module and its cascade before deleting, and cancels without a request', async () => {
    const user = userEvent.setup();
    const log = createRequestLog();

    server.use(
      http.get(`${API}/modules`, () => HttpResponse.json(toModuleMap([ux]))),
      http.get(`${API}/modules/:moduleId/launches`, () => HttpResponse.json({})),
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

    await user.click(within(dialog).getByRole('button', { name: /Отмена|Закрыть/ }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(log.requests).toHaveLength(0);
    expect(screen.getByTestId('module-card-1')).toBeInTheDocument();
  });

  it('removes the module and refetches the list after a confirmed delete', async () => {
    const user = userEvent.setup();
    const deletes = createRequestLog();
    let listCalls = 0;

    server.use(
      http.get(`${API}/modules`, () => {
        listCalls += 1;

        return HttpResponse.json(listCalls === 1 ? toModuleMap([ux]) : {});
      }),
      http.get(`${API}/modules/:moduleId/launches`, () => HttpResponse.json({})),
      http.delete(`${API}/modules/1`, async ({ request }) => {
        await deletes.record(request);

        return HttpResponse.json({ success: true, message: 'Модуль удалён' });
      }),
    );

    renderModules();
    await screen.findByTestId('module-card-1');

    const dialog = await openModuleDialog(user, 1, 'delete');
    await user.click(within(dialog).getByRole('button', { name: /^Удалить/ }));

    await waitFor(() => expect(screen.queryByTestId('module-card-1')).not.toBeInTheDocument());
    expect(deletes.requests).toHaveLength(1);
    expect(deletes.requests[0]?.method).toBe('DELETE');
    expect(deletes.requests[0]?.path).toBe('/modules/1');
    expect(listCalls).toBe(2);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('removes the module from the list and warns when post-commit file cleanup failed', async () => {
    const user = userEvent.setup();
    const deletes = createRequestLog();
    let listCalls = 0;

    server.use(
      http.get(`${API}/modules`, () => {
        listCalls += 1;

        return HttpResponse.json(listCalls === 1 ? toModuleMap([ux]) : {});
      }),
      http.get(`${API}/modules/:moduleId/launches`, () => HttpResponse.json({})),
      http.delete(`${API}/modules/1`, async ({ request }) => {
        await deletes.record(request);

        return HttpResponse.json(
          {
            error: {
              ErrorCode: 'FILE_CLEANUP_FAILED',
              ErrorMessage: 'Модуль и его содержимое удалены. Не удалось очистить файлы.',
              ErrorField: null,
              ErrorContext: { file_ids: [11, 12] },
            },
          },
          { status: 503 },
        );
      }),
    );

    renderModules();
    await screen.findByTestId('module-card-1');

    const dialog = await openModuleDialog(user, 1, 'delete');
    await user.click(within(dialog).getByRole('button', { name: /^Удалить/ }));

    await waitFor(() => expect(screen.queryByTestId('module-card-1')).not.toBeInTheDocument());

    const warnings = await screen.findAllByText(/Ресурс удалён, но очистка файлов не завершена/);
    expect(warnings.length).toBeGreaterThan(0);
    expect(deletes.requests).toHaveLength(1);
    expect(deletes.requests[0]?.path).toBe('/modules/1');
  });
});
