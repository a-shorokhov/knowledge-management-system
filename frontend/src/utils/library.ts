import type { StoredFileReference, StoredFileResponse } from '../redux/api';

export type LibraryFilter = 'all' | 'used' | 'unused';

const MIME_TYPE_LABELS: Readonly<Record<string, string>> = {
  'application/pdf': 'PDF',
  'text/plain': 'TXT',
  'text/csv': 'CSV',
  'image/png': 'PNG',
  'image/jpeg': 'JPG',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'DOCX',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'XLSX',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'PPTX',
};

/** Uppercase extension label used in the library meta line (PDF, CSV, …). */
export function storedFileTypeLabel(
  file: Pick<StoredFileResponse, 'original_filename' | 'mime_type'>,
): string {
  const filename = file.original_filename;
  const dot = filename.lastIndexOf('.');

  if (dot > 0 && dot < filename.length - 1) {
    const extension = filename.slice(dot + 1).toUpperCase();

    return extension === 'JPEG' ? 'JPG' : extension;
  }

  return MIME_TYPE_LABELS[file.mime_type] ?? 'FILE';
}

/** Formats bytes with the reference design's decimal point (`4.8 МБ`). */
export function formatStoredFileSize(bytes: number): string {
  const KB = 1024;
  const MB = 1024 * 1024;

  if (bytes >= MB) {
    const value = bytes / MB;
    const rounded =
      Math.abs(value - Math.round(value)) < 0.05
        ? String(Math.round(value))
        : value.toFixed(1);

    return `${rounded} МБ`;
  }

  if (bytes >= KB) {
    const value = bytes / KB;
    const rounded =
      Math.abs(value - Math.round(value)) < 0.05
        ? String(Math.round(value))
        : value.toFixed(1);

    return `${rounded} КБ`;
  }

  return `${String(bytes)} Б`;
}

/** Uses the calendar date part of an ISO timestamp without timezone conversion. */
export function formatStoredFileDate(createdAt: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(createdAt);

  if (!match) {
    return '—';
  }

  return `${match[3] ?? ''}.${match[2] ?? ''}.${match[1] ?? ''}`;
}

/** Russian usage label: «Не используется», «1 запуск», «2 запуска», «5 запусков». */
export function formatUsageCount(count: number): string {
  if (count <= 0) {
    return 'Не используется';
  }

  const mod10 = count % 10;
  const mod100 = count % 100;
  const word =
    mod10 === 1 && mod100 !== 11
      ? 'запуск'
      : mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)
        ? 'запуска'
        : 'запусков';

  return `${String(count)} ${word}`;
}

export function filterStoredFiles(
  files: readonly StoredFileResponse[],
  filter: LibraryFilter,
  search: string,
): StoredFileResponse[] {
  const query = search.trim().toLowerCase();

  return files.filter((file) => {
    const matchesFilter =
      filter === 'all' ||
      (filter === 'used' && file.usage_count > 0) ||
      (filter === 'unused' && file.usage_count === 0);
    const matchesSearch =
      query === '' || file.original_filename.toLowerCase().includes(query);

    return matchesFilter && matchesSearch;
  });
}

export interface AffectedLaunch {
  key: string;
  label: string;
}

/** Unique module/launch pairs from the references endpoint, preserving API order. */
export function uniqueAffectedLaunches(
  references: readonly StoredFileReference[],
): AffectedLaunch[] {
  const seen = new Set<string>();
  const launches: AffectedLaunch[] = [];

  for (const reference of references) {
    const key = `${String(reference.module_id)}:${String(reference.launch_id)}`;

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    launches.push({
      key,
      label: `${reference.module_title} • ${reference.launch_title}`,
    });
  }

  return launches;
}

export function suggestedMaterialTitle(filename: string): string {
  const dot = filename.lastIndexOf('.');

  if (dot > 0) {
    return filename.slice(0, dot);
  }

  return filename;
}
