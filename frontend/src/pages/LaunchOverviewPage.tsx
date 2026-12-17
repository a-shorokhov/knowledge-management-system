import { useLaunchWorkspace } from '../components/LaunchWorkspace';
import { StatusNotice } from '../components/StatusNotice';
import { Badge } from '../components/ui';
import { useListLaunchesQuery, useListMaterialsQuery, useListNotesQuery } from '../redux/api';
import { formatDateRange } from '../utils/date';
import { launchOriginLabel, launchStatusLabel } from '../utils/launch';
import styles from './pages.module.scss';

function statusTone(status: 'draft' | 'active' | 'completed') {
  return status === 'active' ? 'active' : status === 'completed' ? 'completed' : 'draft';
}

function countLabel(prefix: string, state: { data?: Record<string, unknown>; isError: boolean; isLoading: boolean }): string {
  if (state.data !== undefined) {
    return `${prefix}: ${String(Object.keys(state.data).length)}`;
  }

  return state.isError && !state.isLoading ? `${prefix}: —` : `${prefix}: …`;
}

/** Screen 02/workspace overview: launch card data, provenance and counters. */
export function LaunchOverviewPage() {
  const { moduleId, launch } = useLaunchWorkspace();
  const launchesQuery = useListLaunchesQuery({ moduleId });
  const materialsQuery = useListMaterialsQuery({ launchId: launch.id });
  const notesQuery = useListNotesQuery({ launchId: launch.id });

  const launches = launchesQuery.data ?? {};
  const origin = launchOriginLabel(launch, launches);

  return (
    <div className={styles.page} data-testid="launch-overview-page">
      <div className={styles.pageHeader}>
        <h2 className={styles.sectionTitle}>Обзор запуска</h2>
      </div>

      <div className={styles.launchMeta}>
        <Badge tone={statusTone(launch.status)}>{launchStatusLabel(launch.status)}</Badge>
        <span>{formatDateRange(launch.starts_on, launch.ends_on)}</span>
        <span>Участники: {launch.participant_count ?? '—'}</span>
        <Badge tone="meta">{origin}</Badge>
      </div>

      <div className={styles.launchMeta}>
        <Badge tone="meta">{countLabel('Материалы', materialsQuery)}</Badge>
        <Badge tone="meta">{countLabel('Заметки', notesQuery)}</Badge>
        <span>Год: {launch.year}</span>
        <span>Семестр: {launch.semester}</span>
      </div>

      {launch.description ? (
        <section className={styles.launchSection}>
          <h3>Описание запуска</h3>
          <p>{launch.description}</p>
        </section>
      ) : null}

      {launch.changes_summary || launch.changes_reason ? (
        <section className={styles.launchSection}>
          <h3>Изменения</h3>
          {launch.changes_summary ? <p>{launch.changes_summary}</p> : null}
          {launch.changes_reason ? <p>{launch.changes_reason}</p> : null}
        </section>
      ) : null}

      {launchesQuery.isError && launchesQuery.data !== undefined ? (
        <StatusNotice
          tone="error"
          title="Не удалось обновить сведения об источнике"
          onRetry={() => {
            void launchesQuery.refetch();
          }}
        />
      ) : null}
    </div>
  );
}
