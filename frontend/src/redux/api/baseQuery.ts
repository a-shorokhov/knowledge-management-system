import { fetchBaseQuery, type BaseQueryFn, type FetchArgs } from '@reduxjs/toolkit/query';

import type { LoginUserApiArg } from './kmsApi.generated';
import { sessionCleared } from '../slices/authSlice';
import { API_BASE_URL } from '../../utils/env';
import { normalizeApiError, type NormalizedApiError } from '../../utils/errors';
import { clearSessionToken, readSessionToken } from '../../utils/sessionToken';

/**
 * Typed transport seam: one `fetchBaseQuery` instance, JWT attachment, and
 * error normalisation. Screens consume `NormalizedApiError`, never raw bodies.
 */
export type KmsBaseQueryError = NormalizedApiError;

export type KmsBaseQuery = BaseQueryFn<string | FetchArgs, unknown, KmsBaseQueryError>;

const LOGIN_URL = '/auth/login';
const PUBLIC_URLS: readonly string[] = [LOGIN_URL, '/auth/register'];

const rawBaseQuery = fetchBaseQuery({
  baseUrl: API_BASE_URL,
  prepareHeaders: (headers) => {
    const token = readSessionToken();

    if (token) {
      headers.set('authorization', `Bearer ${token}`);
    }

    return headers;
  },
});

function isPublicRequest(url: string): boolean {
  return PUBLIC_URLS.some((publicUrl) => url === publicUrl || url.startsWith(`${publicUrl}/`));
}

type RequestHeaders = FetchArgs['headers'];

function withFormContentType(headers: RequestHeaders): Headers {
  const result = new Headers();

  if (headers instanceof Headers) {
    headers.forEach((value, key) => result.set(key, value));
  } else if (Array.isArray(headers)) {
    for (const entry of headers) {
      const [key, value] = entry;

      if (key !== undefined && value !== undefined) {
        result.set(key, value);
      }
    }
  } else if (headers) {
    for (const [key, value] of Object.entries(headers)) {
      if (typeof value === 'string') {
        result.set(key, value);
      }
    }
  }

  result.set('content-type', 'application/x-www-form-urlencoded');

  return result;
}

/**
 * The canonical contract declares the login body as
 * `application/x-www-form-urlencoded`, but the generator emits a plain object and
 * RTK Query would serialise it as JSON. This narrow adapter rewrites only that
 * one request at the transport boundary.
 */
export function serializeLoginRequest(args: string | FetchArgs): string | FetchArgs {
  if (typeof args === 'string' || args.url !== LOGIN_URL) {
    return args;
  }

  const body = (args.body ?? {}) as Partial<LoginUserApiArg['body']>;
  const form = new URLSearchParams();

  form.set('username', body.username ?? '');
  form.set('password', body.password ?? '');

  if (body.grant_type != null) {
    form.set('grant_type', body.grant_type);
  }

  if (body.scope != null) {
    form.set('scope', body.scope);
  }

  if (body.client_id != null) {
    form.set('client_id', body.client_id);
  }

  if (body.client_secret != null) {
    form.set('client_secret', body.client_secret);
  }

  return { ...args, body: form.toString(), headers: withFormContentType(args.headers) };
}

export const kmsBaseQuery: KmsBaseQuery = async (args, api, extraOptions) => {
  const result = await rawBaseQuery(serializeLoginRequest(args), api, extraOptions);

  if (result.error) {
    const error = normalizeApiError(result.error);
    const url = typeof args === 'string' ? args : args.url;

    // Protected 401 ends the session; a rejected login stays on the form.
    if (error.httpStatus === 401 && !isPublicRequest(url)) {
      clearSessionToken();
      api.dispatch(sessionCleared());
    }

    return { error };
  }

  return { data: result.data };
};
