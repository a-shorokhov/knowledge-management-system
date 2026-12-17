import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { expectTypeOf } from 'vitest';

import {
  type AskResponse,
  type ErrorDetail,
  type GenerateAiRetrospectiveApiArg,
  type LaunchCopyRequest,
  type LaunchDesignResponse,
  type LaunchMap,
  type LaunchReflectionResponse,
  type LaunchResponse,
  type LaunchUpdateRequest,
  type MaterialCreateRequest,
  type MaterialResponse,
  type MaterialUpdateRequest,
  type ModuleMap,
  type ModuleResponse,
  type NoteCreateRequest,
  type NoteResponse,
  type NoteUpdateRequest,
  type PreviousLaunchContextResponse,
  type RetrospectiveGenerateRequest,
  type StoredFileDeletionRequest,
  type StoredFileReference,
  type StoredFileReferenceList,
  type StoredFileResponse,
  type StoredFileSummary,
} from '../../redux/api';
import * as generatedApi from '../../redux/api/kmsApi.generated';
import { kmsApi } from '../../redux/api/kmsApi.generated';
import { createAppStore } from '../../redux/store';
import { server } from '../server';

const API = 'http://127.0.0.1:8000';

const launch: LaunchResponse = {
  id: 3,
  module_id: 1,
  title: 'Запуск 3',
  description: '',
  year: 2026,
  semester: 'spring-2026',
  status: 'active',
  copied_from_launch_id: null,
  starts_on: null,
  ends_on: '2026-05-31',
  participant_count: null,
  changes_summary: null,
  changes_reason: null,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-02T00:00:00Z',
};

/**
 * Generated-type fixtures for the contract corners the codegen must not lose:
 * required-but-nullable response values, optional PATCH keys (omitted vs null),
 * ID-keyed maps and representative `oneOf`/nullable components.
 */
describe('required nullable response fields', () => {
  it('keeps nullable LaunchResponse values present, never omitted', () => {
    expect(launch).toHaveProperty('starts_on', null);
    expect(launch).toHaveProperty('ends_on', '2026-05-31');
    expect(launch).toHaveProperty('participant_count', null);
    expect(launch).toHaveProperty('changes_summary', null);
    expect(launch).toHaveProperty('changes_reason', null);
    expect(launch).toHaveProperty('copied_from_launch_id', null);

    expectTypeOf<LaunchResponse['starts_on']>().toEqualTypeOf<string | null>();
    expectTypeOf<LaunchResponse['participant_count']>().toEqualTypeOf<number | null>();
    expectTypeOf<LaunchResponse['changes_summary']>().toEqualTypeOf<string | null>();
    expectTypeOf<LaunchResponse['copied_from_launch_id']>().toEqualTypeOf<number | null>();
  });

  it('rejects a response that omits a required nullable field', () => {
    const withoutStartsOn = {
      id: 3,
      module_id: 1,
      title: 'Запуск 3',
      description: '',
      year: 2026,
      semester: 'spring-2026',
      status: 'active' as const,
      copied_from_launch_id: null,
      ends_on: null,
      participant_count: null,
      changes_summary: null,
      changes_reason: null,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-02T00:00:00Z',
    };

    // @ts-expect-error: starts_on is a required nullable response field, omission is invalid.
    const response: LaunchResponse = withoutStartsOn;

    expect(response).toBeDefined();
  });
});

describe('optional PATCH keys', () => {
  it('accepts an empty patch, an explicit null and a cleared description', () => {
    const unchanged: LaunchUpdateRequest = {};
    const cleared: LaunchUpdateRequest = {
      starts_on: null,
      ends_on: null,
      participant_count: null,
      changes_summary: null,
      changes_reason: null,
    };
    const descriptionCleared: LaunchUpdateRequest = { description: '' };

    expect(unchanged).toEqual({});
    expect(Object.keys(cleared)).toHaveLength(5);
    expect(descriptionCleared).toEqual({ description: '' });

    expectTypeOf<LaunchUpdateRequest['starts_on']>().toEqualTypeOf<string | null | undefined>();
    expectTypeOf<LaunchUpdateRequest['description']>().toEqualTypeOf<string | undefined>();
    expectTypeOf<LaunchUpdateRequest['status']>().toEqualTypeOf<
      'draft' | 'active' | 'completed' | undefined
    >();
  });

  it('rejects a null for a non-nullable PATCH key', () => {
    // @ts-expect-error: title cannot be null; clearing is only possible for nullable keys.
    const invalidPatch: LaunchUpdateRequest = { title: null };

    expect(invalidPatch).toBeDefined();
  });
});

