import type {
  LaunchCopyRequest,
  LaunchCreateRequest,
  LaunchResponse,
  LaunchUpdateRequest,
} from '../../redux/api/kmsApi.generated';
import type { LaunchStatus } from '../../redux/slices/copyWizardSlice';
import { isDateOnly } from '../../utils/date';
import type { NormalizedApiError } from '../../utils/errors';
import { semesterYear } from '../../utils/launch';
import type { SelectOption } from '../ui';

/** Every control the shared create/edit/copy form owns. */
export interface LaunchFormValues {
  title: string;
  semester: string;
  year: string;
  status: LaunchStatus;
  startsOn: string;
  endsOn: string;
  participantCount: string;
  description: string;
  changesSummary: string;
  changesReason: string;
}

export type LaunchFormErrors = Partial<Record<keyof LaunchFormValues, string>>;

/** Empty draft used when a wizard or form opens (status stays `draft`). */
export const EMPTY_LAUNCH_FORM_VALUES: LaunchFormValues = {
  title: '',
  semester: '',
  year: '',
  status: 'draft',
  startsOn: '',
  endsOn: '',
  participantCount: '',
  description: '',
  changesSummary: '',
  changesReason: '',
};

const SEASONAL_SEMESTER_PATTERN = /^(spring|autumn)-\d{4}$/;

/**
 * Canonical «Весна YYYY» / «Осень YYYY» choices backed by `spring-YYYY` /
 * `autumn-YYYY`. Years are derived from the runtime reference year without a
 * hard-coded one; an existing canonical semester/year can be included too.
 */
export function semesterOptions(
  referenceYear: number = new Date().getFullYear(),
  includeSemester?: string | null,
): SelectOption[] {
  const years = new Set<number>();

  for (let year = referenceYear - 2; year <= referenceYear + 2; year += 1) {
    if (year >= 1000 && year <= 9999) {
      years.add(year);
    }
  }

  if (includeSemester) {
    const included = semesterYear(includeSemester);

    if (included !== null) {
      years.add(included);
    }
  }

  const options: SelectOption[] = [];

  for (const year of [...years].sort((left, right) => left - right)) {
    options.push({ value: `spring-${String(year)}`, label: `Весна ${String(year)}` });
    options.push({ value: `autumn-${String(year)}`, label: `Осень ${String(year)}` });
  }

  return options;
}

export function isCanonicalSemester(semester: string): boolean {
  return SEASONAL_SEMESTER_PATTERN.test(semester) && semesterYear(semester) !== null;
}

/**
 * The canonical semester suffix is authoritative for the paired year; date
 * endpoints never override it. A missing/legacy semester yields no derived year.
 */
export function deriveLaunchYear(
  semester: string,
  _startsOn?: string | null,
  _endsOn?: string | null,
): number | null {
  return semesterYear(semester);
}

export function launchFormValuesFromLaunch(launch: LaunchResponse): LaunchFormValues {
  return {
    title: launch.title,
    semester: launch.semester,
    year: String(launch.year),
    status: launch.status,
    startsOn: launch.starts_on ?? '',
    endsOn: launch.ends_on ?? '',
    participantCount: launch.participant_count === null ? '' : String(launch.participant_count),
    description: launch.description,
    changesSummary: launch.changes_summary ?? '',
    changesReason: launch.changes_reason ?? '',
  };
}

const TITLE_MAX_LENGTH = 255;
const PARTICIPANT_MAX = 2147483647;

function participantError(value: string): string | null {
  if (!/^\d+$/.test(value)) {
    return 'Укажите целое число участников';
  }

  return Number(value) > PARTICIPANT_MAX ? 'Слишком большое число участников' : null;
}

/** Local checks run before any request; the server remains the final authority. */
export function validateLaunchForm(values: LaunchFormValues): LaunchFormErrors | null {
  const errors: LaunchFormErrors = {};

  if (values.title.trim() === '') {
    errors.title = 'Укажите название запуска';
  } else if (values.title.length > TITLE_MAX_LENGTH) {
    errors.title = `Название не должно превышать ${String(TITLE_MAX_LENGTH)} символов`;
  }

  if (values.semester.trim() === '') {
    errors.semester = 'Выберите семестр';
  } else if (!SEASONAL_SEMESTER_PATTERN.test(values.semester)) {
    errors.semester = 'Выберите семестр из списка';
  } else if (semesterYear(values.semester) === null) {
    errors.semester = 'Год семестра должен быть от 1000 до 9999';
  }

  const year = Number(values.year);

  if (!/^\d{4}$/.test(values.year)) {
    errors.year = 'Год должен быть целым числом от 1000 до 9999';
  } else if (!Number.isSafeInteger(year) || year < 1000 || year > 9999) {
    errors.year = 'Год должен быть целым числом от 1000 до 9999';
  } else {
    const encoded = semesterYear(values.semester);

    if (encoded !== null && encoded !== year) {
      errors.year = 'Год не соответствует семестру';
    }
  }

  if (values.startsOn !== '' && !isDateOnly(values.startsOn)) {
    errors.startsOn = 'Укажите существующую дату';
  }

  if (values.endsOn !== '' && !isDateOnly(values.endsOn)) {
    errors.endsOn = 'Укажите существующую дату';
  }

  if (
    !errors.startsOn &&
    !errors.endsOn &&
    values.startsOn !== '' &&
    values.endsOn !== '' &&
    values.endsOn < values.startsOn
  ) {
    errors.endsOn = 'Дата окончания не может быть раньше даты начала';
  }

  if (values.participantCount !== '') {
    const message = participantError(values.participantCount);

    if (message) {
      errors.participantCount = message;
    }
  }

  return Object.keys(errors).length > 0 ? errors : null;
}

