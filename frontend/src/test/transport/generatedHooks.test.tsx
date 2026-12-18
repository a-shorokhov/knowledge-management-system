import { screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { useEffect, useState } from 'react';
import { describe, expect, it } from 'vitest';

import {
  useGetMeQuery,
  useListModulesQuery,
  useLoginUserMutation,
  useRegisterUserMutation,
  useUpdateLaunchMutation,
  type LaunchCopyRequest,
  type LaunchResponse,
  type LaunchUpdateRequest,
  type MaterialResponse,
  type ModuleMap,
  type ModuleResponse,
  type StoredFileReferenceList,
  type StoredFileResponse,
} from '../../redux/api';
import * as generatedApi from '../../redux/api/kmsApi.generated';
import { writeSessionToken } from '../../utils/sessionToken';
import { server } from '../server';
import { renderWithProviders } from '../renderWithProviders';

const API = 'http://127.0.0.1:8000';

const teacher = { id: 7, username: 'e2e-teacher', email: 'teacher@example.test' };

const module: ModuleResponse = {
  id: 7,
  owner_id: 1,
  title: 'Модуль 7',
  description: '',
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
};

const launch: LaunchResponse = {
  id: 3,
  module_id: 1,
  title: 'Запуск 3',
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
};

function recordRequests() {
  const requests: Array<{ method: string; path: string; authorization: string | null; body: string }> = [];

  return {
    requests,
    async record(request: Request): Promise<void> {
      requests.push({
        method: request.method,
        path: new URL(request.url).pathname,
        authorization: request.headers.get('authorization'),
        body: await request.text(),
      });
    },
  };
}

function MeProbe() {
  const { data, isError } = useGetMeQuery();

  if (isError) {
    return <p>профиль недоступен</p>;
  }

  return <p>{data ? `${data.id}|${data.username}|${data.email}` : 'загрузка'}</p>;
}

function ModulesProbe({ capture }: { capture: (modules: ModuleMap) => void }) {
  const { data } = useListModulesQuery();

  useEffect(() => {
    if (data) {
      capture(data);
    }
  }, [capture, data]);

  if (!data) {
    return <p>загрузка</p>;
  }

  const keys = Object.keys(data).sort();

  return <p>{`${keys.join('|')}=>${keys.map((key) => data[key]?.title ?? '').join('|')}`}</p>;
}

function LaunchPatchProbe({ patch }: { patch: LaunchUpdateRequest }) {
  const [updateLaunch, state] = useUpdateLaunchMutation();

  return (
    <div>
      <button type="button" onClick={() => void updateLaunch({ launchId: 3, launchUpdateRequest: patch })}>
        сохранить
      </button>
      <p>{state.isSuccess ? 'сохранено' : state.isError ? 'ошибка' : 'ожидание'}</p>
    </div>
  );
}

interface RecordedV3Request {
  method: string;
  path: string;
  authorization: string | null;
  contentType: string | null;
  body: string;
}

function UploadAndAttachProbe() {
  const [createStoredFile, uploadState] = generatedApi.useCreateStoredFileMutation();
  const [createMaterial, attachState] = generatedApi.useCreateMaterialMutation();
  const [result, setResult] = useState('ожидание');

  async function uploadAndAttach() {
    try {
      const uploaded = await createStoredFile({
        storedFileUploadForm: {
          file: new File(['lesson plan'], 'plan.txt', { type: 'text/plain' }),
        },
      }).unwrap();
      const attached = await createMaterial({
        launchId: 3,
        materialCreateRequest: {
          stored_file_id: uploaded.id,
          title: 'План',
          kind: 'plan',
        },
      }).unwrap();
      setResult(
        `upload:${uploaded.id}:${uploaded.usage_count}:${uploaded.original_filename}|material:${attached.stored_file_id}:${attached.file.id}:${attached.file.original_filename}:${attached.file.mime_type}:${attached.file.size_bytes}`,
      );
    } catch {
      setResult('ошибка');
    }
  }

  return (
    <div>
      <button type="button" onClick={() => void uploadAndAttach()}>
        загрузить и прикрепить
      </button>
      <p>{result}</p>
      <p>{uploadState.isLoading || attachState.isLoading ? 'загрузка' : ''}</p>
    </div>
  );
}

function MaterialPatchProbe() {
  const [updateMaterial, state] = generatedApi.useUpdateMaterialMutation();

  return (
    <div>
      <button
        type="button"
        onClick={() =>
          void updateMaterial({
            materialId: 5,
            materialUpdateRequest: { stored_file_id: 43, title: 'Замена', kind: 'reading' },
          })
        }
      >
        заменить файл
      </button>
      <p>
        {state.data
          ? `${state.data.id}:${state.data.stored_file_id}:${state.data.kind}:${state.data.file.id}:${state.data.file.original_filename}`
          : 'ожидание'}
      </p>
    </div>
  );
}

type CopyMode = 'subset' | 'empty' | 'omitted';

function CopyLaunchProbe() {
  const [copyLaunch] = generatedApi.useCopyLaunchMutation();
  const [done, setDone] = useState('ожидание');

  async function runCopy(mode: CopyMode) {
    const selection: Partial<Pick<LaunchCopyRequest, 'material_ids'>> =
      mode === 'subset'
        ? { material_ids: [1001] }
        : mode === 'empty'
          ? { material_ids: [] }
          : {};
    const request: LaunchCopyRequest = {
      title: 'Копия',
      year: 2026,
      semester: 'autumn-2026',
      ...selection,
    };

    try {
      const copied = await copyLaunch({ launchId: 3, launchCopyRequest: request }).unwrap();
      setDone(`${mode}:${copied.id}`);
    } catch {
      setDone(`${mode}:ошибка`);
    }
  }

  return (
    <div>
      <button type="button" onClick={() => void runCopy('subset')}>
        выбор
      </button>
      <button type="button" onClick={() => void runCopy('empty')}>
        пусто
      </button>
      <button type="button" onClick={() => void runCopy('omitted')}>
        все
      </button>
      <p>{done}</p>
    </div>
  );
}

function StoredFileReferencesProbe() {
  const { data } = generatedApi.useListStoredFileReferencesQuery({ fileId: 42 });

  if (!data) {
    return <p>загрузка ссылок</p>;
  }

  const shape = Array.isArray(data) ? 'array' : 'map';

  return (
    <p>
      {`refs:${shape}:${data
        .map(
          (reference) =>
            `${reference.module_id}/${reference.launch_id}/${reference.material_id}/${reference.material_title}`,
        )
        .join(',')}`}
    </p>
  );
}

function StoredFileDeletionProbe() {
  const [createStoredFileDeletion, state] = generatedApi.useCreateStoredFileDeletionMutation();

  return (
    <div>
      <button
        type="button"
        onClick={() =>
          void createStoredFileDeletion({
            fileId: 42,
            storedFileDeletionRequest: { include_referencing_materials: true },
          })
        }
      >
        удалить с материалами
      </button>
      <p>{state.data ? `${state.data.success}:${state.data.message}` : 'ожидание'}</p>
    </div>
  );
}

describe('generated hooks over the real store and HTTP boundary', () => {
  it('maps get_me to the typed profile with a bearer header', async () => {
    const transport = recordRequests();
    writeSessionToken('jwt-token');

    server.use(
      http.get(`${API}/auth/me`, async ({ request }) => {
        await transport.record(request);
        return HttpResponse.json(teacher);
      }),
    );

    renderWithProviders(<MeProbe />, {
      preloadedState: { auth: { status: 'authenticated', token: 'jwt-token', user: teacher } },
    });

    expect(await screen.findByText('7|e2e-teacher|teacher@example.test')).toBeInTheDocument();
    expect(transport.requests).toEqual([
      { method: 'GET', path: '/auth/me', authorization: 'Bearer jwt-token', body: '' },
    ]);
  });

  it('returns the typed token from the login hook', async () => {
    const user = userEvent.setup();
    const transport = recordRequests();

    server.use(
      http.post(`${API}/auth/login`, async ({ request }) => {
        await transport.record(request);
        return HttpResponse.json({ access_token: 'issued-jwt', token_type: 'bearer' });
      }),
    );

    function LoginProbe() {
      const [loginUser, state] = useLoginUserMutation();

      return (
        <div>
          <button type="button" onClick={() => void loginUser({ body: { username: 'teacher', password: 'Secret123' } })}>
            войти
          </button>
          <p>{state.data ? `${state.data.access_token}|${state.data.token_type}` : 'ожидание'}</p>
        </div>
      );
    }

    renderWithProviders(<LoginProbe />);
    await user.click(screen.getByRole('button', { name: 'войти' }));

    expect(await screen.findByText('issued-jwt|bearer')).toBeInTheDocument();
    expect(new URLSearchParams(transport.requests[0]?.body).get('username')).toBe('teacher');
  });

  it('maps registration 201 to UserResponse without issuing a session', async () => {
    const user = userEvent.setup();
    const transport = recordRequests();

    server.use(
      http.post(`${API}/auth/register`, async ({ request }) => {
        await transport.record(request);
        return HttpResponse.json({ id: 12, username: 'new-teacher', email: 'new@example.test' }, { status: 201 });
      }),
    );

    function RegisterProbe() {
      const [registerUser, state] = useRegisterUserMutation();

      return (
        <div>
          <button
            type="button"
            onClick={() =>
              void registerUser({
                userCreateRequest: {
                  username: 'new-teacher',
                  email: 'new@example.test',
                  password: 'Secret123',
                },
              })
            }
          >
            зарегистрировать
          </button>
          <p>{state.data ? `${state.data.id}|${state.data.username}|${state.data.email}` : 'ожидание'}</p>
        </div>
      );
    }

    const { store } = renderWithProviders(<RegisterProbe />);
    await user.click(screen.getByRole('button', { name: 'зарегистрировать' }));

    expect(await screen.findByText('12|new-teacher|new@example.test')).toBeInTheDocument();
    expect(transport.requests[0]?.path).toBe('/auth/register');
    expect(store.getState().auth.token).toBeNull();
    expect(store.getState().auth.status).toBe('anonymous');
  });

  it('omits unedited PATCH fields and keeps an explicit null', async () => {
    const user = userEvent.setup();
    const transport = recordRequests();

    server.use(
      http.patch(`${API}/launches/3`, async ({ request }) => {
        await transport.record(request);
        return HttpResponse.json(launch);
      }),
    );

    const { unmount } = renderWithProviders(<LaunchPatchProbe patch={{ title: 'Новый запуск' }} />);
    await user.click(screen.getByRole('button', { name: 'сохранить' }));
    expect(await screen.findByText('сохранено')).toBeInTheDocument();
    unmount();

    renderWithProviders(<LaunchPatchProbe patch={{ starts_on: null, description: '' }} />);
    await user.click(screen.getByRole('button', { name: 'сохранить' }));
    expect(await screen.findByText('сохранено')).toBeInTheDocument();

    expect(transport.requests.map((request) => request.method)).toEqual(['PATCH', 'PATCH']);
    expect(JSON.parse(transport.requests[0]?.body ?? '')).toEqual({ title: 'Новый запуск' });
    expect(JSON.parse(transport.requests[1]?.body ?? '')).toEqual({
      starts_on: null,
      description: '',
    });
  });

  it('reads ID-keyed maps as objects rather than arrays', async () => {
    const transport = recordRequests();
    const observed: ModuleMap[] = [];
    writeSessionToken('jwt-token');

    server.use(
      http.get(`${API}/modules`, async ({ request }) => {
        await transport.record(request);
        return HttpResponse.json({
          '10': { ...module, id: 10, title: 'Модуль 10' },
          '2': { ...module, id: 2, title: 'Модуль 2' },
        });
      }),
    );

    renderWithProviders(<ModulesProbe capture={(modules) => observed.push(modules)} />);

    expect(await screen.findByText('10|2=>Модуль 10|Модуль 2')).toBeInTheDocument();
    expect(transport.requests).toEqual([
      { method: 'GET', path: '/modules', authorization: 'Bearer jwt-token', body: '' },
    ]);

    const modules = observed[observed.length - 1];

    expect(modules).toBeDefined();
    expect(Array.isArray(modules)).toBe(false);
    expect(Object.keys(modules ?? {}).sort()).toEqual(['10', '2']);
    expect(modules?.['10']).toMatchObject({ id: 10, title: 'Модуль 10' });
    expect(modules?.['2']).toMatchObject({ id: 2, title: 'Модуль 2' });
  });

  it('serializes_upload_attach_replace_copy_and_cascade_using_generated_hooks', async () => {
    const user = userEvent.setup();
    writeSessionToken('jwt-token');

    const uploadContent = 'lesson plan';
    const uploadBytes = Array.from(new TextEncoder().encode(uploadContent));
    const storedFile: StoredFileResponse = {
      id: 42,
      original_filename: 'plan.txt',
      mime_type: 'text/plain',
      size_bytes: uploadBytes.length,
      usage_count: 0,
      uploaded_by_id: 7,
      deletion_pending: false,
      indexing_status: 'pending',
      indexing_error_code: null,
      indexed_at: null,
      created_at: '2026-01-01T00:00:00Z',
    };
    const material: MaterialResponse = {
      id: 5,
      launch_id: 3,
      section_id: null,
      stored_file_id: 42,
      file: {
        id: 42,
        original_filename: 'plan.txt',
        mime_type: 'text/plain',
        size_bytes: uploadBytes.length,
      },
      title: 'План',
      description: null,
      kind: 'plan',
      position: 0,
      copied_from_material_id: null,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-02T00:00:00Z',
    };
    const references: StoredFileReferenceList = [
      {
        module_id: 1,
        module_title: 'Модуль 1',
        launch_id: 3,
        launch_title: 'Запуск 3',
        material_id: 10,
        material_title: 'План',
      },
      {
        module_id: 10,
        module_title: 'Модуль 10',
        launch_id: 20,
        launch_title: 'Запуск 20',
        material_id: 30,
        material_title: 'Отчёт',
      },
    ];

    const requests: RecordedV3Request[] = [];
    const recordMeta = (request: Request): RecordedV3Request => {
      const entry: RecordedV3Request = {
        method: request.method,
        path: new URL(request.url).pathname,
        authorization: request.headers.get('authorization'),
        contentType: request.headers.get('content-type'),
        body: '',
      };
      requests.push(entry);
      return entry;
    };
    const recordJson = async (request: Request): Promise<RecordedV3Request> => {
      const entry = recordMeta(request);
      entry.body = await request.text();
      return entry;
    };

    let uploadedFile: { name: string; type: string; size: number; bytes: number[] } | null = null;

    server.use(
      http.post(`${API}/stored-files`, async ({ request }) => {
        recordMeta(request);
        const form = await request.formData();
        const entries = [...form.entries()];
        expect(entries).toHaveLength(1);
        const entry = entries[0];
        if (!entry) {
          throw new Error('ожидалась часть file');
        }
        const [fieldName, fieldValue] = entry;
        expect(fieldName).toBe('file');
        expect(typeof fieldValue).not.toBe('string');
        if (typeof fieldValue === 'string') {
          throw new Error('ожидалась часть file');
        }
        uploadedFile = {
          name: fieldValue.name,
          type: fieldValue.type,
          size: fieldValue.size,
          bytes: Array.from(new Uint8Array(await fieldValue.arrayBuffer())),
        };
        return HttpResponse.json(storedFile, { status: 201 });
      }),
      http.post(`${API}/launches/3/materials`, async ({ request }) => {
        await recordJson(request);
        return HttpResponse.json(material, { status: 201 });
      }),
      http.patch(`${API}/materials/5`, async ({ request }) => {
        await recordJson(request);
        return HttpResponse.json(
          {
            ...material,
            id: 5,
            stored_file_id: 43,
            title: 'Замена',
            kind: 'reading',
            file: {
              id: 43,
              original_filename: 'reading.pdf',
              mime_type: 'application/pdf',
              size_bytes: 2048,
            },
          },
          { status: 200 },
        );
      }),
      http.post(`${API}/launches/3/copy`, async ({ request }) => {
        await recordJson(request);
        return HttpResponse.json(
          {
            ...launch,
            id: 12,
            title: 'Копия',
            year: 2026,
            semester: 'autumn-2026',
            copied_from_launch_id: 3,
          },
          { status: 201 },
        );
      }),
      http.get(`${API}/stored-files/42/references`, async ({ request }) => {
        await recordJson(request);
        return HttpResponse.json(references);
      }),
      http.post(`${API}/stored-files/42/deletions`, async ({ request }) => {
        await recordJson(request);
        return HttpResponse.json({ success: true, message: 'Файл и материалы удалены' });
      }),
    );

    const uploadRender = renderWithProviders(<UploadAndAttachProbe />);
    await user.click(screen.getByRole('button', { name: 'загрузить и прикрепить' }));
    expect(
      await screen.findByText(
        `upload:42:0:plan.txt|material:42:42:plan.txt:text/plain:${uploadBytes.length}`,
      ),
    ).toBeInTheDocument();
    uploadRender.unmount();

    const uploadRequest = requests[0];
    expect(uploadRequest).toMatchObject({
      method: 'POST',
      path: '/stored-files',
      authorization: 'Bearer jwt-token',
    });
    expect(uploadRequest?.contentType).toMatch(/^multipart\/form-data; boundary=.+/);
    expect(uploadRequest?.contentType).not.toContain('application/json');
    expect(uploadedFile).toEqual({
      name: 'plan.txt',
      type: 'text/plain',
      size: uploadBytes.length,
      bytes: uploadBytes,
    });

    const attachRequest = requests[1];
    expect(attachRequest).toMatchObject({
      method: 'POST',
      path: '/launches/3/materials',
      authorization: 'Bearer jwt-token',
      contentType: 'application/json',
    });
    expect(JSON.parse(attachRequest?.body ?? '')).toEqual({
      stored_file_id: 42,
      title: 'План',
      kind: 'plan',
    });

    const patchRender = renderWithProviders(<MaterialPatchProbe />);
    await user.click(screen.getByRole('button', { name: 'заменить файл' }));
    expect(await screen.findByText('5:43:reading:43:reading.pdf')).toBeInTheDocument();
    patchRender.unmount();

    const patchRequest = requests[2];
    expect(patchRequest).toMatchObject({
      method: 'PATCH',
      path: '/materials/5',
      authorization: 'Bearer jwt-token',
      contentType: 'application/json',
    });
    expect(JSON.parse(patchRequest?.body ?? '')).toEqual({
      stored_file_id: 43,
      title: 'Замена',
      kind: 'reading',
    });
    expect(patchRequest?.body).not.toContain('"file"');

    const copyRender = renderWithProviders(<CopyLaunchProbe />);
    await user.click(screen.getByRole('button', { name: 'выбор' }));
    expect(await screen.findByText('subset:12')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'пусто' }));
    expect(await screen.findByText('empty:12')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'все' }));
    expect(await screen.findByText('omitted:12')).toBeInTheDocument();
    copyRender.unmount();

    const copyRequests = requests.slice(3, 6);
    expect(
      copyRequests.map((request) => ({
        method: request.method,
        path: request.path,
        authorization: request.authorization,
        contentType: request.contentType,
      })),
    ).toEqual([
      {
        method: 'POST',
        path: '/launches/3/copy',
        authorization: 'Bearer jwt-token',
        contentType: 'application/json',
      },
      {
        method: 'POST',
        path: '/launches/3/copy',
        authorization: 'Bearer jwt-token',
        contentType: 'application/json',
      },
      {
        method: 'POST',
        path: '/launches/3/copy',
        authorization: 'Bearer jwt-token',
        contentType: 'application/json',
      },
    ]);
    expect(JSON.parse(copyRequests[0]?.body ?? '')).toEqual({
      title: 'Копия',
      year: 2026,
      semester: 'autumn-2026',
      material_ids: [1001],
    });
    expect(copyRequests[0]?.body).toContain('"material_ids":[1001]');
    expect(JSON.parse(copyRequests[1]?.body ?? '')).toEqual({
      title: 'Копия',
      year: 2026,
      semester: 'autumn-2026',
      material_ids: [],
    });
    expect(copyRequests[1]?.body).toContain('"material_ids":[]');
    const omittedCopyBody = JSON.parse(copyRequests[2]?.body ?? '');
    expect(omittedCopyBody).toEqual({
      title: 'Копия',
      year: 2026,
      semester: 'autumn-2026',
    });
    expect(omittedCopyBody).not.toHaveProperty('material_ids');
    expect(copyRequests[2]?.body).not.toContain('material_ids');

    const refsRender = renderWithProviders(<StoredFileReferencesProbe />);
    expect(
      await screen.findByText('refs:array:1/3/10/План,10/20/30/Отчёт'),
    ).toBeInTheDocument();
    refsRender.unmount();

    const refsRequest = requests[6];
    expect(refsRequest).toMatchObject({
      method: 'GET',
      path: '/stored-files/42/references',
      authorization: 'Bearer jwt-token',
    });

    const deletionRender = renderWithProviders(<StoredFileDeletionProbe />);
    await user.click(screen.getByRole('button', { name: 'удалить с материалами' }));
    expect(await screen.findByText('true:Файл и материалы удалены')).toBeInTheDocument();
    deletionRender.unmount();

    const deletionRequest = requests[7];
    expect(deletionRequest).toMatchObject({
      method: 'POST',
      path: '/stored-files/42/deletions',
      authorization: 'Bearer jwt-token',
      contentType: 'application/json',
    });
    expect(JSON.parse(deletionRequest?.body ?? '')).toEqual({
      include_referencing_materials: true,
    });
    expect(requests.map((request) => `${request.method} ${request.path}`)).toEqual([
      'POST /stored-files',
      'POST /launches/3/materials',
      'PATCH /materials/5',
      'POST /launches/3/copy',
      'POST /launches/3/copy',
      'POST /launches/3/copy',
      'GET /stored-files/42/references',
      'POST /stored-files/42/deletions',
    ]);
    expect(requests.some((request) => request.method === 'PUT')).toBe(false);
  });
});
