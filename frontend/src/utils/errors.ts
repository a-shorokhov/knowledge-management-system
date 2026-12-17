/**
 * Transport error normalisation.
 *
 * The contract has three error shapes (see docs/api-contract.md §4):
 * - business `{ error: { ErrorCode, ErrorMessage, ErrorField, ErrorContext } }`
 * - validation `{ detail: [{ loc, msg, type }] }`
 * - transport `{ detail: "<string>" }`
 *
 * `422` can carry either business or validation bodies, so shapes are detected
 * by structure rather than by status code alone. Raw payloads never reach the
 * UI: callers receive a typed value with Russian copy and typed context.
 */
export type ApiErrorKind =
  | 'business'
  | 'validation'
  | 'transport'
  | 'network'
  | 'parsing'
  | 'unknown';

export type ErrorContextValue = string | number | boolean | null | string[] | number[];

export interface FieldIssue {
  /** Last string segment of `loc`/`ErrorField`, or null for form-level issues. */
  field: string | null;
  message: string;
}

export interface NormalizedApiError {
  kind: ApiErrorKind;
  httpStatus: number | null;
  code: string | null;
  /** User-facing Russian message. Always present. */
  message: string;
  field: string | null;
  context: Record<string, ErrorContextValue> | null;
  issues: FieldIssue[];
}

/** Russian copy for business codes the UI can act on. Unknown codes fall back. */
export const BUSINESS_ERROR_MESSAGES: Record<string, string> = {
  USER_ALREADY_EXISTS: 'Пользователь с таким именем уже существует',
  EMAIL_ALREADY_EXISTS: 'Эта электронная почта уже используется',
  INCORRECT_CREDENTIALS: 'Неверный логин или пароль',
  INVALID_TOKEN: 'Сессия истекла, войдите снова',
  AUTHENTICATION_REQUIRED: 'Требуется вход в аккаунт',
  ACCOUNT_ACCESS_DENIED: 'Недостаточно прав для этого аккаунта',
  MODULE_NOT_FOUND: 'Модуль не найден',
  LAUNCH_NOT_FOUND: 'Запуск не найден',
  SECTION_NOT_FOUND: 'Раздел не найден',
  SECTION_NOT_FOUND_IN_LAUNCH: 'Раздел не относится к этому запуску',
  MATERIAL_NOT_FOUND: 'Материал не найден',
  NOTE_NOT_FOUND: 'Заметка не найдена',
  FILE_NOT_FOUND: 'Файл не найден',
  INVALID_LAUNCH_DATES: 'Дата окончания не может быть раньше даты начала',
  INVALID_LAUNCH_SEMESTER: 'Семестр не соответствует году запуска',
  MATERIAL_NOT_COPYABLE: 'Материал обратной связи нельзя скопировать',
  MATERIAL_NOT_FOUND_IN_LAUNCH: 'Выбранный материал не найден в исходном запуске',
  FILE_TOO_LARGE: 'Файл больше 25 МБ',
  UNSUPPORTED_FILE_TYPE: 'Этот тип файла не поддерживается',
  EMPTY_FILE: 'Файл пустой',
  FILE_IN_USE: 'Файл используется другой записью',
  FILE_DELETION_PENDING: 'Файл помечен на удаление и недоступен для прикрепления',
  STORAGE_DELETION_PENDING: 'Файл помечен на удаление, объект ещё не удалён',
  FILE_RECORD_DELETION_PENDING: 'Объект удалён, но запись файла ещё не удалена',
  FILE_DELETION_START_FAILED: 'Не удалось начать удаление файла',
  FILE_STORAGE_NOT_CONFIGURED: 'Хранилище файлов не настроено',
  FILE_DELETION_CONFLICT: 'Удаление файла конфликтует с другим изменением',
  FILE_CLEANUP_FAILED: 'Ресурс удалён, но очистка файлов не завершена',
  DELETED_MATERIAL_CLEANUP_FAILED: 'Материал удалён, но очистка файла не завершена',
  REPLACED_FILE_CLEANUP_FAILED: 'Файл заменён, но очистка прежнего файла не завершена',
  MATERIAL_DELETION_FAILED: 'Не удалось удалить материал',
  CONTENT_DELETION_FAILED: 'Не удалось удалить ресурс',
  RELATED_DATA_CHANGED: 'Данные изменились, обновите страницу и повторите',
  AI_NOT_CONFIGURED: 'ИИ недоступен в этой конфигурации',
  AI_UNAVAILABLE: 'ИИ временно недоступен',
  AI_TIMEOUT: 'ИИ не ответил вовремя',
};

const FALLBACK_MESSAGES: Record<Exclude<ApiErrorKind, 'business'>, string> = {
  validation: 'Проверьте заполнение формы',
  transport: 'Сервер не смог обработать запрос',
  network: 'Не удалось связаться с сервером. Проверьте подключение и повторите',
  parsing: 'Сервер вернул неожиданный ответ. Повторите попытку',
  unknown: 'Произошла ошибка. Повторите попытку',
};

