import type { SourceResponse } from '../redux/api';

export const MAX_QUESTION_LENGTH = 2000;

export const PROMPT_SUGGESTIONS = [
  'Какие требования к защите MVP и что вызывало трудности у студентов?',
  'Какие материалы нужно обновить к «Запуску 3»?',
  'Что повторялось в проблемах прошлых запусков модуля?',
] as const;

export const ALL_LAUNCHES_LABEL = 'Все запуски модуля';

export interface AssistantScopeSnapshot {
  moduleId: number;
  moduleTitle: string;
  launchId: number | null;
  launchTitle: string | null;
}

export function noSourcesMessage(moduleTitle: string, launchTitle: string | null): string {
  const scope = launchTitle ?? ALL_LAUNCHES_LABEL;

  return `В проиндексированных материалах выбранной области («${moduleTitle} • ${scope}») не нашлось фрагментов по этому запросу. Попробуйте расширить область поиска до «Все запуски модуля» или выбрать другой модуль.`;
}

export function sourceAnchorId(sourceId: string): string {
  const number = sourceId.replace(/^S/i, '');

  return `src-${number}`;
}

export function sourcePageLabel(
  source: Pick<
    SourceResponse,
    'page_number' | 'slide_number' | 'sheet_name' | 'cell_range' | 'chunk_index'
  >,
): string {
  if (source.page_number !== null) {
    return `Стр. ${String(source.page_number)}`;
  }

  if (source.slide_number !== null) {
    return `Слайд ${String(source.slide_number)}`;
  }

  if (source.sheet_name !== null && source.sheet_name.trim() !== '') {
    return source.cell_range !== null && source.cell_range.trim() !== ''
      ? `Лист ${source.sheet_name}, ${source.cell_range}`
      : `Лист ${source.sheet_name}`;
  }

  if (source.cell_range !== null && source.cell_range.trim() !== '') {
    return `Фрагмент ${source.cell_range}`;
  }

  return `Фрагмент ${String(source.chunk_index)}`;
}

export type AnswerSegment =
  | { type: 'text'; text: string }
  | { type: 'citation'; sourceId: string };

/**
 * Splits an answer into plain text and validated `[S1]` citation segments.
 * Unknown citation ids stay plain text, and the caller renders every text
 * segment through React rather than raw HTML.
 */
export function parseAnswerSegments(
  answer: string,
  knownSourceIds: ReadonlySet<string>,
): AnswerSegment[] {
  const segments: AnswerSegment[] = [];
  const pattern = /\[(S\d+)\]/g;
  let cursor = 0;

  for (const match of answer.matchAll(pattern)) {
    const index = match.index ?? 0;
    const token = match[0];
    const sourceId = match[1] ?? '';

    if (index > cursor) {
      segments.push({ type: 'text', text: answer.slice(cursor, index) });
    }

    if (knownSourceIds.has(sourceId)) {
      segments.push({ type: 'citation', sourceId });
    } else {
      segments.push({ type: 'text', text: token });
    }

    cursor = index + token.length;
  }

  if (cursor < answer.length) {
    segments.push({ type: 'text', text: answer.slice(cursor) });
  }

  return segments;
}
