import { fireEvent, screen, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { expect } from 'vitest';

import { AppRoutes } from '../../routes';
import { paths } from '../../routes/routes';
import { LocationProbe } from './locationProbe';
import type {
  LaunchCopyRequest,
  LaunchResponse,
  MaterialResponse,
  ModuleResponse,
  StoredFileResponse,
  UserResponse,
} from '../../redux/api';
import { renderWithProviders } from '../renderWithProviders';
import { server } from '../server';

/**
 * Copy wizard fixtures (screens 07/08).
 *
 * One stateful MSW server models the documented copy sequence: source read,
 * fresh launch list, single copy POST, destination material reads and the
 * cleanup deletes. Requests are recorded so tests can assert that only the
 * contract's operations are issued, how often, and in which order.
 */
export const API = 'http://127.0.0.1:8000';

export const MODULE_ID = 1;
export const SOURCE_LAUNCH_ID = 10;
export const COPY_LAUNCH_ID = 21;

/** Title typed into step 07 in the default flow; also the expected toast label. */
export const DRAFT_TITLE = 'Копия Запуска 10';

export const fieldsRoute = paths.copyFields(MODULE_ID, SOURCE_LAUNCH_ID);
export const materialsRoute = paths.copyMaterials(MODULE_ID, SOURCE_LAUNCH_ID);

export const teacher: UserResponse = { id: 7, username: 'e2e-teacher', email: 'teacher@example.test' };
export const otherTeacher: UserResponse = { id: 8, username: 'other-teacher', email: 'other@example.test' };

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

export function makeStoredFileSummary(
  id: number,
  overrides: Partial<MaterialResponse['file']> = {},
): MaterialResponse['file'] {
  return {
    id,
    original_filename: `file-${id}.pdf`,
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
  const storedFileId = overrides.stored_file_id ?? materialId + 4000;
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

export function makeStoredFile(id: number, overrides: Partial<StoredFileResponse> = {}): StoredFileResponse {
  return {
    id,
    original_filename: `file-${id}.pdf`,
    mime_type: 'application/pdf',
    size_bytes: 1024,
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

export function toLaunchMap(launches: readonly LaunchResponse[]) {
  return Object.fromEntries(launches.map((launch) => [String(launch.id), launch]));
}

export function toMaterialMap(materials: readonly MaterialResponse[]) {
  return Object.fromEntries(materials.map((material) => [String(material.id), material]));
}

export function toModuleMap(modules: readonly ModuleResponse[]) {
  return Object.fromEntries(modules.map((module) => [String(module.id), module]));
}

export function toStoredFileMap(files: readonly StoredFileResponse[]) {
  return Object.fromEntries(files.map((file) => [String(file.id), file]));
}

export const fixtureModule = makeModule(MODULE_ID, { title: 'UX/UI', description: 'Проектирование интерфейсов' });

export const fixtureSourceLaunch = makeLaunch(MODULE_ID, SOURCE_LAUNCH_ID, {
  title: 'Запуск 10',
  semester: 'spring-2026',
  year: 2026,
});

export const fixtureSiblingLaunch = makeLaunch(MODULE_ID, 9, { title: 'Запуск 9' });

/**
 * Source materials in deliberately unordered input order. `position` then `id`
 * must decide the row order: 1002, 1001, 1003, 1004. Only the `feedback` row
 * (1004) is unselectable; 1002 has no stored-file metadata so it keeps the plain
 * title label.
 */
export const fixtureSourceMaterials: readonly MaterialResponse[] = [
  makeMaterial(SOURCE_LAUNCH_ID, 1004, {
    title: 'Обратная связь',
    kind: 'feedback',
    position: 3,
    stored_file_id: 5004,
    file: makeStoredFileSummary(5004, { original_filename: 'otzyv.pdf' }),
  }),
  makeMaterial(SOURCE_LAUNCH_ID, 1001, {
    title: 'Программа',
    kind: 'plan',
    position: 1,
    stored_file_id: 5001,
    file: makeStoredFileSummary(5001, { original_filename: 'programma.pdf' }),
  }),
  makeMaterial(SOURCE_LAUNCH_ID, 1003, {
    title: 'Задание',
    kind: 'assignment',
    position: 2,
    stored_file_id: 5003,
    file: makeStoredFileSummary(5003, { original_filename: 'zadanie.pdf' }),
  }),
  makeMaterial(SOURCE_LAUNCH_ID, 1002, {
    title: 'Презентация',
    kind: 'presentation',
    position: 0,
    stored_file_id: 5002,
    file: makeStoredFileSummary(5002, { original_filename: 'prezentaciya.pdf' }),
  }),
];

export const fixtureStoredFiles: readonly StoredFileResponse[] = [
  makeStoredFile(5001, { original_filename: 'programma.pdf', usage_count: 1 }),
  makeStoredFile(5002, { original_filename: 'prezentaciya.pdf', usage_count: 1 }),
  makeStoredFile(5003, { original_filename: 'zadanie.pdf', usage_count: 1 }),
  makeStoredFile(5004, { original_filename: 'otzyv.pdf', usage_count: 1 }),
];

/**
 * Destination rows the server creates for the selected source ids. The copy
 * request selects the subset; rows keep the exact source file summary and
 * provenance, and feedback is never copied.
 */
export function copiedMaterials(
  source: readonly MaterialResponse[] = fixtureSourceMaterials,
  destinationLaunchId: number = COPY_LAUNCH_ID,
  selectedIds?: readonly number[],
): MaterialResponse[] {
  const selected = selectedIds === undefined ? null : new Set(selectedIds);

  return source
    .filter(
      (material) =>
        material.kind !== 'feedback' && (selected === null || selected.has(material.id)),
    )
    .map((material) =>
      makeMaterial(destinationLaunchId, material.id + 1100, {
        title: `Копия: ${material.title}`,
        kind: material.kind,
        position: material.position,
        stored_file_id: material.stored_file_id,
        file: material.file,
        copied_from_material_id: material.id,
      }),
    );
}

/** Options for injecting server semantics into the stateful copy mock. */
export interface CopyFailure {
  status: number;
  code: string;
  message: string;
  field?: string | null;
  context?: Record<string, unknown> | null;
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
        .map((entry) => JSON.parse(entry.body) as Record<string, unknown>);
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

export interface CopyWizardState {
  /** Account the API answers with; tests switch it to model a real account change. */
  me: UserResponse;
  modules: ModuleResponse[];
  launches: LaunchResponse[];
  sourceLaunchId: number;
  copyLaunchId: number;
  sourceMaterials: MaterialResponse[];
  destinationMaterials: MaterialResponse[];
  storedFiles: StoredFileResponse[];
  created: boolean;
  createdLaunch: LaunchResponse;
  copyRequests: LaunchCopyRequest[];
}

export interface CopyWizardController {
  state: CopyWizardState;
  log: RequestLog;
  copyPosts(): number;
  destinationReads(): number;
  materialDeletes(): number[];
  fileDeletes(): number[];
}

export interface CopyWizardOptions {
  me?: UserResponse;
  modules?: readonly ModuleResponse[];
  launches?: readonly LaunchResponse[];
  sourceLaunchId?: number;
  copyLaunchId?: number;
  sourceMaterials?: readonly MaterialResponse[];
  /** Explicit readback rows used by tests modelling corrupted destination data. */
  destinationMaterials?: readonly MaterialResponse[];
  storedFiles?: readonly StoredFileResponse[];
  /** Ordered definite server rejections before the mock accepts a copy. */
  copyFailures?: readonly CopyFailure[];
  /** Awaited after the request is recorded and before the mock answers. */
  beforeCopyResponse?: (body: LaunchCopyRequest) => Promise<void>;
}

function launchById(state: CopyWizardState, launchId: number): LaunchResponse | undefined {
  return [...state.launches, state.createdLaunch].find((launch) => launch.id === launchId);
}

/** Registers the copy-wizard HTTP surface; later `server.use` overrides win. */
export function serveCopyWizard(options: CopyWizardOptions = {}): CopyWizardController {
  const log = createRequestLog();
  const sourceLaunchId = options.sourceLaunchId ?? SOURCE_LAUNCH_ID;
  const copyLaunchId = options.copyLaunchId ?? COPY_LAUNCH_ID;
  const sourceMaterials = options.sourceMaterials ?? fixtureSourceMaterials;
  const launches = options.launches ?? [fixtureSourceLaunch, fixtureSiblingLaunch];
  const destinationOverride = options.destinationMaterials;
  let copyRequestsSeen = 0;

  const state: CopyWizardState = {
    me: options.me ?? teacher,
    modules: [...(options.modules ?? [fixtureModule])],
    launches: [...launches],
    sourceLaunchId,
    copyLaunchId,
    sourceMaterials: [...sourceMaterials],
    destinationMaterials: [...(destinationOverride ?? [])],
    storedFiles: [...(options.storedFiles ?? fixtureStoredFiles)],
    created: false,
    createdLaunch: makeLaunch(MODULE_ID, copyLaunchId, {
      title: DRAFT_TITLE,
      copied_from_launch_id: sourceLaunchId,
      semester: 'spring-2026',
      year: 2026,
    }),
    copyRequests: [],
  };

  server.use(
    http.get(`${API}/auth/me`, async ({ request }) => {
      await log.record(request);

      return HttpResponse.json(state.me);
    }),
    http.get(`${API}/modules`, async ({ request }) => {
      await log.record(request);

      return HttpResponse.json(toModuleMap(state.modules));
    }),
    http.get(`${API}/modules/:moduleId`, async ({ params, request }) => {
      await log.record(request);
      const module = state.modules.find((candidate) => candidate.id === Number(params.moduleId));

      return module
        ? HttpResponse.json(module)
        : businessError(404, 'MODULE_NOT_FOUND', 'Модуль не найден');
    }),
    http.get(`${API}/modules/:moduleId/launches`, async ({ params, request }) => {
      await log.record(request);
      const moduleId = Number(params.moduleId);

      if (!state.modules.some((candidate) => candidate.id === moduleId)) {
        return businessError(404, 'MODULE_NOT_FOUND', 'Модуль не найден');
      }

      const launchesInModule = state.launches.filter((launch) => launch.module_id === moduleId);
      // One row per launch id: a row the attempt created must not duplicate a
      // look-alike that already existed before the attempt.
      const visible = state.created
        ? [
            ...launchesInModule.filter((launch) => launch.id !== state.createdLaunch.id),
            { ...state.createdLaunch, module_id: moduleId },
          ]
        : launchesInModule;

      return HttpResponse.json(toLaunchMap(visible));
    }),
    http.get(`${API}/launches/:launchId`, async ({ params, request }) => {
      await log.record(request);
      const launch = launchById(state, Number(params.launchId));

      return launch ? HttpResponse.json(launch) : businessError(404, 'LAUNCH_NOT_FOUND', 'Запуск не найден');
    }),
    http.get(`${API}/launches/:launchId/materials`, async ({ params, request }) => {
      await log.record(request);
      const launchId = Number(params.launchId);

      if (launchId === state.sourceLaunchId) {
        return HttpResponse.json(toMaterialMap(state.sourceMaterials));
      }

      if (launchId === state.copyLaunchId) {
        return HttpResponse.json(toMaterialMap(state.destinationMaterials));
      }

      return HttpResponse.json({});
    }),
    http.get(`${API}/launches/:launchId/notes`, async ({ request }) => {
      await log.record(request);

      return HttpResponse.json({});
    }),
    http.get(`${API}/launches/:launchId/sections`, async ({ request }) => {
      await log.record(request);

      return HttpResponse.json({});
    }),
    http.get(`${API}/launches/:launchId/design`, async ({ params, request }) => {
      await log.record(request);

      return HttpResponse.json({
        launch_id: Number(params.launchId),
        template_version: 1,
        data: {},
        created_at: null,
        updated_at: null,
      });
    }),
    http.get(`${API}/launches/:launchId/reflection`, async ({ params, request }) => {
      await log.record(request);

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
    http.post(`${API}/launches/:launchId/copy`, async ({ params, request }) => {
      await log.record(request);

      if (Number(params.launchId) !== state.sourceLaunchId) {
        return businessError(404, 'LAUNCH_NOT_FOUND', 'Запуск не найден');
      }

      const body = JSON.parse(await request.clone().text()) as LaunchCopyRequest;
      const source = launchById(state, state.sourceLaunchId);

      state.copyRequests.push(body);
      copyRequestsSeen += 1;

      const failure = options.copyFailures?.[copyRequestsSeen - 1];

      if (failure) {
        return businessError(failure.status, failure.code, failure.message, {
          field: failure.field ?? null,
          context: failure.context ?? null,
        });
      }

      if (options.beforeCopyResponse) {
        await options.beforeCopyResponse(body);
      }

      let selected: MaterialResponse[];

      if (body.material_ids === undefined) {
        selected = state.sourceMaterials.filter((material) => material.kind !== 'feedback');
      } else {
        selected = [];

        for (const materialId of body.material_ids) {
          const material = state.sourceMaterials.find((candidate) => candidate.id === materialId);

          if (!material) {
            return businessError(404, 'MATERIAL_NOT_FOUND_IN_LAUNCH', 'Материал не найден в исходном запуске');
          }

          if (material.kind === 'feedback') {
            return businessError(400, 'MATERIAL_NOT_COPYABLE', 'Материал обратной связи нельзя копировать');
          }

          selected.push(material);
        }
      }

      const createdMaterials = copiedMaterials([...state.sourceMaterials], copyLaunchId, selected.map((material) => material.id));

      if (destinationOverride === undefined) {
        state.destinationMaterials = createdMaterials;
      }

      state.created = true;
      state.createdLaunch = {
        ...state.createdLaunch,
        module_id: source?.module_id ?? MODULE_ID,
        title: typeof body.title === 'string' ? body.title : state.createdLaunch.title,
        description: typeof body.description === 'string' ? body.description : state.createdLaunch.description,
        semester: typeof body.semester === 'string' ? body.semester : state.createdLaunch.semester,
        year: typeof body.year === 'number' ? body.year : state.createdLaunch.year,
        status:
          body.status === 'active' || body.status === 'completed' || body.status === 'draft'
            ? body.status
            : state.createdLaunch.status,
        starts_on: body.starts_on ?? null,
        ends_on: body.ends_on ?? null,
        participant_count: body.participant_count ?? null,
        changes_summary: body.changes_summary ?? null,
        changes_reason: body.changes_reason ?? null,
      };

      return HttpResponse.json(state.createdLaunch, { status: 201 });
    }),
  );

  // Negative monitors: copy is server-selected and read-only after creation.
  // Any accidental cleanup/enrichment request is recorded (and fails visibly).
  server.use(
    http.get(`${API}/stored-files`, async ({ request }) => {
      await log.record(request);

      return HttpResponse.json({ detail: 'stored-file reads are not part of copy' }, { status: 503 });
    }),
    http.delete(`${API}/materials/:materialId`, async ({ request }) => {
      await log.record(request);

      return HttpResponse.json({ detail: 'copy must not delete materials' }, { status: 500 });
    }),
    http.delete(`${API}/stored-files/:fileId`, async ({ request }) => {
      await log.record(request);

      return HttpResponse.json({ detail: 'copy must not delete stored files' }, { status: 500 });
    }),
    http.delete(`${API}/modules/:moduleId`, async ({ request }) => {
      await log.record(request);

      return HttpResponse.json({ detail: 'copy must not delete modules' }, { status: 500 });
    }),
    http.delete(`${API}/launches/:launchId`, async ({ request }) => {
      await log.record(request);

      return HttpResponse.json({ detail: 'copy must not delete launches' }, { status: 500 });
    }),
    http.post(`${API}/materials/:materialId/copy`, async ({ request }) => {
      await log.record(request);

      return HttpResponse.json({ detail: 'copy must not create per-material copies' }, { status: 500 });
    }),
    http.post(`${API}/materials`, async ({ request }) => {
      await log.record(request);

      return HttpResponse.json({ detail: 'copy must not create materials directly' }, { status: 500 });
    }),
    http.patch(`${API}/materials/:materialId`, async ({ request }) => {
      await log.record(request);

      return HttpResponse.json({ detail: 'copy must not patch materials' }, { status: 500 });
    }),
  );

  return {
    state,
    log,
    copyPosts: () => log.count('POST', `/launches/${state.sourceLaunchId}/copy`),
    destinationReads: () => log.count('GET', `/launches/${state.copyLaunchId}/materials`),
    materialDeletes: () => log.paths('DELETE').filter((path) => path.startsWith('/materials/')).map(idFromPath),
    fileDeletes: () => log.paths('DELETE').filter((path) => path.startsWith('/stored-files/')).map(idFromPath),
  };
}

function idFromPath(path: string): number {
  return Number(path.split('/').pop());
}

/** Sorted numeric material_ids from a captured copy body; [] when absent/invalid. */
export function sortedMaterialIds(body: Record<string, unknown>): number[] {
  const ids = body.material_ids;

  return Array.isArray(ids)
    ? ids.filter((id): id is number => typeof id === 'number').sort((left, right) => left - right)
    : [];
}

/** Every non-read request except the one selected server copy POST. */
export function nonCopyMutations(controller: CopyWizardController): string[] {
  return controller.log.requests
    .filter(
      (entry) =>
        entry.method !== 'GET' &&
        !(entry.method === 'POST' && /^\/launches\/\d+\/copy$/.test(entry.path)),
    )
    .map((entry) => `${entry.method} ${entry.path}`);
}

/**
 * Creation time for a launch the current attempt produced: strictly after the
 * attempt started, so it can be evaluated as a post-dispatch candidate.
 */
export function attemptCreationTimestamp(): string {
  return new Date(Date.now() + 1000).toISOString();
}

/**
 * Seeds a look-alike launch that already existed before the attempt.
 * Preflight rows are inconclusive evidence: they may never be adopted, confirmed
 * or pruned, so this helper refuses to run once the copy POST is dispatched.
 */
export function addPreexistingLaunch(
  controller: CopyWizardController,
  launchId: number,
  overrides: Partial<LaunchResponse> = {},
): LaunchResponse {
  if (controller.copyPosts() > 0) {
    throw new Error('pre-existing launches must be seeded before the copy POST is dispatched');
  }

  const launch = makeLaunch(controller.state.modules[0]?.id ?? MODULE_ID, launchId, {
    title: DRAFT_TITLE,
    copied_from_launch_id: controller.state.sourceLaunchId,
    ...overrides,
  });

  controller.state.launches.push(launch);

  return launch;
}

/**
 * Adds the launch the attempt actually created. Only valid once the copy POST has
 * been dispatched, which keeps the row out of the preflight launch list; the
 * timestamp is tied to that attempt start.
 */
export function addCreatedCandidate(
  controller: CopyWizardController,
  launchId: number,
  overrides: Partial<LaunchResponse> = {},
): LaunchResponse {
  if (controller.copyPosts() === 0) {
    throw new Error('created candidates may only appear after the copy POST is dispatched');
  }

  const createdAt = attemptCreationTimestamp();
  const launch = makeLaunch(controller.state.modules[0]?.id ?? MODULE_ID, launchId, {
    title: DRAFT_TITLE,
    copied_from_launch_id: controller.state.sourceLaunchId,
    created_at: createdAt,
    updated_at: createdAt,
    ...overrides,
  });

  controller.state.launches.push(launch);

  return launch;
}

/** Renders the real route tree under a per-test store and memory router. */
export function renderCopy(route: string, controller: CopyWizardController, user: UserResponse = teacher) {
  controller.state.me = user;

  return renderWithProviders(
    <>
      <LocationProbe />
      <AppRoutes />
    </>,
    { route, preloadedState: authenticatedState(user) },
  );
}

export const TITLE_LABEL = 'Название запуска';
export const SEMESTER_LABEL = 'Семестр';
export const YEAR_LABEL = 'Год';
export const STARTS_LABEL = 'Дата начала';
export const ENDS_LABEL = 'Дата окончания';
export const SOURCE_LABEL = 'Источник копирования';

export function field(label: string): HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement {
  return screen.getByLabelText(label) as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
}

export function fieldValue(label: string): string {
  return field(label).value;
}

export type Season = 'spring' | 'autumn';

export const SEASON_LABELS: Record<Season, string> = {
  spring: 'Весна',
  autumn: 'Осень',
};

export interface SeasonChoice {
  /** Canonical value submitted to the API. */
  value: string;
  season: Season;
  year: string;
  label: string;
}

/** Default independent season + year pair used when a test only needs a valid draft. */
export function seasonChoice(preferredYear: number = 2026, season: Season = 'spring'): SeasonChoice {
  return {
    value: `${season}-${String(preferredYear)}`,
    season,
    year: String(preferredYear),
    label: `${String(preferredYear)} ${SEASON_LABELS[season]}`,
  };
}

/** Chooses the independent year and season controls through the rendered UI. */
export async function selectSeasonChoice(user: UserEvent, choice: SeasonChoice): Promise<void> {
  await user.selectOptions(field(SEMESTER_LABEL), choice.season);
  await user.clear(field(YEAR_LABEL));
  await user.type(field(YEAR_LABEL), choice.year);
}

export interface DraftFieldInput {
  title?: string;
  semester?: string;
  season?: Season;
  year?: string;
  startsOn?: string;
  endsOn?: string;
}

/** Date and numeric controls are set directly; typing into them is unreliable in jsdom. */
export function setFieldValue(label: string, value: string): void {
  fireEvent.change(field(label), { target: { value } });
}

export interface FilledDraft {
  semester: string;
  year: string;
}

/** Fills step 07 through the user-facing controls only and reports the draft values. */
export async function fillCopyFields(user: UserEvent, values: DraftFieldInput = {}): Promise<FilledDraft> {
  const fallback = seasonChoice();
  let season: Season = values.season ?? fallback.season;
  let year = values.year ?? fallback.year;

  if (values.semester) {
    const match = /^(spring|autumn)-(\d{4})$/.exec(values.semester);

    if (match) {
      season = match[1] as Season;
      year = match[2] ?? year;
    }
  }

  await user.type(field(TITLE_LABEL), values.title ?? DRAFT_TITLE);
  await user.selectOptions(field(SEMESTER_LABEL), season);
  await user.clear(field(YEAR_LABEL));
  await user.type(field(YEAR_LABEL), year);

  if (values.startsOn) {
    setFieldValue(STARTS_LABEL, values.startsOn);
  }

  if (values.endsOn) {
    setFieldValue(ENDS_LABEL, values.endsOn);
  }

  return {
    semester: `${fieldValue(SEMESTER_LABEL)}-${fieldValue(YEAR_LABEL)}`,
    year: fieldValue(YEAR_LABEL),
  };
}

/** Advances from step 07 to step 08 through the wizard's own submit button. */
export async function goToMaterialsStep(
  user: UserEvent,
  values: DraftFieldInput = {},
): Promise<FilledDraft> {
  await screen.findByRole('heading', { level: 1, name: 'Скопировать запуск' });
  const draft = await fillCopyFields(user, values);
  await user.click(screen.getByRole('button', { name: 'Создать копию' }));
  await screen.findByRole('heading', { name: 'Перенос материалов' });

  return draft;
}

export function submitButton(): HTMLElement {
  return screen.getByRole('button', { name: 'Создать копию' });
}

export function materialRow(materialId: number): HTMLElement {
  return screen.getByTestId(`copy-material-${materialId}`);
}

export function materialCheckbox(materialId: number): HTMLInputElement {
  return within(materialRow(materialId)).getByRole('checkbox') as HTMLInputElement;
}

export function materialRows(): HTMLElement[] {
  return screen.queryAllByTestId(/^copy-material-/);
}

export function selectionCount(): HTMLElement {
  return screen.getByText(/^Выбрано \d+ из \d+$/);
}

export function recoveryRegion(): HTMLElement {
  return screen.getByTestId('copy-recovery');
}

export async function findRecoveryRegion(): Promise<HTMLElement> {
  return screen.findByTestId('copy-recovery');
}

export function expectNoCopySuccess(): void {
  expect(screen.queryByText(/успешно создан/i)).toBeNull();
}

export function expectCopySuccess(title: string = DRAFT_TITLE): void {
  expect(screen.getByText(new RegExp(`«${title}» успешно создан`))).toBeInTheDocument();
}

/** Waits for the steady recovery state before asserting that nothing else happened. */
export async function settleInRecovery(): Promise<HTMLElement> {
  const region = await findRecoveryRegion();

  return region;
}

export function recoveryButtons(): HTMLElement[] {
  return within(recoveryRegion()).getAllByRole('button');
}

export function recoveryButton(name: RegExp): HTMLElement {
  return within(recoveryRegion()).getByRole('button', { name });
}

/** "Проверить снова" forces a fresh module launch list read, never a new POST. */
export async function checkAgain(user: UserEvent): Promise<void> {
  await user.click(recoveryButton(/Проверить снова/i));
}

export function sourceMaterialsOnlyFeedback(): MaterialResponse[] {
  return fixtureSourceMaterials.filter((material) => material.kind === 'feedback');
}