interface ErrorDetailBody {
  ErrorCode: string;
  ErrorMessage: string;
  ErrorField: string | null;
  ErrorContext: Record<string, unknown> | null;
}

interface ValidationItemBody {
  loc: (string | number)[];
  msg: string;
  type: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isErrorEnvelope(data: unknown): data is { error: ErrorDetailBody } {
  if (!isRecord(data) || !isRecord(data.error)) {
    return false;
  }

  const detail = data.error;

  return typeof detail.ErrorCode === 'string' && typeof detail.ErrorMessage === 'string';
}

function isValidationBody(data: unknown): data is { detail: ValidationItemBody[] } {
  return isRecord(data) && Array.isArray(data.detail);
}

function isTransportBody(data: unknown): data is { detail: string } {
  return isRecord(data) && typeof data.detail === 'string';
}

function normalizeContext(value: Record<string, unknown> | null): Record<string, ErrorContextValue> | null {
  if (!value) {
    return null;
  }

  const context: Record<string, ErrorContextValue> = {};

  for (const [key, item] of Object.entries(value)) {
    if (
      typeof item === 'string' ||
      typeof item === 'number' ||
      typeof item === 'boolean' ||
      item === null
    ) {
      context[key] = item;
      continue;
    }

    if (Array.isArray(item) && item.every((entry) => typeof entry === 'string' || typeof entry === 'number')) {
      context[key] = item as string[] | number[];
    }
  }

  return context;
}

function lastLocSegment(loc: (string | number)[]): string | null {
  const last = loc[loc.length - 1];

  return typeof last === 'string' ? last : null;
}

/**
 * Normalises an RTK Query error value (`FetchBaseQueryError` or an already
 * normalised value) into the shape the UI renders.
 */
export function normalizeApiError(raw: unknown): NormalizedApiError {
  if (isRecord(raw) && typeof raw.kind === 'string' && typeof raw.message === 'string') {
    return raw as unknown as NormalizedApiError;
  }

  if (!isRecord(raw)) {
    return {
      kind: 'unknown',
      httpStatus: null,
      code: null,
      message: FALLBACK_MESSAGES.unknown,
      field: null,
      context: null,
      issues: [],
    };
  }

  const status = raw.status;

  if (status === 'FETCH_ERROR' || status === 'TIMEOUT_ERROR') {
    return {
      kind: 'network',
      httpStatus: null,
      code: null,
      message: FALLBACK_MESSAGES.network,
      field: null,
      context: null,
      issues: [],
    };
  }

  if (status === 'PARSING_ERROR') {
    return {
      kind: 'parsing',
      httpStatus: typeof raw.originalStatus === 'number' ? raw.originalStatus : null,
      code: null,
      message: FALLBACK_MESSAGES.parsing,
      field: null,
      context: null,
      issues: [],
    };
  }

  if (typeof status !== 'number') {
    return {
      kind: 'unknown',
      httpStatus: null,
      code: null,
      message: FALLBACK_MESSAGES.unknown,
      field: null,
      context: null,
      issues: [],
    };
  }

  const data = raw.data;

  if (isErrorEnvelope(data)) {
    const detail = data.error;
    const field = detail.ErrorField ?? null;
    const knownMessage = BUSINESS_ERROR_MESSAGES[detail.ErrorCode];
    const rawMessage = typeof detail.ErrorMessage === 'string' ? detail.ErrorMessage : '';
    // Known codes keep the safe Russian mapping unless the server already sent
    // a Russian contractual ErrorMessage (e.g. more specific variant copy).
    const message = knownMessage
      ? /[А-Яа-яЁё]/.test(rawMessage)
        ? rawMessage
        : knownMessage
      : rawMessage || FALLBACK_MESSAGES.unknown;

    return {
      kind: 'business',
      httpStatus: status,
      code: detail.ErrorCode,
      message,
      field,
      context: normalizeContext(detail.ErrorContext),
      issues: field ? [{ field, message }] : [],
    };
  }

  if (isValidationBody(data)) {
    const issues = data.detail
      .filter((item): item is ValidationItemBody => isRecord(item) && Array.isArray(item.loc))
      .map((item) => ({ field: lastLocSegment(item.loc), message: item.msg }));

    return {
      kind: 'validation',
      httpStatus: status,
      code: null,
      message: issues[0]?.message ?? FALLBACK_MESSAGES.validation,
      field: issues[0]?.field ?? null,
      context: null,
      issues,
    };
  }

  if (isTransportBody(data)) {
    return {
      kind: 'transport',
      httpStatus: status,
      code: null,
      message: FALLBACK_MESSAGES.transport,
      field: null,
      context: null,
      issues: [],
    };
  }

  return {
    kind: 'unknown',
    httpStatus: status,
    code: null,
    message: FALLBACK_MESSAGES.unknown,
    field: null,
    context: null,
    issues: [],
  };
}
