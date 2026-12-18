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

function deletedPaths(log: ReturnType<typeof createRequestLog>): string[] {
  return log.requests.filter((entry) => entry.method === 'DELETE').map((entry) => entry.path);
}

function businessError(status: number, ErrorCode: string, ErrorMessage: string, context: unknown) {
  return HttpResponse.json(
    { error: { ErrorCode, ErrorMessage, ErrorField: null, ErrorContext: context } },
    { status },
  );
}

/**
 * R08 on the module (parent) surface: only the authoritative FILE_IN_USE response
 * protects a shared file. A `409 FILE_DELETION_CONFLICT` is a retryable cleanup
 * conflict, so the warning and the retry for the exact same file must survive it,
 * and the retry must never repeat the committed module DELETE.
 */
describe('module delete — file cleanup conflict', () => {
  it('keeps the same file retryable after a FILE_DELETION_CONFLICT and finishes the cleanup', async () => {
    const user = userEvent.setup();
    const log = createRequestLog();
    let listCalls = 0;
    let fileDeleteAttempts = 0;

    server.use(
      http.get(`${API}/modules`, async ({ request }) => {
        await log.record(request);
        listCalls += 1;

        return HttpResponse.json(listCalls > 1 ? {} : toModuleMap([ux]));
      }),
      http.get(`${API}/modules/:moduleId/launches`, async ({ request }) => {
        await log.record(request);

        return HttpResponse.json({});
      }),
      http.delete(`${API}/modules/:moduleId`, async ({ request }) => {
        await log.record(request);

        return businessError(
          503,
          'FILE_CLEANUP_FAILED',
          'Ресурс удалён, но очистка файлов не завершена',
          { file_ids: [501] },
        );
      }),
      http.delete(`${API}/stored-files/:fileId`, async ({ request }) => {
        await log.record(request);
        fileDeleteAttempts += 1;

        if (fileDeleteAttempts === 1) {
          return businessError(409, 'FILE_DELETION_CONFLICT', 'Конфликт удаления файла', {
            file_id: 501,
          });
        }

        return HttpResponse.json({ success: true, message: 'Файл удалён' });
      }),
    );

    renderModules();
    await screen.findByTestId('module-card-1');

    const dialog = await openModuleDialog(user, 1, 'delete');

    await user.click(within(dialog).getByRole('button', { name: /^Удалить/ }));

    const warningTitle = await screen.findByText('Ресурс удалён, но очистка файлов не завершена');

    expect(warningTitle).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByTestId('module-card-1')).toBeNull());

    // The first post-commit file cleanup hits a conflict instead of deleting.
    await user.click(screen.getByRole('button', { name: 'Повторить' }));

    await waitFor(() => expect(deletedPaths(log)).toEqual(['/modules/1', '/stored-files/501']));

    expect(screen.queryByText(/используется/i)).toBeNull();
    expect(screen.getByText('Ресурс удалён, но очистка файлов не завершена')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Повторить' })).toBeInTheDocument();

    // The resolved conflict finishes that same file and clears the warning.
    await user.click(screen.getByRole('button', { name: 'Повторить' }));

    await waitFor(() =>
      expect(screen.queryByText('Ресурс удалён, но очистка файлов не завершена')).toBeNull(),
    );

    expect(deletedPaths(log)).toEqual(['/modules/1', '/stored-files/501', '/stored-files/501']);
  });
});
