import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';

import { kmsApi } from '../../redux/api/kmsApi.generated';
import { createAppStore } from '../../redux/store';
import { sessionVerified } from '../../redux/slices/authSlice';
import type { NormalizedApiError } from '../../utils/errors';
import { readSessionToken, writeSessionToken } from '../../utils/sessionToken';
import { server } from '../server';

const API = 'http://127.0.0.1:8000';

const teacher = { id: 7, username: 'e2e-teacher', email: 'teacher@example.test' };
const otherTeacher = { id: 8, username: 'other-teacher', email: 'other@example.test' };

function businessError(ErrorCode: string, ErrorMessage: string) {
  return { error: { ErrorCode, ErrorMessage, ErrorField: null, ErrorContext: null } };
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((resolvePromise) => {
    resolve = resolvePromise;
  });

  return { promise, resolve };
}

describe('session end', () => {
  it('ends the session and clears cached account data on a protected 401', async () => {
    server.use(
      http.get(`${API}/modules`, () => HttpResponse.json({})),
      http.get(`${API}/auth/me`, () =>
        HttpResponse.json(businessError('INVALID_TOKEN', 'Invalid token'), { status: 401 }),
      ),
    );

    const store = createAppStore({
      auth: { status: 'authenticated', token: 'expired-jwt', user: teacher },
    });
    writeSessionToken('expired-jwt');

    await store.dispatch(kmsApi.endpoints.listModules.initiate()).unwrap();
    expect(Object.keys(store.getState().kmsApi.queries)).toHaveLength(1);

    const result = await store.dispatch(kmsApi.endpoints.getMe.initiate());
    const error = result.error as NormalizedApiError;

    expect(error.kind).toBe('business');
    expect(error.code).toBe('INVALID_TOKEN');
    expect(store.getState().auth).toEqual({ status: 'anonymous', token: null, user: null });
    expect(readSessionToken()).toBeNull();
    expect(
      Object.values(store.getState().kmsApi.queries).some((query) => query?.data !== undefined),
    ).toBe(false);
  });

  it('keeps the session data of a public login 401 untouched', async () => {
    server.use(
      http.post(`${API}/auth/login`, () =>
        HttpResponse.json(
          businessError('INCORRECT_CREDENTIALS', 'Invalid username or password'),
          { status: 401 },
        ),
      ),
    );

    writeSessionToken('existing-tab-jwt');
    const store = createAppStore();

    const result = await store.dispatch(
      kmsApi.endpoints.loginUser.initiate({ body: { username: 'teacher', password: 'wrong' } }),
    );
    const error = result.error as NormalizedApiError;

    expect(error.kind).toBe('business');
    expect(error.code).toBe('INCORRECT_CREDENTIALS');
    expect(store.getState().auth).toEqual({ status: 'anonymous', token: null, user: null });
    expect(readSessionToken()).toBe('existing-tab-jwt');
  });

  it('ignores a stale protected 401 from the previous session', async () => {
    const gate = deferred();
    let handlerStarted = false;
    let authorizationSent: string | null = null;

    server.use(
      http.get(`${API}/auth/me`, async ({ request }) => {
        authorizationSent = request.headers.get('authorization');
        handlerStarted = true;
        await gate.promise;
        return HttpResponse.json(
          businessError('INVALID_TOKEN', 'Invalid token'),
          { status: 401 },
        );
      }),
    );

    const store = createAppStore({
      auth: { status: 'authenticated', token: 'token-a', user: teacher },
    });
    writeSessionToken('token-a');

    const staleRequest = store.dispatch(kmsApi.endpoints.getMe.initiate());
    await vi.waitFor(() => expect(handlerStarted).toBe(true));

    store.dispatch(sessionVerified({ token: 'token-b', user: otherTeacher }));
    writeSessionToken('token-b');

    gate.resolve();
    await staleRequest;

    expect(authorizationSent).toBe('Bearer token-a');
    expect(store.getState().auth).toEqual({
      status: 'authenticated',
      token: 'token-b',
      user: otherTeacher,
    });
    expect(readSessionToken()).toBe('token-b');
  });

  it('does not retry or add extra requests when protected reads fail with 401', async () => {
    const requests: string[] = [];
    const unauthorized = () =>
      HttpResponse.json(businessError('AUTHENTICATION_REQUIRED', 'Authentication required'), {
        status: 401,
      });

    server.use(
      http.get(`${API}/auth/me`, ({ request }) => {
        requests.push(new URL(request.url).pathname);
        return unauthorized();
      }),
      http.get(`${API}/modules`, ({ request }) => {
        requests.push(new URL(request.url).pathname);
        return unauthorized();
      }),
    );

    const store = createAppStore({
      auth: { status: 'authenticated', token: 'expired-jwt', user: teacher },
    });
    writeSessionToken('expired-jwt');

    await Promise.all([
      store.dispatch(kmsApi.endpoints.getMe.initiate()),
      store.dispatch(kmsApi.endpoints.listModules.initiate()),
    ]);

    expect(requests.sort()).toEqual(['/auth/me', '/modules']);
    expect(store.getState().auth).toEqual({ status: 'anonymous', token: null, user: null });
    expect(readSessionToken()).toBeNull();
  });
});
