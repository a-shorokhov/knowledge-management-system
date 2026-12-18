import type {
  SeedLaunch,
  SeedMaterial,
  SeedModule,
  SeedSection,
  SeedSession,
  SeedToken,
  SeedUser,
} from './types';

export interface SeedConfig {
  apiUrl: string;
  username: string;
  email: string;
  password: string;
}

/** Disposable E2E credentials; they match frontend/e2e/e2e.env and are not secrets. */
export const DEFAULT_SEED_CONFIG: SeedConfig = {
  apiUrl: process.env.E2E_API_URL ?? 'http://127.0.0.1:18000',
  username: 'e2e-teacher',
  email: 'e2e-teacher@example.com',
  password: 'E2ePassword1',
};

export class SeedApiError extends Error {
  constructor(
    readonly status: number,
    readonly body: unknown,
    message: string,
  ) {
    super(message);
    this.name = 'SeedApiError';
  }
}

interface RequestOptions {
  method?: string;
  token?: string;
  json?: unknown;
  form?: URLSearchParams;
  multipart?: FormData;
  signal?: AbortSignal;
}

async function request<T>(config: SeedConfig, path: string, options: RequestOptions = {}): Promise<T> {
  const headers: Record<string, string> = { accept: 'application/json' };

  if (options.token) {
    headers.authorization = `Bearer ${options.token}`;
  }

  let body: string | URLSearchParams | FormData | undefined;

  if (options.json !== undefined) {
    headers['content-type'] = 'application/json';
    body = JSON.stringify(options.json);
  } else if (options.form) {
    headers['content-type'] = 'application/x-www-form-urlencoded';
    body = options.form.toString();
  } else if (options.multipart) {
    // Let fetch set the multipart boundary and part headers.
    body = options.multipart;
  }

  const response = await fetch(new URL(path, config.apiUrl), {
    method: options.method ?? (body ? 'POST' : 'GET'),
    headers,
    body,
    signal: options.signal,
  });

  const text = await response.text();
  const payload: unknown = text ? safeJson(text) : null;

  if (!response.ok) {
    throw new SeedApiError(response.status, payload, `${options.method ?? 'GET'} ${path} -> ${response.status}`);
  }

  return payload as T;
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function errorCode(error: unknown): string | null {
  if (error instanceof SeedApiError && typeof error.body === 'object' && error.body !== null) {
    const body = error.body as { error?: { ErrorCode?: unknown } };

    return typeof body.error?.ErrorCode === 'string' ? body.error.ErrorCode : null;
  }

  return null;
}

export async function registerUser(config: SeedConfig): Promise<void> {
  try {
    await request<SeedUser>(config, '/auth/register', {
      json: { username: config.username, email: config.email, password: config.password },
    });
  } catch (error) {
    const code = errorCode(error);

    // Idempotent seeding: the account may already exist in a reused stack.
    if (code === 'USER_ALREADY_EXISTS' || code === 'EMAIL_ALREADY_EXISTS') {
      return;
    }

    throw error;
  }
}

export async function login(config: SeedConfig): Promise<SeedSession> {
  const token = await request<SeedToken>(config, '/auth/login', {
    form: new URLSearchParams({ username: config.username, password: config.password }),
  });
  const user = await request<SeedUser>(config, '/auth/me', { token: token.access_token });

  return { token: token.access_token, user };
}

export interface ReadinessOptions {
  deadlineMs?: number;
  intervalMs?: number;
}

/**
 * Readiness is a successful authenticated read, not `/docs` returning 200:
 * register (idempotent) → login → `GET /auth/me`. Bounded deadline, no fixed sleeps.
 */
export async function waitForApiReady(config: SeedConfig, options: ReadinessOptions = {}): Promise<SeedSession> {
  const deadline = Date.now() + (options.deadlineMs ?? 240_000);
  const intervalMs = options.intervalMs ?? 1_000;
  let lastError: unknown = null;

  while (Date.now() < deadline) {
    try {
      await registerUser(config);

      return await login(config);
    } catch (error) {
      lastError = error;

      if (error instanceof SeedApiError && error.status >= 400 && error.status < 500) {
        const code = errorCode(error);

        if (code === 'INCORRECT_CREDENTIALS') {
          throw error;
        }
      }

      await new Promise((resolve) => setTimeout(resolve, intervalMs));
    }
  }

  throw new Error(`API не готов за отведённое время: ${describeError(lastError)}`);
}

function describeError(error: unknown): string {
  if (error instanceof SeedApiError) {
    return error.message;
  }

  return error instanceof Error ? error.message : String(error);
}

export async function createModule(
  config: SeedConfig,
  token: string,
  input: { title: string; description: string },
): Promise<SeedModule> {
  return request<SeedModule>(config, '/modules', { token, json: input });
}

export interface LaunchSeedInput {
  title: string;
  semester: string;
  year: number;
  status?: 'draft' | 'active' | 'completed';
  description?: string;
  starts_on?: string | null;
  ends_on?: string | null;
  participant_count?: number | null;
}

export async function createLaunch(
  config: SeedConfig,
  token: string,
  moduleId: number,
  input: LaunchSeedInput,
): Promise<SeedLaunch> {
  return request<SeedLaunch>(config, `/modules/${String(moduleId)}/launches`, { token, json: input });
}

export async function createSection(
  config: SeedConfig,
  token: string,
  launchId: number,
  input: { title: string; description?: string | null; position?: number },
): Promise<SeedSection> {
  return request<SeedSection>(config, `/launches/${String(launchId)}/sections`, { token, json: input });
}

export interface MaterialSeedInput {
  title: string;
  kind: SeedMaterial['kind'];
  filename: string;
  content: string;
  sectionId?: number | null;
  position?: number;
}

/** Multipart upload with an explicit part MIME; fetch owns the boundary header. */
export async function createMaterial(
  config: SeedConfig,
  token: string,
  launchId: number,
  input: MaterialSeedInput,
): Promise<SeedMaterial> {
  const form = new FormData();

  form.set('title', input.title);
  form.set('kind', input.kind);
  form.set('position', String(input.position ?? 0));

  if (input.sectionId != null) {
    form.set('section_id', String(input.sectionId));
  }

  form.set('file', new Blob([input.content], { type: 'text/plain' }), input.filename);

  return request<SeedMaterial>(config, `/launches/${String(launchId)}/materials`, { token, multipart: form });
}

export async function listMaterials(config: SeedConfig, token: string, launchId: number): Promise<SeedMaterial[]> {
  const map = await request<Record<string, SeedMaterial>>(config, `/launches/${String(launchId)}/materials`, {
    token,
  });

  return Object.values(map).sort((left, right) => left.position - right.position || left.id - right.id);
}

export interface SeedWorkspace {
  session: SeedSession;
  module: SeedModule;
  launch: SeedLaunch;
  sections: SeedSection[];
  materials: SeedMaterial[];
}

/**
 * API-only fixture for the copy/delete flows: one module, one source launch with
 * two sections and three materials (including a non-copyable `feedback` row).
 */
export async function seedWorkspace(config: SeedConfig = DEFAULT_SEED_CONFIG): Promise<SeedWorkspace> {
  const session = await waitForApiReady(config);
  const module = await createModule(config, session.token, {
    title: 'E2E модуль: вайб-кодинг',
    description: 'Модуль, созданный seed-хелпером для сквозных проверок.',
  });
  const launch = await createLaunch(config, session.token, module.id, {
    title: 'E2E запуск-источник',
    semester: 'autumn-2026',
    year: 2026,
    status: 'completed',
    description: 'Исходный запуск для проверки копирования.',
    starts_on: '2026-09-01',
    ends_on: '2026-10-31',
    participant_count: 12,
  });
  const firstSection = await createSection(config, session.token, launch.id, {
    title: 'E2E раздел: введение',
    position: 0,
  });
  const secondSection = await createSection(config, session.token, launch.id, {
    title: 'E2E раздел: практика',
    position: 1,
  });
  const plan = await createMaterial(config, session.token, launch.id, {
    title: 'E2E тематический план',
    kind: 'plan',
    filename: 'e2e-plan.txt',
    content: 'План модуля для сквозной проверки.',
    sectionId: firstSection.id,
    position: 0,
  });
  const reading = await createMaterial(config, session.token, launch.id, {
    title: 'E2E материал для чтения',
    kind: 'reading',
    filename: 'e2e-reading.txt',
    content: 'Материал для чтения.',
    sectionId: secondSection.id,
    position: 1,
  });
  const feedback = await createMaterial(config, session.token, launch.id, {
    title: 'E2E обратная связь',
    kind: 'feedback',
    filename: 'e2e-feedback.txt',
    content: 'Обратная связь не копируется.',
    position: 2,
  });

  return { session, module, launch, sections: [firstSection, secondSection], materials: [plan, reading, feedback] };
}
