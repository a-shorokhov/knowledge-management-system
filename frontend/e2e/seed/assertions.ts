import { randomUUID } from 'node:crypto';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';

import { waitForApiReady, type SeedConfig } from './api';
import type {
  SeedDownloadResponse,
  SeedLaunch,
  SeedLaunchDesign,
  SeedLaunchReflection,
  SeedMaterial,
  SeedModule,
  SeedNote,
  SeedSection,
  SeedSession,
  SeedStoredFile,
  SeedStoredFileReference,
  SeedUser,
} from './types';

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
export type SeedSectionMap = Record<string, SeedSection>;
export type SeedMaterialMap = Record<string, SeedMaterial>;
export type SeedNoteMap = Record<string, SeedNote>;
export type SeedStoredFileMap = Record<string, SeedStoredFile>;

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

export interface ApiRequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  token?: string;
  json?: unknown;
  multipart?: FormData;
  /** Non-2xx statuses that are expected; the body is returned instead of thrown. */
  allowStatuses?: readonly number[];
}

function parseBody(text: string): unknown {
  if (!text) {
    return null;
  }

  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/**
 * One authenticated REST call. Every non-2xx status must be named explicitly in
 * `allowStatuses`, so unexpected failures cannot silently pass an assertion.
 */
export async function apiCall<T>(
  account: IsolatedAccount,
  path: string,
  options: ApiRequestOptions = {},
): Promise<{ status: number; data: T }> {
  const headers: Record<string, string> = { accept: 'application/json' };
  const token = options.token ?? account.token;

  if (token) {
    headers.authorization = `Bearer ${token}`;
  }

  let body: string | FormData | undefined;

  if (options.json !== undefined) {
    headers['content-type'] = 'application/json';
    body = JSON.stringify(options.json);
  } else if (options.multipart) {
    body = options.multipart;
  }

  const response = await fetch(new URL(path, account.config.apiUrl), {
    method: options.method ?? (body ? 'POST' : 'GET'),
    headers,
    body,
  });
  const text = await response.text();
  const data = parseBody(text) as T;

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
  const { data } = await apiCall<SeedModuleMap>(account, '/modules');

  return data;
}

export async function listLaunches(account: IsolatedAccount, moduleId: number): Promise<SeedLaunchMap> {
  const { data } = await apiCall<SeedLaunchMap>(account, `/modules/${String(moduleId)}/launches`);

  return data;
}

export async function listSections(account: IsolatedAccount, launchId: number): Promise<SeedSectionMap> {
  const { data } = await apiCall<SeedSectionMap>(account, `/launches/${String(launchId)}/sections`);

  return data;
}

export async function listMaterials(account: IsolatedAccount, launchId: number): Promise<SeedMaterialMap> {
  const { data } = await apiCall<SeedMaterialMap>(account, `/launches/${String(launchId)}/materials`);

  return data;
}

export async function listNotes(account: IsolatedAccount, launchId: number): Promise<SeedNoteMap> {
  const { data } = await apiCall<SeedNoteMap>(account, `/launches/${String(launchId)}/notes`);

  return data;
}

export async function listStoredFiles(account: IsolatedAccount): Promise<SeedStoredFileMap> {
  const { data } = await apiCall<SeedStoredFileMap>(account, '/stored-files');

  return data;
}

export async function getModuleOrNull(account: IsolatedAccount, moduleId: number): Promise<SeedModule | null> {
  const { status, data } = await apiCall<SeedModule>(account, `/modules/${String(moduleId)}`, {
    allowStatuses: [404],
  });

  return status === 404 ? null : data;
}

export async function getLaunchOrNull(account: IsolatedAccount, launchId: number): Promise<SeedLaunch | null> {
  const { status, data } = await apiCall<SeedLaunch>(account, `/launches/${String(launchId)}`, {
    allowStatuses: [404],
  });

  return status === 404 ? null : data;
}

export async function getSectionOrNull(account: IsolatedAccount, sectionId: number): Promise<SeedSection | null> {
  const { status, data } = await apiCall<SeedSection>(account, `/sections/${String(sectionId)}`, {
    allowStatuses: [404],
  });

  return status === 404 ? null : data;
}

export async function getMaterialOrNull(account: IsolatedAccount, materialId: number): Promise<SeedMaterial | null> {
  const { status, data } = await apiCall<SeedMaterial>(account, `/materials/${String(materialId)}`, {
    allowStatuses: [404],
  });

  return status === 404 ? null : data;
}

export async function getNoteOrNull(account: IsolatedAccount, noteId: number): Promise<SeedNote | null> {
  const { status, data } = await apiCall<SeedNote>(account, `/notes/${String(noteId)}`, {
    allowStatuses: [404],
  });

  return status === 404 ? null : data;
}

export async function getStoredFileOrNull(
  account: IsolatedAccount,
  fileId: number,
): Promise<SeedStoredFile | null> {
  const { status, data } = await apiCall<SeedStoredFile>(account, `/stored-files/${String(fileId)}`, {
    allowStatuses: [404],
  });

  return status === 404 ? null : data;
}

export async function getLaunchDesign(account: IsolatedAccount, launchId: number): Promise<SeedLaunchDesign> {
  const { data } = await apiCall<SeedLaunchDesign>(account, `/launches/${String(launchId)}/design`);

  return data;
}

export async function getLaunchDesignOrNull(
  account: IsolatedAccount,
  launchId: number,
): Promise<SeedLaunchDesign | null> {
  const { status, data } = await apiCall<SeedLaunchDesign>(account, `/launches/${String(launchId)}/design`, {
    allowStatuses: [404],
  });

  return status === 404 ? null : data;
}

export async function getLaunchReflection(
  account: IsolatedAccount,
  launchId: number,
): Promise<SeedLaunchReflection> {
  const { data } = await apiCall<SeedLaunchReflection>(account, `/launches/${String(launchId)}/reflection`);

  return data;
}

export async function getLaunchReflectionOrNull(
  account: IsolatedAccount,
  launchId: number,
): Promise<SeedLaunchReflection | null> {
  const { status, data } = await apiCall<SeedLaunchReflection>(account, `/launches/${String(launchId)}/reflection`, {
    allowStatuses: [404],
  });

  return status === 404 ? null : data;
}

export async function listStoredFileReferences(
  account: IsolatedAccount,
  fileId: number,
): Promise<SeedStoredFileReference[]> {
  const { data } = await apiCall<SeedStoredFileReference[]>(
    account,
    `/stored-files/${String(fileId)}/references`,
  );

  return data;
}

export async function getMaterialDownload(
  account: IsolatedAccount,
  materialId: number,
): Promise<SeedDownloadResponse> {
  const { data } = await apiCall<SeedDownloadResponse>(account, `/materials/${String(materialId)}/download`);

  return data;
}

export async function getStoredFileDownload(
  account: IsolatedAccount,
  fileId: number,
): Promise<SeedDownloadResponse> {
  const { data } = await apiCall<SeedDownloadResponse>(account, `/stored-files/${String(fileId)}/download`);

  return data;
}

export interface PresignedObjectResponse {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  bytes: Buffer;
  text: string;
}

/**
 * Fetches a presigned Garage URL without cookies or auth headers and returns the
 * real bytes. The API signs URLs with its internal `garage:3900` hostname; keep
 * that Host header for SigV4 and connect to the host-published Garage port (or
 * the optional E2E_GARAGE_URL override) from the test process.
 */
export async function fetchPresignedObject(url: string): Promise<PresignedObjectResponse> {
  const target = new URL(url);
  const defaultPort = target.protocol === 'https:' ? '443' : '80';
  let connectHost = target.hostname;
  let connectPort = target.port || defaultPort;
  const override = process.env.E2E_GARAGE_URL ?? process.env.E2E_S3_PUBLIC_URL;

  if (override) {
    const parsed = new URL(override);
    connectHost = parsed.hostname;
    connectPort = parsed.port || (parsed.protocol === 'https:' ? '443' : '80');
  } else if (target.hostname === 'garage') {
    connectHost = process.env.E2E_GARAGE_HOST ?? '127.0.0.1';
    connectPort = process.env.E2E_GARAGE_PORT ?? (target.port || '3900');
  }

  const requestFn = target.protocol === 'https:' ? httpsRequest : httpRequest;

  return new Promise<PresignedObjectResponse>((resolve, reject) => {
    const req = requestFn(
      {
        hostname: connectHost,
        port: Number(connectPort),
        path: `${target.pathname}${target.search}`,
        method: 'GET',
        headers: {
          host: target.host,
          accept: '*/*',
        },
      },
      (res) => {
        const chunks: Buffer[] = [];

        res.on('data', (chunk: Buffer | string) => {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        });
        res.on('end', () => {
          const bytes = Buffer.concat(chunks);

          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            bytes,
            text: bytes.toString('utf8'),
          });
        });
      },
    );

    req.on('error', (error) => {
      reject(
        new Error(
          `Не удалось получить presigned URL ${target.href} через ${connectHost}:${connectPort}: ${error.message}`,
        ),
      );
    });
    req.end();
  });
}
