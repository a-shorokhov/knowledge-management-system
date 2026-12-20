import { screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { useLocation } from 'react-router-dom';
import { expect } from 'vitest';

import type {
  LaunchMap,
  LaunchResponse,
  MaterialMap,
  MaterialResponse,
  ModuleResponse,
  NoteMap,
  NoteResponse,
  SectionMap,
  SectionResponse,
  StoredFileMap,
  StoredFileReference,
  StoredFileResponse,
  UserResponse,
} from '../../redux/api';
import { AppRoutes } from '../../routes';
import { renderWithProviders } from '../renderWithProviders';
import { server } from '../server';

export const API = 'http://127.0.0.1:8000';

export const teacher: UserResponse = {
  id: 7,
  username: 'library-teacher',
  email: 'library-teacher@example.test',
};

export const MODULE_ID = 41;
export const LAUNCH_ID = 101;
export const OTHER_LAUNCH_ID = 102;

export function authenticatedState(user: UserResponse = teacher) {
  return { auth: { status: 'authenticated' as const, token: 'test-token', user } };
}

export function makeModule(id: number, overrides: Partial<ModuleResponse> = {}): ModuleResponse {
  return {
    id,
    owner_id: teacher.id,
    title: `Модуль ${id}`,
    description: 'Описание модуля',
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
    status: 'active',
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

export function makeStoredFile(
  id: number,
  overrides: Partial<StoredFileResponse> = {},
): StoredFileResponse {
  return {
    id,
    original_filename: `file-${id}.txt`,
    mime_type: 'text/plain',
    size_bytes: 1024,
    usage_count: 0,
    uploaded_by_id: teacher.id,
    deletion_pending: false,
    indexing_status: 'pending',
    indexing_error_code: null,
    indexed_at: null,
    created_at: '2026-02-12T10:15:00Z',
    ...overrides,
  };
}

export function makeMaterial(
  launchId: number,
  materialId: number,
  storedFile: StoredFileResponse,
  overrides: Partial<MaterialResponse> = {},
): MaterialResponse {
  return {
    id: materialId,
    launch_id: launchId,
    section_id: null,
    stored_file_id: storedFile.id,
    file: {
      id: storedFile.id,
      original_filename: storedFile.original_filename,
      mime_type: storedFile.mime_type,
      size_bytes: storedFile.size_bytes,
    },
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
    content: 'Содержание заметки',
    problem_or_practice: null,
    proposed_solution: null,
    priority: 'medium',
    status: 'open',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

export function makeReference(
  overrides: Partial<StoredFileReference> = {},
): StoredFileReference {
  return {
    module_id: MODULE_ID,
    module_title: 'Вайб-кодинг и AI-разработка',
    launch_id: LAUNCH_ID,
    launch_title: 'Запуск 1',
    material_id: 1001,
    material_title: 'Практическое задание',
    ...overrides,
  };
}

export function toStoredFileMap(files: readonly StoredFileResponse[]): StoredFileMap {
  return Object.fromEntries(files.map((file) => [String(file.id), file]));
}

export function toMaterialMap(materials: readonly MaterialResponse[]): MaterialMap {
  return Object.fromEntries(materials.map((material) => [String(material.id), material]));
}

export function toSectionMap(sections: readonly SectionResponse[]): SectionMap {
  return Object.fromEntries(sections.map((section) => [String(section.id), section]));
}

export function toLaunchMap(launches: readonly LaunchResponse[]): LaunchMap {
  return Object.fromEntries(launches.map((launch) => [String(launch.id), launch]));
}

export function toNoteMap(notes: readonly NoteResponse[]): NoteMap {
  return Object.fromEntries(notes.map((note) => [String(note.id), note]));
}

export function businessError(
  status: number,
  code: string,
  message: string,
  options: { field?: string | null } = {},
) {
  return HttpResponse.json(
    {
      error: {
        ErrorCode: code,
        ErrorMessage: message,
        ErrorField: options.field ?? null,
        ErrorContext: null,
      },
    },
    { status },
  );
}

export function validationError(
  issues: Array<{ loc: Array<string | number>; msg: string; type?: string }>,
  status = 422,
) {
  return HttpResponse.json(
    {
      detail: issues.map((issue) => ({
        loc: issue.loc,
        msg: issue.msg,
        type: issue.type ?? 'value_error',
      })),
    },
    { status },
  );
}

export interface RecordedRequest {
  method: string;
  path: string;
  body: string;
}

export interface LibraryController {
  state: {
    storedFiles: StoredFileResponse[];
    references: Map<number, StoredFileReference[]>;
    launches: LaunchResponse[];
    sections: SectionResponse[];
    materials: MaterialResponse[];
    notes: NoteResponse[];
  };
  log: {
    requests: RecordedRequest[];
    count(method: string, path: string): number;
    paths(method: string): string[];
    bodies(method: string, path: string): Record<string, unknown>[];
  };
  failNext(method: string, path: string, response: () => Response | Promise<Response>): void;
  deferNext(method: string, path: string): () => void;
}

export interface ServeLibraryOptions {
  storedFiles?: StoredFileResponse[];
  references?: Record<number, StoredFileReference[]>;
  launches?: LaunchResponse[];
  sections?: SectionResponse[];
  materials?: MaterialResponse[];
  notes?: NoteResponse[];
}

/**
 * Stateful MSW boundary for the library page and attach-from-library dialog.
 * It records real HTTP requests and supports deterministic deferred reads and
 * one-shot failures without replacing generated hooks or the Redux store.
 */
export function serveLibrary(options: ServeLibraryOptions = {}): LibraryController {
  const state = {
    storedFiles: [...(options.storedFiles ?? [])],
    references: new Map<number, StoredFileReference[]>(
      Object.entries(options.references ?? {}).map(([key, value]) => [Number(key), [...value]]),
    ),
    launches: [...(options.launches ?? [makeLaunch(MODULE_ID, LAUNCH_ID)])],
    sections: [...(options.sections ?? [])],
    materials: [...(options.materials ?? [])],
    notes: [...(options.notes ?? [])],
  };
  const requests: RecordedRequest[] = [];
  const failures = new Map<string, Array<() => Response | Promise<Response>>>();
  const gates = new Map<string, Array<Promise<void>>>();
  const key = (method: string, path: string) => `${method.toUpperCase()} ${path}`;

  const log: LibraryController['log'] = {
    requests,
    count(method, path) {
      return requests.filter(
        (entry) => entry.method === method.toUpperCase() && entry.path === path,
      ).length;
    },
    paths(method) {
      return requests
        .filter((entry) => entry.method === method.toUpperCase())
        .map((entry) => entry.path);
    },
    bodies(method, path) {
      return requests
        .filter((entry) => entry.method === method.toUpperCase() && entry.path === path)
        .map((entry) => (entry.body === '' ? {} : (JSON.parse(entry.body) as Record<string, unknown>)));
    },
  };

  const controller: LibraryController = {
    state,
    log,
    failNext(method, path, response) {
      const queue = failures.get(key(method, path)) ?? [];
      queue.push(response);
      failures.set(key(method, path), queue);
    },
    deferNext(method, path) {
      let release: () => void = () => {};
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const queue = gates.get(key(method, path)) ?? [];
      queue.push(gate);
      gates.set(key(method, path), queue);

      return release;
    },
  };

  async function before(request: Request): Promise<Response | null> {
    const path = new URL(request.url).pathname;
    const contentType = request.headers.get('content-type');
    const body = contentType?.includes('multipart/form-data')
      ? ''
      : await request.clone().text();

    requests.push({ method: request.method.toUpperCase(), path, body });

    const gate = gates.get(key(request.method, path))?.shift();

    if (gate) {
      await gate;
    }

    const failure = failures.get(key(request.method, path))?.shift();

    return failure ? failure() : null;
  }

  function nextId(ids: readonly number[]): number {
    return ids.reduce((max, id) => Math.max(max, id), 0) + 1;
  }

  function recomputeUsage(): void {
    for (const file of state.storedFiles) {
      const referencing = state.materials.filter(
        (material) => material.stored_file_id === file.id,
      );

      if (referencing.length > 0) {
        file.usage_count = new Set(referencing.map((material) => material.launch_id)).size;
      }
    }
  }

  server.use(
    http.get(`${API}/stored-files`, async ({ request }) => {
      const stopped = await before(request);

      if (stopped) return stopped;

      recomputeUsage();

      return HttpResponse.json(toStoredFileMap(state.storedFiles));
    }),
    http.get(`${API}/stored-files/:fileId/references`, async ({ params, request }) => {
      const stopped = await before(request);

      if (stopped) return stopped;

      const fileId = Number(params.fileId);

      if (!state.storedFiles.some((file) => file.id === fileId)) {
        return businessError(404, 'FILE_NOT_FOUND', 'Файл не найден');
      }

      return HttpResponse.json(state.references.get(fileId) ?? []);
    }),
    http.get(`${API}/stored-files/:fileId/download`, async ({ params, request }) => {
      const stopped = await before(request);

      if (stopped) return stopped;

      const fileId = Number(params.fileId);

      if (!state.storedFiles.some((file) => file.id === fileId)) {
        return businessError(404, 'FILE_NOT_FOUND', 'Файл не найден');
      }

      return HttpResponse.json({
        url: `https://downloads.example.test/stored-files/${String(fileId)}?signature=test`,
        expires_in: 3600,
      });
    }),
    http.delete(`${API}/stored-files/:fileId`, async ({ params, request }) => {
      const stopped = await before(request);

      if (stopped) return stopped;

      const fileId = Number(params.fileId);
      const file = state.storedFiles.find((candidate) => candidate.id === fileId);

      if (!file) {
        return businessError(404, 'FILE_NOT_FOUND', 'Файл не найден');
      }

      if (state.materials.some((material) => material.stored_file_id === fileId)) {
        return businessError(409, 'FILE_IN_USE', 'Файл используется другой записью');
      }

      state.storedFiles = state.storedFiles.filter((candidate) => candidate.id !== fileId);

      return HttpResponse.json({ success: true, message: 'Файл удалён' });
    }),
    http.post(`${API}/stored-files/:fileId/deletions`, async ({ params, request }) => {
      const stopped = await before(request);

      if (stopped) return stopped;

      const fileId = Number(params.fileId);
      const body = (await request.clone().json()) as { include_referencing_materials?: unknown };

      if (body.include_referencing_materials !== true) {
        return validationError([
          { loc: ['body', 'include_referencing_materials'], msg: 'Требуется подтверждение' },
        ]);
      }

      const removedMaterialIds = new Set(
        state.materials
          .filter((material) => material.stored_file_id === fileId)
          .map((material) => material.id),
      );

      state.materials = state.materials.filter((material) => material.stored_file_id !== fileId);
      state.notes = state.notes.map((note) =>
        note.material_id !== null && removedMaterialIds.has(note.material_id)
          ? { ...note, material_id: null }
          : note,
      );
      state.storedFiles = state.storedFiles.filter((file) => file.id !== fileId);

      return HttpResponse.json({ success: true, message: 'Файл и материалы удалены' });
    }),
    http.get(`${API}/modules/:moduleId`, async ({ params, request }) => {
      const stopped = await before(request);

      if (stopped) return stopped;

      const moduleId = Number(params.moduleId);

      if (moduleId !== MODULE_ID) {
        return businessError(404, 'MODULE_NOT_FOUND', 'Модуль не найден');
      }

      return HttpResponse.json(makeModule(MODULE_ID));
    }),
    http.get(`${API}/launches/:launchId`, async ({ params, request }) => {
      const stopped = await before(request);

      if (stopped) return stopped;

      const launch = state.launches.find((item) => item.id === Number(params.launchId));

      return launch
        ? HttpResponse.json(launch)
        : businessError(404, 'LAUNCH_NOT_FOUND', 'Запуск не найден');
    }),
    http.get(`${API}/launches/:launchId/sections`, async ({ params, request }) => {
      const stopped = await before(request);

      if (stopped) return stopped;

      return HttpResponse.json(
        toSectionMap(
          state.sections.filter((section) => section.launch_id === Number(params.launchId)),
        ),
      );
    }),
    http.get(`${API}/launches/:launchId/materials`, async ({ params, request }) => {
      const stopped = await before(request);

      if (stopped) return stopped;

      return HttpResponse.json(
        toMaterialMap(
          state.materials.filter((material) => material.launch_id === Number(params.launchId)),
        ),
      );
    }),
    http.post(`${API}/launches/:launchId/materials`, async ({ params, request }) => {
      const stopped = await before(request);

      if (stopped) return stopped;

      const launchId = Number(params.launchId);
      const body = (await request.clone().json()) as Record<string, unknown>;
      const storedFileId = typeof body.stored_file_id === 'number' ? body.stored_file_id : 0;
      const storedFile = state.storedFiles.find((file) => file.id === storedFileId);

      if (!storedFile) {
        return businessError(404, 'FILE_NOT_FOUND', 'Файл не найден');
      }

      if (storedFile.deletion_pending) {
        return businessError(409, 'FILE_DELETION_PENDING', 'Файл помечен на удаление');
      }

      const sectionId =
        typeof body.section_id === 'number' &&
        state.sections.some(
          (section) => section.id === body.section_id && section.launch_id === launchId,
        )
          ? body.section_id
          : null;

      if (body.section_id !== undefined && body.section_id !== null && sectionId === null) {
        return businessError(404, 'SECTION_NOT_FOUND_IN_LAUNCH', 'Раздел не относится к запуску');
      }

      const material = makeMaterial(
        launchId,
        nextId(state.materials.map((item) => item.id)),
        storedFile,
        {
          title: typeof body.title === 'string' ? body.title : '',
          description: typeof body.description === 'string' ? body.description : null,
          section_id: sectionId,
          kind:
            typeof body.kind === 'string'
              ? (body.kind as MaterialResponse['kind'])
              : 'other',
          position: typeof body.position === 'number' ? body.position : 0,
        },
      );

      state.materials.push(material);
      recomputeUsage();

      return HttpResponse.json(material, { status: 201 });
    }),
    http.get(`${API}/launches/:launchId/notes`, async ({ params, request }) => {
      const stopped = await before(request);

      if (stopped) return stopped;

      return HttpResponse.json(
        toNoteMap(state.notes.filter((note) => note.launch_id === Number(params.launchId))),
      );
    }),
  );

  return controller;
}

// eslint-disable-next-line react-refresh/only-export-components
function LocationProbe() {
  const location = useLocation();

  return <div data-testid="location-probe">{`${location.pathname}${location.search}`}</div>;
}

export function renderLibrary(route: string = '/library') {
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

export function requireStoredFile(
  files: readonly StoredFileResponse[],
  index: number,
): StoredFileResponse {
  const file = files[index];

  if (!file) {
    throw new Error(`Missing stored file at index ${String(index)}`);
  }

  return file;
}

export async function expectLibraryReady(): Promise<HTMLElement> {
  const heading = await screen.findByRole('heading', { level: 1, name: 'Библиотека' });
  expect(heading).toBeInTheDocument();

  return screen.getByTestId('library-page');
}