describe('ID-keyed maps', () => {
  it('types maps by string ID and never as arrays', () => {
    expectTypeOf<ModuleMap>().toEqualTypeOf<{ [key: string]: ModuleResponse }>();
    expectTypeOf<LaunchMap>().toEqualTypeOf<{ [key: string]: LaunchResponse }>();
    expectTypeOf<ModuleMap>().not.toEqualTypeOf<LaunchMap>();
  });

  it('returns map keys exactly as the server serialised them', async () => {
    server.use(
      http.get(`${API}/modules/1/launches`, () =>
        HttpResponse.json({
          '10': { ...launch, id: 10 },
          '2': { ...launch, id: 2 },
        }),
      ),
    );

    const store = createAppStore();
    const launches = await store
      .dispatch(kmsApi.endpoints.listLaunches.initiate({ moduleId: 1 }))
      .unwrap();

    expect(Array.isArray(launches)).toBe(false);
    expect(Object.keys(launches).sort()).toEqual(['10', '2']);
    expect(launches['10']?.id).toBe(10);
    expect(launches['2']?.id).toBe(2);
  });
});

describe('representative oneOf and nullable components', () => {
  it('types the required nullable previous-context members as null unions', () => {
    expectTypeOf<PreviousLaunchContextResponse['source_launch']>().toEqualTypeOf<
      LaunchResponse | null
    >();
    expectTypeOf<PreviousLaunchContextResponse['design']>().toEqualTypeOf<
      LaunchDesignResponse | null
    >();
    expectTypeOf<PreviousLaunchContextResponse['reflection']>().toEqualTypeOf<
      LaunchReflectionResponse | null
    >();

    const emptyContext: PreviousLaunchContextResponse = {
      source_launch: null,
      design: null,
      notes: {},
      reflection: null,
    };

    expect(emptyContext.source_launch).toBeNull();
    expect(emptyContext.design).toBeNull();
    expect(emptyContext.notes).toEqual({});
    expect(emptyContext.reflection).toBeNull();

    const withoutReflection = { source_launch: null, design: null, notes: {} };

    // @ts-expect-error: reflection is required and nullable, so omission is not accepted.
    const context: PreviousLaunchContextResponse = withoutReflection;

    expect(Object.keys(context)).not.toContain('reflection');
  });

  it('keeps the optional retrospective body representable as an explicit null', () => {
    const withoutComparison: GenerateAiRetrospectiveApiArg = { launchId: 3, body: {} };
    const clearedComparison: GenerateAiRetrospectiveApiArg = {
      launchId: 3,
      body: { compared_to_launch_id: null },
    };
    const noBody: GenerateAiRetrospectiveApiArg = { launchId: 3, body: null };

    expect(withoutComparison.body).toEqual({});
    expect(clearedComparison.body).toEqual({ compared_to_launch_id: null });
    expect(noBody.body).toBeNull();

    expectTypeOf<RetrospectiveGenerateRequest['compared_to_launch_id']>().toEqualTypeOf<
      number | null | undefined
    >();
    expectTypeOf<GenerateAiRetrospectiveApiArg['body']>().toEqualTypeOf<
      RetrospectiveGenerateRequest | null
    >();
  });

  it('keeps the AI status union and required error fields', () => {
    expectTypeOf<AskResponse['status']>().toEqualTypeOf<'ok' | 'no_sources'>();
    expectTypeOf<ErrorDetail['ErrorField']>().toEqualTypeOf<string | null>();

    const detail: ErrorDetail = {
      ErrorCode: 'FILE_IN_USE',
      ErrorMessage: 'Файл используется другой записью',
      ErrorField: null,
      ErrorContext: { file_id: 42 },
    };
    const context: { [key: string]: unknown } = detail.ErrorContext ?? {};

    expect(context['file_id']).toBe(42);

    // @ts-expect-error: all four business-error fields are always present on the wire.
    const missingField: ErrorDetail = { ErrorCode: 'X', ErrorMessage: 'Y', ErrorContext: null };

    expect(missingField).toBeDefined();
  });

  it('passes a null previous launch through the transport unchanged', async () => {
    server.use(
      http.get(`${API}/launches/3/previous-context`, () =>
        HttpResponse.json({
          source_launch: null,
          design: {
            launch_id: 3,
            template_version: 1,
            data: { passport: { category: 'project' } },
            created_at: null,
            updated_at: null,
          },
          notes: {},
          reflection: null,
        }),
      ),
    );

    const store = createAppStore();
    const context = await store
      .dispatch(kmsApi.endpoints.getPreviousContext.initiate({ launchId: 3 }))
      .unwrap();

    expect(context.source_launch).toBeNull();
    expect(context.reflection).toBeNull();
    expect(context.notes).toEqual({});
    expect(context.design?.template_version).toBe(1);
    expect(context.design?.created_at).toBeNull();
  });
});

