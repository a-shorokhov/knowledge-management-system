import { authenticatePage } from '../../specs/support';
import { expectInterFontLoaded } from './designContract';
import {
  createLaunch,
  createModule,
  createNote,
  createSection,
  listMaterials,
  replaceLaunchDesign,
  replaceReflection,
  uploadMaterial,
} from '../../seed/api';
import {
  apiCall,
  createIsolatedAccount,
  getLaunchDesign,
  listNotes,
  listSections,
  type IsolatedAccount,
} from '../../seed/assertions';
import type {
  SeedLaunch,
  SeedLaunchDesign,
  SeedLaunchDesignData,
  SeedLaunchReflection,
  SeedMaterial,
  SeedModule,
  SeedNote,
  SeedSection,
} from '../../seed/types';

export const DESIGN_VIEWPORT = { width: 1440, height: 900 } as const;

export interface DesignWorkspace {
  account: IsolatedAccount;
  module: SeedModule;
  sourceLaunch: SeedLaunch;
  launch: SeedLaunch;
  sections: SeedSection[];
  materials: SeedMaterial[];
  notes: SeedNote[];
  design: SeedLaunchDesign;
  reflection: SeedLaunchReflection | null;
}

export interface SeedDesignWorkspaceOptions {
  /** Seed two sections, four materials and the reference design document. */
  withContent?: boolean;
  /** Seed the three notes shown in the notes reference screens. */
  withNotes?: boolean;
  /** Seed the manual reflection shown in the reflection reference screen. */
  withReflection?: boolean;
  sourceTitle?: string;
  launchTitle?: string;
}

export function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((nextResolve) => {
    resolve = nextResolve;
  });

  return { promise, resolve };
}

export function designReferenceData(): SeedLaunchDesignData {
  return {
    passport: {
      category: 'Информационные технологии и ИИ',
      module_type: 'project',
      annotation:
        'Практический модуль по осознанной разработке ПО с ИИ: от спецификации и декомпозиции до код-ревью, автотестов и защиты MVP.',
      target_audience: 'Студенты 2–3 курса ИТ-направлений с базовым опытом Python / JS',
      duration_weeks: 8,
      duration_academic_hours: 72,
      delivery_format: 'mixed',
      language: 'Русский',
      planned_capacity: 30,
    },
    educational_concept: {
      relevance:
        'AI-инструменты стали стандартом индустрии, но студенты часто принимают код без проверки архитектуры и безопасности.',
      goal:
        'Сформировать навык осознанной разработки ПО с ИИ: спецификация, декомпозиция, код-ревью и автотесты.',
      learning_outcomes: [
        'Формулировать спецификации и декомпозировать задачи',
        'Проводить код-ревью и проверять безопасность кода',
        'Разворачивать рабочий MVP с автотестами',
      ],
      prerequisites: 'Базовый Python/JS, Git, понимание HTTP и БД',
      success_criteria:
        'Собран работающий MVP, пройдены автотесты (покрытие ≥70%), защищены архитектурные решения на демо.',
    },
    project: {
      task: 'Спроектировать и реализовать MVP веб-сервиса для автоматизации процессов кампуса.',
      context: 'Реальные кейсы от кафедр и лабораторий',
      partner: 'Лаборатория продуктов',
      expected_output: 'Репозиторий, CI-тесты и презентация защиты',
      work_format: 'team',
      stages: [
        {
          position: 0,
          student_activity: 'Брифинг, спецификация и архитектура',
          intermediate_result: 'Согласованное ТЗ и прототип',
        },
        {
          position: 1,
          student_activity: 'Генерация кода, ревью и автотесты',
          intermediate_result: 'Рабочий MVP и промежуточное демо',
        },
        {
          position: 2,
          student_activity: 'Доработка, деплой и финальная защита',
          intermediate_result: 'Релиз и презентация',
        },
      ],
    },
  };
}

function sortSections(sections: Record<string, SeedSection>): SeedSection[] {
  return Object.values(sections).sort(
    (left, right) => left.position - right.position || left.id - right.id,
  );
}

function sortNotes(notes: Record<string, SeedNote>): SeedNote[] {
  return Object.values(notes).sort((left, right) => left.id - right.id);
}

/**
 * Seeds one isolated account containing the reference workspace data:
 * source launch with two sections/four materials/design, copied launch with
 * provenance, and optional reference notes/reflection.
 */
