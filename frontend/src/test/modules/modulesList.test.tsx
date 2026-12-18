import { act, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';

import { server } from '../server';
import {
  API,
  createRequestLog,
  makeLaunch,
  makeModule,
  moduleCard,
  renderModules,
  toLaunchMap,
  toModuleMap,
} from './moduleFixtures';

const modules = [
  makeModule(2, { title: 'UX/UI', description: 'Проектирование интерфейсов' }),
  makeModule(1, { title: 'Backend', description: 'Серверная часть' }),
  makeModule(3, { title: 'Frontend', description: 'Интерфейсы веб-приложений' }),
];

const launchCountsByModule: Record<string, ReturnType<typeof toLaunchMap>> = {
  '1': toLaunchMap([]),
  '2': toLaunchMap([makeLaunch(2, 101), makeLaunch(2, 102)]),
  '3': toLaunchMap([makeLaunch(3, 103)]),
};

describe('modules list', () => {
  it('renders ID-ordered cards with title links, descriptions and launch counts', async () => {
    server.use(
      http.get(`${API}/modules`, () => HttpResponse.json(toModuleMap(modules))),
      http.get(`${API}/modules/:moduleId/launches`, ({ params }) =>
        HttpResponse.json(launchCountsByModule[String(params.moduleId)] ?? {}),
      ),
    );

    renderModules();

    const cards = await screen.findAllByTestId(/^module-card-/);

    expect(cards.map((card) => card.getAttribute('data-testid'))).toEqual([
      'module-card-1',
      'module-card-2',
      'module-card-3',
    ]);

    const ux = moduleCard(cards, 2);
    expect(within(ux).getByRole('link', { name: 'UX/UI' })).toHaveAttribute('href', '/modules/2');
    expect(ux).toHaveTextContent('Проектирование интерфейсов');
    expect(within(ux).getByRole('button', { name: /Ещё действия/ }).closest('a')).toBeNull();

    await waitFor(() => expect(moduleCard(cards, 2)).toHaveTextContent('Запуски: 2'));
    expect(moduleCard(cards, 1)).toHaveTextContent('Запуски: 0');
    expect(moduleCard(cards, 3)).toHaveTextContent('Запуски: 1');
  });

  it('orders string-keyed module maps numerically, not lexicographically', async () => {
    server.use(
      http.get(`${API}/modules`, () =>
        HttpResponse.json(
          toModuleMap([
            makeModule(10, { title: 'Десятый' }),
            makeModule(2, { title: 'Второй' }),
          ]),
        ),
      ),
      http.get(`${API}/modules/:moduleId/launches`, () => HttpResponse.json({})),
    );

    renderModules();

    const cards = await screen.findAllByTestId(/^module-card-/);

    expect(cards.map((card) => card.getAttribute('data-testid'))).toEqual([
      'module-card-2',
      'module-card-10',
    ]);
  });

  it('filters title and description locally without a request per keystroke', async () => {
    const user = userEvent.setup();
    const log = createRequestLog();

    server.use(
      http.get(`${API}/modules`, async ({ request }) => {
        await log.record(request);
        return HttpResponse.json(toModuleMap(modules));
      }),
      http.get(`${API}/modules/:moduleId/launches`, async ({ request }) => {
        await log.record(request);
        return HttpResponse.json({});
      }),
    );

    renderModules();
    await screen.findAllByTestId(/^module-card-/);
    await waitFor(() =>
      expect(log.requests.filter((request) => request.path.endsWith('/launches'))).toHaveLength(3),
    );

    const requestsAfterLoad = log.requests.length;
    const search = screen.getByRole('searchbox', { name: 'Поиск модулей' });

    await user.type(search, '  ux  ');

    expect(screen.getByTestId('module-card-2')).toBeInTheDocument();
    expect(screen.queryByTestId('module-card-1')).not.toBeInTheDocument();
    expect(screen.queryByTestId('module-card-3')).not.toBeInTheDocument();
    expect(log.requests).toHaveLength(requestsAfterLoad);

    await user.clear(search);
    await user.type(search, 'СЕРВЕРНАЯ');

    expect(screen.getByTestId('module-card-1')).toBeInTheDocument();
    expect(screen.queryByTestId('module-card-2')).not.toBeInTheDocument();
    expect(log.requests).toHaveLength(requestsAfterLoad);
  });

  it('prompts creating the first module only for an empty collection', async () => {
    server.use(http.get(`${API}/modules`, () => HttpResponse.json({})));

    renderModules();

    expect(await screen.findByText(/первый модуль/i)).toBeInTheDocument();
    expect(screen.queryAllByTestId(/^module-card-/)).toHaveLength(0);
  });

  it('shows a no-match state without the first-module prompt', async () => {
    const user = userEvent.setup();

    server.use(
      http.get(`${API}/modules`, () => HttpResponse.json(toModuleMap(modules))),
      http.get(`${API}/modules/:moduleId/launches`, () => HttpResponse.json({})),
    );

    renderModules();
    await screen.findAllByTestId(/^module-card-/);

    await user.type(screen.getByRole('searchbox', { name: 'Поиск модулей' }), 'нет такого модуля');

    expect(screen.getByText(/Ничего не найдено/i)).toBeInTheDocument();
    expect(screen.queryByText(/первый модуль/i)).not.toBeInTheDocument();
    expect(screen.queryAllByTestId(/^module-card-/)).toHaveLength(0);
  });

  it('shows a labelled loading state instead of an empty collection on first load', async () => {
    let releaseList: () => void = () => {};
    const listGate = new Promise<void>((resolve) => {
      releaseList = resolve;
    });

    server.use(
      http.get(`${API}/modules`, async () => {
        await listGate;

        return HttpResponse.json(toModuleMap([makeModule(1, { title: 'UX/UI' })]));
      }),
      http.get(`${API}/modules/:moduleId/launches`, () => HttpResponse.json({})),
    );

    renderModules();

    const statuses = await screen.findAllByRole('status');
    expect(statuses.some((status) => /Загрузк/i.test(status.textContent ?? ''))).toBe(true);
    expect(screen.queryByText(/первый модуль/i)).not.toBeInTheDocument();

    await act(async () => {
      releaseList();
    });

    expect(await screen.findByTestId('module-card-1')).toBeInTheDocument();
  });

  it('shows an inline read error with retry and refetches on demand', async () => {
    const user = userEvent.setup();
    let listCalls = 0;

    server.use(
      http.get(`${API}/modules`, () => {
        listCalls += 1;

        return listCalls === 1
          ? HttpResponse.json({ detail: 'boom' }, { status: 500 })
          : HttpResponse.json(toModuleMap([makeModule(1, { title: 'UX/UI' })]));
      }),
      http.get(`${API}/modules/:moduleId/launches`, () => HttpResponse.json({})),
    );

    renderModules();

    expect((await screen.findAllByRole('alert')).length).toBeGreaterThan(0);
    expect(screen.queryByText(/первый модуль/i)).not.toBeInTheDocument();
    expect(screen.queryAllByTestId(/^module-card-/)).toHaveLength(0);

    await user.click(screen.getByRole('button', { name: 'Повторить' }));

    expect(await screen.findByTestId('module-card-1')).toBeInTheDocument();
    expect(listCalls).toBe(2);
  });
});