describe('v3 material and stored-file response contracts', () => {
  const summary: StoredFileSummary = {
    id: 42,
    original_filename: 'plan.pdf',
    mime_type: 'application/pdf',
    size_bytes: 2048,
  };
  const material: MaterialResponse = {
    id: 5,
    launch_id: 3,
    section_id: null,
    stored_file_id: 42,
    file: summary,
    title: 'План',
    description: null,
    kind: 'plan',
    position: 0,
    copied_from_material_id: null,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-02T00:00:00Z',
  };
  const storedFile: StoredFileResponse = {
    id: 42,
    original_filename: 'plan.pdf',
    mime_type: 'application/pdf',
    size_bytes: 2048,
    usage_count: 2,
    uploaded_by_id: 7,
    deletion_pending: false,
    indexing_status: 'pending',
    indexing_error_code: null,
    indexed_at: null,
    created_at: '2026-01-01T00:00:00Z',
  };

  it('keeps nested file summaries and required usage_count response fields', () => {
    expect(material.file).toEqual(summary);
    expect(storedFile.usage_count).toBe(2);
    expectTypeOf<MaterialResponse['file']>().toEqualTypeOf<StoredFileSummary>();
    expectTypeOf<StoredFileResponse['usage_count']>().toEqualTypeOf<number>();
    expectTypeOf<StoredFileSummary['original_filename']>().toEqualTypeOf<string>();

    const materialWithoutFile: Omit<MaterialResponse, 'file'> = {
      id: 5,
      launch_id: 3,
      section_id: null,
      stored_file_id: 42,
      title: 'План',
      description: null,
      kind: 'plan',
      position: 0,
      copied_from_material_id: null,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-02T00:00:00Z',
    };
    // @ts-expect-error: `file` is required on every MaterialResponse.
    const materialMissingFile: MaterialResponse = materialWithoutFile;
    const storedFileWithoutUsage: Omit<StoredFileResponse, 'usage_count'> = {
      id: 42,
      original_filename: 'plan.pdf',
      mime_type: 'application/pdf',
      size_bytes: 2048,
      uploaded_by_id: 7,
      deletion_pending: false,
      indexing_status: 'pending',
      indexing_error_code: null,
      indexed_at: null,
      created_at: '2026-01-01T00:00:00Z',
    };
    // @ts-expect-error: `usage_count` is required on every StoredFileResponse.
    const storedFileMissingUsage: StoredFileResponse = storedFileWithoutUsage;

    expect(materialMissingFile).toBeDefined();
    expect(storedFileMissingUsage).toBeDefined();
  });
});

