import { screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';

import { server } from '../server';
import {
  API,
  createRequestLog,
  makeModule,
  monitorStoredFileRequests,
  openModuleDialog,
  renderModules,
  toModuleMap,
} from './moduleFixtures';

const ux = makeModule(1, { title: 'UX/UI', description: 'Проектирование интерфейсов' });

function businessError(status: number, code: string, message: string) {
  return HttpResponse.json(
    {
      error: {
        ErrorCode: code,
        ErrorMessage: message,
        ErrorField: null,
        ErrorContext: null,
      },
    },
    { status },
  );
}

async function settleRequests(): Promise<void> {
  for (let turn = 0; turn < 6; turn += 1) {
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    });
  }
}

function storedFileRequests(log: ReturnType<typeof createRequestLog>): string[] {
  return log.requests
    .filter((entry) => entry.path.startsWith('/stored-files'))
    .map((entry) => `${entry.method} ${entry.path}`);
}

/**
 * A failed parent DELETE keeps the module and is never followed by synthetic
 * stored-file cleanup. Only an explicit parent retry can finish the deletion.
 */
describe('module delete — parent failure recovery', () => {
  for (const { status, code, message } of [
    {
      status: 503,
      code: 'CONTENT_DELETION_FAILED',
      message: 'Не удалось удалить ресурс',
    },
    {
      status: 409,
      code: 'RELATED_DATA_CHANGED',
      message: 'Данные изменились, обновите страницу и повторите',
    },
  ]) {
    it(`keeps the module and retries only the parent explicitly after ${code}`, async () => {
      const user = userEvent.setup();
      const log = createRequestLog();
      let listCalls = 0;
      let deleteAttempts = 0;
      let committed = false;

      monitorStoredFileRequests(log);
      server.use(
        http.get(`${API}/modules`, async ({ request }) => {
          await log.record(request);
          listCalls += 1;

          return HttpResponse.json(committed ? {} : toModuleMap([ux]));
        }),
        http.get(`${API}/modules/:moduleId/launches`, async ({ request }) => {
          await log.record(request);

          return HttpResponse.json({});
        }),
        http.delete(`${API}/modules/:moduleId`, async ({ request }) => {
          await log.record(request);
          deleteAttempts += 1;

          if (deleteAttempts === 1) {
            return businessError(status, code, message);
          }

          committed = true;

          return HttpResponse.json({ success: true, message: 'Модуль удалён' });
        }),
      );

      renderModules();
      await screen.findByTestId('module-card-1');

      const dialog = await openModuleDialog(user, 1, 'delete');
      await user.click(within(dialog).getByRole('button', { name: /^Удалить/ }));

      await waitFor(() => expect(deleteAttempts).toBe(1));
      expect(await screen.findByText(message)).toBeInTheDocument();
      expect(screen.getByTestId('module-card-1')).toBeInTheDocument();
      expect(log.paths('DELETE')).toEqual(['/modules/1']);
      expect(storedFileRequests(log)).toEqual([]);

      await settleRequests();
      expect(deleteAttempts).toBe(1);
      expect(screen.getByTestId('module-card-1')).toBeInTheDocument();

      const listCallsBeforeRetry = listCalls;
      const stillOpen = screen.queryByRole('dialog');

      if (stillOpen) {
        await user.click(within(stillOpen).getByRole('button', { name: /^Удалить/ }));
      } else {
        const reopened = await openModuleDialog(user, 1, 'delete');
        await user.click(within(reopened).getByRole('button', { name: /^Удалить/ }));
      }

      await waitFor(() => expect(screen.queryByTestId('module-card-1')).not.toBeInTheDocument());
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

      expect(deleteAttempts).toBe(2);
      expect(log.paths('DELETE')).toEqual(['/modules/1', '/modules/1']);
      expect(listCalls).toBeGreaterThan(listCallsBeforeRetry);
      expect(storedFileRequests(log)).toEqual([]);
      expect(screen.queryByText(/очистк.*файл|очистка файлов/i)).toBeNull();
    });
  }
});
