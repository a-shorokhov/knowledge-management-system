import { createLaunch, createMaterial, createModule, createSection } from './api';
import type { IsolatedAccount } from './assertions';
import type { SeedLaunch, SeedMaterial, SeedModule } from './types';

/**
 * Multi-operation fixtures seeded through the real REST API for browser flows.
 * Titles are stable but scoped by the isolated account, so each test sees only
 * its own module/launch/material collections.
 */

export interface CopyWorkspace {
  module: SeedModule;
  sourceLaunch: SeedLaunch;
  /** Eligible source material, kept in the copied subset. */
  plan: SeedMaterial;
  /** Eligible source material, unselected and removed from the destination. */
  reading: SeedMaterial;
  /** Never selectable and never copied by the backend. */
  feedback: SeedMaterial;
  sourceMaterials: SeedMaterial[];
}

export async function seedCopyWorkspace(account: IsolatedAccount): Promise<CopyWorkspace> {
  const module = await createModule(account.config, account.token, {
    title: 'E2E модуль: копирование',
    description: 'Модуль, созданный API-фикстурой для проверки копирования.',
  });
  // `changes_summary` is a valid LaunchCreateRequest field; the seed input type
  // predates it, so the literal is assigned to a variable before the call.
  const sourceLaunchInput = {
    title: 'E2E запуск-источник',
    semester: 'autumn-2026',
    year: 2026,
    status: 'completed' as const,
    description: 'Исходный запуск для проверки копирования.',
    starts_on: '2026-09-01',
    ends_on: '2026-10-31',
    participant_count: 12,
    changes_summary: 'Обновлён план практики.',
  };
  const sourceLaunch = await createLaunch(account.config, account.token, module.id, sourceLaunchInput);
  const firstSection = await createSection(account.config, account.token, sourceLaunch.id, {
    title: 'E2E раздел: введение',
    position: 0,
  });
  const secondSection = await createSection(account.config, account.token, sourceLaunch.id, {
    title: 'E2E раздел: практика',
    position: 1,
  });
  const plan = await createMaterial(account.config, account.token, sourceLaunch.id, {
    title: 'E2E тематический план',
    kind: 'plan',
    filename: 'e2e-plan.txt',
    content: 'План модуля для сквозной проверки.',
    sectionId: firstSection.id,
    position: 0,
  });
  const reading = await createMaterial(account.config, account.token, sourceLaunch.id, {
    title: 'E2E материал для чтения',
    kind: 'reading',
    filename: 'e2e-reading.txt',
    content: 'Материал для чтения.',
    sectionId: secondSection.id,
    position: 1,
  });
  const feedback = await createMaterial(account.config, account.token, sourceLaunch.id, {
    title: 'E2E обратная связь',
    kind: 'feedback',
    filename: 'e2e-feedback.txt',
    content: 'Обратная связь не копируется.',
    position: 2,
  });

  return {
    module,
    sourceLaunch,
    plan,
    reading,
    feedback,
    sourceMaterials: [plan, reading, feedback],
  };
}