export async function seedDesignWorkspace(
  options: SeedDesignWorkspaceOptions = {},
): Promise<DesignWorkspace> {
  const withContent = options.withContent ?? true;
  const withNotes = options.withNotes ?? true;
  const withReflection = options.withReflection ?? false;
  const account = await createIsolatedAccount();
  const { config, token } = account;

  const module = await createModule(config, token, {
    title: 'Вайб-кодинг и AI-разработка',
    description: 'Модуль для проверки соответствия интерфейса референсному дизайну.',
  });

  const sourceLaunch = await createLaunch(config, token, module.id, {
    title: options.sourceTitle ?? 'Запуск 2',
    semester: 'autumn-2026',
    year: 2026,
    status: 'active',
    description: 'Предыдущий поток модуля.',
    starts_on: '2026-09-01',
    ends_on: '2026-12-31',
    participant_count: 24,
  });

  if (withContent) {
    const firstSection = await createSection(config, token, sourceLaunch.id, {
      title: 'Неделя 1–2. Основы промпт-инжиниринга и постановка задач',
      description: 'Базовые принципы работы с ИИ-инструментами.',
      position: 0,
    });
    const secondSection = await createSection(config, token, sourceLaunch.id, {
      title: 'Неделя 3–5. Вайб-кодинг, отладка и код-ревью',
      description: 'Практика разработки и проверки кода.',
      position: 1,
    });

    await uploadMaterial(config, token, sourceLaunch.id, {
      title: 'Тематический план модуля',
      kind: 'plan',
      filename: 'syllabus_ai_2026.txt',
      content: 'Тематический план модуля.',
      sectionId: firstSection.id,
      position: 0,
    });
    await uploadMaterial(config, token, sourceLaunch.id, {
      title: 'Презентация: От идеи к спецификации',
      kind: 'presentation',
      filename: 'lecture_01_spec.txt',
      content: 'Презентация первого занятия.',
      sectionId: firstSection.id,
      position: 1,
    });
    await uploadMaterial(config, token, sourceLaunch.id, {
      title: 'Практическое задание №2: REST API',
      kind: 'assignment',
      filename: 'lab_02_api_task.txt',
      content: 'Задание по REST API.',
      sectionId: secondSection.id,
      position: 2,
    });
    await uploadMaterial(config, token, sourceLaunch.id, {
      title: 'Чек-лист безопасности кода',
      kind: 'reading',
      filename: 'security_checklist.txt',
      content: 'Чек-лист безопасности кода.',
      sectionId: secondSection.id,
      position: 3,
    });

    await replaceLaunchDesign(config, token, sourceLaunch.id, designReferenceData());
  }

  const copyResult = await apiCall<SeedLaunch>(account, `/launches/${String(sourceLaunch.id)}/copy`, {
    method: 'POST',
    json: {
      title: options.launchTitle ?? 'Запуск 3',
      description:
        'Обновлённый поток модуля с упором на верификацию сгенерированного кода, работу с локальными моделями и парное код-ревью.',
      year: 2027,
      semester: 'spring-2027',
      status: 'draft',
      starts_on: '2027-04-01',
      ends_on: '2027-05-31',
      participant_count: 30,
      changes_summary:
        'Добавлен блок по локальным LLM и проверке безопасности кода; обновлена инструкция Docker в задании недели 3.',
      changes_reason:
        'В «Запуске 2» студенты тратили до 40 минут на настройку Docker под macOS ARM64 и пропускали проверку сгенерированного кода.',
    },
  });
  const launch = copyResult.data;
  const sections = sortSections(await listSections(account, launch.id));
  const materials = await listMaterials(config, token, launch.id);
  const design = await getLaunchDesign(account, launch.id);

  if (withNotes) {
    await createNote(config, token, launch.id, {
      title: 'Сложности с Docker на неделе 3',
      content: 'У 7 из 24 студентов не запустился Docker Compose локально, потеряли 40 минут пары.',
      problem_or_practice: 'Устаревшая инструкция и образ Docker под macOS ARM64 в файле задания.',
      proposed_solution: 'Добавить devcontainer и проверить образ за неделю до старта «Запуска 3».',
      priority: 'high',
      status: 'in_progress',
      material_id: materials[2]?.id ?? null,
      section_id: materials[2]?.section_id ?? null,
    });
    await createNote(config, token, launch.id, {
      title: 'Парное код-ревью с ИИ',
      content: 'Студенты быстрее находили ошибки при парном ревью.',
      problem_or_practice: null,
      proposed_solution: 'Сохранить формат парного ревью в следующем запуске.',
      priority: 'medium',
      status: 'done',
      material_id: materials[3]?.id ?? null,
      section_id: materials[3]?.section_id ?? null,
    });
    await createNote(config, token, launch.id, {
      title: 'Уточнить критерии оценки защиты',
      content: 'Критерии оценки защиты стоит описать подробнее.',
      problem_or_practice: null,
      proposed_solution: null,
      priority: 'low',
      status: 'open',
      material_id: materials[0]?.id ?? null,
      section_id: materials[0]?.section_id ?? null,
    });
  }

  const reflection = withReflection
    ? await replaceReflection(config, token, launch.id, {
        what_went_well:
          'Командный формат и обязательное парное код-ревью дали 100% доходимость до защиты (24 из 24 студентов).',
        recurring_problems:
          'Возникли сложности с локальным Docker на 3-й неделе и нехватка времени на написание автотестов.',
        materials_to_update:
          'Обновить lab_02_api_task.txt под ARM64 и переработать слайды 12–18.',
        decisions_to_keep:
          'Сохранить промежуточное демо на 4-й неделе, чек-лист безопасности и взаимное ревью между командами.',
      })
    : null;

  const notes = withNotes ? sortNotes(await listNotes(account, launch.id)) : [];

  return {
    account,
    module,
    sourceLaunch,
    launch,
    sections,
    materials,
    notes,
    design,
    reflection,
  };
}

/** Authenticate an isolated account and open the given application route. */
export async function openDesignApp(
  page: Parameters<typeof authenticatePage>[0],
  account: IsolatedAccount,
  route: string,
): Promise<void> {
  await authenticatePage(page, account);
  await page.goto(route);
  await page.waitForLoadState('networkidle');
  await expectInterFontLoaded(page, `app ${route}`);
}
