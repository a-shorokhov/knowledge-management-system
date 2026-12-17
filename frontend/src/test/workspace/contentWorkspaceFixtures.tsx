import { screen, waitFor, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { useLocation } from 'react-router-dom';
import { expect } from 'vitest';

import { AppRoutes } from '../../routes';
import type {
  LaunchReflectionResponse,
  LaunchResponse,
  MaterialMap,
  MaterialResponse,
  ModuleMap,
  ModuleResponse,
  NoteMap,
  NoteResponse,
  SectionMap,
  SectionResponse,
  StoredFileResponse,
  StoredFileSummary,
  UserResponse,
} from '../../redux/api';
import { renderWithProviders } from '../renderWithProviders';
import { server } from '../server';

/** Base URL the Vitest config feeds `VITE_API_URL`. */
export const API = 'http://127.0.0.1:8000';

/** Supervisor ruling: 25 МБ is 26,214,400 bytes inclusive. */
export const MAX_UPLOAD_BYTES = 26_214_400;

export const MODULE_ID = 1;
export const OTHER_MODULE_ID = 2;
export const LAUNCH_ID = 10;
export const OTHER_LAUNCH_ID = 20;

/** Agreed workspace route literals for PR 1. */
export const WORKSPACE_ROUTES = {
  overview: (moduleId: number | string = MODULE_ID, launchId: number | string = LAUNCH_ID) =>
    `/modules/${String(moduleId)}/launches/${String(launchId)}`,
  create: (moduleId: number | string = MODULE_ID) =>
    `/modules/${String(moduleId)}/launches/new`,
  edit: (moduleId: number | string = MODULE_ID, launchId: number | string = LAUNCH_ID) =>
    `/modules/${String(moduleId)}/launches/${String(launchId)}/edit`,
  form: (moduleId: number | string = MODULE_ID, launchId: number | string = LAUNCH_ID) =>
    `/modules/${String(moduleId)}/launches/${String(launchId)}/form`,
  materials: (moduleId: number | string = MODULE_ID, launchId: number | string = LAUNCH_ID) =>
    `/modules/${String(moduleId)}/launches/${String(launchId)}/materials`,
  notes: (moduleId: number | string = MODULE_ID, launchId: number | string = LAUNCH_ID) =>
    `/modules/${String(moduleId)}/launches/${String(launchId)}/notes`,
  reflection: (moduleId: number | string = MODULE_ID, launchId: number | string = LAUNCH_ID) =>
    `/modules/${String(moduleId)}/launches/${String(launchId)}/reflection`,
} as const;

export const materialsRoute = WORKSPACE_ROUTES.materials();
export const notesRoute = WORKSPACE_ROUTES.notes();
export const reflectionRoute = WORKSPACE_ROUTES.reflection();

export const teacher: UserResponse = {
  id: 7,
  username: 'content-teacher',
  email: 'content-teacher@example.test',
};

export const otherTeacher: UserResponse = {
  id: 8,
  username: 'other-teacher',
  email: 'other-teacher@example.test',
};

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
    description: 'Описание запуска',
    year: 2026,
    semester: 'spring-2026',
    status: 'active',
    copied_from_launch_id: null,
    starts_on: '2026-02-01',
    ends_on: '2026-06-15',
    participant_count: 12,
    changes_summary: null,
    changes_reason: null,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

export const fixtureModule = makeModule(MODULE_ID, {
  title: 'UX/UI',
  description: 'Проектирование интерфейсов',
});

export const fixtureOtherModule = makeModule(OTHER_MODULE_ID, {
  title: 'Другой модуль',
  description: 'Не относится к текущему запуску',
});

export const fixtureLaunch = makeLaunch(MODULE_ID, LAUNCH_ID, {
  title: 'Запуск 10',
  status: 'active',
  participant_count: 12,
});

export const fixtureOtherLaunch = makeLaunch(MODULE_ID, OTHER_LAUNCH_ID, {
  title: 'Запуск 20',
  status: 'completed',
  participant_count: 4,
});

export function makeStoredFileSummary(
  id: number,
  originalFilename: string,
  sizeBytes: number,
  mimeType = 'text/plain',
): StoredFileSummary {
  return {
    id,
    original_filename: originalFilename,
    mime_type: mimeType,
    size_bytes: sizeBytes,
  };
}

export function makeStoredFile(
  id: number,
  overrides: Partial<StoredFileResponse> = {},
): StoredFileResponse {
  return {
    id,
    original_filename: overrides.original_filename ?? `file-${id}.txt`,
    mime_type: overrides.mime_type ?? 'text/plain',
    size_bytes: overrides.size_bytes ?? 1024,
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

export function makeMaterial(
  launchId: number,
  materialId: number,
  overrides: Partial<MaterialResponse> = {},
): MaterialResponse {
  const storedFileId = overrides.stored_file_id ?? materialId + 5000;
  const file =
    overrides.file ??
    makeStoredFileSummary(storedFileId, `material-${materialId}.txt`, 1024);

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

export function makeNote(
  launchId: number,
  noteId: number,
  overrides: Partial<NoteResponse> = {},
): NoteResponse {
  return {
    id: noteId,
    launch_id: launchId,
    material_id: null,
    section_id: null,
    author_id: teacher.id,
    title: `Заметка ${noteId}`,
    content: `Содержание заметки ${noteId}`,
    problem_or_practice: null,
    proposed_solution: null,
    priority: 'medium',
    status: 'open',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

export function emptyReflection(launchId: number): LaunchReflectionResponse {
  return {
    launch_id: launchId,
    what_went_well: null,
    recurring_problems: null,
    materials_to_update: null,
    decisions_to_keep: null,
    created_at: null,
    updated_at: null,
  };
}

export function makeReflection(
  launchId: number,
  overrides: Partial<LaunchReflectionResponse> = {},
): LaunchReflectionResponse {
  return { ...emptyReflection(launchId), ...overrides };
}

export function toModuleMap(modules: readonly ModuleResponse[]): ModuleMap {
  return Object.fromEntries(modules.map((module) => [String(module.id), module]));
}

export function toLaunchMap(launches: readonly LaunchResponse[]) {
  return Object.fromEntries(launches.map((launch) => [String(launch.id), launch]));
}

export function toSectionMap(sections: readonly SectionResponse[]): SectionMap {
  return Object.fromEntries(sections.map((section) => [String(section.id), section]));
}

export function toMaterialMap(materials: readonly MaterialResponse[]): MaterialMap {
  return Object.fromEntries(materials.map((material) => [String(material.id), material]));
}

export function toNoteMap(notes: readonly NoteResponse[]): NoteMap {
  return Object.fromEntries(notes.map((note) => [String(note.id), note]));
}

export function toStoredFileMap(files: readonly StoredFileResponse[]) {
  return Object.fromEntries(files.map((file) => [String(file.id), file]));
}

export function businessError(
  status: number,
  code: string,
  message: string,
  options: { field?: string | null; context?: Record<string, unknown> | null } = {},
) {
  return HttpResponse.json(
    {
      error: {
        ErrorCode: code,
        ErrorMessage: message,
        ErrorField: options.field ?? null,
        ErrorContext: options.context ?? null,
      },
    },
    { status },
  );
}

export function validationError(
  status = 422,
  issues: Array<{ loc: Array<string | number>; msg: string; type: string }> = [
    { loc: ['body', 'title'], msg: 'Поле обязательно', type: 'missing' },
  ],
) {
  return HttpResponse.json({ detail: issues }, { status });
}

export function transportError(status = 400, detail = 'Некорректный запрос') {
  return HttpResponse.json({ detail }, { status });
}

export function downloadUrlFor(materialId: number): string {
  return `https://downloads.example.test/materials/${String(materialId)}?signature=test`;
}

export interface RecordedRequest {
  method: string;
  path: string;
  body: string;
  contentType: string | null;
}

export interface RequestLog {
  requests: RecordedRequest[];
  count(method: string, path: string): number;
  paths(method: string): string[];
  bodies(method: string, path: string): Record<string, unknown>[];
}

export interface RecordedUpload {
  fieldNames: string[];
  files: Array<{
    name: string;
    type: string;
    bytes: string;
    size: number;
  }>;
  contentType: string | null;
  accepted: boolean;
}

export interface ContentWorkspaceState {
  module: ModuleResponse;
  otherModule: ModuleResponse;
  launches: LaunchResponse[];
  sections: SectionResponse[];
  materials: MaterialResponse[];
  notes: NoteResponse[];
  reflections: Record<number, LaunchReflectionResponse>;
  storedFiles: StoredFileResponse[];
}

export interface ContentWorkspaceOptions {
  module?: ModuleResponse;
  otherModule?: ModuleResponse;
  launches?: LaunchResponse[];
  sections?: SectionResponse[];
  materials?: MaterialResponse[];
  notes?: NoteResponse[];
  reflections?: Record<number, LaunchReflectionResponse>;
  storedFiles?: StoredFileResponse[];
  /** Additional seeded files/materials for another launch, outside LAUNCH_ID. */
  extraMaterials?: MaterialResponse[];
}

export interface ContentWorkspaceController {
  state: ContentWorkspaceState;
  log: RequestLog;
  uploads: RecordedUpload[];
  failNext(method: string, path: string, response: () => Response | Promise<Response>): void;
  deferNext(method: string, path: string): () => void;
}

function nextId(ids: readonly number[]): number {
  return ids.reduce((max, id) => Math.max(max, id), 0) + 1;
}

function nowIso(): string {
  return '2026-02-01T12:00:00Z';
}

function storedFilesFromMaterials(materials: readonly MaterialResponse[]): StoredFileResponse[] {
  const seen = new Map<number, StoredFileResponse>();

  for (const material of materials) {
    if (seen.has(material.stored_file_id)) {
      continue;
    }

    seen.set(
      material.stored_file_id,
      makeStoredFile(material.stored_file_id, {
        original_filename: material.file.original_filename,
        mime_type: material.file.mime_type,
        size_bytes: material.file.size_bytes,
      }),
    );
  }

  return [...seen.values()];
}

async function parseJsonBody(request: Request): Promise<Record<string, unknown>> {
  const text = await request.clone().text();

  return text ? (JSON.parse(text) as Record<string, unknown>) : {};
}

async function readUpload(request: Request): Promise<RecordedUpload> {
  const raw = await request.clone().text();
  const contentType = request.headers.get('content-type');
  const boundaryMatch = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentType ?? '');
  const fieldNames: string[] = [];
  const files: RecordedUpload['files'] = [];

  if (!boundaryMatch) {
    return { fieldNames, files, contentType, accepted: false };
  }

  const boundary = `--${(boundaryMatch[1] ?? boundaryMatch[2] ?? '').trim()}`;
  const parts = raw.split(boundary);

  for (const part of parts.slice(1)) {
    if (part.startsWith('--')) {
      break;
    }

    let section = part;

    if (section.startsWith('\r\n')) {
      section = section.slice(2);
    }

    if (section.endsWith('\r\n')) {
      section = section.slice(0, -2);
    }

    const headerEnd = section.indexOf('\r\n\r\n');

    if (headerEnd === -1) {
      continue;
    }

    const headerText = section.slice(0, headerEnd);
    const bodyText = section.slice(headerEnd + 4);
    const disposition = /content-disposition:\s*form-data;([^\r\n]+)/i.exec(headerText)?.[1] ?? '';
    const name = /name="([^"]*)"/i.exec(disposition)?.[1];

    if (name === undefined) {
      continue;
    }

    fieldNames.push(name);
    const filename = /filename="([^"]*)"/i.exec(disposition)?.[1];

    if (filename !== undefined) {
      const type =
        /content-type:\s*([^\r\n]+)/i.exec(headerText)?.[1]?.trim() ??
        'application/octet-stream';
      const size = new TextEncoder().encode(bodyText).length;

      files.push({
        name: filename,
        type,
        bytes: size <= 64 * 1024 ? bodyText : '',
        size,
      });
    }
  }

  return {
    fieldNames,
    files,
    contentType,
    accepted: false,
  };
}

export interface ServeContentWorkspaceResult {
  controller: ContentWorkspaceController;
}

/**
 * Stateful MSW server for the content workspace tabs (sections, materials,
 * notes, reflection). It records real HTTP requests and supports deterministic
 * deferred reads and one-shot failures without replacing the handlers.
 */
export function serveContentWorkspace(
  options: ContentWorkspaceOptions = {},
): ContentWorkspaceController {
  const initialMaterials = [...(options.materials ?? []), ...(options.extraMaterials ?? [])];
  const state: ContentWorkspaceState = {
    module: options.module ?? fixtureModule,
    otherModule: options.otherModule ?? fixtureOtherModule,
    launches: options.launches ?? [fixtureLaunch],
    sections: [...(options.sections ?? [])],
    materials: initialMaterials,
    notes: [...(options.notes ?? [])],
    reflections: { ...(options.reflections ?? {}) },
    storedFiles: [
      ...(options.storedFiles ?? storedFilesFromMaterials(initialMaterials)),
    ],
  };

  const requests: RecordedRequest[] = [];
  const uploads: RecordedUpload[] = [];
  const failureQueues = new Map<string, Array<() => Response | Promise<Response>>>();
  const gateQueues = new Map<string, Array<Promise<void>>>();

  const key = (method: string, path: string) => `${method.toUpperCase()} ${path}`;

  const log: RequestLog = {
    requests,
    count(method, path) {
      return requests.filter((entry) => entry.method === method.toUpperCase() && entry.path === path)
        .length;
    },
    paths(method) {
      return requests
        .filter((entry) => entry.method === method.toUpperCase())
        .map((entry) => entry.path);
    },
    bodies(method, path) {
      return requests
        .filter((entry) => entry.method === method.toUpperCase() && entry.path === path)
        .map((entry) => (entry.body ? (JSON.parse(entry.body) as Record<string, unknown>) : {}));
    },
  };

  const controller: ContentWorkspaceController = {
    state,
    log,
    uploads,
    failNext(method, path, response) {
      const queue = failureQueues.get(key(method, path)) ?? [];
      queue.push(response);
      failureQueues.set(key(method, path), queue);
    },
    deferNext(method, path) {
      let release: () => void = () => {};
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const queue = gateQueues.get(key(method, path)) ?? [];
      queue.push(gate);
      gateQueues.set(key(method, path), queue);

      return release;
    },
  };

  async function before(request: Request): Promise<Response | null> {
    const contentType = request.headers.get('content-type');
    const body = contentType?.includes('multipart/form-data')
      ? ''
      : await request.clone().text();

    requests.push({
      method: request.method.toUpperCase(),
      path: new URL(request.url).pathname,
      body,
      contentType,
    });

    const requestKey = key(request.method, new URL(request.url).pathname);
    const gates = gateQueues.get(requestKey);

    if (gates && gates.length > 0) {
      const gate = gates.shift();

      if (gate) {
        await gate;
      }
    }

    const failures = failureQueues.get(requestKey);

    if (failures && failures.length > 0) {
      const failure = failures.shift();

      if (failure) {
        return failure();
      }
    }

    return null;
  }

  const launchById = (launchId: number) =>
    state.launches.find((launch) => launch.id === launchId);

  const sectionsFor = (launchId: number) =>
    state.sections.filter((section) => section.launch_id === launchId);

  const materialsFor = (launchId: number) =>
    state.materials.filter((material) => material.launch_id === launchId);

  const notesFor = (launchId: number) =>
    state.notes.filter((note) => note.launch_id === launchId);

  const reflectionFor = (launchId: number): LaunchReflectionResponse => {
    const existing = state.reflections[launchId];

    if (existing) {
      return existing;
    }

    return emptyReflection(launchId);
  };

  server.use(
    http.get(`${API}/modules/:moduleId`, async ({ params, request }) => {
      const stopped = await before(request);

      if (stopped) return stopped;

      const moduleId = Number(params.moduleId);

      if (moduleId === state.module.id) return HttpResponse.json(state.module);
      if (moduleId === state.otherModule.id) return HttpResponse.json(state.otherModule);

      return businessError(404, 'MODULE_NOT_FOUND', 'Модуль не найден');
    }),
    http.get(`${API}/modules/:moduleId/launches`, async ({ params, request }) => {
      const stopped = await before(request);

      if (stopped) return stopped;

      const moduleId = Number(params.moduleId);

      if (moduleId !== state.module.id && moduleId !== state.otherModule.id) {
        return businessError(404, 'MODULE_NOT_FOUND', 'Модуль не найден');
      }

      return HttpResponse.json(
        toLaunchMap(state.launches.filter((launch) => launch.module_id === moduleId)),
      );
    }),
    http.get(`${API}/launches/:launchId`, async ({ params, request }) => {
      const stopped = await before(request);

      if (stopped) return stopped;

      const launch = launchById(Number(params.launchId));

      return launch
        ? HttpResponse.json(launch)
        : businessError(404, 'LAUNCH_NOT_FOUND', 'Запуск не найден');
    }),
    http.delete(`${API}/launches/:launchId`, async ({ params, request }) => {
      const stopped = await before(request);

      if (stopped) return stopped;

      const launchId = Number(params.launchId);
      const launch = launchById(launchId);

      if (!launch) {
        return businessError(404, 'LAUNCH_NOT_FOUND', 'Запуск не найден');
      }

      state.launches = state.launches.filter((item) => item.id !== launchId);
      state.sections = state.sections.filter((section) => section.launch_id !== launchId);
      state.materials = state.materials.filter((material) => material.launch_id !== launchId);
      state.notes = state.notes.filter((note) => note.launch_id !== launchId);
      delete state.reflections[launchId];

      return HttpResponse.json({ success: true, message: 'Запуск удалён' });
    }),
    http.get(`${API}/launches/:launchId/sections`, async ({ params, request }) => {
      const stopped = await before(request);

      if (stopped) return stopped;

      const launchId = Number(params.launchId);

      if (!launchById(launchId)) {
        return businessError(404, 'LAUNCH_NOT_FOUND', 'Запуск не найден');
      }

      return HttpResponse.json(toSectionMap(sectionsFor(launchId)));
    }),
    http.post(`${API}/launches/:launchId/sections`, async ({ params, request }) => {
      const stopped = await before(request);

      if (stopped) return stopped;

      const launchId = Number(params.launchId);

      if (!launchById(launchId)) {
        return businessError(404, 'LAUNCH_NOT_FOUND', 'Запуск не найден');
      }

      const body = await parseJsonBody(request);
      const section: SectionResponse = makeSection(launchId, nextId(state.sections.map((item) => item.id)), {
        title: String(body.title ?? ''),
        description: typeof body.description === 'string' ? body.description : null,
        position: typeof body.position === 'number' ? body.position : 0,
      });

      state.sections.push(section);

      return HttpResponse.json(section, { status: 201 });
    }),
    http.patch(`${API}/sections/:sectionId`, async ({ params, request }) => {
      const stopped = await before(request);

      if (stopped) return stopped;

      const sectionId = Number(params.sectionId);
      const section = state.sections.find((item) => item.id === sectionId);

      if (!section) {
        return businessError(404, 'SECTION_NOT_FOUND', 'Раздел не найден');
      }

      const body = await parseJsonBody(request);

      if (typeof body.title === 'string') section.title = body.title;
      if ('description' in body) {
        section.description = typeof body.description === 'string' ? body.description : null;
      }
      if (typeof body.position === 'number') section.position = body.position;

      return HttpResponse.json(section);
    }),
    http.delete(`${API}/sections/:sectionId`, async ({ params, request }) => {
      const stopped = await before(request);

      if (stopped) return stopped;

      const sectionId = Number(params.sectionId);
      const section = state.sections.find((item) => item.id === sectionId);

      if (!section) {
        return businessError(404, 'SECTION_NOT_FOUND', 'Раздел не найден');
      }

      const removedMaterialIds = new Set(
        state.materials
          .filter((material) => material.section_id === sectionId)
          .map((material) => material.id),
      );

      state.sections = state.sections.filter((item) => item.id !== sectionId);
      state.materials = state.materials.filter((material) => !removedMaterialIds.has(material.id));

      for (const note of state.notes) {
        if (note.section_id === sectionId) note.section_id = null;
        if (note.material_id !== null && removedMaterialIds.has(note.material_id)) {
          note.material_id = null;
        }
      }

      return HttpResponse.json({ success: true, message: 'Раздел удалён' });
    }),
    http.get(`${API}/launches/:launchId/materials`, async ({ params, request }) => {
      const stopped = await before(request);

      if (stopped) return stopped;

      const launchId = Number(params.launchId);

      if (!launchById(launchId)) {
        return businessError(404, 'LAUNCH_NOT_FOUND', 'Запуск не найден');
      }

      return HttpResponse.json(toMaterialMap(materialsFor(launchId)));
    }),
    http.post(`${API}/launches/:launchId/materials`, async ({ params, request }) => {
      const stopped = await before(request);

      if (stopped) return stopped;

      const launchId = Number(params.launchId);
      const launch = launchById(launchId);

      if (!launch) {
        return businessError(404, 'LAUNCH_NOT_FOUND', 'Запуск не найден');
      }

      const body = await parseJsonBody(request);
      const storedFileId = typeof body.stored_file_id === 'number' ? body.stored_file_id : 0;
      const storedFile = state.storedFiles.find((file) => file.id === storedFileId);

      if (!storedFile) {
        return businessError(404, 'FILE_NOT_FOUND', 'Файл не найден');
      }

      if (storedFile.deletion_pending) {
        return businessError(409, 'FILE_DELETION_PENDING', 'Файл находится в процессе удаления');
      }

      const sectionId =
        typeof body.section_id === 'number' && state.sections.some(
          (section) => section.id === body.section_id && section.launch_id === launchId,
        )
          ? body.section_id
          : null;

      if (body.section_id !== undefined && body.section_id !== null && sectionId === null) {
        return businessError(404, 'SECTION_NOT_FOUND_IN_LAUNCH', 'Раздел не относится к этому запуску');
      }

      const materialId = nextId(state.materials.map((item) => item.id));
      const material = makeMaterial(launchId, materialId, {
        stored_file_id: storedFile.id,
        file: makeStoredFileSummary(
          storedFile.id,
          storedFile.original_filename,
          storedFile.size_bytes,
          storedFile.mime_type,
        ),
        title: String(body.title ?? ''),
        description: typeof body.description === 'string' ? body.description : null,
        section_id: sectionId,
        kind:
          typeof body.kind === 'string'
            ? (body.kind as MaterialResponse['kind'])
            : 'other',
        position: typeof body.position === 'number' ? body.position : 0,
      });

      state.materials.push(material);

      return HttpResponse.json(material, { status: 201 });
    }),
    http.patch(`${API}/materials/:materialId`, async ({ params, request }) => {
      const stopped = await before(request);

      if (stopped) return stopped;

      const materialId = Number(params.materialId);
      const material = state.materials.find((item) => item.id === materialId);

      if (!material) {
        return businessError(404, 'MATERIAL_NOT_FOUND', 'Материал не найден');
      }

      const body = await parseJsonBody(request);

      if (typeof body.title === 'string') material.title = body.title;
      if ('description' in body) {
        material.description = typeof body.description === 'string' ? body.description : null;
      }
      if ('section_id' in body) {
        material.section_id = typeof body.section_id === 'number' ? body.section_id : null;
      }
      if (typeof body.kind === 'string') material.kind = body.kind as MaterialResponse['kind'];
      if (typeof body.position === 'number') material.position = body.position;

      if ('stored_file_id' in body) {
        const storedFileId = typeof body.stored_file_id === 'number' ? body.stored_file_id : 0;
        const storedFile = state.storedFiles.find((file) => file.id === storedFileId);

        if (!storedFile) {
          return businessError(404, 'FILE_NOT_FOUND', 'Файл не найден');
        }

        if (storedFile.deletion_pending) {
          return businessError(409, 'FILE_DELETION_PENDING', 'Файл находится в процессе удаления');
        }

        material.stored_file_id = storedFile.id;
        material.file = makeStoredFileSummary(
          storedFile.id,
          storedFile.original_filename,
          storedFile.size_bytes,
          storedFile.mime_type,
        );
      }

      material.updated_at = nowIso();

      return HttpResponse.json(material);
    }),
    http.delete(`${API}/materials/:materialId`, async ({ params, request }) => {
      const stopped = await before(request);

      if (stopped) return stopped;

      const materialId = Number(params.materialId);
      const material = state.materials.find((item) => item.id === materialId);

      if (!material) {
        return businessError(404, 'MATERIAL_NOT_FOUND', 'Материал не найден');
      }

      state.materials = state.materials.filter((item) => item.id !== materialId);

      for (const note of state.notes) {
        if (note.material_id === materialId) {
          note.material_id = null;
        }
      }

      return HttpResponse.json({ success: true, message: 'Материал удалён' });
    }),
    http.get(`${API}/materials/:materialId/download`, async ({ params, request }) => {
      const stopped = await before(request);

      if (stopped) return stopped;

      const materialId = Number(params.materialId);

      if (!state.materials.some((material) => material.id === materialId)) {
        return businessError(404, 'MATERIAL_NOT_FOUND', 'Материал не найден');
      }

      return HttpResponse.json({ url: downloadUrlFor(materialId), expires_in: 3600 });
    }),
    http.post(`${API}/stored-files`, async ({ request }) => {
      const stopped = await before(request);

      if (stopped) return stopped;

      const upload = await readUpload(request);
      uploads.push(upload);

      if (upload.fieldNames.length !== 1 || upload.fieldNames[0] !== 'file' || upload.files.length !== 1) {
        return validationError(422, [
          { loc: ['body', 'file'], msg: 'Ожидается один файл в поле file', type: 'value_error' },
        ]);
      }

      const file = upload.files[0];

      if (!file) {
        return validationError(422, [
          { loc: ['body', 'file'], msg: 'Файл обязателен', type: 'missing' },
        ]);
      }

      if (file.size > MAX_UPLOAD_BYTES) {
        return businessError(413, 'FILE_TOO_LARGE', 'Файл больше 25 МБ');
      }

      const storedFile = makeStoredFile(nextId(state.storedFiles.map((item) => item.id)), {
        original_filename: file.name,
        mime_type: file.type || 'application/octet-stream',
        size_bytes: file.size,
        uploaded_by_id: teacher.id,
        created_at: nowIso(),
      });

      state.storedFiles.push(storedFile);
      upload.accepted = true;

      return HttpResponse.json(storedFile, { status: 201 });
    }),
    http.get(`${API}/stored-files`, async ({ request }) => {
      const stopped = await before(request);

      if (stopped) return stopped;

      return HttpResponse.json(toStoredFileMap(state.storedFiles));
    }),
    http.get(`${API}/stored-files/:fileId`, async ({ params, request }) => {
      const stopped = await before(request);

      if (stopped) return stopped;

      const file = state.storedFiles.find((item) => item.id === Number(params.fileId));

      return file ? HttpResponse.json(file) : businessError(404, 'FILE_NOT_FOUND', 'Файл не найден');
    }),
    http.delete(`${API}/stored-files/:fileId`, async ({ request }) => {
      const stopped = await before(request);

      if (stopped) return stopped;

      return HttpResponse.json({ success: true, message: 'Файл удалён' });
    }),
    http.post(`${API}/stored-files/:fileId/deletions`, async ({ request }) => {
      const stopped = await before(request);

      if (stopped) return stopped;

      return HttpResponse.json({ success: true, message: 'Файл и материалы удалены' });
    }),
    http.get(`${API}/launches/:launchId/notes`, async ({ params, request }) => {
      const stopped = await before(request);

      if (stopped) return stopped;

      const launchId = Number(params.launchId);

      if (!launchById(launchId)) {
        return businessError(404, 'LAUNCH_NOT_FOUND', 'Запуск не найден');
      }

      return HttpResponse.json(toNoteMap(notesFor(launchId)));
    }),
    http.post(`${API}/launches/:launchId/notes`, async ({ params, request }) => {
      const stopped = await before(request);

      if (stopped) return stopped;

      const launchId = Number(params.launchId);

      if (!launchById(launchId)) {
        return businessError(404, 'LAUNCH_NOT_FOUND', 'Запуск не найден');
      }

      const body = await parseJsonBody(request);
      const note = makeNote(launchId, nextId(state.notes.map((item) => item.id)), {
        title: String(body.title ?? ''),
        content: String(body.content ?? ''),
        problem_or_practice:
          typeof body.problem_or_practice === 'string' ? body.problem_or_practice : null,
        proposed_solution:
          typeof body.proposed_solution === 'string' ? body.proposed_solution : null,
        priority:
          typeof body.priority === 'string' ? (body.priority as NoteResponse['priority']) : 'medium',
        status: typeof body.status === 'string' ? (body.status as NoteResponse['status']) : 'open',
        material_id: typeof body.material_id === 'number' ? body.material_id : null,
        section_id: typeof body.section_id === 'number' ? body.section_id : null,
      });

      state.notes.push(note);

      return HttpResponse.json(note, { status: 201 });
    }),
    http.get(`${API}/notes/:noteId`, async ({ params, request }) => {
      const stopped = await before(request);

      if (stopped) return stopped;

      const note = state.notes.find((item) => item.id === Number(params.noteId));

      return note ? HttpResponse.json(note) : businessError(404, 'NOTE_NOT_FOUND', 'Заметка не найдена');
    }),
    http.patch(`${API}/notes/:noteId`, async ({ params, request }) => {
      const stopped = await before(request);

      if (stopped) return stopped;

      const note = state.notes.find((item) => item.id === Number(params.noteId));

      if (!note) {
        return businessError(404, 'NOTE_NOT_FOUND', 'Заметка не найдена');
      }

      const body = await parseJsonBody(request);

      if (typeof body.title === 'string') note.title = body.title;
      if (typeof body.content === 'string') note.content = body.content;
      if ('problem_or_practice' in body) {
        note.problem_or_practice =
          typeof body.problem_or_practice === 'string' ? body.problem_or_practice : null;
      }
      if ('proposed_solution' in body) {
        note.proposed_solution =
          typeof body.proposed_solution === 'string' ? body.proposed_solution : null;
      }
      if (typeof body.priority === 'string') note.priority = body.priority as NoteResponse['priority'];
      if (typeof body.status === 'string') note.status = body.status as NoteResponse['status'];
      if ('material_id' in body) {
        note.material_id = typeof body.material_id === 'number' ? body.material_id : null;
      }
      if ('section_id' in body) {
        note.section_id = typeof body.section_id === 'number' ? body.section_id : null;
      }

      note.updated_at = nowIso();

      return HttpResponse.json(note);
    }),
    http.delete(`${API}/notes/:noteId`, async ({ params, request }) => {
      const stopped = await before(request);

      if (stopped) return stopped;

      const noteId = Number(params.noteId);

      if (!state.notes.some((item) => item.id === noteId)) {
        return businessError(404, 'NOTE_NOT_FOUND', 'Заметка не найдена');
      }

      state.notes = state.notes.filter((item) => item.id !== noteId);

      return HttpResponse.json({ success: true, message: 'Заметка удалена' });
    }),
    http.get(`${API}/launches/:launchId/reflection`, async ({ params, request }) => {
      const stopped = await before(request);

      if (stopped) return stopped;

      const launchId = Number(params.launchId);

      if (!launchById(launchId)) {
        return businessError(404, 'LAUNCH_NOT_FOUND', 'Запуск не найден');
      }

      return HttpResponse.json(reflectionFor(launchId));
    }),
    http.put(`${API}/launches/:launchId/reflection`, async ({ params, request }) => {
      const stopped = await before(request);

      if (stopped) return stopped;

      const launchId = Number(params.launchId);

      if (!launchById(launchId)) {
        return businessError(404, 'LAUNCH_NOT_FOUND', 'Запуск не найден');
      }

      const body = await parseJsonBody(request);
      const previous = reflectionFor(launchId);
      const reflection: LaunchReflectionResponse = {
        launch_id: launchId,
        what_went_well: typeof body.what_went_well === 'string' ? body.what_went_well : null,
        recurring_problems:
          typeof body.recurring_problems === 'string' ? body.recurring_problems : null,
        materials_to_update:
          typeof body.materials_to_update === 'string' ? body.materials_to_update : null,
        decisions_to_keep:
          typeof body.decisions_to_keep === 'string' ? body.decisions_to_keep : null,
        created_at: previous.created_at ?? nowIso(),
        updated_at: nowIso(),
      };

      state.reflections[launchId] = reflection;

      return HttpResponse.json(reflection);
    }),
    http.get(`${API}/launch-design/template`, async ({ request }) => {
      const stopped = await before(request);

      if (stopped) return stopped;

      return HttpResponse.json({ template_version: 1, description: '', data_schema: {} });
    }),
    http.get(`${API}/launches/:launchId/design`, async ({ params, request }) => {
      const stopped = await before(request);

      if (stopped) return stopped;

      return HttpResponse.json({
        launch_id: Number(params.launchId),
        template_version: 1,
        data: {},
        created_at: null,
        updated_at: null,
      });
    }),
  );

  return controller;
}

// eslint-disable-next-line react-refresh/only-export-components
function LocationProbe() {
  const location = useLocation();

  return <div data-testid="location-probe">{`${location.pathname}${location.search}`}</div>;
}

export function currentLocation(): string {
  return screen.getByTestId('location-probe').textContent ?? '';
}

export function renderContentWorkspace(route: string = materialsRoute) {
  return renderWithProviders(
    <>
      <LocationProbe />
      <AppRoutes />
    </>,
    { route, preloadedState: authenticatedState() },
  );
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Opens the contextual actions menu of a section/material/note/launch row. */
export async function openWorkspaceMenu(
  user: UserEvent,
  subjectTitle: string,
): Promise<HTMLElement> {
  const escaped = escapeRegExp(subjectTitle);
  const namedPattern = new RegExp(
    `(?:меню|действия|действие).*${escaped}|${escaped}.*(?:меню|действия)`,
    'i',
  );

  let trigger = screen.queryAllByRole('button').find((button) => {
    const name = button.getAttribute('aria-label') ?? button.textContent ?? '';

    return namedPattern.test(name);
  });

  if (!trigger) {
    const subject = screen.queryByText(subjectTitle);

    if (subject) {
      let node: HTMLElement | null = subject;

      while (node && node !== document.body && !trigger) {
        const candidates = within(node).queryAllByRole('button');
        trigger = candidates.find((button) => button.getAttribute('aria-haspopup') === 'menu');
        node = node.parentElement;
      }
    }
  }

  if (!trigger) {
    throw new Error(`Не найдена кнопка меню для «${subjectTitle}»`);
  }

  await user.click(trigger);

  return screen.findByRole('menu');
}

/** Navigates through the workspace tabs (route links or tab widgets). */
export async function clickWorkspaceTab(
  user: UserEvent,
  targetPath: string,
  name: RegExp,
): Promise<void> {
  const links = screen.queryAllByRole('link', { name });
  const routeLink = links.find((link) => link.getAttribute('href') === targetPath);

  if (routeLink) {
    await user.click(routeLink);
  } else {
    const tabs = screen.queryAllByRole('tab', { name });

    if (tabs.length > 0) {
      await user.click(tabs[0] as HTMLElement);
    } else if (links.length > 0) {
      await user.click(links[0] as HTMLElement);
    } else {
      throw new Error(`Не найдена вкладка ${String(name)}`);
    }
  }

  await waitFor(() => expect(currentLocation()).toBe(targetPath));
}

/** Finds a control by accessible label from a list of likely label variants. */
export function labelledControl(
  container: HTMLElement,
  patterns: readonly RegExp[],
  role?: 'textbox' | 'combobox' | 'spinbutton',
): HTMLElement {
  for (const pattern of patterns) {
    if (role) {
      const byRole = within(container).queryByRole(role, { name: pattern });

      if (byRole) {
        return byRole as HTMLElement;
      }
    }

    const byLabel = within(container).queryByLabelText(pattern) as HTMLElement | null;

    if (byLabel) {
      return byLabel;
    }
  }

  throw new Error(`Не найдено поле по шаблонам ${patterns.map(String).join(', ')}`);
}
