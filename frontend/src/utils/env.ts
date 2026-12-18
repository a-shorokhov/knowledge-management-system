/**
 * Resolves `VITE_API_URL` once at module load.
 *
 * Accepted forms:
 * - full origin/path: `https://kms.example.test/api`
 * - same-origin path: `/` or `/api`
 *
 * Trailing slashes are removed so RTK Query never emits double slashes.
 * Invalid configuration fails fast instead of issuing requests to a wrong host.
 */
export function resolveApiBaseUrl(rawValue: string | undefined): string {
  const raw = rawValue?.trim();

  if (!raw) {
    throw new Error(
      'VITE_API_URL не настроен. Укажите полный URL (http://127.0.0.1:8000) или путь от корня (/).',
    );
  }

  if (raw.startsWith('/')) {
    if (raw.startsWith('//')) {
      throw new Error('VITE_API_URL не должен быть protocol-relative путём (//host).');
    }

    return raw.replace(/\/+$/, '');
  }

  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(`VITE_API_URL должен быть абсолютным URL или путём от корня, получено: ${raw}`);
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`VITE_API_URL поддерживает только http(s), получено: ${parsed.protocol}`);
  }

  if (parsed.search || parsed.hash) {
    throw new Error('VITE_API_URL не должен содержать query-параметры или fragment.');
  }

  const path = parsed.pathname.replace(/\/+$/, '');

  return `${parsed.origin}${path}`;
}

export const API_BASE_URL = resolveApiBaseUrl(import.meta.env.VITE_API_URL);
