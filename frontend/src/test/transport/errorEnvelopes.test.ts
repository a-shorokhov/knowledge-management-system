import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';

import { kmsApi } from '../../redux/api/kmsApi.generated';
import { createAppStore } from '../../redux/store';
import { BUSINESS_ERROR_MESSAGES, type NormalizedApiError } from '../../utils/errors';
import { server } from '../server';

const API = 'http://127.0.0.1:8000';

function businessError(
  ErrorCode: string,
  ErrorMessage: string,
  ErrorField: string | null = null,
  ErrorContext: Record<string, unknown> | null = null,
) {
  return { error: { ErrorCode, ErrorMessage, ErrorField, ErrorContext } };
}

function validationError(...items: Array<{ loc: (string | number)[]; msg: string }>) {
  return { detail: items.map((item) => ({ ...item, type: 'value_error' })) };
}

describe('error envelope normalisation at the HTTP boundary', () => {
  it('normalises a business 401 from the public login to Russian copy', async () => {
    server.use(
      http.post(`${API}/auth/login`, () =>
        HttpResponse.json(
          businessError('INCORRECT_CREDENTIALS', 'Invalid username or password'),
          { status: 401 },
        ),
      ),
    );

    const store = createAppStore();
    const result = await store.dispatch(
      kmsApi.endpoints.loginUser.initiate({ body: { username: 'teacher', password: 'wrong' } }),
    );
    const error = result.error as NormalizedApiError;

    expect(error.kind).toBe('business');
    expect(error.httpStatus).toBe(401);
    expect(error.code).toBe('INCORRECT_CREDENTIALS');
    expect(error.message).toBe('Неверный логин или пароль');
    expect(error.field).toBeNull();
    expect(error.issues).toEqual([]);
    expect(JSON.stringify(error)).not.toContain('Invalid username or password');
  });

  it('normalises a business 422 and keeps the reported field', async () => {
    server.use(
      http.patch(`${API}/launches/3`, () =>
        HttpResponse.json(
          businessError(
            'INVALID_LAUNCH_DATES',
            'End date must not precede start date',
            'ends_on',
          ),
          { status: 422 },
        ),
      ),
    );

    const store = createAppStore();
    const result = await store.dispatch(
      kmsApi.endpoints.updateLaunch.initiate({
        launchId: 3,
        launchUpdateRequest: { ends_on: '2025-01-01' },
      }),
    );
    const error = result.error as NormalizedApiError;

    expect(error.kind).toBe('business');
    expect(error.httpStatus).toBe(422);
    expect(error.code).toBe('INVALID_LAUNCH_DATES');
    expect(error.message).toBe(BUSINESS_ERROR_MESSAGES.INVALID_LAUNCH_DATES);
    expect(error.field).toBe('ends_on');
    expect(error.issues).toEqual([
      { field: 'ends_on', message: BUSINESS_ERROR_MESSAGES.INVALID_LAUNCH_DATES },
    ]);
  });

  it('preserves typed cleanup context instead of a raw error body', async () => {
    server.use(
      http.delete(`${API}/stored-files/42`, () =>
        HttpResponse.json(
          businessError(
            'STORAGE_DELETION_PENDING',
            'Файл помечен на удаление, объект ещё не удалён',
            null,
            { file_id: 42 },
          ),
          { status: 503 },
        ),
      ),
    );

    const store = createAppStore();
    const result = await store.dispatch(
      kmsApi.endpoints.deleteStoredFile.initiate({ fileId: 42 }),
    );
    const error = result.error as NormalizedApiError;

    expect(error.kind).toBe('business');
    expect(error.httpStatus).toBe(503);
    expect(error.code).toBe('STORAGE_DELETION_PENDING');
    expect(error.context).toEqual({ file_id: 42 });
    expect(error.context).not.toHaveProperty('body');
  });

  it('normalises a validation 422 into per-field issues by loc', async () => {
    server.use(
      http.post(`${API}/auth/register`, () =>
        HttpResponse.json(
          validationError(
            { loc: ['body', 'username'], msg: 'String should have at least 4 characters' },
            { loc: ['body', 'password'], msg: 'String should have at least 8 characters' },
          ),
          { status: 422 },
        ),
      ),
    );

    const store = createAppStore();
    const result = await store.dispatch(
      kmsApi.endpoints.registerUser.initiate({
        userCreateRequest: { username: 'te', email: 'te@example.test', password: 'short' },
      }),
    );
    const error = result.error as NormalizedApiError;

    expect(error.kind).toBe('validation');
    expect(error.httpStatus).toBe(422);
    expect(error.code).toBeNull();
    expect(error.field).toBe('username');
    expect(error.message).toBe('String should have at least 4 characters');
    expect(error.issues).toEqual([
      { field: 'username', message: 'String should have at least 4 characters' },
      { field: 'password', message: 'String should have at least 8 characters' },
    ]);
  });

  it('treats a transport 400 with a string detail as a safe fallback', async () => {
    server.use(
      http.post(`${API}/auth/register`, () =>
        HttpResponse.json({ detail: 'There was an error parsing the body' }, { status: 400 }),
      ),
    );

    const store = createAppStore();
    const result = await store.dispatch(
      kmsApi.endpoints.registerUser.initiate({
        userCreateRequest: { username: 'teacher', email: 't@example.test', password: 'Secret123' },
      }),
    );
    const error = result.error as NormalizedApiError;

    expect(error.kind).toBe('transport');
    expect(error.httpStatus).toBe(400);
    expect(error.code).toBeNull();
    expect(error.message).toBe('Сервер не смог обработать запрос');
    expect(JSON.stringify(error)).not.toContain('parsing the body');
  });

  it('falls back to a network message when the request cannot be sent', async () => {
    server.use(http.get(`${API}/auth/me`, () => HttpResponse.error()));

    const store = createAppStore();
    const result = await store.dispatch(kmsApi.endpoints.getMe.initiate());
    const error = result.error as NormalizedApiError;

    expect(error.kind).toBe('network');
    expect(error.httpStatus).toBeNull();
    expect(error.message).toBe('Не удалось связаться с сервером. Проверьте подключение и повторите');
  });

  it('falls back to a parsing message when a JSON body is malformed', async () => {
    server.use(
      http.get(`${API}/auth/me`, () =>
        HttpResponse.text('{"id": 7, "username":', {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      ),
    );

    const store = createAppStore();
    const result = await store.dispatch(kmsApi.endpoints.getMe.initiate());
    const error = result.error as NormalizedApiError;

    expect(error.kind).toBe('parsing');
    expect(error.message).toBe('Сервер вернул неожиданный ответ. Повторите попытку');
    expect(JSON.stringify(error)).not.toContain('username');
  });

  it('falls back safely for an unexpected error body', async () => {
    server.use(
      http.get(`${API}/modules`, () =>
        HttpResponse.json({ unexpected: true }, { status: 500 }),
      ),
    );

    const store = createAppStore();
    const result = await store.dispatch(kmsApi.endpoints.listModules.initiate());
    const error = result.error as NormalizedApiError;

    expect(error.kind).toBe('unknown');
    expect(error.httpStatus).toBe(500);
    expect(error.message).toBe('Произошла ошибка. Повторите попытку');
    expect(JSON.stringify(error)).not.toContain('unexpected');
  });

  it('normalizes_v3_typed_and_validation_errors', async () => {
    const patternMessage = 'String should match semester pattern';

    server.use(
      http.patch(`${API}/launches/3`, () =>
        HttpResponse.json(
          businessError(
            'INVALID_LAUNCH_SEMESTER',
            'Semester suffix must match year',
            'semester',
          ),
          { status: 422 },
        ),
      ),
      http.patch(`${API}/launches/4`, () =>
        HttpResponse.json(
          businessError('INVALID_LAUNCH_SEMESTER', 'Semester suffix must match year'),
          { status: 422 },
        ),
      ),
      http.patch(`${API}/launches/5`, () =>
        HttpResponse.json(
          validationError({ loc: ['body', 'semester'], msg: patternMessage }),
          { status: 422 },
        ),
      ),
      http.post(`${API}/launches/3/copy`, () =>
        HttpResponse.json(
          businessError('MATERIAL_NOT_COPYABLE', 'Feedback materials cannot be copied'),
          { status: 400 },
        ),
      ),
      http.post(`${API}/launches/4/copy`, () =>
        HttpResponse.json({ detail: 'There was an error parsing the body' }, { status: 400 }),
      ),
      http.post(`${API}/launches/5/copy`, () =>
        HttpResponse.json(
          businessError(
            'MATERIAL_NOT_FOUND_IN_LAUNCH',
            'Selected material does not belong to source launch',
          ),
          { status: 404 },
        ),
      ),
      http.post(`${API}/launches/6/materials`, () =>
        HttpResponse.json(
          businessError(
            'FILE_DELETION_PENDING',
            'Stored file is pending deletion',
            null,
            { file_id: 42 },
          ),
          { status: 409 },
        ),
      ),
      http.post(`${API}/stored-files`, () =>
        HttpResponse.json(
          businessError('FILE_TOO_LARGE', 'File exceeds the upload limit'),
          { status: 413 },
        ),
      ),
    );

    const store = createAppStore();

    const fieldSemesterResult = await store.dispatch(
      kmsApi.endpoints.updateLaunch.initiate({
        launchId: 3,
        launchUpdateRequest: { semester: 'autumn-2027' },
      }),
    );
    const fieldSemesterError = fieldSemesterResult.error as NormalizedApiError;

    expect(fieldSemesterError.kind).toBe('business');
    expect(fieldSemesterError.httpStatus).toBe(422);
    expect(fieldSemesterError.code).toBe('INVALID_LAUNCH_SEMESTER');
    expect(fieldSemesterError.field).toBe('semester');
    expect(fieldSemesterError.message).toBe(BUSINESS_ERROR_MESSAGES.INVALID_LAUNCH_SEMESTER);
    expect(fieldSemesterError.issues).toEqual([
      { field: 'semester', message: BUSINESS_ERROR_MESSAGES.INVALID_LAUNCH_SEMESTER },
    ]);

    const formSemesterResult = await store.dispatch(
      kmsApi.endpoints.updateLaunch.initiate({
        launchId: 4,
        launchUpdateRequest: { year: 2027 },
      }),
    );
    const formSemesterError = formSemesterResult.error as NormalizedApiError;

    expect(formSemesterError.kind).toBe('business');
    expect(formSemesterError.httpStatus).toBe(422);
    expect(formSemesterError.code).toBe('INVALID_LAUNCH_SEMESTER');
    expect(formSemesterError.field).toBeNull();
    expect(formSemesterError.issues).toEqual([]);
    expect(formSemesterError.message).toBe(BUSINESS_ERROR_MESSAGES.INVALID_LAUNCH_SEMESTER);

    const malformedSemesterResult = await store.dispatch(
      kmsApi.endpoints.updateLaunch.initiate({
        launchId: 5,
        launchUpdateRequest: { semester: 'Summer-2026' },
      }),
    );
    const malformedSemesterError = malformedSemesterResult.error as NormalizedApiError;

    expect(malformedSemesterError.kind).toBe('validation');
    expect(malformedSemesterError.httpStatus).toBe(422);
    expect(malformedSemesterError.code).toBeNull();
    expect(malformedSemesterError.field).toBe('semester');
    expect(malformedSemesterError.message).toBe(patternMessage);
    expect(malformedSemesterError.issues).toEqual([
      { field: 'semester', message: patternMessage },
    ]);

    const nonCopyableResult = await store.dispatch(
      kmsApi.endpoints.copyLaunch.initiate({
        launchId: 3,
        launchCopyRequest: {
          title: 'Копия',
          year: 2026,
          semester: 'autumn-2026',
          material_ids: [1003],
        },
      }),
    );
    const nonCopyableError = nonCopyableResult.error as NormalizedApiError;

    expect(nonCopyableError.kind).toBe('business');
    expect(nonCopyableError.httpStatus).toBe(400);
    expect(nonCopyableError.code).toBe('MATERIAL_NOT_COPYABLE');
    expect(nonCopyableError.field).toBeNull();
    expect(nonCopyableError.issues).toEqual([]);
    expect(nonCopyableError.message).toBe(BUSINESS_ERROR_MESSAGES.MATERIAL_NOT_COPYABLE);

    const copyTransportResult = await store.dispatch(
      kmsApi.endpoints.copyLaunch.initiate({
        launchId: 4,
        launchCopyRequest: {
          title: 'Копия',
          year: 2026,
          semester: 'autumn-2026',
        },
      }),
    );
    const copyTransportError = copyTransportResult.error as NormalizedApiError;

    expect(copyTransportError.kind).toBe('transport');
    expect(copyTransportError.httpStatus).toBe(400);
    expect(copyTransportError.code).toBeNull();
    expect(copyTransportError.message).toBe('Сервер не смог обработать запрос');
    expect(JSON.stringify(copyTransportError)).not.toContain('parsing the body');

    const unknownSelectionResult = await store.dispatch(
      kmsApi.endpoints.copyLaunch.initiate({
        launchId: 5,
        launchCopyRequest: {
          title: 'Копия',
          year: 2026,
          semester: 'autumn-2026',
          material_ids: [9999],
        },
      }),
    );
    const unknownSelectionError = unknownSelectionResult.error as NormalizedApiError;

    expect(unknownSelectionError.kind).toBe('business');
    expect(unknownSelectionError.httpStatus).toBe(404);
    expect(unknownSelectionError.code).toBe('MATERIAL_NOT_FOUND_IN_LAUNCH');
    expect(unknownSelectionError.field).toBeNull();
    expect(unknownSelectionError.issues).toEqual([]);
    expect(unknownSelectionError.message).toBe(
      BUSINESS_ERROR_MESSAGES.MATERIAL_NOT_FOUND_IN_LAUNCH,
    );

    const pendingAttachResult = await store.dispatch(
      kmsApi.endpoints.createMaterial.initiate({
        launchId: 6,
        materialCreateRequest: { stored_file_id: 42, title: 'План' },
      }),
    );
    const pendingAttachError = pendingAttachResult.error as NormalizedApiError;

    expect(pendingAttachError.kind).toBe('business');
    expect(pendingAttachError.httpStatus).toBe(409);
    expect(pendingAttachError.code).toBe('FILE_DELETION_PENDING');
    expect(pendingAttachError.field).toBeNull();
    expect(pendingAttachError.issues).toEqual([]);
    expect(pendingAttachError.context).toEqual({ file_id: 42 });
    expect(pendingAttachError.message).toBe(BUSINESS_ERROR_MESSAGES.FILE_DELETION_PENDING);

    const tooLargeResult = await store.dispatch(
      kmsApi.endpoints.createStoredFile.initiate({
        storedFileUploadForm: {
          file: new File(['x'], 'oversized.txt', { type: 'text/plain' }),
        },
      }),
    );
    const tooLargeError = tooLargeResult.error as NormalizedApiError;

    expect(tooLargeError.kind).toBe('business');
    expect(tooLargeError.httpStatus).toBe(413);
    expect(tooLargeError.code).toBe('FILE_TOO_LARGE');
    expect(tooLargeError.field).toBeNull();
    expect(tooLargeError.issues).toEqual([]);
    expect(tooLargeError.message).toBe(BUSINESS_ERROR_MESSAGES.FILE_TOO_LARGE);
    expect(tooLargeError.message).toContain('25 МБ');
    expect(tooLargeError.message).not.toContain('5 МиБ');
    expect(tooLargeError.message).not.toContain('5 MiB');
  });
});