describe('v3 JSON material create and PATCH contracts', () => {
  it('requires stored_file_id on create and allows omission but not null on PATCH', () => {
    const minimalCreate: MaterialCreateRequest = { stored_file_id: 42, title: 'План' };
    const fullCreate: MaterialCreateRequest = {
      stored_file_id: 42,
      title: 'План',
      description: null,
      section_id: null,
      kind: 'plan',
      position: 1,
    };
    const metadataPatch: MaterialUpdateRequest = { title: 'Новое название' };
    const filePatch: MaterialUpdateRequest = { stored_file_id: 43, kind: 'reading' };
    const clearPatch: MaterialUpdateRequest = { description: null, section_id: null };

    // @ts-expect-error: stored_file_id is required when creating a material.
    const createMissingFileId: MaterialCreateRequest = { title: 'План' };
    // @ts-expect-error: JSON creation references an existing stored file, not a multipart upload.
    const createWithFileField: MaterialCreateRequest = { stored_file_id: 42, title: 'План', file: new Blob(['x']) };
    // @ts-expect-error: stored_file_id cannot be null; omission leaves the material file unchanged.
    const patchNullFileId: MaterialUpdateRequest = { stored_file_id: null };
    // @ts-expect-error: stored_file_id cannot be null even with another field present.
    const patchNullFileIdWithTitle: MaterialUpdateRequest = { title: 'Новое', stored_file_id: null };

    expect(minimalCreate.stored_file_id).toBe(42);
    expect(fullCreate).toMatchObject({ section_id: null, kind: 'plan', position: 1 });
    expect(metadataPatch).not.toHaveProperty('stored_file_id');
    expect(filePatch).toEqual({ stored_file_id: 43, kind: 'reading' });
    expect(clearPatch).toEqual({ description: null, section_id: null });
    expect(createMissingFileId).toBeDefined();
    expect(createWithFileField).toBeDefined();
    expect(patchNullFileId).toBeDefined();
    expect(patchNullFileIdWithTitle).toBeDefined();

    expectTypeOf<MaterialCreateRequest['stored_file_id']>().toEqualTypeOf<number>();
    expectTypeOf<MaterialUpdateRequest['stored_file_id']>().toEqualTypeOf<number | undefined>();
    type MaterialCreateHasFileField = 'file' extends keyof MaterialCreateRequest ? true : false;
    expectTypeOf<MaterialCreateHasFileField>().toEqualTypeOf<false>();
  });
});

describe('v3 launch copy selection contract', () => {
  const copyCard = { title: 'Копия', year: 2026, semester: 'autumn-2026' };

  it('types material_ids as an optional array including empty and never explicit null', () => {
    const omitted: LaunchCopyRequest = { ...copyCard };
    const subset: LaunchCopyRequest = { ...copyCard, material_ids: [1001, 1002] };
    const empty: LaunchCopyRequest = { ...copyCard, material_ids: [] };
    // @ts-expect-error: material_ids is optional, not nullable; omission copies all eligible materials.
    const nullSelection: LaunchCopyRequest = { ...copyCard, material_ids: null };

    expect(omitted).not.toHaveProperty('material_ids');
    expect(subset.material_ids).toEqual([1001, 1002]);
    expect(empty.material_ids).toEqual([]);
    expect(Array.isArray(empty.material_ids)).toBe(true);
    expect(nullSelection.material_ids).toBeNull();
    expectTypeOf<LaunchCopyRequest['material_ids']>().toEqualTypeOf<number[] | undefined>();
    expectTypeOf<LaunchCopyRequest['material_ids']>().not.toEqualTypeOf<
      number[] | null | undefined
    >();
    expectTypeOf<LaunchCopyRequest['year']>().toEqualTypeOf<number>();
    expectTypeOf<LaunchCopyRequest['semester']>().toEqualTypeOf<string>();
  });
});

describe('v3 stored-file references array contract', () => {
  const reference: StoredFileReference = {
    module_id: 1,
    module_title: 'Модуль 1',
    launch_id: 3,
    launch_title: 'Запуск 3',
    material_id: 10,
    material_title: 'План',
  };
  const references: StoredFileReferenceList = [reference];

  it('types references as an ordered array instead of an ID-keyed map', () => {
    // @ts-expect-error: references are returned as an array, not an ID-keyed map.
    const mapReferences: StoredFileReferenceList = { '5': reference };

    expect(Array.isArray(references)).toBe(true);
    expect(references).toEqual([reference]);
    expect(mapReferences).toEqual({ '5': reference });
    expectTypeOf<StoredFileReferenceList>().toEqualTypeOf<StoredFileReference[]>();
    expectTypeOf<StoredFileReferenceList>().not.toEqualTypeOf<{
      [key: string]: StoredFileReference;
    }>();
    expectTypeOf<StoredFileReference['module_id']>().toEqualTypeOf<number>();
    expectTypeOf<StoredFileReference['launch_title']>().toEqualTypeOf<string>();
    expectTypeOf<StoredFileReference['material_title']>().toEqualTypeOf<string>();
  });
});

