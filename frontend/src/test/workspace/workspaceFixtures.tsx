import { screen, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { useLocation } from 'react-router-dom';

import type {
  LaunchDesignData,
  LaunchDesignResponse,
  LaunchDesignTemplateResponse,
  LaunchMap,
  LaunchReflectionResponse,
  LaunchResponse,
  LaunchUpdateRequest,
  MaterialMap,
  MaterialResponse,
  ModuleMap,
  ModuleResponse,
  NoteMap,
  NoteResponse,
  SectionMap,
  SectionResponse,
  StoredFileMap,
  StoredFileResponse,
  UserResponse,
} from '../../redux/api';
import { AppRoutes } from '../../routes';
import { paths } from '../../routes/routes';
import { renderWithProviders } from '../renderWithProviders';
import { server } from '../server';

/** Base URL the Vitest config feeds `VITE_API_URL`. */
export const API = 'http://127.0.0.1:8000';

/** Authenticated workspace owner, module A, launch L and a foreign module/launch. */
export const MODULE_ID = 41;
export const LAUNCH_ID = 101;
export const SOURCE_LAUNCH_ID = 100;
export const CREATED_LAUNCH_ID = 130;
export const OTHER_MODULE_ID = 42;
export const FOREIGN_LAUNCH_ID = 202;
export const MISSING_ID = 9999;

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

export interface StoredFileSummaryLike {
  id: number;
  original_filename: string;
  mime_type: string;
  size_bytes: number;
}

export function makeStoredFileSummary(
  id: number,
  overrides: Partial<StoredFileSummaryLike> = {},
): StoredFileSummaryLike {
  return {
    id,
    original_filename: `material-${id}.pdf`,
    mime_type: 'application/pdf',
    size_bytes: 4096,
    ...overrides,
  };
}

export function makeStoredFile(id: number, overrides: Partial<StoredFileResponse> = {}): StoredFileResponse {
  return {
    id,
    original_filename: `material-${id}.pdf`,
    mime_type: 'application/pdf',
    size_bytes: 4096,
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

  return {
    id: materialId,
    launch_id: launchId,
    section_id: null,
    stored_file_id: storedFileId,
    file: makeStoredFileSummary(storedFileId),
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

export function makeDesignDocument(
  overrides: {
    passport?: LaunchDesignData['passport'];
    educational_concept?: LaunchDesignData['educational_concept'];
    project?: LaunchDesignData['project'];
  } = {},
): LaunchDesignData {
  return {
    passport: {
      category: 'Дополнительное образование',
      module_type: 'project',
      annotation: 'Аннотация запуска',
      target_audience: 'Студенты 2 курса',
      duration_weeks: 8,
      duration_academic_hours: 64,
      delivery_format: 'offline',
      language: 'Русский',
      planned_capacity: 24,
      ...overrides.passport,
    },
    educational_concept: {
      relevance: 'Актуальность темы',
      goal: 'Сформировать практический навык',
      learning_outcomes: ['Первый результат обучения', 'Второй результат обучения'],
      prerequisites: 'Базовые знания',
      success_criteria: 'Защита проекта',
      ...overrides.educational_concept,
    },
    project: {
      task: 'Разработать прототип',
      context: 'Учебный контекст',
      partner: 'ООО Ромашка',
      expected_output: 'Работающий прототип',
      work_format: 'mixed',
      stages: [
        { position: 0, student_activity: 'Исследование', intermediate_result: 'Аналитическая записка' },
        { position: 1, student_activity: 'Прототипирование', intermediate_result: 'Демонстрация' },
      ],
      ...overrides.project,
    },
  };
}

export function makeDesignResponse(
  launchId: number,
  data: LaunchDesignData = makeDesignDocument(),
  overrides: Partial<LaunchDesignResponse> = {},
): LaunchDesignResponse {
  return {
    launch_id: launchId,
    template_version: 1,
    data,
    created_at: '2026-01-02T00:00:00Z',
    updated_at: '2026-01-02T00:00:00Z',
    ...overrides,
  };
}

export const fixtureDesignTemplate: LaunchDesignTemplateResponse = {
  template_version: 1,
  description: 'Форма запуска версии 1',
  data_schema: { type: 'object', properties: {} },
};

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

export function toModuleMap(modules: readonly ModuleResponse[]): ModuleMap {
  return Object.fromEntries(modules.map((module) => [String(module.id), module]));
}

export function toLaunchMap(launches: readonly LaunchResponse[]): LaunchMap {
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

export function toStoredFileMap(files: readonly StoredFileResponse[]): StoredFileMap {
  return Object.fromEntries(files.map((file) => [String(file.id), file]));
}

export const fixtureModule = makeModule(MODULE_ID, {
  title: 'UX/UI: продуктовая практика',
  description: 'Проектирование и исследование интерфейсов',
});

export const otherModule = makeModule(OTHER_MODULE_ID, {
  title: 'Аналитика данных',
  description: 'Другой модуль того же преподавателя',
});

export const fixtureSourceLaunch = makeLaunch(MODULE_ID, SOURCE_LAUNCH_ID, {
  title: 'Запуск 100 — исходный',
  status: 'completed',
  year: 2025,
  semester: 'autumn-2025',
  starts_on: '2025-09-01',
  ends_on: '2025-12-20',
  participant_count: 12,
});

export const fixtureLaunch = makeLaunch(MODULE_ID, LAUNCH_ID, {
  title: 'Запуск 101 — Цифровой сервис',
  description: 'Основной запуск рабочей области',
  year: 2026,
  semester: 'spring-2026',
  status: 'active',
  copied_from_launch_id: SOURCE_LAUNCH_ID,
  starts_on: '2026-02-10',
  ends_on: '2026-05-20',
  participant_count: 3,
  changes_summary: 'Добавили проектную работу',
  changes_reason: 'Изменили программу',
});

export const foreignLaunch = makeLaunch(OTHER_MODULE_ID, FOREIGN_LAUNCH_ID, {
  title: 'Чужой запуск 202',
  status: 'draft',
});

export const fixtureModules: readonly ModuleResponse[] = [fixtureModule, otherModule];
export const fixtureLaunches: readonly LaunchResponse[] = [
  fixtureSourceLaunch,
  fixtureLaunch,
  foreignLaunch,
];

export const fixtureSections: readonly SectionResponse[] = [
  makeSection(LAUNCH_ID, 501, { title: 'Вводный блок', position: 0 }),
];

export const fixtureStoredFiles: readonly StoredFileResponse[] = [
  makeStoredFile(6101, {
    original_filename: 'programma.pdf',
    usage_count: 1,
  }),
  makeStoredFile(6102, {
    original_filename: 'zadanie.pdf',
    usage_count: 1,
  }),
];

export const fixtureMaterials: readonly MaterialResponse[] = [
  makeMaterial(LAUNCH_ID, 1001, {
    section_id: 501,
    stored_file_id: 6101,
    file: makeStoredFileSummary(6101, { original_filename: 'programma.pdf' }),
    title: 'Программа запуска',
    kind: 'plan',
    position: 0,
  }),
  makeMaterial(LAUNCH_ID, 1002, {
    stored_file_id: 6102,
    file: makeStoredFileSummary(6102, { original_filename: 'zadanie.pdf' }),
    title: 'Практическое задание',
    kind: 'assignment',
    position: 1,
  }),
];

export const fixtureNotes: readonly NoteResponse[] = [
  makeNote(LAUNCH_ID, 2001, {
    title: 'Наблюдение за первой неделей',
    section_id: 501,
    material_id: 1001,
    priority: 'high',
    status: 'in_progress',
  }),
  makeNote(LAUNCH_ID, 2002, {
    title: 'Идея для следующего запуска',
  }),
];

export interface RecordedRequest {
  method: string;
  path: string;
  body: string;
}

export interface RequestLog {
  requests: RecordedRequest[];
  count(method: string, path: string): number;
  paths(method: string): string[];
  bodies(method: string, path: string): Record<string, unknown>[];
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
    bodies(method, path) {
      return requests
        .filter((entry) => entry.method === method && entry.path === path)
        .map((entry) => {
          if (entry.body === '') {
            return {};
          }

          try {
            return JSON.parse(entry.body) as Record<string, unknown>;
          } catch {
            return {};
          }
        });
    },
    async record(request) {
      const entry = {
        method: request.method,
        path: new URL(request.url).pathname,
        body: await request.text(),
      };

      requests.push(entry);

      return entry;
    },
  };
}

export function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });

  return { promise, resolve, reject };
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

async function readJson(request: Request): Promise<Record<string, unknown>> {
  const text = await request.text();

  if (!text) {
    return {};
  }

  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    return {};
  }
}

function notFound(code: string, message: string) {
  return businessError(404, code, message);
}

export interface WorkspaceOptions {
  modules?: readonly ModuleResponse[];
  launches?: readonly LaunchResponse[];
  sections?: Record<number, readonly SectionResponse[]>;
  materials?: Record<number, readonly MaterialResponse[]>;
  notes?: Record<number, readonly NoteResponse[]>;
  storedFiles?: readonly StoredFileResponse[];
  design?: Record<number, LaunchDesignResponse>;
  reflection?: Record<number, LaunchReflectionResponse>;
  template?: LaunchDesignTemplateResponse;
  nextLaunchId?: number;
}

export interface WorkspaceController {
  log: RequestLog;
  launchPosts: Record<string, unknown>[];
  launchPatches: Array<{ launchId: number; body: Record<string, unknown> }>;
  designPuts: Array<{ launchId: number; body: Record<string, unknown> }>;
  reflectionPuts: Array<{ launchId: number; body: Record<string, unknown> }>;
  launches(): LaunchResponse[];
  launch(launchId: number): LaunchResponse | undefined;
  removeLaunch(launchId: number): void;
  design(launchId: number): LaunchDesignResponse | undefined;
  materials(launchId: number): MaterialResponse[];
  notes(launchId: number): NoteResponse[];
  sections(launchId: number): SectionResponse[];
}

/**
 * Default v3 workspace server: module/launch reads, launch card mutations,
 * design/reflection reads and writes, section/material/note maps and stored files.
 * Each route is registered separately so tests can override one endpoint with
 * `server.use` and assert the exact request that crossed the boundary.
 */
export function serveWorkspace(options: WorkspaceOptions = {}): WorkspaceController {
  const log = createRequestLog();
  const modules = [...(options.modules ?? fixtureModules)];
  const launchList = [...(options.launches ?? fixtureLaunches)];
  const sectionsByLaunch = new Map<number, SectionResponse[]>(
    Object.entries(options.sections ?? { [LAUNCH_ID]: [...fixtureSections] }).map(([key, value]) => [
      Number(key),
      [...value],
    ]),
  );
  const materialsByLaunch = new Map<number, MaterialResponse[]>(
    Object.entries(options.materials ?? { [LAUNCH_ID]: [...fixtureMaterials] }).map(([key, value]) => [
      Number(key),
      [...value],
    ]),
  );
  const notesByLaunch = new Map<number, NoteResponse[]>(
    Object.entries(options.notes ?? { [LAUNCH_ID]: [...fixtureNotes] }).map(([key, value]) => [
      Number(key),
      [...value],
    ]),
  );
  const storedFileList = [...(options.storedFiles ?? fixtureStoredFiles)];
  const designByLaunch = new Map<number, LaunchDesignResponse>(
    Object.entries(options.design ?? { [LAUNCH_ID]: makeDesignResponse(LAUNCH_ID) }).map(([key, value]) => [
      Number(key),
      value,
    ]),
  );
  const reflectionByLaunch = new Map<number, LaunchReflectionResponse>(
    Object.entries(options.reflection ?? { [LAUNCH_ID]: makeReflection(LAUNCH_ID) }).map(([key, value]) => [
      Number(key),
      value,
    ]),
  );
  const template = options.template ?? fixtureDesignTemplate;
  const launchPosts: Record<string, unknown>[] = [];
  const launchPatches: Array<{ launchId: number; body: Record<string, unknown> }> = [];
  const designPuts: Array<{ launchId: number; body: Record<string, unknown> }> = [];
  const reflectionPuts: Array<{ launchId: number; body: Record<string, unknown> }> = [];
  let nextLaunchId = options.nextLaunchId ?? CREATED_LAUNCH_ID;
  let nextSectionId = Math.max(0, ...[...sectionsByLaunch.values()].flat().map((section) => section.id)) + 1;
  let nextMaterialId = Math.max(0, ...[...materialsByLaunch.values()].flat().map((material) => material.id)) + 1;
  let nextNoteId = Math.max(0, ...[...notesByLaunch.values()].flat().map((note) => note.id)) + 1;

  function sectionsFor(launchId: number): SectionResponse[] {
    const existing = sectionsByLaunch.get(launchId);

    if (existing) {
      return existing;
    }

    const created: SectionResponse[] = [];
    sectionsByLaunch.set(launchId, created);

    return created;
  }

  function materialsFor(launchId: number): MaterialResponse[] {
    const existing = materialsByLaunch.get(launchId);

    if (existing) {
      return existing;
    }

    const created: MaterialResponse[] = [];
    materialsByLaunch.set(launchId, created);

    return created;
  }

  function notesFor(launchId: number): NoteResponse[] {
    const existing = notesByLaunch.get(launchId);

    if (existing) {
      return existing;
    }

    const created: NoteResponse[] = [];
    notesByLaunch.set(launchId, created);

    return created;
  }

  const controller: WorkspaceController = {
    log,
    launchPosts,
    launchPatches,
    designPuts,
    reflectionPuts,
    launches: () => launchList.map((launch) => ({ ...launch })),
    launch: (launchId) => launchList.find((launch) => launch.id === launchId),
    removeLaunch(launchId) {
      const index = launchList.findIndex((launch) => launch.id === launchId);

      if (index !== -1) {
        launchList.splice(index, 1);
        sectionsByLaunch.delete(launchId);
        materialsByLaunch.delete(launchId);
        notesByLaunch.delete(launchId);
        designByLaunch.delete(launchId);
        reflectionByLaunch.delete(launchId);
      }
    },
    design: (launchId) => designByLaunch.get(launchId),
    materials: (launchId) => materialsFor(launchId),
    notes: (launchId) => notesFor(launchId),
    sections: (launchId) => sectionsFor(launchId),
  };

  server.use(
    http.get(`${API}/modules`, async ({ request }) => {
      await log.record(request.clone());

      return HttpResponse.json(toModuleMap(modules));
    }),
    http.get(`${API}/modules/:moduleId`, async ({ params, request }) => {
      await log.record(request.clone());
      const module = modules.find((candidate) => candidate.id === Number(params.moduleId));

      return module ? HttpResponse.json(module) : notFound('MODULE_NOT_FOUND', 'Модуль не найден');
    }),
    http.get(`${API}/modules/:moduleId/launches`, async ({ params, request }) => {
      await log.record(request.clone());

      return HttpResponse.json(
        toLaunchMap(launchList.filter((launch) => launch.module_id === Number(params.moduleId))),
      );
    }),
    http.post(`${API}/modules/:moduleId/launches`, async ({ params, request }) => {
      await log.record(request.clone());
      const body = await readJson(request);
      launchPosts.push(body);
      const moduleId = Number(params.moduleId);

      if (!modules.some((module) => module.id === moduleId)) {
        return notFound('MODULE_NOT_FOUND', 'Модуль не найден');
      }

      const created = makeLaunch(moduleId, nextLaunchId, {
        title: typeof body.title === 'string' ? body.title : '',
        description: typeof body.description === 'string' ? body.description : '',
        year: typeof body.year === 'number' ? body.year : Number(body.year),
        semester: typeof body.semester === 'string' ? body.semester : '',
        status:
          body.status === 'active' || body.status === 'completed' || body.status === 'draft'
            ? body.status
            : 'draft',
        starts_on: typeof body.starts_on === 'string' ? body.starts_on : null,
        ends_on: typeof body.ends_on === 'string' ? body.ends_on : null,
        participant_count: typeof body.participant_count === 'number' ? body.participant_count : null,
        changes_summary: typeof body.changes_summary === 'string' ? body.changes_summary : null,
        changes_reason: typeof body.changes_reason === 'string' ? body.changes_reason : null,
      });

      nextLaunchId += 1;
      launchList.push(created);

      return HttpResponse.json(created, { status: 201 });
    }),
    http.get(`${API}/launches/:launchId`, async ({ params, request }) => {
      await log.record(request.clone());
      const launch = launchList.find((candidate) => candidate.id === Number(params.launchId));

      return launch ? HttpResponse.json(launch) : notFound('LAUNCH_NOT_FOUND', 'Запуск не найден');
    }),
    http.patch(`${API}/launches/:launchId`, async ({ params, request }) => {
      await log.record(request.clone());
      const launchId = Number(params.launchId);
      const body = await readJson(request);
      const index = launchList.findIndex((candidate) => candidate.id === launchId);

      launchPatches.push({ launchId, body });

      if (index === -1) {
        return notFound('LAUNCH_NOT_FOUND', 'Запуск не найден');
      }

      const current = launchList[index] as LaunchResponse;
      const updated: LaunchResponse = {
        ...current,
        ...(body as Partial<LaunchUpdateRequest>),
        id: current.id,
        module_id: current.module_id,
        created_at: current.created_at,
        updated_at: '2026-01-03T00:00:00Z',
      };

      launchList[index] = updated;

      return HttpResponse.json(updated);
    }),
    http.delete(`${API}/launches/:launchId`, async ({ params, request }) => {
      await log.record(request.clone());
      const launchId = Number(params.launchId);
      const index = launchList.findIndex((candidate) => candidate.id === launchId);

      if (index === -1) {
        return notFound('LAUNCH_NOT_FOUND', 'Запуск не найден');
      }

      controller.removeLaunch(launchId);

      return HttpResponse.json({ success: true, message: 'Запуск удалён' });
    }),
    http.get(`${API}/launch-design/template`, async ({ request }) => {
      await log.record(request.clone());

      return HttpResponse.json(template);
    }),
    http.get(`${API}/launches/:launchId/design`, async ({ params, request }) => {
      await log.record(request.clone());
      const launchId = Number(params.launchId);
      const launch = launchList.find((candidate) => candidate.id === launchId);

      if (!launch) {
        return notFound('LAUNCH_NOT_FOUND', 'Запуск не найден');
      }

      const existing = designByLaunch.get(launchId);
      const response =
        existing ??
        ({
          launch_id: launchId,
          template_version: 1,
          data: {},
          created_at: null,
          updated_at: null,
        } satisfies LaunchDesignResponse);

      return HttpResponse.json(response);
    }),
    http.put(`${API}/launches/:launchId/design`, async ({ params, request }) => {
      await log.record(request.clone());
      const launchId = Number(params.launchId);
      const body = await readJson(request);
      const launch = launchList.find((candidate) => candidate.id === launchId);

      designPuts.push({ launchId, body });

      if (!launch) {
        return notFound('LAUNCH_NOT_FOUND', 'Запуск не найден');
      }

      const previous = designByLaunch.get(launchId);
      const response = makeDesignResponse(
        launchId,
        (body.data as LaunchDesignData | undefined) ?? {},
        {
          template_version: 1,
          created_at: previous?.created_at ?? '2026-01-02T00:00:00Z',
          updated_at: '2026-01-04T00:00:00Z',
        },
      );

      designByLaunch.set(launchId, response);

      return HttpResponse.json(response);
    }),
    http.get(`${API}/launches/:launchId/reflection`, async ({ params, request }) => {
      await log.record(request.clone());
      const launchId = Number(params.launchId);
      const launch = launchList.find((candidate) => candidate.id === launchId);

      if (!launch) {
        return notFound('LAUNCH_NOT_FOUND', 'Запуск не найден');
      }

      return HttpResponse.json(reflectionByLaunch.get(launchId) ?? makeReflection(launchId));
    }),
    http.put(`${API}/launches/:launchId/reflection`, async ({ params, request }) => {
      await log.record(request.clone());
      const launchId = Number(params.launchId);
      const body = await readJson(request);
      const launch = launchList.find((candidate) => candidate.id === launchId);

      reflectionPuts.push({ launchId, body });

      if (!launch) {
        return notFound('LAUNCH_NOT_FOUND', 'Запуск не найден');
      }

      const previous = reflectionByLaunch.get(launchId);
      const response = makeReflection(launchId, {
        what_went_well: typeof body.what_went_well === 'string' ? body.what_went_well : null,
        recurring_problems: typeof body.recurring_problems === 'string' ? body.recurring_problems : null,
        materials_to_update: typeof body.materials_to_update === 'string' ? body.materials_to_update : null,
        decisions_to_keep: typeof body.decisions_to_keep === 'string' ? body.decisions_to_keep : null,
        created_at: previous?.created_at ?? '2026-01-02T00:00:00Z',
        updated_at: '2026-01-04T00:00:00Z',
      });

      reflectionByLaunch.set(launchId, response);

      return HttpResponse.json(response);
    }),
    http.get(`${API}/launches/:launchId/sections`, async ({ params, request }) => {
      await log.record(request.clone());
      const launchId = Number(params.launchId);

      return HttpResponse.json(toSectionMap(sectionsFor(launchId)));
    }),
    http.post(`${API}/launches/:launchId/sections`, async ({ params, request }) => {
      await log.record(request.clone());
      const launchId = Number(params.launchId);
      const body = await readJson(request);
      const launch = launchList.find((candidate) => candidate.id === launchId);

      if (!launch) {
        return notFound('LAUNCH_NOT_FOUND', 'Запуск не найден');
      }

      const created = makeSection(launchId, nextSectionId, {
        title: typeof body.title === 'string' ? body.title : '',
        description: typeof body.description === 'string' ? body.description : null,
        position: typeof body.position === 'number' ? body.position : 0,
      });

      nextSectionId += 1;
      sectionsFor(launchId).push(created);

      return HttpResponse.json(created, { status: 201 });
    }),
    http.patch(`${API}/sections/:sectionId`, async ({ params, request }) => {
      await log.record(request.clone());
      const sectionId = Number(params.sectionId);
      const body = await readJson(request);

      for (const [launchId, sections] of sectionsByLaunch.entries()) {
        const index = sections.findIndex((section) => section.id === sectionId);

        if (index !== -1) {
          const current = sections[index] as SectionResponse;
          const updated = { ...current, ...body, id: current.id, launch_id: current.launch_id } as SectionResponse;
          sections[index] = updated;

          return HttpResponse.json({ ...updated, launch_id: launchId });
        }
      }

      return notFound('SECTION_NOT_FOUND', 'Раздел не найден');
    }),
    http.delete(`${API}/sections/:sectionId`, async ({ params, request }) => {
      await log.record(request.clone());
      const sectionId = Number(params.sectionId);

      for (const [launchId, sections] of sectionsByLaunch.entries()) {
        const index = sections.findIndex((section) => section.id === sectionId);

        if (index !== -1) {
          sections.splice(index, 1);
          const materials = materialsFor(launchId).filter((material) => material.section_id !== sectionId);
          materialsByLaunch.set(launchId, materials);
          const notes = notesFor(launchId).map((note) =>
            note.section_id === sectionId ? { ...note, section_id: null, material_id: null } : note,
          );
          notesByLaunch.set(launchId, notes);

          return HttpResponse.json({ success: true, message: 'Раздел удалён' });
        }
      }

      return notFound('SECTION_NOT_FOUND', 'Раздел не найден');
    }),
    http.get(`${API}/launches/:launchId/materials`, async ({ params, request }) => {
      await log.record(request.clone());

      return HttpResponse.json(toMaterialMap(materialsFor(Number(params.launchId))));
    }),
    http.post(`${API}/launches/:launchId/materials`, async ({ params, request }) => {
      await log.record(request.clone());
      const launchId = Number(params.launchId);
      const body = await readJson(request);
      const launch = launchList.find((candidate) => candidate.id === launchId);

      if (!launch) {
        return notFound('LAUNCH_NOT_FOUND', 'Запуск не найден');
      }

      const storedFileId = Number(body.stored_file_id);
      const storedFile = storedFileList.find((file) => file.id === storedFileId);
      const created = makeMaterial(launchId, nextMaterialId, {
        stored_file_id: storedFileId,
        file: makeStoredFileSummary(storedFileId, {
          original_filename: storedFile?.original_filename ?? `material-${storedFileId}.pdf`,
          mime_type: storedFile?.mime_type ?? 'application/pdf',
          size_bytes: storedFile?.size_bytes ?? 4096,
        }),
        title: typeof body.title === 'string' ? body.title : '',
        description: typeof body.description === 'string' ? body.description : null,
        section_id: typeof body.section_id === 'number' ? body.section_id : null,
        kind:
          body.kind === 'plan' ||
          body.kind === 'presentation' ||
          body.kind === 'assignment' ||
          body.kind === 'reading' ||
          body.kind === 'feedback' ||
          body.kind === 'other'
            ? body.kind
            : 'other',
        position: typeof body.position === 'number' ? body.position : 0,
      });

      nextMaterialId += 1;
      materialsFor(launchId).push(created);

      return HttpResponse.json(created, { status: 201 });
    }),
    http.patch(`${API}/materials/:materialId`, async ({ params, request }) => {
      await log.record(request.clone());
      const materialId = Number(params.materialId);
      const body = await readJson(request);

      for (const materials of materialsByLaunch.values()) {
        const index = materials.findIndex((material) => material.id === materialId);

        if (index !== -1) {
          const current = materials[index] as MaterialResponse;
          const storedFileId =
            typeof body.stored_file_id === 'number' ? body.stored_file_id : current.stored_file_id;
          const storedFile = storedFileList.find((file) => file.id === storedFileId);
          const updated: MaterialResponse = {
            ...current,
            ...body,
            id: current.id,
            launch_id: current.launch_id,
            stored_file_id: storedFileId,
            file:
              storedFileId === current.stored_file_id
                ? current.file
                : makeStoredFileSummary(storedFileId, {
                    original_filename: storedFile?.original_filename ?? `material-${storedFileId}.pdf`,
                    mime_type: storedFile?.mime_type ?? 'application/pdf',
                    size_bytes: storedFile?.size_bytes ?? 4096,
                  }),
            updated_at: '2026-01-04T00:00:00Z',
          } as MaterialResponse;

          materials[index] = updated;

          return HttpResponse.json(updated);
        }
      }

      return notFound('MATERIAL_NOT_FOUND', 'Материал не найден');
    }),
    http.delete(`${API}/materials/:materialId`, async ({ params, request }) => {
      await log.record(request.clone());
      const materialId = Number(params.materialId);

      for (const [launchId, materials] of materialsByLaunch.entries()) {
        const index = materials.findIndex((material) => material.id === materialId);

        if (index !== -1) {
          materials.splice(index, 1);
          const notes = notesFor(launchId).map((note) =>
            note.material_id === materialId ? { ...note, material_id: null } : note,
          );
          notesByLaunch.set(launchId, notes);

          return HttpResponse.json({ success: true, message: 'Материал удалён' });
        }
      }

      return notFound('MATERIAL_NOT_FOUND', 'Материал не найден');
    }),
    http.get(`${API}/launches/:launchId/notes`, async ({ params, request }) => {
      await log.record(request.clone());

      return HttpResponse.json(toNoteMap(notesFor(Number(params.launchId))));
    }),
    http.post(`${API}/launches/:launchId/notes`, async ({ params, request }) => {
      await log.record(request.clone());
      const launchId = Number(params.launchId);
      const body = await readJson(request);
      const launch = launchList.find((candidate) => candidate.id === launchId);

      if (!launch) {
        return notFound('LAUNCH_NOT_FOUND', 'Запуск не найден');
      }

      const created = makeNote(launchId, nextNoteId, {
        title: typeof body.title === 'string' ? body.title : '',
        content: typeof body.content === 'string' ? body.content : '',
        material_id: typeof body.material_id === 'number' ? body.material_id : null,
        section_id: typeof body.section_id === 'number' ? body.section_id : null,
        problem_or_practice: typeof body.problem_or_practice === 'string' ? body.problem_or_practice : null,
        proposed_solution: typeof body.proposed_solution === 'string' ? body.proposed_solution : null,
        priority:
          body.priority === 'low' || body.priority === 'high' || body.priority === 'medium'
            ? body.priority
            : 'medium',
        status:
          body.status === 'open' || body.status === 'in_progress' || body.status === 'done'
            ? body.status
            : 'open',
      });

      nextNoteId += 1;
      notesFor(launchId).push(created);

      return HttpResponse.json(created, { status: 201 });
    }),
    http.patch(`${API}/notes/:noteId`, async ({ params, request }) => {
      await log.record(request.clone());
      const noteId = Number(params.noteId);
      const body = await readJson(request);

      for (const notes of notesByLaunch.values()) {
        const index = notes.findIndex((note) => note.id === noteId);

        if (index !== -1) {
          const current = notes[index] as NoteResponse;
          const updated = { ...current, ...body, id: current.id, launch_id: current.launch_id } as NoteResponse;
          notes[index] = updated;

          return HttpResponse.json(updated);
        }
      }

      return notFound('NOTE_NOT_FOUND', 'Заметка не найдена');
    }),
    http.delete(`${API}/notes/:noteId`, async ({ params, request }) => {
      await log.record(request.clone());
      const noteId = Number(params.noteId);

      for (const notes of notesByLaunch.values()) {
        const index = notes.findIndex((note) => note.id === noteId);

        if (index !== -1) {
          notes.splice(index, 1);

          return HttpResponse.json({ success: true, message: 'Заметка удалена' });
        }
      }

      return notFound('NOTE_NOT_FOUND', 'Заметка не найдена');
    }),
    http.get(`${API}/launches/:launchId/previous-context`, async ({ params, request }) => {
      await log.record(request.clone());
      const launchId = Number(params.launchId);
      const launch = launchList.find((candidate) => candidate.id === launchId);

      if (!launch) {
        return notFound('LAUNCH_NOT_FOUND', 'Запуск не найден');
      }

      return HttpResponse.json({
        source_launch: launch,
        design: designByLaunch.get(launchId) ?? null,
        notes: toNoteMap(notesFor(launchId)),
        reflection: reflectionByLaunch.get(launchId) ?? null,
      });
    }),
    http.get(`${API}/stored-files`, async ({ request }) => {
      await log.record(request.clone());

      return HttpResponse.json(toStoredFileMap(storedFileList));
    }),
    http.get(`${API}/materials/:materialId/download`, async ({ params, request }) => {
      await log.record(request.clone());

      return HttpResponse.json({
        url: `http://downloads.test.invalid/materials/${String(params.materialId)}`,
        expires_in: 3600,
      });
    }),
  );

  return controller;
}

function WorkspaceLocationProbe() {
  const location = useLocation();

  return (
    <output data-testid="location-probe" hidden>
      {location.pathname}
      {location.search}
    </output>
  );
}

/** Mounts the real route tree and store for a signed-in workspace request. */
export function renderWorkspace(route: string) {
  return renderWithProviders(
    <>
      <WorkspaceLocationProbe />
      <AppRoutes />
    </>,
    { route, preloadedState: authenticatedState() },
  );
}

export function currentLocation(): string {
  return screen.getByTestId('location-probe').textContent ?? '';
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

export function overviewRoute(
  moduleId: number | string = MODULE_ID,
  launchId: number | string = LAUNCH_ID,
): string {
  return paths.launchOverview(moduleId, launchId);
}

export function createRoute(moduleId: number | string = MODULE_ID): string {
  return paths.launchCreate(moduleId);
}

export function editRoute(
  moduleId: number | string = MODULE_ID,
  launchId: number | string = LAUNCH_ID,
): string {
  return paths.launchEdit(moduleId, launchId);
}

export function formRoute(
  moduleId: number | string = MODULE_ID,
  launchId: number | string = LAUNCH_ID,
): string {
  return paths.launchForm(moduleId, launchId);
}

export function materialsRoute(
  moduleId: number | string = MODULE_ID,
  launchId: number | string = LAUNCH_ID,
): string {
  return paths.launchMaterials(moduleId, launchId);
}

export function notesRoute(
  moduleId: number | string = MODULE_ID,
  launchId: number | string = LAUNCH_ID,
): string {
  return paths.launchNotes(moduleId, launchId);
}

export function reflectionRoute(
  moduleId: number | string = MODULE_ID,
  launchId: number | string = LAUNCH_ID,
): string {
  return paths.launchReflection(moduleId, launchId);
}

/** Click a workspace tab implemented either as a route link or as a real tab widget. */
export async function clickTab(user: UserEvent, name: string | RegExp): Promise<HTMLElement> {
  const tab = screen.queryByRole('tab', { name }) ?? (await screen.findByRole('link', { name }));

  await user.click(tab);

  return tab;
}

export function workspaceNavigation(): HTMLElement {
  return (
    screen.queryByRole('navigation', { name: /Разделы запуска|Навигация запуска/ }) ??
    screen.getByRole('navigation', { name: 'Основная навигация' })
  );
}

/** Open the per-launch menu and return the menu element. */
export async function openLaunchMenu(user: UserEvent, launchId: number): Promise<HTMLElement> {
  await user.click(await screen.findByTestId(`launch-actions-${launchId}`));

  return screen.findByRole('menu');
}

export function launchActionsFrom(container: HTMLElement): HTMLElement {
  return within(container).getByRole('button', { name: /Меню/ });
}
