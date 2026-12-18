import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { expectTypeOf } from 'vitest';

import {
  type AskResponse,
  type ErrorDetail,
  type GenerateAiRetrospectiveApiArg,
  type LaunchDesignResponse,
  type LaunchMap,
  type LaunchReflectionResponse,
  type LaunchResponse,
  type LaunchUpdateRequest,
  type ModuleMap,
  type ModuleResponse,
  type PreviousLaunchContextResponse,
  type RetrospectiveGenerateRequest,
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

describe('generated endpoint inventory', () => {
  it('exposes the 48 surviving operations without the retired user directory reads', () => {
    expect(Object.keys(kmsApi.endpoints)).toHaveLength(48);
    expect(kmsApi.endpoints).not.toHaveProperty('listUsers');
    expect(kmsApi.endpoints).not.toHaveProperty('getUser');
    expect(kmsApi.endpoints).toHaveProperty('getMe');
    expect(kmsApi.endpoints).toHaveProperty('loginUser');
    expect(kmsApi.endpoints).toHaveProperty('registerUser');
    expect(kmsApi.endpoints).toHaveProperty('updateUser');
    expect(kmsApi.endpoints).toHaveProperty('deleteUser');

    // @ts-expect-error: `list_users` was removed from the canonical contract.
    const retiredListUsersHook = generatedApi.useListUsersQuery;
    // @ts-expect-error: `get_user` was removed from the canonical contract.
    const retiredGetUserHook = generatedApi.useGetUserQuery;

    expect(retiredListUsersHook).toBeUndefined();
    expect(retiredGetUserHook).toBeUndefined();
    expect(generatedApi.useGetMeQuery).toBeTypeOf('function');
    expect(generatedApi.useLoginUserMutation).toBeTypeOf('function');
    expect(generatedApi.useRegisterUserMutation).toBeTypeOf('function');
    expect(generatedApi.useUpdateUserMutation).toBeTypeOf('function');
    expect(generatedApi.useDeleteUserMutation).toBeTypeOf('function');
  });
});
