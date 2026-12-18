import { screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { expect, vi } from 'vitest';

import type {
  LaunchMap,
  LaunchResponse,
  MaterialMap,
  MaterialResponse,
  ModuleMap,
  ModuleResponse,
  NoteMap,
  NoteResponse,
  StoredFileMap,
  StoredFileResponse,
  UserResponse,
} from '../../redux/api';
import { AppRoutes } from '../../routes';
import { LocationProbe } from './locationProbe';
import { renderWithProviders } from '../renderWithProviders';
import { server } from '../server';

/**
 * D6 cross-cutting fixtures. They are owned by this zone so accessibility,
 * formatting and viewport tests never depend on another zone's fixtures.
 */
export const API = 'http://127.0.0.1:8000';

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

export function makeMaterial(
  launchId: number,
  materialId: number,
  overrides: Partial<MaterialResponse> = {},
): MaterialResponse {
  return {
    id: materialId,
    launch_id: launchId,
    section_id: null,
    stored_file_id: materialId + 9000,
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

export function makeNote(launchId: number, noteId: number): NoteResponse {
  return {
    id: noteId,
    launch_id: launchId,
    material_id: null,
    section_id: null,
    author_id: teacher.id,
    title: `Заметка ${noteId}`,
    content: '',
    problem_or_practice: null,
    cause: null,
    proposed_solution: null,
    priority: 'medium',
    status: 'open',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  };
}

export function makeStoredFile(id: number, overrides: Partial<StoredFileResponse> = {}): StoredFileResponse {
  return {
    id,
    original_filename: `file-${id}.txt`,
    mime_type: 'text/plain',
    size_bytes: 512,
    uploaded_by_id: teacher.id,
    deletion_pending: false,
    indexing_status: 'pending',
    indexing_error_code: null,
    indexed_at: null,
    created_at: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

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

export function toStoredFileMap(files: readonly StoredFileResponse[]): StoredFileMap {
  return Object.fromEntries(files.map((file) => [String(file.id), file]));
}

export const MODULE_ID = 1;
export const SOURCE_LAUNCH_ID = 10;

export const fixtureModule = makeModule(MODULE_ID, {
  title: 'UX/UI',
  description: 'Проектирование интерфейсов',
});

export const fixtureLaunches: readonly LaunchResponse[] = [
  makeLaunch(MODULE_ID, 11, { title: 'Запуск 11', status: 'active', participant_count: 3 }),
  makeLaunch(MODULE_ID, SOURCE_LAUNCH_ID, {
    title: 'Запуск 10',
    status: 'completed',
    starts_on: '2026-03-01',
    ends_on: '2026-03-15',
    participant_count: 0,
  }),
];

export const fixtureSourceMaterials: readonly MaterialResponse[] = [
  makeMaterial(SOURCE_LAUNCH_ID, 1001, { title: 'Программа', position: 0, stored_file_id: 9101 }),
  makeMaterial(SOURCE_LAUNCH_ID, 1002, { title: 'Чтение', kind: 'reading', position: 1, stored_file_id: 9102 }),
  makeMaterial(SOURCE_LAUNCH_ID, 1003, { title: 'Обратная связь', kind: 'feedback', position: 2, stored_file_id: 9103 }),
];

export interface ModuleAreaOptions {
  modules?: readonly ModuleResponse[];
  module?: ModuleResponse;
  launches?: readonly LaunchResponse[];
  materials?: Record<number, readonly MaterialResponse[]>;
  notes?: Record<number, readonly NoteResponse[]>;
  storedFiles?: readonly StoredFileResponse[];
}

/**
 * Default read handlers for every screen D6 touches: module list, module detail,
 * per-module launches, launch detail, per-launch materials/notes, stored files and
 * the profile read. Tests override individual routes with `server.use`.
 */
export function serveModuleArea(options: ModuleAreaOptions = {}): void {
  const modules = options.modules ?? [fixtureModule];
  const module = options.module ?? fixtureModule;
  const launches = options.launches ?? fixtureLaunches;
  const materials = options.materials ?? { [SOURCE_LAUNCH_ID]: fixtureSourceMaterials };
  const notes = options.notes ?? { [SOURCE_LAUNCH_ID]: [makeNote(SOURCE_LAUNCH_ID, 2001)] };
  const storedFiles =
    options.storedFiles ??
    fixtureSourceMaterials.flatMap((material) => [makeStoredFile(material.stored_file_id)]);
  const launchesById = new Map(launches.map((launch) => [launch.id, launch]));

  server.use(
    http.get(`${API}/auth/me`, () => HttpResponse.json(teacher)),
    http.get(`${API}/modules`, () => HttpResponse.json(toModuleMap(modules))),
    http.get(`${API}/modules/:moduleId`, () => HttpResponse.json(module)),
    http.get(`${API}/modules/:moduleId/launches`, () => HttpResponse.json(toLaunchMap(launches))),
    http.get(`${API}/launches/:launchId`, ({ params }) => {
      const launch = launchesById.get(Number(params.launchId));

      return launch ? HttpResponse.json(launch) : HttpResponse.json({ detail: 'Запуск не найден' }, { status: 404 });
    }),
    http.get(`${API}/launches/:launchId/materials`, ({ params }) =>
      HttpResponse.json(toMaterialMap(materials[Number(params.launchId)] ?? [])),
    ),
    http.get(`${API}/launches/:launchId/notes`, ({ params }) =>
      HttpResponse.json(toNoteMap(notes[Number(params.launchId)] ?? [])),
    ),
    http.get(`${API}/stored-files`, () => HttpResponse.json(toStoredFileMap(storedFiles))),
  );
}

/** Mounts the real route tree under the real store for a signed-in account. */
export function renderApp(route: string) {
  return renderWithProviders(
    <>
      <LocationProbe />
      <AppRoutes />
    </>,
    { route, preloadedState: authenticatedState() },
  );
}

export function currentLocation(): string {
  return screen.getByTestId('location-probe').textContent ?? '';
}

/**
 * jsdom has no layout engine, so `≤960px`/`≤720px` behaviour is exercised by
 * setting the viewport the implementation can read and stubbing `matchMedia`.
 * Overflow itself is verified in the browser check described in TEST_MATRIX.md.
 */
export function setViewportWidth(width: number): void {
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: width });
  Object.defineProperty(window, 'innerHeight', { configurable: true, writable: true, value: 640 });
  window.dispatchEvent(new Event('resize'));
}

export function stubViewportMediaQueries(width: number): void {
  vi.stubGlobal('matchMedia', (query: string) => {
    const max = /max-width:\s*(\d+)px/.exec(query);
    const min = /min-width:\s*(\d+)px/.exec(query);
    const matches =
      (max ? width <= Number(max[1]) : true) && (min ? width >= Number(min[1]) : true);

    return {
      matches,
      media: query,
      onchange: null,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
      dispatchEvent: () => false,
    };
  });
}

/** The focused element as an `HTMLElement`, or null when nothing is focused. */
export function focusedElement(): HTMLElement | null {
  const active = document.activeElement;

  return active instanceof HTMLElement ? active : null;
}

/**
 * A control is reachable by keyboard when it is not hidden from assistive
 * technology, sits in the tab order and can actually take focus.
 */
export function expectKeyboardReachable(element: HTMLElement): void {
  expect(element.closest('[hidden], [aria-hidden="true"], [inert]')).toBeNull();
  expect(element.tabIndex).toBeGreaterThanOrEqual(0);
  element.focus();
  expect(element).toHaveFocus();
}
