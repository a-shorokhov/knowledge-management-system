import { screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { formatDateOnly, formatDateRange } from '../../utils/date';
import { launchStatusLabel } from '../../utils/launch';
import { paths } from '../../routes/routes';
import { MODULE_ID, renderApp, serveModuleArea, SOURCE_LAUNCH_ID } from './a11yFixtures';

/** The Node environment timezone is only reachable through the runner's process. */
const runtimeEnv = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;
const ORIGINAL_TZ = runtimeEnv?.TZ;

function setTimezone(timeZone: string): void {
  if (!runtimeEnv) {
    throw new Error('process.env is unavailable; the timezone check needs the Node test runner');
  }

  runtimeEnv.TZ = timeZone;
}

function restoreTimezone(): void {
  if (runtimeEnv) {
    if (ORIGINAL_TZ === undefined) {
      delete runtimeEnv.TZ;
    } else {
      runtimeEnv.TZ = ORIGINAL_TZ;
    }
  }

  vi.resetModules();
}

afterEach(restoreTimezone);

describe('date, status and timezone formatting', () => {
  it('formats date-only values as ДД.ММ.ГГГГ without reordering digits', () => {
    expect(formatDateOnly('2026-03-01')).toBe('01.03.2026');
    expect(formatDateOnly('2028-02-29')).toBe('29.02.2028');
    expect(formatDateOnly('2026-12-31')).toBe('31.12.2026');
  });

  it('renders unknown or non date-only endpoints as an em dash', () => {
    expect(formatDateOnly(null)).toBe('—');
    expect(formatDateOnly(undefined)).toBe('—');
    expect(formatDateOnly('')).toBe('—');
    expect(formatDateOnly('2026-03-01T00:00:00Z')).toBe('—');
    expect(formatDateOnly('01.03.2026')).toBe('—');
  });

  it('composes a range and keeps one-sided ranges visible', () => {
    expect(formatDateRange('2026-03-01', '2026-03-15')).toBe('01.03.2026 – 15.03.2026');
    expect(formatDateRange('2026-03-01', null)).toBe('01.03.2026 – —');
    expect(formatDateRange(null, '2026-03-15')).toBe('— – 15.03.2026');
    expect(formatDateRange(null, null)).toBe('—');
  });

  it('formats date-only values identically in UTC+14 and UTC−11', async () => {
    setTimezone('Pacific/Kiritimati');
    vi.resetModules();
    const kiritimati = (await import('../../utils/date')).formatDateOnly('2026-03-01');

    setTimezone('Pacific/Midway');
    vi.resetModules();
    const midway = (await import('../../utils/date')).formatDateOnly('2026-03-01');

    expect(kiritimati).toBe('01.03.2026');
    expect(midway).toBe('01.03.2026');
  });

  it('maps the contract status enum to the Russian labels', () => {
    expect(launchStatusLabel('draft')).toBe('Черновик');
    expect(launchStatusLabel('active')).toBe('В процессе');
    expect(launchStatusLabel('completed')).toBe('Завершён');
  });

  it('renders table dates without timezone shifting outside UTC', async () => {
    setTimezone('Pacific/Kiritimati');
    serveModuleArea();
    renderApp(paths.launches(MODULE_ID, 'table'));

    const row = await screen.findByTestId(`launch-row-${SOURCE_LAUNCH_ID}`);
    expect(row).toHaveTextContent('01.03.2026 – 15.03.2026');
  });
});
