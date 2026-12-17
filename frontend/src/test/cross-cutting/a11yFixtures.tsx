import { screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { expect, vi } from 'vitest';

import type {
  LaunchDesignData,
  LaunchDesignResponse,
  LaunchMap,
  LaunchReflectionResponse,
  LaunchResponse,
  MaterialResponse,
  ModuleMap,
  ModuleResponse,
  NoteResponse,
  SectionMap,
  SectionResponse,
  StoredFileMap,
  StoredFileResponse,
  UserResponse,
} from '../../redux/api';
import { AppRoutes } from '../../routes';
import { LocationProbe } from './locationProbe';
import { renderWithProviders } from '../renderWithProviders';
import { server } from '../server';

/**
 * D6 cross-cutting fixtures, updated for the v3 workspace contract. They are
 * owned by this zone so accessibility, formatting and viewport tests never
 * depend on another zone's fixtures.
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

/** v3 `StoredFileSummary` embedded into every material response. */
export type FixtureStoredFileSummary = Pick<
  StoredFileResponse,
  'id' | 'original_filename' | 'mime_type' | 'size_bytes'
>;

export function makeStoredFileSummary(
  id: number,
  overrides: Partial<FixtureStoredFileSummary> = {},
): FixtureStoredFileSummary {
  return {
    id,
    original_filename: `file-${id}.txt`,
    mime_type: 'text/plain',
    size_bytes: 512,
    ...overrides,
  };
}

/** v3 material response always carries nested file metadata. */
export type FixtureMaterialResponse = MaterialResponse & { file: FixtureStoredFileSummary };

export type MaterialOverrides = Partial<Omit<FixtureMaterialResponse, 'file'>> & {
  file?: Partial<FixtureStoredFileSummary>;
};

export function makeMaterial(
  launchId: number,
  materialId: number,
  overrides: MaterialOverrides = {},
): FixtureMaterialResponse {
  const { file: fileOverrides, ...materialOverrides } = overrides;
  const storedFileId = materialOverrides.stored_file_id ?? materialId + 9000;

  return {
    id: materialId,
    launch_id: launchId,
    section_id: null,
    stored_file_id: storedFileId,
    file: makeStoredFileSummary(storedFileId, {
      original_filename: `file-${storedFileId}.txt`,
      ...fileOverrides,
    }),
    title: `Материал ${materialId}`,
    description: null,
    kind: 'plan',
    position: 0,
    copied_from_material_id: null,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    ...materialOverrides,
  };
}

/** v3 note responses no longer expose the retired `cause` field. */
export type FixtureNoteResponse = Omit<NoteResponse, 'cause'>;

export function makeNote(
  launchId: number,
  noteId: number,
  overrides: Partial<FixtureNoteResponse> = {},
): FixtureNoteResponse {
  return {
    id: noteId,
    launch_id: launchId,
    material_id: null,
    section_id: null,
    author_id: teacher.id,
    title: `Заметка ${noteId}`,
    content: 'Наблюдение по ходу запуска',
    problem_or_practice: null,
    proposed_solution: null,
    priority: 'medium',
    status: 'open',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

export function makeSection(
  launchId: number,
  sectionId: number,
  overrides: Partial<SectionResponse> = {},
): SectionResponse {
  return {
    id: sectionId,
    launch_id: launchId,
    title: `Раздел ${sectionId}`,
    description: null,
    position: 0,
    ...overrides,
  };
}

export function makeDesign(
  launchId: number,
  data: LaunchDesignData = {},
  overrides: Partial<LaunchDesignResponse> = {},
): LaunchDesignResponse {
  return {
    launch_id: launchId,
    template_version: 1,
    data,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

export function makeReflection(
  launchId: number,
  overrides: Partial<LaunchReflectionResponse> = {},
): LaunchReflectionResponse {
  return {
    launch_id: launchId,
    what_went_well: null,
    recurring_problems: null,
    materials_to_update: null,
    decisions_to_keep: null,
    created_at: null,
    updated_at: null,
    ...overrides,
  };
}

/** v3 stored file carries `usage_count`; retries/use read it from wire responses. */
export type FixtureStoredFileResponse = StoredFileResponse & { usage_count: number };

export function makeStoredFile(
  id: number,
  overrides: Partial<FixtureStoredFileResponse> = {},
): FixtureStoredFileResponse {
  return {
    id,
    original_filename: `file-${id}.txt`,
    mime_type: 'text/plain',
    size_bytes: 512,
    usage_count: 0,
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

export function toMaterialMap<T extends MaterialResponse>(materials: readonly T[]): Record<string, T> {
  return Object.fromEntries(materials.map((material) => [String(material.id), material]));
}

export function toNoteMap<T extends object>(notes: readonly T[]): Record<string, T> {
  return Object.fromEntries(
    notes.map((note) => {
      const id = (note as { id: number }).id;

      return [String(id), note];
    }),
  );
}

export function toSectionMap(sections: readonly SectionResponse[]): SectionMap {
  return Object.fromEntries(sections.map((section) => [String(section.id), section]));
}

export function toStoredFileMap(files: readonly FixtureStoredFileResponse[]): StoredFileMap {
  return Object.fromEntries(files.map((file) => [String(file.id), file]));
}

export const MODULE_ID = 1;
export const SOURCE_LAUNCH_ID = 10;
export const WORKSPACE_LAUNCH_ID = 11;

/** Exact approved workspace route literals; router builders are tested separately. */
export const workspacePaths = {
  overview: (moduleId: number | string, launchId: number | string) =>
    `/modules/${String(moduleId)}/launches/${String(launchId)}`,
  create: (moduleId: number | string) => `/modules/${String(moduleId)}/launches/new`,
  edit: (moduleId: number | string, launchId: number | string) =>
    `/modules/${String(moduleId)}/launches/${String(launchId)}/edit`,
  form: (moduleId: number | string, launchId: number | string) =>
    `/modules/${String(moduleId)}/launches/${String(launchId)}/form`,
  materials: (moduleId: number | string, launchId: number | string) =>
    `/modules/${String(moduleId)}/launches/${String(launchId)}/materials`,
  notes: (moduleId: number | string, launchId: number | string) =>
    `/modules/${String(moduleId)}/launches/${String(launchId)}/notes`,
  reflection: (moduleId: number | string, launchId: number | string) =>
    `/modules/${String(moduleId)}/launches/${String(launchId)}/reflection`,
};

export const fixtureModule = makeModule(MODULE_ID, {
  title: 'UX/UI',
  description: 'Проектирование интерфейсов',
});

export const fixtureLaunches: readonly LaunchResponse[] = [
  makeLaunch(MODULE_ID, WORKSPACE_LAUNCH_ID, { title: 'Запуск 11', status: 'active', participant_count: 3 }),
  makeLaunch(MODULE_ID, SOURCE_LAUNCH_ID, {
    title: 'Запуск 10',
    status: 'completed',
    starts_on: '2026-03-01',
    ends_on: '2026-03-15',
    participant_count: 0,
  }),
];

export const fixtureSourceMaterials: readonly FixtureMaterialResponse[] = [
  makeMaterial(SOURCE_LAUNCH_ID, 1001, { title: 'Программа', position: 0, stored_file_id: 9101 }),
  makeMaterial(SOURCE_LAUNCH_ID, 1002, { title: 'Чтение', kind: 'reading', position: 1, stored_file_id: 9102 }),
  makeMaterial(SOURCE_LAUNCH_ID, 1003, { title: 'Обратная связь', kind: 'feedback', position: 2, stored_file_id: 9103 }),
];

export interface ModuleAreaOptions {
  modules?: readonly ModuleResponse[];
  module?: ModuleResponse;
  launches?: readonly LaunchResponse[];
  sections?: Record<number, readonly SectionResponse[]>;
  materials?: Record<number, readonly FixtureMaterialResponse[]>;
  notes?: Record<number, readonly FixtureNoteResponse[]>;
  storedFiles?: readonly FixtureStoredFileResponse[];
  designs?: Record<number, LaunchDesignResponse>;
  reflections?: Record<number, LaunchReflectionResponse>;
}

function defaultStoredFiles(
  materials: Record<number, readonly FixtureMaterialResponse[]>,
): FixtureStoredFileResponse[] {
  const files = new Map<number, FixtureStoredFileResponse>();

  for (const material of Object.values(materials).flat()) {
    if (files.has(material.stored_file_id)) {
      continue;
    }

    files.set(
      material.stored_file_id,
      makeStoredFile(material.stored_file_id, {
        original_filename: material.file.original_filename,
        mime_type: material.file.mime_type,
        size_bytes: material.file.size_bytes,
        usage_count: 1,
      }),
    );
  }

  return [...files.values()];
}

/**
 * Default v3 read handlers for every screen this zone touches: module list,
 * module detail, per-module launches, launch detail, sections, materials/notes,
 * design/reflection reads, stored files and the profile read. Tests override
 * individual routes with `server.use`.
 */
export function serveModuleArea(options: ModuleAreaOptions = {}): void {
  const modules = options.modules ?? [fixtureModule];
  const module = options.module ?? fixtureModule;
  const launches = options.launches ?? fixtureLaunches;
  const defaultMaterialMap: Record<number, readonly FixtureMaterialResponse[]> = {
    [SOURCE_LAUNCH_ID]: fixtureSourceMaterials,
  };
  const materials = options.materials ?? defaultMaterialMap;
  const sections = options.sections ?? {};
  const notes = options.notes ?? { [SOURCE_LAUNCH_ID]: [makeNote(SOURCE_LAUNCH_ID, 2001)] };
  const storedFiles = options.storedFiles ?? defaultStoredFiles(materials);
  const designs = options.designs ?? {};
  const reflections = options.reflections ?? {};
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
    http.get(`${API}/launch-design/template`, () =>
      HttpResponse.json({
        template_version: 1,
        description: 'Шаблон формы запуска версии 1',
        data_schema: { type: 'object', properties: {} },
      }),
    ),
    http.get(`${API}/launches/:launchId/sections`, ({ params }) =>
      HttpResponse.json(toSectionMap(sections[Number(params.launchId)] ?? [])),
    ),
    http.get(`${API}/launches/:launchId/materials`, ({ params }) =>
      HttpResponse.json(toMaterialMap(materials[Number(params.launchId)] ?? [])),
    ),
    http.get(`${API}/launches/:launchId/notes`, ({ params }) =>
      HttpResponse.json(toNoteMap(notes[Number(params.launchId)] ?? [])),
    ),
    http.get(`${API}/launches/:launchId/design`, ({ params }) => {
      const launchId = Number(params.launchId);

      return HttpResponse.json(designs[launchId] ?? makeDesign(launchId));
    }),
    http.get(`${API}/launches/:launchId/reflection`, ({ params }) => {
      const launchId = Number(params.launchId);

      return HttpResponse.json(reflections[launchId] ?? makeReflection(launchId));
    }),
    http.get(`${API}/launches/:launchId/previous-context`, () =>
      HttpResponse.json({ source_launch: null, design: null, notes: {}, reflection: null }),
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