describe('v3 cascade deletion confirmation contract', () => {
  it('requires the literal true and rejects false, missing and string confirmations', () => {
    const confirmation: StoredFileDeletionRequest = { include_referencing_materials: true };
    // @ts-expect-error: false does not confirm cascade deletion.
    const falseConfirmation: StoredFileDeletionRequest = { include_referencing_materials: false };
    // @ts-expect-error: the confirmation key is required.
    const missingConfirmation: StoredFileDeletionRequest = {};
    // @ts-expect-error: the string value is not the literal boolean true.
    const stringConfirmation: StoredFileDeletionRequest = { include_referencing_materials: 'true' };

    expect(confirmation.include_referencing_materials).toBe(true);
    expect(falseConfirmation.include_referencing_materials).toBe(false);
    expect(missingConfirmation).toEqual({});
    expect(stringConfirmation).toEqual({ include_referencing_materials: 'true' });
    expectTypeOf<StoredFileDeletionRequest['include_referencing_materials']>().toEqualTypeOf<true>();
  });
});

describe('v3 note field contract', () => {
  const note: NoteResponse = {
    id: 8,
    launch_id: 3,
    material_id: 5,
    section_id: 2,
    author_id: 7,
    title: 'Заметка',
    content: 'Наблюдение',
    problem_or_practice: 'Проблема',
    proposed_solution: 'Решение',
    priority: 'medium',
    status: 'open',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-02T00:00:00Z',
  };
  const create: NoteCreateRequest = {
    title: 'Заметка',
    content: 'Наблюдение',
    problem_or_practice: null,
    proposed_solution: null,
  };
  const update: NoteUpdateRequest = {
    problem_or_practice: null,
    proposed_solution: 'Решение',
    material_id: null,
    section_id: null,
  };

  it('omits cause from create, update and response fixtures', () => {
    expect(note).not.toHaveProperty('cause');
    expect(create).not.toHaveProperty('cause');
    expect(update).not.toHaveProperty('cause');
    expectTypeOf<'cause' extends keyof NoteCreateRequest ? true : false>().toEqualTypeOf<false>();
    expectTypeOf<'cause' extends keyof NoteUpdateRequest ? true : false>().toEqualTypeOf<false>();
    expectTypeOf<'cause' extends keyof NoteResponse ? true : false>().toEqualTypeOf<false>();

    // @ts-expect-error: `cause` was removed from note creation.
    const createWithCause: NoteCreateRequest = { title: 'Заметка', content: 'Наблюдение', cause: 'причина' };
    // @ts-expect-error: `cause` cannot be sent or cleared through PATCH.
    const updateWithCause: NoteUpdateRequest = { cause: null };
    // @ts-expect-error: note responses never include a `cause` field.
    const responseWithCause: NoteResponse = { ...note, cause: null };

    expect(createWithCause).toBeDefined();
    expect(updateWithCause).toBeDefined();
    expect(responseWithCause).toBeDefined();
  });
});

describe('removed v2 multipart material surface', () => {
  it('rejects retired file replacement and multipart request DTOs at compile time', () => {
    // @ts-expect-error: `MaterialReplaceFileForm` was removed with the PUT file route.
    const retiredReplaceForm: generatedApi.MaterialReplaceFileForm | null = null;
    // @ts-expect-error: `ReplaceMaterialFileApiArg` was removed with the PUT file route.
    const retiredReplaceArg: generatedApi.ReplaceMaterialFileApiArg | null = null;
    // @ts-expect-error: material creation is JSON-only; the old multipart form DTO was removed.
    const retiredCreateForm: generatedApi.MaterialCreateForm | null = null;

    expect(retiredReplaceForm).toBeNull();
    expect(retiredReplaceArg).toBeNull();
    expect(retiredCreateForm).toBeNull();
  });
});

