/**
 * Checkout contents for the D6 meta tests (suite hygiene and matrix integrity).
 *
 * Vite's raw glob is used instead of the Node filesystem because the project's
 * `tsconfig.json` intentionally loads only `vite/client` and `vitest/globals`
 * typings. Glob keys are relative to this module, so `checkoutPath` resolves them
 * back to the repository-relative form used in documentation (`src/...`, `e2e/...`).
 */
const UNIT_SOURCES = import.meta.glob<string>('../../**/*.{ts,tsx}', {
  eager: true,
  query: '?raw',
  import: 'default',
});
const E2E_SOURCES = import.meta.glob<string>('../../../e2e/**/*.{ts,tsx}', {
  eager: true,
  query: '?raw',
  import: 'default',
});

/** Directory segments of this module inside the frontend checkout. */
const MODULE_DIRECTORY = ['src', 'test', 'cross-cutting'];

export function checkoutPath(globKey: string): string {
  const segments = [...MODULE_DIRECTORY];

  for (const segment of globKey.split('/')) {
    if (segment === '..') {
      segments.pop();
    } else if (segment !== '.') {
      segments.push(segment);
    }
  }

  return segments.join('/');
}

export function sortedSources(sources: Record<string, string>): [string, string][] {
  return Object.entries(sources).sort(([left], [right]) => left.localeCompare(right));
}

export const unitSources = UNIT_SOURCES;
export const e2eSources = E2E_SOURCES;

/** Vite excludes the module that declares a glob from its own results. */
const SELF_PATH = 'src/test/cross-cutting/repositorySources.ts';

export const unitPaths = [...new Set([...Object.keys(UNIT_SOURCES).map(checkoutPath), SELF_PATH])].sort();
export const e2ePaths = Object.keys(E2E_SOURCES).map(checkoutPath).sort();
