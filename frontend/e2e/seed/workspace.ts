import {
  createLaunch,
  createModule,
  createNote,
  createSection,
  replaceLaunchDesign,
  replaceReflection,
  uploadMaterial,
} from './api';
import type { IsolatedAccount } from './assertions';
import type {
  SeedLaunch,
  SeedLaunchDesign,
  SeedLaunchReflection,
  SeedMaterial,
  SeedModule,
  SeedNote,
  SeedSection,
} from './types';

/**
 * Multi-operation fixtures seeded through the real REST API for browser flows.
 * Titles are stable but scoped by the isolated account, so each test sees only
 * its own module/launch/material collections.
 */

export interface CopyWorkspace {
  module: SeedModule;
  sourceLaunch: SeedLaunch;
  sections: SeedSection[];
  /** Eligible source material, kept in the copied subset. */
  plan: SeedMaterial;
  /** Eligible source material, unselected and never created in the destination. */
  reading: SeedMaterial;
  /** Never selectable and never copied by the backend. */
  feedback: SeedMaterial;
  sourceMaterials: SeedMaterial[];
  sourceDesign: SeedLaunchDesign;
  sourceNote: SeedNote;
  sourceReflection: SeedLaunchReflection;
}

export async function seedCopyWorkspace(account: IsolatedAccount): Promise<CopyWorkspace> {
  const module = await createModule(account.config, account.token, {
    title: 'E2E модуль: копирование',
    description: 'Модуль, созданный API-фикстурой для проверки копирования.',
  });
  const sourceLaunch = await createLaunch(account.config, account.token, module.id, {
    title: 'E2E запуск-источник',
    semester: 'autumn-2026',
    year: 2026,
    status: 'completed',
    description: 'Исходный запуск для проверки копирования.',
    starts_on: '2026-09-01',
    ends_on: '2026-10-31',
    participant_count: 12,
    changes_summary: 'Обновлён план практики.',
  });
  const firstSection = await createSection(account.config, account.token, sourceLaunch.id, {
    title: 'E2E раздел: введение',
    position: 0,
  });
  const secondSection = await createSection(account.config, account.token, sourceLaunch.id, {
    title: 'E2E раздел: практика',
    position: 1,
  });
  const plan = await uploadMaterial(account.config, account.token, sourceLaunch.id, {
    title: 'E2E тематический план',
    kind: 'plan',
    filename: 'e2e-plan.txt',
    content: 'План модуля для сквозной проверки.',
    sectionId: firstSection.id,
    position: 0,
  });
  const reading = await uploadMaterial(account.config, account.token, sourceLaunch.id, {
    title: 'E2E материал для чтения',
    kind: 'reading',
    filename: 'e2e-reading.txt',
    content: 'Материал для чтения.',
    sectionId: secondSection.id,
    position: 1,
  });
  const feedback = await uploadMaterial(account.config, account.token, sourceLaunch.id, {
    title: 'E2E обратная связь',
    kind: 'feedback',
    filename: 'e2e-feedback.txt',
    content: 'Обратная связь не копируется.',
    position: 2,
  });
  const sourceDesign = await replaceLaunchDesign(account.config, account.token, sourceLaunch.id, {
    passport: {
      category: 'E2E категория источника',
      module_type: 'project',
      annotation: 'Аннотация исходной формы запуска.',
      target_audience: 'Студенты E2E-потока',
      duration_weeks: 8,
      duration_academic_hours: 64,
      delivery_format: 'mixed',
      language: 'Русский',
      planned_capacity: 12,
    },
    educational_concept: {
      relevance: 'Актуальность исходного образовательного замысла.',
      goal: 'Цель исходного образовательного замысла.',
      learning_outcomes: ['Первый результат обучения.', 'Второй результат обучения.'],
      prerequisites: 'Базовые навыки E2E-потока.',
      success_criteria: 'Критерии успешного освоения исходного запуска.',
    },
    project: {
      task: 'Проектная задача исходного запуска.',
      context: 'Контекст выполнения исходного проекта.',
      partner: 'Партнёр исходного запуска',
      expected_output: 'Ожидаемый продукт исходного запуска.',
      work_format: 'team',
      stages: [
        { position: 0, student_activity: 'Деятельность первого этапа.', intermediate_result: 'Результат первого этапа.' },
        { position: 1, student_activity: 'Деятельность второго этапа.', intermediate_result: 'Результат второго этапа.' },
      ],
    },
  });
  const sourceNote = await createNote(account.config, account.token, sourceLaunch.id, {
    title: 'E2E заметка источника: Docker на неделе 3',
    content: 'Студенты потеряли время на локальной настройке окружения.',
    problem_or_practice: 'Устаревшая инструкция запуска.',
    proposed_solution: 'Обновить инструкцию и проверить образ заранее.',
    priority: 'high',
    status: 'in_progress',
    material_id: plan.id,
    section_id: firstSection.id,
  });
  const sourceReflection = await replaceReflection(account.config, account.token, sourceLaunch.id, {
    what_went_well: 'E2E рефлексия источника: командная работа.',
    recurring_problems: 'E2E рефлексия источника: нехватка времени на тесты.',
    materials_to_update: 'E2E рефлексия источника: обновить план.',
    decisions_to_keep: 'E2E рефлексия источника: сохранить промежуточное демо.',
  });

  return {
    module,
    sourceLaunch,
    sections: [firstSection, secondSection],
    plan,
    reading,
    feedback,
    sourceMaterials: [plan, reading, feedback],
    sourceDesign,
    sourceNote,
    sourceReflection,
  };
}
