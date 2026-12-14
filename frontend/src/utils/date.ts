const DATE_ONLY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

export interface DateOnlyParts {
  year: number;
  month: number;
  day: number;
}

const DAYS_PER_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

function daysInMonth(year: number, month: number): number {
  if (month !== 2) {
    return DAYS_PER_MONTH[month - 1] ?? 0;
  }

  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;

  return leap ? 29 : 28;
}

/**
 * Parses a contract date-only value (`YYYY-MM-DD`) as calendar parts without any
 * timezone conversion. A non date-only string or a non-existent calendar date is
 * rejected instead of being shifted.
 */
export function parseDateOnly(value: string | null | undefined): DateOnlyParts | null {
  if (!value) {
    return null;
  }

  const match = DATE_ONLY_PATTERN.exec(value);

  if (!match) {
    return null;
  }

  const [, rawYear, rawMonth, rawDay] = match;
  const year = Number(rawYear);
  const month = Number(rawMonth);
  const day = Number(rawDay);

  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) {
    return null;
  }

  return { year, month, day };
}

/** True for a real calendar date written as `YYYY-MM-DD`. */
export function isDateOnly(value: string | null | undefined): value is string {
  return parseDateOnly(value) !== null;
}

/** Calendar year of a date-only value; anything else has no year clue. */
export function dateOnlyYear(value: string | null | undefined): number | null {
  return parseDateOnly(value)?.year ?? null;
}

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

/**
 * Formats a contract date-only value as `ДД.ММ.ГГГГ` without timezone conversion.
 * Unknown or one-sided endpoints render as an em dash.
 */
export function formatDateOnly(value: string | null | undefined): string {
  const parts = parseDateOnly(value);

  if (!parts) {
    return '—';
  }

  return `${pad(parts.day)}.${pad(parts.month)}.${String(parts.year)}`;
}

export function formatDateRange(startsOn: string | null | undefined, endsOn: string | null | undefined): string {
  if (!startsOn && !endsOn) {
    return '—';
  }

  return `${formatDateOnly(startsOn)} – ${formatDateOnly(endsOn)}`;
}
