const DATE_ONLY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * Formats a contract date-only value as `ДД.ММ.ГГГГ` without timezone conversion.
 * Unknown or one-sided endpoints render as an em dash.
 */
export function formatDateOnly(value: string | null | undefined): string {
  if (!value) {
    return '—';
  }

  const match = DATE_ONLY_PATTERN.exec(value);

  if (!match) {
    return '—';
  }

  const [, year, month, day] = match;

  return `${day}.${month}.${year}`;
}

export function formatDateRange(startsOn: string | null | undefined, endsOn: string | null | undefined): string {
  if (!startsOn && !endsOn) {
    return '—';
  }

  return `${formatDateOnly(startsOn)} – ${formatDateOnly(endsOn)}`;
}
