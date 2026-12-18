import { describe, expect, it } from 'vitest';

import matrixDocument from '../../../TEST_MATRIX.md?raw';
import { e2ePaths, unitPaths } from './repositorySources';

/**
 * The frozen matrix must stay truthful: every section the freeze gate relies on,
 * every reference screen, every zone and every test file on disk has to appear
 * in `TEST_MATRIX.md`, and every path it names has to exist.
 */
const KNOWN_PATHS = new Set([...unitPaths, ...e2ePaths]);

const REQUIRED_SECTIONS = [
  '## Screen coverage',
  '## Requirement coverage',
  '## Zone and file coverage',
  '## Commands',
  '## Fixture ownership',
  '## Expected pre-implementation failures',
  '## Frozen baseline',
  '## Manual and browser checks',
];

const REFERENCE_SCREENS = [
  '01-login.html',
  '02-modules.html',
  '03-launches-cards.html',
  '04-launches-table.html',
  '05-launch-menu-cards.html',
  '06-launch-menu-table.html',
  '07-copy-launch-fields.html',
  '08-copy-launch-materials.html',
  '09-copy-created.html',
];

const REQUIRED_COMMANDS = [
  'npm run test -- --run',
  'npm run typecheck',
  'npm run test:coverage',
  'npx playwright test --list',
  'npm run lint',
];

function testFilesOnDisk(): string[] {
  return [
    ...unitPaths.filter((path) => /\.test\.tsx?$/.test(path)),
    ...e2ePaths.filter((path) => /\.spec\.ts$/.test(path)),
  ].sort();
}

describe('TEST_MATRIX.md integrity', () => {
  it('keeps the sections the freeze gate reads', () => {
    const missing = REQUIRED_SECTIONS.filter((section) => !matrixDocument.includes(section));

    expect(missing).toEqual([]);
  });

  it('maps the nine reference screens and the six test zones', () => {
    const missingScreens = REFERENCE_SCREENS.filter((screen) => !matrixDocument.includes(screen));
    const missingZones = ['D1', 'D2', 'D3', 'D4', 'D5', 'D6'].filter(
      (zone) => !matrixDocument.includes(`| ${zone} |`),
    );

    expect(missingScreens).toEqual([]);
    expect(missingZones).toEqual([]);
  });

  it('lists every gate command', () => {
    const missing = REQUIRED_COMMANDS.filter((command) => !matrixDocument.includes(command));

    expect(missing).toEqual([]);
  });

  it('maps every test file on disk', () => {
    const unmapped = testFilesOnDisk().filter((file) => !matrixDocument.includes(file));

    expect(unmapped).toEqual([]);
  });

  it('names only paths that exist in the checkout', () => {
    const referenced = [...matrixDocument.matchAll(/(?:src|e2e)\/[\w./@-]+\.tsx?/g)].map((match) => match[0]);
    const absent = [...new Set(referenced)].filter((path) => !KNOWN_PATHS.has(path));

    expect(referenced.length).toBeGreaterThan(0);
    expect(absent).toEqual([]);
  });
});
