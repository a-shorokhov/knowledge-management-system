import { act, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';

import { server } from '../server';
import {
  API,
  createRequestLog,
  makeLaunch,
  makeModule,
  renderModules,
  toLaunchMap,
  toModuleMap,
} from './moduleFixtures';

const moduleIds = [1, 2, 3, 4, 5, 6];

/** Six modules make the count fan-out exceed the allowed four concurrent reads. */
describe('module launch counts', () => {
  it('reads one launch list per module with at most four concurrent requests', async () => {
    const log = createRequestLog();
    const pending: Array<() => void> = [];
    let inFlight = 0;
    let maxInFlight = 0;
    let completed = 0;

    server.use(
      http.get(`${API}/modules`, () =>
        HttpResponse.json(toModuleMap(moduleIds.map((moduleId) => makeModule(moduleId)))),
      ),
      http.get(`${API}/modules/:moduleId/launches`, async ({ params, request }) => {
        await log.record(request);
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise<void>((resolve) => {
          pending.push(() => {
            inFlight -= 1;
            completed += 1;
            resolve();
          });
        });

        const moduleId = Number(params.moduleId);

        return HttpResponse.json(toLaunchMap([makeLaunch(moduleId, moduleId * 100)]));
      }),
    );

    async function releaseCountBatch(): Promise<void> {
      await waitFor(() => expect(pending.length).toBeGreaterThan(0));

      const batch = pending.splice(0, pending.length);

      await act(async () => {
        batch.forEach((release) => release());
      });
    }

    renderModules();
    await screen.findAllByTestId(/^module-card-/);

    for (let step = 0; step < 20 && completed < moduleIds.length; step += 1) {
      await releaseCountBatch();
    }

    expect(completed).toBe(moduleIds.length);
    expect(maxInFlight).toBe(4);
    expect(log.requests.filter((request) => request.path.endsWith('/launches'))).toHaveLength(
      moduleIds.length,
    );
    expect(await screen.findAllByText('Запуски: 1')).toHaveLength(moduleIds.length);
  });

  it('requests each module launch list once even when the local filter changes', async () => {
    const user = userEvent.setup();
    const log = createRequestLog();

    server.use(
      http.get(`${API}/modules`, () =>
        HttpResponse.json(toModuleMap([makeModule(1), makeModule(2)])),
      ),
      http.get(`${API}/modules/:moduleId/launches`, async ({ params, request }) => {
        await log.record(request);

        return HttpResponse.json(toLaunchMap([makeLaunch(Number(params.moduleId), 501)]));
      }),
    );

    renderModules();
    await screen.findAllByTestId(/^module-card-/);
    await waitFor(() =>
      expect(log.requests.filter((request) => request.path.endsWith('/launches'))).toHaveLength(2),
    );

    const search = screen.getByRole('searchbox', { name: 'Поиск модулей' });
    await user.type(search, 'Модуль 1');
    await user.clear(search);

    expect(log.requests.filter((request) => request.path.endsWith('/launches'))).toHaveLength(2);
  });

  it('renders dash for a failed count without hiding the module card', async () => {
    server.use(
      http.get(`${API}/modules`, () =>
        HttpResponse.json(toModuleMap([makeModule(1), makeModule(2)])),
      ),
      http.get(`${API}/modules/:moduleId/launches`, ({ params }) =>
        String(params.moduleId) === '1'
          ? HttpResponse.json(toLaunchMap([makeLaunch(1, 201), makeLaunch(1, 202)]))
          : HttpResponse.json({ detail: 'boom' }, { status: 500 }),
      ),
    );

    renderModules();

    await waitFor(() => expect(screen.getByTestId('module-card-2')).toHaveTextContent('Запуски: —'));
    expect(screen.getByTestId('module-card-2')).toHaveTextContent('Модуль 2');
    expect(screen.getByTestId('module-card-1')).toHaveTextContent('Запуски: 2');
  });

  it('shows a pending count placeholder instead of zero while the read is in flight', async () => {
    let releaseCount: () => void = () => {};
    const countGate = new Promise<void>((resolve) => {
      releaseCount = resolve;
    });

    server.use(
      http.get(`${API}/modules`, () =>
        HttpResponse.json(toModuleMap([makeModule(1, { title: 'UX/UI' })])),
      ),
      http.get(`${API}/modules/:moduleId/launches`, async () => {
        await countGate;

        return HttpResponse.json(toLaunchMap([makeLaunch(1, 301), makeLaunch(1, 302)]));
      }),
    );

    renderModules();

    const card = await screen.findByTestId('module-card-1');
    expect(card).toHaveTextContent(/Запуски/);
    expect(card).not.toHaveTextContent('Запуски: —');
    expect(card).not.toHaveTextContent('Запуски: 0');

    await act(async () => {
      releaseCount();
    });

    await waitFor(() => expect(card).toHaveTextContent('Запуски: 2'));
  });
});