/** Create body: required keys plus the intentionally filled optional ones. */
export function launchCreateRequest(values: LaunchFormValues): LaunchCreateRequest {
  const request: LaunchCreateRequest = {
    title: values.title,
    description: values.description,
    year: Number(values.year),
    semester: values.semester,
    status: values.status,
  };

  if (values.startsOn !== '') {
    request.starts_on = values.startsOn;
  }

  if (values.endsOn !== '') {
    request.ends_on = values.endsOn;
  }

  if (values.participantCount !== '') {
    request.participant_count = Number(values.participantCount);
  }

  if (values.changesSummary !== '') {
    request.changes_summary = values.changesSummary;
  }

  if (values.changesReason !== '') {
    request.changes_reason = values.changesReason;
  }

  return request;
}

/** Copy body: the same card fields plus the explicit server-side material selection. */
export function launchCopyRequest(
  values: LaunchFormValues,
  materialIds: readonly number[],
): LaunchCopyRequest {
  return {
    ...launchCreateRequest(values),
    material_ids: [...materialIds],
  };
}

/**
 * PATCH body: unchanged keys are omitted so another writer's values survive, and
 * an explicitly cleared date, participant count or change text is sent as `null`.
 */
export function launchUpdateRequest(launch: LaunchResponse, values: LaunchFormValues): LaunchUpdateRequest {
  const request: LaunchUpdateRequest = {};

  if (values.title !== launch.title) {
    request.title = values.title;
  }

  if (values.semester !== launch.semester) {
    request.semester = values.semester;
  }

  if (values.year !== '' && Number(values.year) !== launch.year) {
    request.year = Number(values.year);
  }

  if (values.status !== launch.status) {
    request.status = values.status;
  }

  if (values.description !== launch.description) {
    request.description = values.description;
  }

  const startsOn = values.startsOn === '' ? null : values.startsOn;

  if (startsOn !== launch.starts_on) {
    request.starts_on = startsOn;
  }

  const endsOn = values.endsOn === '' ? null : values.endsOn;

  if (endsOn !== launch.ends_on) {
    request.ends_on = endsOn;
  }

  const participantCount = values.participantCount === '' ? null : Number(values.participantCount);

  if (participantCount !== launch.participant_count) {
    request.participant_count = participantCount;
  }

  const changesSummary = values.changesSummary === '' ? null : values.changesSummary;

  if (changesSummary !== launch.changes_summary) {
    request.changes_summary = changesSummary;
  }

  const changesReason = values.changesReason === '' ? null : values.changesReason;

  if (changesReason !== launch.changes_reason) {
    request.changes_reason = changesReason;
  }

  return request;
}

const API_FIELD_TO_FORM_FIELD: Record<string, keyof LaunchFormValues> = {
  title: 'title',
  semester: 'semester',
  year: 'year',
  status: 'status',
  starts_on: 'startsOn',
  ends_on: 'endsOn',
  participant_count: 'participantCount',
  description: 'description',
  changes_summary: 'changesSummary',
  changes_reason: 'changesReason',
};

const VALIDATION_FIELD_MESSAGES: Record<keyof LaunchFormValues, string> = {
  title: 'Проверьте название запуска: от 1 до 255 символов',
  semester: 'Выберите канонический семестр spring-YYYY или autumn-YYYY',
  year: 'Проверьте год: целое число от 1000 до 9999, совпадающее с семестром',
  status: 'Проверьте статус запуска',
  startsOn: 'Проверьте дату начала',
  endsOn: 'Проверьте дату окончания',
  participantCount: 'Проверьте число участников',
  description: 'Проверьте описание запуска',
  changesSummary: 'Проверьте описание изменений',
  changesReason: 'Проверьте причину изменений',
};

/**
 * Routes a server failure to launch controls by `ErrorField` or the last `loc`
 * segment; a business code keeps its known Russian message, validation uses
 * the form's own copy so raw server text never reaches the UI.
 */
export function launchFieldErrors(error: NormalizedApiError): LaunchFormErrors | null {
  const reports =
    error.issues.length > 0
      ? error.issues
      : error.field
        ? [{ field: error.field, message: error.message }]
        : [];
  const errors: LaunchFormErrors = {};

  for (const report of reports) {
    const field = report.field === null ? undefined : API_FIELD_TO_FORM_FIELD[report.field];

    if (field && !errors[field]) {
      errors[field] = error.kind === 'validation' ? VALIDATION_FIELD_MESSAGES[field] : report.message;
    }
  }

  return Object.keys(errors).length > 0 ? errors : null;
}
