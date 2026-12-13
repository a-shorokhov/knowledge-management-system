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
      http.delete(`${API}/materials/5`, () =>
        HttpResponse.json(
          businessError(
            'DELETED_MATERIAL_CLEANUP_FAILED',
            'Материал удалён, но очистка файла не завершена',
            null,
            { file_id: 42 },
          ),
          { status: 503 },
        ),
      ),
    );

    const store = createAppStore();
    const result = await store.dispatch(kmsApi.endpoints.deleteMaterial.initiate({ materialId: 5 }));
    const error = result.error as NormalizedApiError;

    expect(error.kind).toBe('business');
    expect(error.httpStatus).toBe(503);
    expect(error.code).toBe('DELETED_MATERIAL_CLEANUP_FAILED');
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
});
