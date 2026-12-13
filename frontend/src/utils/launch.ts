import type { LaunchMap, LaunchResponse } from '../redux/api/kmsApi.generated';
import type { LaunchStatus } from '../redux/slices/copyWizardSlice';

export const LAUNCH_STATUS_LABELS: Record<LaunchStatus, string> = {
  draft: 'Черновик',
  active: 'В процессе',
  completed: 'Завершён',
};

export function launchStatusLabel(status: LaunchStatus): string {
  return LAUNCH_STATUS_LABELS[status];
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
