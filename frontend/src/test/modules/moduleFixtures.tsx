import { screen, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';

import { ModulesPage } from '../../pages/ModulesPage';
import type { LaunchMap, LaunchResponse, ModuleMap, ModuleResponse } from '../../redux/api';
import { renderWithProviders } from '../renderWithProviders';
import { server } from '../server';

/** Base URL the Vitest config feeds `VITE_API_URL`. */
export const API = 'http://127.0.0.1:8000';

export function makeModule(id: number, overrides: Partial<ModuleResponse> = {}): ModuleResponse {
  return {
    id,
    owner_id: 7,
    title: `Модуль ${id}`,
    description: `Описание модуля ${id}`,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

export function makeLaunch(moduleId: number, launchId: number, overrides: Partial<LaunchResponse> = {}): LaunchResponse {
  return {
    id: launchId,
    module_id: moduleId,
    title: `Запуск ${launchId}`,
    description: '',
    year: 2026,
    semester: 'spring-2026',
    status: 'draft',
    copied_from_launch_id: null,
    starts_on: null,
    ends_on: null,
    participant_count: null,
    changes_summary: null,
    changes_reason: null,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

/** ID-keyed map exactly as the contract returns it (never an array). */
export function toModuleMap(modules: ModuleResponse[]): ModuleMap {
  return Object.fromEntries(modules.map((module) => [String(module.id), module]));
}

export function toLaunchMap(launches: LaunchResponse[]): LaunchMap {
  return Object.fromEntries(launches.map((launch) => [String(launch.id), launch]));
}

export interface RecordedRequest {
  method: string;
  path: string;
  body: string;
}

export interface RequestLog {
  requests: RecordedRequest[];
  count(method: string, path: string): number;
  paths(method: string): string[];
  record(request: Request): Promise<RecordedRequest>;
}

/** Records the HTTP boundary so tests can assert real request bytes/order. */
export function createRequestLog(): RequestLog {
  const requests: RecordedRequest[] = [];

  return {
    requests,
    count(method, path) {
      return requests.filter((entry) => entry.method === method && entry.path === path).length;
    },
    paths(method) {
      return requests.filter((entry) => entry.method === method).map((entry) => entry.path);
    },
    async record(request) {
      const entry = {
        method: request.method,
        path: new URL(request.url).pathname,
        body: await request.clone().text(),
      };

      requests.push(entry);

      return entry;
    },
  };
}

export function renderModules() {
  return renderWithProviders(<ModulesPage />, { route: '/modules' });
}

export async function openModuleMenu(user: UserEvent, moduleId: number): Promise<HTMLElement> {
  await user.click(await screen.findByTestId(`module-actions-${moduleId}`));

  return screen.findByRole('menu');
}

/** Opens the module actions menu and the edit or delete dialog behind it. */
export async function openModuleDialog(
  user: UserEvent,
  moduleId: number,
  action: 'edit' | 'delete',
): Promise<HTMLElement> {
  const menu = await openModuleMenu(user, moduleId);

  await user.click(
    within(menu).getByRole('menuitem', { name: action === 'edit' ? /^Редактировать/ : /^Удалить/ }),
  );

  return screen.findByRole('dialog');
}

export function moduleCard(cards: readonly HTMLElement[], id: number): HTMLElement {
  const card = cards.find((element) => element.getAttribute('data-testid') === `module-card-${id}`);

  if (!card) {
    throw new Error(`module card ${id} is not rendered`);
  }

  return card;
}


/** Negative monitors for stored-file reads/writes: module deletion never touches files. */
export function monitorStoredFileRequests(log: RequestLog): void {
  server.use(
    http.get(`${API}/stored-files`, async ({ request }) => {
      await log.record(request);

      return HttpResponse.json({ detail: 'module operations must not read stored files' }, { status: 503 });
    }),
    http.delete(`${API}/stored-files/:fileId`, async ({ request }) => {
      await log.record(request);

      return HttpResponse.json({ detail: 'module deletion must not delete stored files' }, { status: 500 });
    }),
  );
}
