import { renderWithProviders } from '../renderWithProviders';
import { http, HttpResponse, type RequestHandler } from 'msw';

import type {
  AskRequest,
  AskResponse,
  LaunchResponse,
  ModuleResponse,
  SourceResponse,
  UserResponse,
} from '../../redux/api';
import { AppRoutes } from '../../routes';
import { paths } from '../../routes/routes';
import { server } from '../server';

export const API = 'http://127.0.0.1:8000';

export const teacher: UserResponse = {
  id: 7,
  username: 'e2e-teacher',
  email: 'teacher@example.test',
};

export const MODULE_ID = 41;
export const UI_MODULE_ID = 42;
export const SOURCE_LAUNCH_ID = 102;
export const COPY_LAUNCH_ID = 103;
export const UI_LAUNCH_ID = 201;

export function makeModule(id: number, overrides: Partial<ModuleResponse> = {}): ModuleResponse {
  return {
    id,
    owner_id: teacher.id,
    title: id === MODULE_ID ? 'Вайб-кодинг и AI-разработка' : `Модуль ${String(id)}`,
    description: `Описание модуля ${String(id)}`,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

export function makeLaunch(
  moduleId: number,
  launchId: number,
  overrides: Partial<LaunchResponse> = {},
): LaunchResponse {
  return {
    id: launchId,
    module_id: moduleId,
    title: `Запуск ${String(launchId)}`,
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

export const defaultModules: ModuleResponse[] = [
  makeModule(MODULE_ID),
  makeModule(UI_MODULE_ID, { title: 'UX/UI' }),
];

export const defaultLaunches: LaunchResponse[] = [
  makeLaunch(MODULE_ID, SOURCE_LAUNCH_ID, { title: 'Запуск 2' }),
  makeLaunch(MODULE_ID, COPY_LAUNCH_ID, { title: 'Запуск 3' }),
  makeLaunch(UI_MODULE_ID, UI_LAUNCH_ID, { title: 'Запуск 2' }),
];

export function makeSource(overrides: Partial<SourceResponse> = {}): SourceResponse {
  return {
    source_id: 'S1',
    material_id: 1001,
    launch_id: SOURCE_LAUNCH_ID,
    title: 'Тематический план модуля',
    page_number: 4,
    slide_number: null,
    sheet_name: null,
    cell_range: null,
    chunk_index: 0,
    download_path: '/materials/1001/download',
    excerpt: 'Фрагмент источника',
    ...overrides,
  };
}

export function makeOkResponse(answer: string, sources: SourceResponse[]): AskResponse {
  return { status: 'ok', answer, sources };
}

export function makeNoSourcesResponse(): AskResponse {
  return { status: 'no_sources', answer: '', sources: [] };
}

export function authenticatedState(user: UserResponse = teacher) {
  return { auth: { status: 'authenticated' as const, token: 'test-token', user } };
}

function toMap<T extends { id: number }>(items: readonly T[]): Record<string, T> {
  return Object.fromEntries(items.map((item) => [String(item.id), item]));
}

export interface RequestRecord {
  method: string;
  path: string;
  body: string;
}

export interface AssistantServerOptions {
  modules?: ModuleResponse[];
  launches?: LaunchResponse[];
  askHandler?: (body: AskRequest) => Response | Promise<Response>;
  downloadHandler?: (materialId: number) => Response | Promise<Response>;
  modulesHandler?: RequestHandler;
  launchesHandler?: RequestHandler;
}

export interface AssistantServer {
  requests: RequestRecord[];
  askRequests: AskRequest[];
  downloadRequests: number[];
}

export function serveAssistant(options: AssistantServerOptions = {}): AssistantServer {
  const modules = options.modules ?? defaultModules;
  const launches = options.launches ?? defaultLaunches;
  const requests: RequestRecord[] = [];
  const askRequests: AskRequest[] = [];
  const downloadRequests: number[] = [];

  const handlers: RequestHandler[] = [
    http.get(`${API}/modules`, async () => {
      requests.push({ method: 'GET', path: '/modules', body: '' });
      return HttpResponse.json(toMap(modules));
    }),
    http.get(`${API}/modules/:moduleId/launches`, async ({ params }) => {
      const path = `/modules/${String(params.moduleId)}/launches`;

      requests.push({ method: 'GET', path, body: '' });
      return HttpResponse.json(
        toMap(launches.filter((launch) => launch.module_id === Number(params.moduleId))),
      );
    }),
    http.post(`${API}/ai/ask`, async ({ request }) => {
      const body = (await request.json()) as AskRequest;

      requests.push({ method: 'POST', path: '/ai/ask', body: JSON.stringify(body) });
      askRequests.push(body);

      if (options.askHandler) {
        return options.askHandler(body);
      }

      return HttpResponse.json(
        makeOkResponse('Ответ по материалам [S1].', [makeSource()]),
      );
    }),
    http.get(`${API}/materials/:materialId/download`, async ({ params }) => {
      const materialId = Number(params.materialId);

      requests.push({
        method: 'GET',
        path: `/materials/${String(params.materialId)}/download`,
        body: '',
      });
      downloadRequests.push(materialId);

      if (options.downloadHandler) {
        return options.downloadHandler(materialId);
      }

      return HttpResponse.json({
        url: `https://downloads.example.test/materials/${String(materialId)}`,
        expires_in: 3600,
      });
    }),
  ];

  if (options.modulesHandler) {
    handlers.splice(0, 1, options.modulesHandler);
  }

  if (options.launchesHandler) {
    handlers.splice(1, 1, options.launchesHandler);
  }

  server.use(...handlers);

  return { requests, askRequests, downloadRequests };
}

export function renderAssistant(route = paths.assistant()) {
  return renderWithProviders(<AppRoutes />, {
    route,
    preloadedState: authenticatedState(),
  });
}
