import type { MaterialResponse, NoteResponse } from '../../redux/api';

export const MAX_UPLOAD_BYTES = 26_214_400;

export const MATERIAL_KIND_LABELS: Record<MaterialResponse['kind'], string> = {
  plan: 'Тематический план',
  presentation: 'Презентация',
  assignment: 'Задание',
  reading: 'Материал для чтения',
  feedback: 'Обратная связь',
  other: 'Прочее',
};

export const MATERIAL_KIND_OPTIONS = Object.entries(MATERIAL_KIND_LABELS).map(
  ([value, label]) => ({ value, label }),
);

export const NOTE_PRIORITY_LABELS: Record<NoteResponse['priority'], string> = {
  low: 'Низкий',
  medium: 'Средний',
  high: 'Высокий',
};

export const NOTE_STATUS_LABELS: Record<NoteResponse['status'], string> = {
  open: 'Открыта',
  in_progress: 'В работе',
  done: 'Решена',
};

export const NOTE_PRIORITY_OPTIONS = Object.entries(NOTE_PRIORITY_LABELS).map(
  ([value, label]) => ({ value, label }),
);

export const NOTE_STATUS_OPTIONS = Object.entries(NOTE_STATUS_LABELS).map(
  ([value, label]) => ({ value, label }),
);

export function formatFileSize(bytes: number): string {
  const KB = 1024;
  const MB = 1024 * 1024;

  if (bytes >= MB) {
    const value = bytes / MB;
    const rounded = Math.abs(value - Math.round(value)) < 0.05 ? String(Math.round(value)) : value.toFixed(1).replace('.', ',');

    return `${rounded} МБ`;
  }

  if (bytes >= KB) {
    const value = bytes / KB;
    const rounded = Math.abs(value - Math.round(value)) < 0.05 ? String(Math.round(value)) : value.toFixed(1).replace('.', ',');

    return `${rounded} КБ`;
  }

  return `${String(bytes)} Б`;
}

export function sortByPosition<T extends { id: number; position: number }>(items: readonly T[]): T[] {
  return [...items].sort((left, right) => left.position - right.position || left.id - right.id);
}

export function searchableText(value: string | null | undefined): string {
  return (value ?? '').toLowerCase();
}
