import { describe, expect, it } from 'vitest';

import packageJson from '../../../package.json';
import viteConfigSource from '../../../vite.config.ts?raw';
import { checkoutPath, e2eSources, sortedSources, unitSources } from './repositorySources';

/**
 * Suite hygiene: the frozen tests must be discoverable, unfocused, free of
 * arbitrary sleeps and free of CSS-selector or snapshot-only assertions.
 *
 * This file is excluded from its own scan; the rules it enforces are declared
 * here as data so the scan stays readable.
 */
const SELF = 'src/test/cross-cutting/testSuiteHygiene.test.ts';

const ZONE_DIRECTORIES = [
  'transport',
  'auth',
  'profile',
  'router',
  'modules',
  'launches',
  'copy',
  'cross-cutting',
];

interface Rule {
  label: string;
  pattern: RegExp;
}

const FOCUS_OR_SKIP_RULES: Rule[] = [
  { label: 'focused test', pattern: /\.only\s*\(/ },
  { label: 'skipped test', pattern: /\.skip\s*\(/ },
  { label: 'focused describe', pattern: /\bfdescribe\s*\(/ },
  { label: 'focused test', pattern: /\bfit\s*\(/ },
  { label: 'skipped describe', pattern: /\bxdescribe\s*\(/ },
  { label: 'skipped test', pattern: /\bxit\s*\(/ },
  { label: 'todo test', pattern: /\btest\.todo\s*\(/ },
];

const SNAPSHOT_RULES: Rule[] = [
  { label: 'file snapshot', pattern: /toMatchSnapshot\s*\(/ },
  { label: 'inline snapshot', pattern: /toMatchInlineSnapshot\s*\(/ },
];

const SELECTOR_RULES: Rule[] = [
  { label: 'DOM selector query', pattern: /querySelector(?:All)?\s*\(/ },
  { label: 'class-name assertion', pattern: /\.className\b/ },
  { label: 'class list assertion', pattern: /classList\s*\./ },
];

const SLEEP_RULES: Rule[] = [
  { label: 'fixed unit-test sleep', pattern: /setTimeout\s*\([^)]*,\s*[1-9]\d*\s*\)/ },
];

const BROWSER_SLEEP_RULES: Rule[] = [{ label: 'fixed browser wait', pattern: /waitForTimeout\s*\(/ }];

type SourceMap = Record<string, string>;

function violations(sources: SourceMap, rules: Rule[], excludeSelf = false): string[] {
  return sortedSources(sources).flatMap(([globKey, source]) => {
    const path = checkoutPath(globKey);

    if (excludeSelf && path === SELF) {
      return [];
    }

    return rules.flatMap((rule) => (rule.pattern.test(source) ? [`${path}: ${rule.label}`] : []));
  });
}

describe('frozen test suite hygiene', () => {
  it('contains no focused, skipped or todo tests', () => {
    expect(violations(unitSources, FOCUS_OR_SKIP_RULES, true)).toEqual([]);
    expect(violations(e2eSources, FOCUS_OR_SKIP_RULES)).toEqual([]);
  });

  it('contains no snapshot-only assertions', () => {
    expect(violations(unitSources, SNAPSHOT_RULES, true)).toEqual([]);
  });

  it('queries by role, label or stable test id instead of CSS selectors', () => {
    expect(violations(unitSources, SELECTOR_RULES, true)).toEqual([]);
  });

  it('waits with assertions instead of fixed sleeps', () => {
    expect(violations(unitSources, SLEEP_RULES, true)).toEqual([]);
    expect(violations(e2eSources, BROWSER_SLEEP_RULES)).toEqual([]);
  });

  it('gives every collected unit test file at least one test', () => {
    const testFiles = sortedSources(unitSources).filter(([globKey]) =>
      /\.test\.tsx?$/.test(globKey),
    );
    const empty = testFiles.filter(([, source]) => !/\b(?:it|test)\s*\(/.test(source));

    expect(testFiles.length).toBeGreaterThan(0);
    expect(empty.map(([globKey]) => checkoutPath(globKey))).toEqual([]);
  });

  it('gives every Playwright spec at least one test and keeps Vitest out of e2e/', () => {
    const specs = sortedSources(e2eSources).filter(([globKey]) => /\.spec\.ts$/.test(globKey));
    const empty = specs.filter(([, source]) => !/\btest\s*\(/.test(source));

    expect(specs.length).toBeGreaterThan(0);
    expect(empty.map(([globKey]) => checkoutPath(globKey))).toEqual([]);
    expect(viteConfigSource).toContain("'e2e/**'");
    expect(viteConfigSource).toContain("setupFiles: ['./src/test/setup.ts']");
  });

  it('keeps the D zone directories and the gate scripts in place', () => {
    const zoneDirectories = new Set(
      Object.keys(unitSources).map((globKey) => checkoutPath(globKey).split('/')[2] ?? ''),
    );

    for (const zone of ZONE_DIRECTORIES) {
      expect(zoneDirectories.has(zone)).toBe(true);
    }

    expect(packageJson.scripts['test']).toBe('vitest');
    expect(packageJson.scripts['test:coverage']).toBe('vitest run --coverage');
    expect(packageJson.scripts['typecheck']).toContain('tsc -p tsconfig.json');
    expect(packageJson.scripts['e2e']).toBe('playwright test');
  });
});