const CANONICAL_OPERATION_IDS = [
  'register_user',
  'login_user',
  'get_me',
  'update_user',
  'delete_user',
  'create_module',
  'list_modules',
  'get_module',
  'update_module',
  'delete_module',
  'create_launch',
  'list_launches',
  'get_launch',
  'update_launch',
  'delete_launch',
  'copy_launch',
  'get_previous_context',
  'create_section',
  'list_sections',
  'get_section',
  'update_section',
  'delete_section',
  'create_material',
  'list_materials',
  'get_material',
  'update_material',
  'delete_material',
  'copy_material',
  'download_material',
  'create_note',
  'list_notes',
  'get_note',
  'update_note',
  'delete_note',
  'reindex_file',
  'create_stored_file',
  'list_stored_files',
  'get_stored_file',
  'delete_stored_file',
  'list_stored_file_references',
  'create_stored_file_deletion',
  'download_stored_file',
  'get_design_template',
  'get_launch_design',
  'replace_launch_design',
  'get_launch_reflection',
  'replace_launch_reflection',
  'ask_ai',
  'generate_ai_retrospective',
  'list_ai_retrospectives',
] as const;

function toCamelCaseOperationId(operationId: string): string {
  const [first = '', ...rest] = operationId.split('_');

  return `${first}${rest.map((part) => `${part.slice(0, 1).toUpperCase()}${part.slice(1)}`).join('')}`;
}

describe('generated endpoint inventory', () => {
  it('exposes the 50 canonical v3 operations and the new stored-file hooks', () => {
    const canonicalEndpoints = CANONICAL_OPERATION_IDS.map(toCamelCaseOperationId).sort();
    const runtimeEndpoints = Object.keys(kmsApi.endpoints).sort();

    expect(CANONICAL_OPERATION_IDS).toHaveLength(50);
    expect(new Set(canonicalEndpoints).size).toBe(50);
    expect(runtimeEndpoints).toEqual(canonicalEndpoints);
    expect(kmsApi.endpoints).not.toHaveProperty('replaceMaterialFile');
    expect(kmsApi.endpoints).not.toHaveProperty('listUsers');
    expect(kmsApi.endpoints).not.toHaveProperty('getUser');
    expect(kmsApi.endpoints).toHaveProperty('getMe');
    expect(kmsApi.endpoints).toHaveProperty('loginUser');
    expect(kmsApi.endpoints).toHaveProperty('registerUser');
    expect(kmsApi.endpoints).toHaveProperty('updateUser');
    expect(kmsApi.endpoints).toHaveProperty('deleteUser');
    expect(kmsApi.endpoints).toHaveProperty('createStoredFile');
    expect(kmsApi.endpoints).toHaveProperty('listStoredFileReferences');
    expect(kmsApi.endpoints).toHaveProperty('createStoredFileDeletion');
    expect(kmsApi.endpoints).toHaveProperty('askAi');
    expect(kmsApi.endpoints).toHaveProperty('generateAiRetrospective');
    expect(kmsApi.endpoints).toHaveProperty('listAiRetrospectives');

    // @ts-expect-error: `replace_material_file` was removed from the canonical contract.
    const retiredReplaceEndpoint = kmsApi.endpoints.replaceMaterialFile;
    // @ts-expect-error: `replace_material_file` was removed from the canonical contract.
    const retiredReplaceMaterialFileHook = generatedApi.useReplaceMaterialFileMutation;
    // @ts-expect-error: `list_users` was removed from the canonical contract.
    const retiredListUsersHook = generatedApi.useListUsersQuery;
    // @ts-expect-error: `get_user` was removed from the canonical contract.
    const retiredGetUserHook = generatedApi.useGetUserQuery;

    expect(retiredReplaceEndpoint).toBeUndefined();
    expect(retiredReplaceMaterialFileHook).toBeUndefined();
    expect(retiredListUsersHook).toBeUndefined();
    expect(retiredGetUserHook).toBeUndefined();
    expect(generatedApi.useGetMeQuery).toBeTypeOf('function');
    expect(generatedApi.useLoginUserMutation).toBeTypeOf('function');
    expect(generatedApi.useRegisterUserMutation).toBeTypeOf('function');
    expect(generatedApi.useUpdateUserMutation).toBeTypeOf('function');
    expect(generatedApi.useDeleteUserMutation).toBeTypeOf('function');
    expect(generatedApi.useCreateStoredFileMutation).toBeTypeOf('function');
    expect(generatedApi.useListStoredFileReferencesQuery).toBeTypeOf('function');
    expect(generatedApi.useCreateStoredFileDeletionMutation).toBeTypeOf('function');
  });
});
