import type { FetchArgs } from '@reduxjs/toolkit/query';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';

import { serializeLoginRequest } from '../../redux/api';
import { kmsApi } from '../../redux/api/kmsApi.generated';
import { createAppStore } from '../../redux/store';
import { writeSessionToken } from '../../utils/sessionToken';
import { server } from '../server';

const API = 'http://127.0.0.1:8000';

interface CapturedRequest {
  method: string;
  url: URL;
  contentType: string | null;
  authorization: string | null;
  body: string;
}

function captureRequests() {
  const requests: CapturedRequest[] = [];

  return {
    requests,
    async record(request: Request): Promise<void> {
      requests.push({
        method: request.method,
        url: new URL(request.url),
        contentType: request.headers.get('content-type'),
        authorization: request.headers.get('authorization'),
        body: await request.text(),
      });
    },
  };
}

function asFetchArgs(serialized: string | FetchArgs): FetchArgs {
  expect(typeof serialized).not.toBe('string');

  return serialized as FetchArgs;
}

describe('login form adapter', () => {
  it('URL-encodes username and password without leaking JSON or email', () => {
    const serialized = asFetchArgs(
      serializeLoginRequest({
        url: '/auth/login',
        method: 'POST',
        body: { username: 'teacher & sons=1', password: 'Пароль +&= 50%' },
      }),
    );

    expect(serialized.body).toBeTypeOf('string');
    expect(serialized.body).not.toContain('{');

    const form = new URLSearchParams(serialized.body as string);
    expect(form.get('username')).toBe('teacher & sons=1');
    expect(form.get('password')).toBe('Пароль +&= 50%');
    expect(form.has('email')).toBe(false);
    expect(serialized.headers).toBeInstanceOf(Headers);
    expect((serialized.headers as Headers).get('content-type')).toBe(
      'application/x-www-form-urlencoded',
    );
  });

  it('omits untouched optional credential fields instead of sending nulls', () => {
    const serialized = asFetchArgs(
      serializeLoginRequest({
        url: '/auth/login',
        method: 'POST',
        body: { username: 'teacher', password: 'Secret123', grant_type: null, client_id: null },
      }),
    );

    const form = new URLSearchParams(serialized.body as string);
    expect([...form.keys()].sort()).toEqual(['password', 'username']);
  });

  it('keeps explicitly provided optional credential fields', () => {
    const serialized = asFetchArgs(
      serializeLoginRequest({
        url: '/auth/login',
        method: 'POST',
        body: { username: 'teacher', password: 'Secret123', grant_type: 'password', scope: '' },
      }),
    );

    const form = new URLSearchParams(serialized.body as string);
    expect(form.get('grant_type')).toBe('password');
    expect(form.get('scope')).toBe('');
  });

  it('leaves requests other than login untouched', () => {
    const args: FetchArgs = { url: '/auth/me' };

    expect(serializeLoginRequest(args)).toBe(args);
  });
});

describe('wire format of public and protected auth calls', () => {
  it('logs in with URL-encoded credentials and no bearer header', async () => {
    const transport = captureRequests();
    writeSessionToken('stale-token-from-another-flow');

    server.use(
      http.post(`${API}/auth/login`, async ({ request }) => {
        await transport.record(request);
        return HttpResponse.json({ access_token: 'jwt-token', token_type: 'bearer' });
      }),
    );

    const store = createAppStore();
    const token = await store.dispatch(
      kmsApi.endpoints.loginUser.initiate({
        body: { username: 'teacher+qa@example.test', password: ' Pa ss&word=1+2% ' },
      }),
    ).unwrap();

    expect(token).toEqual({ access_token: 'jwt-token', token_type: 'bearer' });

    const [request] = transport.requests;
    expect(request?.method).toBe('POST');
    expect(request?.url.pathname).toBe('/auth/login');
    expect(request?.contentType).toBe('application/x-www-form-urlencoded');
    expect(request?.authorization).toBeNull();

    const form = new URLSearchParams(request?.body);
    expect(form.get('username')).toBe('teacher+qa@example.test');
    expect(form.get('password')).toBe(' Pa ss&word=1+2% ');
    expect(form.has('email')).toBe(false);
    expect(form.has('grant_type')).toBe(false);
  });

  it('registers with a JSON body and without a bearer header', async () => {
    const transport = captureRequests();
    writeSessionToken('stale-token-from-another-flow');

    server.use(
      http.post(`${API}/auth/register`, async ({ request }) => {
        await transport.record(request);
        return HttpResponse.json(
          { id: 11, username: 'teacher', email: 'teacher@example.test' },
          { status: 201 },
        );
      }),
    );

    const store = createAppStore();
    const user = await store.dispatch(
      kmsApi.endpoints.registerUser.initiate({
        userCreateRequest: {
          username: 'teacher',
          email: 'teacher@example.test',
          password: 'Secret123',
        },
      }),
    ).unwrap();

    expect(user).toEqual({ id: 11, username: 'teacher', email: 'teacher@example.test' });

    const [request] = transport.requests;
    expect(request?.url.pathname).toBe('/auth/register');
    expect(request?.contentType).toBe('application/json');
    expect(request?.authorization).toBeNull();
    expect(JSON.parse(request?.body ?? '')).toEqual({
      username: 'teacher',
      email: 'teacher@example.test',
      password: 'Secret123',
    });
  });

  it('sends the stored JWT as Authorization: Bearer on protected reads', async () => {
    const transport = captureRequests();
    writeSessionToken('tab-jwt');

    server.use(
      http.get(`${API}/auth/me`, async ({ request }) => {
        await transport.record(request);
        return HttpResponse.json({ id: 7, username: 'teacher', email: 'teacher@example.test' });
      }),
      http.get(`${API}/modules`, async ({ request }) => {
        await transport.record(request);
        return HttpResponse.json({});
      }),
    );

    const store = createAppStore();
    await store.dispatch(kmsApi.endpoints.getMe.initiate()).unwrap();
    await store.dispatch(kmsApi.endpoints.listModules.initiate()).unwrap();

    expect(transport.requests.map((request) => request.url.pathname)).toEqual([
      '/auth/me',
      '/modules',
    ]);
    expect(transport.requests.map((request) => request.authorization)).toEqual([
      'Bearer tab-jwt',
      'Bearer tab-jwt',
    ]);
    expect(transport.requests.every((request) => request.url.href.startsWith(`${API}/`))).toBe(true);
  });
});
