import { screen, waitFor, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';

import { AppRoutes } from '../../routes';
import { paths } from '../../routes/routes';
import type {
  LaunchMap,
  LaunchResponse,
  MaterialMap,
  MaterialResponse,
  ModuleMap,
  ModuleResponse,
  NoteMap,
  NoteResponse,
  UserResponse,
} from '../../redux/api';
import { LocationProbe } from './locationProbe';
import { renderWithProviders } from '../renderWithProviders';
import { server } from '../server';

/** Base URL the Vitest config feeds `VITE_API_URL`. */
export const API = 'http://127.0.0.1:8000';

/** Module the launch screens are opened for in this zone. */
export const MODULE_ID = 1;

export const teacher: UserResponse = { id: 7, username: 'e2e-teacher', email: 'teacher@example.test' };

export function authenticatedState(user: UserResponse = teacher) {
  return { auth: { status: 'authenticated' as const, token: 'test-token', user } };
}

export function makeModule(id: number, overrides: Partial<ModuleResponse> = {}): ModuleResponse {
  return {
    id,
    owner_id: teacher.id,
    title: `Модуль ${id}`,
    description: `Описание модуля ${id}`,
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

export function launchOverviewPath(moduleId: number | string, launchId: number | string): string {
  return `/modules/${String(moduleId)}/launches/${String(launchId)}`;
}

export function launchCreatePath(moduleId: number | string): string {
  return `/modules/${String(moduleId)}/launches/new`;
}

export function launchEditPath(moduleId: number | string, launchId: number | string): string {
  return `/modules/${String(moduleId)}/launches/${String(launchId)}/edit`;
}

export function makeStoredFileSummary(
  id: number,
  overrides: Partial<MaterialResponse['file']> = {},
): MaterialResponse['file'] {
  return {
    id,
    original_filename: `file-${String(id)}.pdf`,
    mime_type: 'application/pdf',
    size_bytes: 1024,
    ...overrides,
  };
}

export function makeMaterial(
  launchId: number,
  materialId: number,
  overrides: Partial<MaterialResponse> = {},
): MaterialResponse {
  const storedFileId = overrides.stored_file_id ?? materialId + 5000;
  const file = overrides.file ?? makeStoredFileSummary(storedFileId);

  return {
    id: materialId,
    launch_id: launchId,
    section_id: null,
    stored_file_id: storedFileId,
    file,
    title: `Материал ${materialId}`,
    description: null,
    kind: 'plan',
    position: 0,
    copied_from_material_id: null,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

export function makeNote(launchId: number, noteId: number, overrides: Partial<NoteResponse> = {}): NoteResponse {
  return {
    id: noteId,
    launch_id: launchId,
    material_id: null,
    section_id: null,
    author_id: teacher.id,
    title: `Заметка ${noteId}`,
    content: '',
    problem_or_practice: null,
    proposed_solution: null,
    priority: 'medium',
    status: 'open',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

/** ID-keyed maps exactly as the contract returns them (never arrays). */
export function toModuleMap(modules: readonly ModuleResponse[]): ModuleMap {
  return Object.fromEntries(modules.map((module) => [String(module.id), module]));
}

export function toLaunchMap(launches: readonly LaunchResponse[]): LaunchMap {
  return Object.fromEntries(launches.map((launch) => [String(launch.id), launch]));
}

export function toMaterialMap(materials: readonly MaterialResponse[]): MaterialMap {
  return Object.fromEntries(materials.map((material) => [String(material.id), material]));
}

export function toNoteMap(notes: readonly NoteResponse[]): NoteMap {
  return Object.fromEntries(notes.map((note) => [String(note.id), note]));
}

export const fixtureModule = makeModule(MODULE_ID, {
  title: 'UX/UI',
  description: 'Проектирование интерфейсов',
});

/**
 * Deliberately unordered input: both launch views must sort by decreasing ID.
 * The rows also cover resolved/unresolved origins, all three statuses, zero and
 * missing participants, full/one-sided/absent date ranges.
 */
export const fixtureLaunches: readonly LaunchResponse[] = [
  makeLaunch(MODULE_ID, 12, {
    title: 'Запуск 12',
    status: 'draft',
    year: 2026,
    semester: 'autumn-2026',
    copied_from_launch_id: 999,
    starts_on: '2026-09-01',
    ends_on: null,
    participant_count: null,
  }),
  makeLaunch(MODULE_ID, 11, {
    title: 'Запуск 11',
    status: 'active',
    copied_from_launch_id: 10,
    starts_on: null,
    ends_on: '2026-05-10',
    participant_count: 3,
  }),
  makeLaunch(MODULE_ID, 10, {
    title: 'Запуск 10',
    status: 'active',
    starts_on: '2026-02-01',
    ends_on: '2026-03-15',
    participant_count: 0,
    changes_summary: 'Добавили проектную работу',
    changes_reason: 'Изменили программу',
  }),
  makeLaunch(MODULE_ID, 9, {
    title: 'Запуск 9',
    description: 'Базовый запуск',
    status: 'completed',
    year: 2025,
    semester: 'autumn-2025',
    copied_from_launch_id: 10,
    starts_on: '2025-09-01',
    ends_on: '2025-12-20',
    participant_count: 12,
  }),
];

export const fixtureMaterials: Record<number, MaterialResponse[]> = {
  10: [makeMaterial(10, 1001), makeMaterial(10, 1002), makeMaterial(10, 1003)],
  12: [makeMaterial(12, 1201)],
};

/** Single fixture launch by ID; throws instead of returning an implicit `undefined`. */
export function fixtureLaunch(launchId: number): LaunchResponse {
  const launch = fixtureLaunches.find((candidate) => candidate.id === launchId);

  if (!launch) {
    throw new Error(`fixture launch ${launchId} is missing`);
  }

  return launch;
}

export const fixtureNotes: Record<number, NoteResponse[]> = {
  10: [makeNote(10, 2001), makeNote(10, 2002)],
};

export interface LaunchesPageServerOptions {
  moduleResponse?: ModuleResponse;
  launches?: readonly LaunchResponse[];
  materials?: Record<number, MaterialResponse[]>;
  notes?: Record<number, NoteResponse[]>;
  log?: RequestLog;
}

/**
 * Default read handlers for a launch screen: module detail, the per-module launch
 * map, single launch detail and the per-launch material/note counts. Tests
 * override individual routes with `server.use` when they need failures or
 * request bookkeeping.
 */
export function serveLaunchesPage(options: LaunchesPageServerOptions = {}): void {
  const moduleResponse = options.moduleResponse ?? fixtureModule;
  const launches = options.launches ?? fixtureLaunches;
  const materials = options.materials ?? fixtureMaterials;
  const notes = options.notes ?? fixtureNotes;
  const log = options.log;
  const launchesById = new Map(launches.map((launch) => [launch.id, launch]));

  server.use(
    http.get(`${API}/modules/:moduleId`, async ({ request }) => {
      await log?.record(request);

      return HttpResponse.json(moduleResponse);
    }),
    http.get(`${API}/modules/:moduleId/launches`, async ({ request }) => {
      await log?.record(request);

      return HttpResponse.json(toLaunchMap(launches));
    }),
    http.get(`${API}/launches/:launchId`, async ({ params, request }) => {
      await log?.record(request);
      const launch = launchesById.get(Number(params.launchId));

      return launch
        ? HttpResponse.json(launch)
        : HttpResponse.json(
            {
              error: {
                ErrorCode: 'LAUNCH_NOT_FOUND',
                ErrorMessage: 'Запуск не найден',
                ErrorField: null,
                ErrorContext: null,
              },
            },
            { status: 404 },
          );
    }),
    http.get(`${API}/launches/:launchId/materials`, async ({ params, request }) => {
      await log?.record(request);

      return HttpResponse.json(toMaterialMap(materials[Number(params.launchId)] ?? []));
    }),
    http.get(`${API}/launches/:launchId/notes`, async ({ params, request }) => {
      await log?.record(request);

      return HttpResponse.json(toNoteMap(notes[Number(params.launchId)] ?? []));
    }),
    http.get(`${API}/launches/:launchId/sections`, async ({ request }) => {
      await log?.record(request);

      return HttpResponse.json({});
    }),
    http.get(`${API}/launches/:launchId/design`, async ({ params, request }) => {
      await log?.record(request);

      return HttpResponse.json({
        launch_id: Number(params.launchId),
        template_version: 1,
        data: {},
        created_at: null,
        updated_at: null,
      });
    }),
    http.get(`${API}/launches/:launchId/reflection`, async ({ params, request }) => {
      await log?.record(request);

      return HttpResponse.json({
        launch_id: Number(params.launchId),
        what_went_well: null,
        recurring_problems: null,
        materials_to_update: null,
        decisions_to_keep: null,
        created_at: null,
        updated_at: null,
      });
    }),
    http.get(`${API}/stored-files`, async ({ request }) => {
      await log?.record(request);

      return HttpResponse.json({ detail: 'stored-file list is not part of launch views' }, { status: 503 });
    }),
    http.delete(`${API}/stored-files/:fileId`, async ({ request }) => {
      await log?.record(request);

      return HttpResponse.json({ detail: 'parent deletion never deletes stored files' }, { status: 500 });
    }),
  );
}

/** Records HTTP requests so tests can assert real endpoints, bodies and counts. */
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

/** The current memory-router location, so navigation can be asserted by URL. */
export function currentLocation(): string {
  return screen.getByTestId('location-probe').textContent ?? '';
}

export function renderLaunches(route: string = paths.launches(MODULE_ID, 'cards')) {
  return renderWithProviders(
    <>
      <LocationProbe />
      <AppRoutes />
    </>,
    { route, preloadedState: authenticatedState() },
  );
}

export function launchCard(launchId: number): HTMLElement {
  return screen.getByTestId(`launch-card-${launchId}`);
}

export function launchRow(launchId: number): HTMLElement {
  return screen.getByTestId(`launch-row-${launchId}`);
}

export function launchActionsButton(launchId: number): HTMLElement {
  return screen.getByTestId(`launch-actions-${launchId}`);
}

export async function openLaunchMenu(user: UserEvent, launchId: number): Promise<HTMLElement> {
  await user.click(await screen.findByTestId(`launch-actions-${launchId}`));

  return screen.findByRole('menu');
}

export async function openLaunchDialog(
  user: UserEvent,
  launchId: number,
  action: 'edit' | 'delete',
): Promise<HTMLElement> {
  const menu = await openLaunchMenu(user, launchId);

  await user.click(
    within(menu).getByRole('menuitem', { name: action === 'edit' ? /^Редактировать/ : /^Удалить/ }),
  );

  return screen.findByRole('dialog');
}

export async function openCreateWizard(user: UserEvent): Promise<void> {
  await user.click(await screen.findByRole('button', { name: 'Создать запуск' }));
  await waitFor(() => expect(currentLocation()).toBe(launchCreatePath(MODULE_ID)));
  await screen.findByLabelText('Название запуска');
}

export async function openLaunchEdit(
  user: UserEvent,
  launchId: number,
  moduleId: number = MODULE_ID,
): Promise<void> {
  const menu = await openLaunchMenu(user, launchId);

  await user.click(within(menu).getByRole('menuitem', { name: /^Редактировать/ }));
  await waitFor(() => expect(currentLocation()).toBe(launchEditPath(moduleId, launchId)));
  await screen.findByLabelText('Название запуска');
}

/** Leaves a launch overview/edit route for the module's launch list using in-app links. */
export async function returnToLaunchList(user: UserEvent, moduleId: number = MODULE_ID): Promise<void> {
  const listPattern = new RegExp(`^/modules/${String(moduleId)}(\\?view=(cards|table))?$`);
  const listHrefs = new Set([
    `/modules/${String(moduleId)}`,
    `/modules/${String(moduleId)}?view=cards`,
    `/modules/${String(moduleId)}?view=table`,
  ]);

  for (let hop = 0; hop < 4; hop += 1) {
    if (listPattern.test(currentLocation())) {
      return;
    }

    let target: HTMLElement | undefined;

    await waitFor(() => {
      const links = screen.queryAllByRole('link');

      target =
        links.find((link) => listHrefs.has(link.getAttribute('href') ?? '')) ??
        links.find((link) => /Запуски модуля|К списку запусков|Все запуски|Назад/i.test(link.textContent ?? ''));

      expect(target).toBeDefined();
    });

    if (!target) {
      throw new Error(`no in-app link to the launch list from ${currentLocation()}`);
    }

    const before = currentLocation();

    await user.click(target);
    await waitFor(() => expect(currentLocation()).not.toBe(before));
  }

  await waitFor(() => expect(currentLocation()).toMatch(listPattern));
}

export interface SemesterOption {
  value: string;
  label: string;
}

export function semesterSelectOptions(select: HTMLElement): SemesterOption[] {
  return within(select)
    .getAllByRole('option')
    .map((option) => ({
      value: (option as HTMLOptionElement).value,
      label: (option.textContent ?? '').trim(),
    }))
    .filter((option) => option.value !== '');
}

export function canonicalSemester(
  season: 'spring' | 'autumn' = 'autumn',
  year: number = new Date().getFullYear(),
): { value: string; season: 'spring' | 'autumn'; year: string } {
  return { value: `${season}-${String(year)}`, season, year: String(year) };
}

/** Submit labels are the spec's dialog actions; both dialogs share the launch form. */
export const CREATE_SUBMIT = /^Создать/;
export const EDIT_SUBMIT = /^Сохранить/;
