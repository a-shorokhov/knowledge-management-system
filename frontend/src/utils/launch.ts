import type { LaunchMap, LaunchResponse } from '../redux/api/kmsApi.generated';
import type { LaunchStatus } from '../redux/slices/copyWizardSlice';

export const LAUNCH_STATUS_LABELS: Record<LaunchStatus, string> = {
  draft: 'Черновик',
  active: 'В процессе',
  completed: 'Завершён',
};

const SEASONAL_SEMESTER_PATTERN = /^(spring|autumn)-(\d{4})$/;

export type LaunchSeason = 'spring' | 'autumn';

export const LAUNCH_SEASON_LABELS: Record<LaunchSeason, string> = {
  spring: 'Весна',
  autumn: 'Осень',
};

/** Season prefix of the canonical `spring-YYYY` / `autumn-YYYY` value. */
export function seasonFromSemester(semester: string): LaunchSeason | null {
  if (semester.startsWith('spring-') || semester === 'spring') {
    return 'spring';
  }

  if (semester.startsWith('autumn-') || semester === 'autumn') {
    return 'autumn';
  }

  return null;
}

/** Builds the canonical semester value from the independent season + year inputs. */
export function composeSemester(season: string, year: string): string {
  if (season !== 'spring' && season !== 'autumn') {
    return '';
  }

  return `${season}-${year}`;
}

export function semesterLabel(semester: string): string {
  const season = seasonFromSemester(semester);

  if (season === null) {
    return semester || '—';
  }

  const year = semesterYear(semester);

  return year === null ? LAUNCH_SEASON_LABELS[season] : `${String(year)} ${LAUNCH_SEASON_LABELS[season]}`;
}

export function launchStatusLabel(status: LaunchStatus): string {
  return LAUNCH_STATUS_LABELS[status];
}

/** True for the `spring-YYYY` / `autumn-YYYY` codes the form offers as choices. */
export function isSeasonalSemester(semester: string): boolean {
  return SEASONAL_SEMESTER_PATTERN.test(semester);
}

/** Year encoded by a canonical seasonal semester code (four-digit 1000–9999). */
export function semesterYear(semester: string): number | null {
  const match = SEASONAL_SEMESTER_PATTERN.exec(semester);

  if (!match) {
    return null;
  }

  const year = Number(match[2]);

  return year >= 1000 && year <= 9999 ? year : null;
}

/** Both launch views show newest first; module cards show increasing IDs. */
export function sortLaunchesDescending(launches: LaunchMap): LaunchResponse[] {
  return Object.values(launches).sort((left, right) => right.id - left.id);
}

export function sortModulesAscending<T extends { id: number }>(modules: T[]): T[] {
  return [...modules].sort((left, right) => left.id - right.id);
}

/** Origin label resolved against the loaded launch map. */
export function launchOriginLabel(launch: LaunchResponse, launches: LaunchMap): string {
  if (launch.copied_from_launch_id === null) {
    return 'Исходный запуск';
  }

  const source = launches[String(launch.copied_from_launch_id)];

  return source ? `Из «${source.title}»` : `Из «Запуск #${launch.copied_from_launch_id}»`;
}
