import { randomUUID } from 'node:crypto';

import { waitForApiReady, type SeedConfig } from './api';
import type { SeedLaunch, SeedMaterial, SeedModule, SeedSession, SeedUser } from './types';

/**
 * API-side fixtures and assertions for the browser suite.
 *
 * Every test owns a freshly registered account, so the collections it reads and
 * asserts through the REST API only contain that test's seeded rows. No global
 * cleanup or fixed shared account is required, and tests stay independent when
 * the disposable stack is reused.
 */

export interface IsolatedAccount {
  config: SeedConfig;
  session: SeedSession;
  token: string;
  user: SeedUser;
}

export type SeedModuleMap = Record<string, SeedModule>;
export type SeedLaunchMap = Record<string, SeedLaunch>;
export type SeedMaterialMap = Record<string, SeedMaterial>;

export class SeedAssertionError extends Error {
  constructor(
    readonly status: number,
    readonly body: unknown,
    message: string,
  ) {
    super(message);
    this.name = 'SeedAssertionError';
  }
}

/** Registers a unique account and waits for authenticated API readiness. */
export async function createIsolatedAccount(): Promise<IsolatedAccount> {
  const suffix = randomUUID().replace(/-/g, '').slice(0, 20);
  const config: SeedConfig = {
    apiUrl: process.env.E2E_API_URL ?? 'http://127.0.0.1:18000',
    username: `e2e${suffix}`,
    email: `e2e${suffix}@example.com`,
    password: 'E2ePassword1',
  };
  const session = await waitForApiReady(config, { deadlineMs: 60_000, intervalMs: 500 });

  return { config, session, token: session.token, user: session.user };
}

interface ApiRequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  token?: string;
  json?: unknown;
  /** Non-2xx statuses that are expected; the body is returned instead of thrown. */
  allowStatuses?: readonly number[];
}

async function apiRequest<T>(
  account: IsolatedAccount,
  path: string,
  options: ApiRequestOptions = {},
): Promise<{ status: number; data: T }> {
  const headers: Record<string, string> = { accept: 'application/json' };
  const token = options.token ?? account.token;

  if (token) {
    headers.authorization = `Bearer ${token}`;
  }

  let body: string | undefined;

  if (options.json !== undefined) {
    headers['content-type'] = 'application/json';
    body = JSON.stringify(options.json);
  }

  const response = await fetch(new URL(path, account.config.apiUrl), {
    method: options.method ?? (body ? 'POST' : 'GET'),
    headers,
    body,
  });
  const text = await response.text();
  const data = (text ? JSON.parse(text) : null) as T;

  if (!response.ok && !(options.allowStatuses ?? []).includes(response.status)) {
    throw new SeedAssertionError(
      response.status,
      data,
      `${options.method ?? 'GET'} ${path} -> ${response.status}`,
    );
  }

  return { status: response.status, data };
}

export async function listModules(account: IsolatedAccount): Promise<SeedModuleMap> {
  const { data } = await apiRequest<SeedModuleMap>(account, '/modules');

  return data;
}

export async function listLaunches(account: IsolatedAccount, moduleId: number): Promise<SeedLaunchMap> {
  const { data } = await apiRequest<SeedLaunchMap>(account, `/modules/${String(moduleId)}/launches`);

  return data;
}

export async function listMaterials(account: IsolatedAccount, launchId: number): Promise<SeedMaterialMap> {
  const { data } = await apiRequest<SeedMaterialMap>(account, `/launches/${String(launchId)}/materials`);

  return data;
}

export async function getModuleOrNull(account: IsolatedAccount, moduleId: number): Promise<SeedModule | null> {
  const { status, data } = await apiRequest<SeedModule>(account, `/modules/${String(moduleId)}`, {
    allowStatuses: [404],
  });

  return status === 404 ? null : data;
}

export async function getLaunchOrNull(account: IsolatedAccount, launchId: number): Promise<SeedLaunch | null> {
  const { status, data } = await apiRequest<SeedLaunch>(account, `/launches/${String(launchId)}`, {
    allowStatuses: [404],
  });

  return status === 404 ? null : data;
}
