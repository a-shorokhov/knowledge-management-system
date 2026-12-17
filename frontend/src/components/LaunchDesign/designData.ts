import type {
  DesignPassport,
  DesignProject,
  EducationalConcept,
  LaunchDesignData,
  ProjectStage,
} from '../../redux/api/kmsApi.generated';

export interface DesignFieldErrors {
  duration_weeks?: string;
  duration_academic_hours?: string;
  planned_capacity?: string;
  learning_outcomes?: string;
  stages?: string;
}

const MAX_INT = 2147483647;

export function cloneDesignData(data: LaunchDesignData): LaunchDesignData {
  const clone: LaunchDesignData = {};

  if (data.passport) {
    clone.passport = { ...data.passport };
  }

  if (data.educational_concept) {
    clone.educational_concept = {
      ...data.educational_concept,
      ...(data.educational_concept.learning_outcomes
        ? { learning_outcomes: [...data.educational_concept.learning_outcomes] }
        : {}),
    };
  }

  if (data.project) {
    clone.project = {
      ...data.project,
      ...(data.project.stages
        ? { stages: data.project.stages.map((stage) => ({ ...stage })) }
        : {}),
    };
  }

  return clone;
}

function normalizePassport(passport: DesignPassport): DesignPassport | null {
  const result: DesignPassport = {};
  const stringKeys = [
    'category',
    'annotation',
    'target_audience',
    'language',
  ] as const;
  const numberKeys = ['duration_weeks', 'duration_academic_hours', 'planned_capacity'] as const;

  for (const key of stringKeys) {
    const value = passport[key];

    if (typeof value === 'string' && value !== '') {
      result[key] = value;
    }
  }

  if (passport.module_type !== undefined) {
    result.module_type = passport.module_type;
  }

  if (passport.delivery_format !== undefined) {
    result.delivery_format = passport.delivery_format;
  }

  for (const key of numberKeys) {
    const value = passport[key];

    if (typeof value === 'number' && Number.isFinite(value)) {
      result[key] = value;
    }
  }

  return Object.keys(result).length > 0 ? result : null;
}

function normalizeConcept(concept: EducationalConcept): EducationalConcept | null {
  const result: EducationalConcept = {};
  const stringKeys = ['relevance', 'goal', 'prerequisites', 'success_criteria'] as const;

  for (const key of stringKeys) {
    const value = concept[key];

    if (typeof value === 'string' && value !== '') {
      result[key] = value;
    }
  }

  if (concept.learning_outcomes) {
    const outcomes = concept.learning_outcomes.filter((outcome) => outcome.trim() !== '');

    if (outcomes.length > 0) {
      result.learning_outcomes = outcomes;
    }
  }

  return Object.keys(result).length > 0 ? result : null;
}

export function normalizeStages(stages: readonly ProjectStage[] | undefined): ProjectStage[] {
  return (stages ?? []).map((stage, index) => ({
    position: index,
    student_activity: stage.student_activity ?? '',
    intermediate_result: stage.intermediate_result ?? '',
  }));
}

function normalizeProject(project: DesignProject): DesignProject | null {
  const result: DesignProject = {};
  const stringKeys = ['task', 'context', 'expected_output'] as const;

  for (const key of stringKeys) {
    const value = project[key];

    if (typeof value === 'string' && value !== '') {
      result[key] = value;
    }
  }

  if (project.partner === null || (typeof project.partner === 'string' && project.partner !== '')) {
    result.partner = project.partner;
  }

  if (project.work_format !== undefined) {
    result.work_format = project.work_format;
  }

  if (project.stages) {
    const stages = normalizeStages(project.stages);

    if (stages.length > 0) {
      result.stages = stages;
    }
  }

  return Object.keys(result).length > 0 ? result : null;
}

/** Complete document payload with untouched fields retained and empty drafts omitted. */
export function normalizeDesignData(data: LaunchDesignData): LaunchDesignData {
  const result: LaunchDesignData = {};

  if (data.passport) {
    const passport = normalizePassport(data.passport);

    if (passport) {
      result.passport = passport;
    }
  }

  if (data.educational_concept) {
    const concept = normalizeConcept(data.educational_concept);

    if (concept) {
      result.educational_concept = concept;
    }
  }

  if (data.project) {
    const project = normalizeProject(data.project);

    if (project) {
      result.project = project;
    }
  }

  return result;
}

export function designHasContent(data: LaunchDesignData): boolean {
  return Object.keys(normalizeDesignData(data)).length > 0;
}

function numericError(value: number | undefined, minimum: number, label: string): string | undefined {
  if (value === undefined) {
    return undefined;
  }

  if (!Number.isInteger(value)) {
    return `${label}: укажите целое число`;
  }

  if (value < minimum || value > MAX_INT) {
    return minimum === 0
      ? `${label}: допустимое значение от 0 до ${String(MAX_INT)}`
      : `${label}: допустимое значение больше 0 и не больше ${String(MAX_INT)}`;
  }

  return undefined;
}

export function validateDesignData(data: LaunchDesignData): DesignFieldErrors {
  const errors: DesignFieldErrors = {};
  const passport = data.passport;

  const weeks = numericError(passport?.duration_weeks, 1, 'Длительность, недели');
  const hours = numericError(passport?.duration_academic_hours, 1, 'Длительность, академических часов');
  const capacity = numericError(passport?.planned_capacity, 0, 'Планируемая вместимость');

  if (weeks) {
    errors.duration_weeks = weeks;
  }

  if (hours) {
    errors.duration_academic_hours = hours;
  }

  if (capacity) {
    errors.planned_capacity = capacity;
  }

  if (data.educational_concept?.learning_outcomes?.some((outcome) => outcome.trim() === '' && outcome !== '')) {
    errors.learning_outcomes = 'Заполните результат обучения или удалите пустую строку';
  }

  return errors;
}

export function isEmptyErrors(errors: DesignFieldErrors): boolean {
  return Object.values(errors).every((error) => error === undefined);
}
