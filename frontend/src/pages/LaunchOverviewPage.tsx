import { Link } from 'react-router-dom';

import { useLaunchWorkspace } from '../components/LaunchWorkspace';
import { StatusNotice } from '../components/StatusNotice';
import { Icon } from '../components/ui';
import {
  useGetLaunchDesignQuery,
  useGetLaunchReflectionQuery,
  useListLaunchesQuery,
  useListMaterialsQuery,
  useListNotesQuery,
} from '../redux/api';
import { paths } from '../routes/routes';
import { formatDateRange } from '../utils/date';
import { launchOriginLabel, launchStatusLabel } from '../utils/launch';
import styles from './LaunchOverviewPage.module.scss';

function semesterLabel(semester: string): string {
  if (semester.startsWith('spring')) {
    return 'Весна';
  }

  if (semester.startsWith('autumn')) {
    return 'Осень';
  }

  return semester || '—';
}

function countValue(state: {
  data?: Record<string, unknown>;
  isError: boolean;
}): string {
  if (state.data !== undefined) {
    return String(Object.keys(state.data).length);
  }

  return state.isError ? '—' : '…';
}

function reflectionFilled(value: {
  what_went_well: string | null;
  recurring_problems: string | null;
  materials_to_update: string | null;
  decisions_to_keep: string | null;
} | undefined): boolean {
  if (!value) {
    return false;
  }

  return [
    value.what_went_well,
    value.recurring_problems,
    value.materials_to_update,
    value.decisions_to_keep,
  ].some((field) => field !== null && field.trim() !== '');
}

/** Screen 03: launch overview, provenance, meta tiles and summary. */
export function LaunchOverviewPage() {
  const { moduleId, launch } = useLaunchWorkspace();
  const launchesQuery = useListLaunchesQuery({ moduleId });
  const materialsQuery = useListMaterialsQuery({ launchId: launch.id });
  const notesQuery = useListNotesQuery({ launchId: launch.id });
  const designQuery = useGetLaunchDesignQuery({ launchId: launch.id });
  const reflectionQuery = useGetLaunchReflectionQuery({ launchId: launch.id });

  const launches = launchesQuery.data ?? {};
  const origin = launchOriginLabel(launch, launches);
  const source =
    launch.copied_from_launch_id === null
      ? null
      : launches[String(launch.copied_from_launch_id)];

  const materialsCount = countValue(materialsQuery);
  const notesCount = countValue(notesQuery);
  const formStatus =
    designQuery.data !== undefined
      ? 'Заполнена'
      : designQuery.isError
        ? 'Не заполнена'
        : '…';
  const reflectionStatus =
    reflectionQuery.data === undefined
      ? reflectionQuery.isError
        ? 'Не заполнена'
        : '…'
      : reflectionFilled(reflectionQuery.data)
        ? 'Заполнена'
        : 'Не заполнена';

  return (
    <>
      <div className={styles.overviewGrid}>
        <section className={styles.panelCard}>
          <div className={styles.panelHeader}>
            <h2 className={styles.panelTitle}>Обзор</h2>
            <Link className={styles.editLink} to={paths.launchEdit(moduleId, launch.id)}>
              <Icon name="edit" className={styles.editIcon} />
              <span>Редактировать</span>
            </Link>
          </div>
          {source ? (
            <div className={styles.sourceCaption}>
              На основе:{' '}
              <Link to={paths.launchOverview(moduleId, source.id)}>{source.title}</Link>
            </div>
          ) : null}
          <div className={styles.metaTilesGrid}>
            <div className={styles.metaTile}>
              <div className={styles.metaTileLabel}>Семестр</div>
              <div className={styles.metaTileValue}>{semesterLabel(launch.semester)}</div>
            </div>
            <div className={styles.metaTile}>
              <div className={styles.metaTileLabel}>Период проведения</div>
              <div className={styles.metaTileValue}>
                {formatDateRange(launch.starts_on, launch.ends_on)}
              </div>
            </div>
            <div className={styles.metaTile}>
              <div className={styles.metaTileLabel}>Участники</div>
              <div className={styles.metaTileValue}>
                {launch.participant_count === null ? '—' : String(launch.participant_count)}
              </div>
            </div>
          </div>
          <div className={styles.panelDivider} />
          <div className={styles.infoStack}>
            <div>
              <div className={styles.infoFieldLabel}>Описание запуска</div>
              <p className={styles.infoFieldValue}>{launch.description || '—'}</p>
            </div>
            <div>
              <div className={styles.infoFieldLabel}>Что изменилось</div>
              <p className={styles.infoFieldValue}>{launch.changes_summary || '—'}</p>
            </div>
            <div>
              <div className={styles.infoFieldLabel}>Причина изменений</div>
              <p className={styles.infoFieldValue}>{launch.changes_reason || '—'}</p>
            </div>
          </div>
        </section>
        <aside className={styles.panelCardSubtle}>
          <div className={styles.panelHeader}>
            <h2 className={styles.panelTitle}>Сводка</h2>
          </div>
          <div className={styles.summaryList}>
            <div className={styles.summaryRow}>
              <span className={styles.summaryLabel}>Материалы</span>
              <span className={styles.summaryValue}>{materialsCount}</span>
            </div>
            <div className={styles.summaryRow}>
              <span className={styles.summaryLabel}>Заметки</span>
              <span className={styles.summaryValue}>{notesCount}</span>
            </div>
            <div className={styles.summaryRow}>
              <span className={styles.summaryLabel}>Форма запуска</span>
              <span className={styles.summaryValue}>{formStatus}</span>
            </div>
            <div className={styles.summaryRow}>
              <span className={styles.summaryLabel}>Рефлексия</span>
              <span className={styles.summaryValue}>{reflectionStatus}</span>
            </div>
          </div>
        </aside>
        <span className="visually-hidden">
          {origin} {launchStatusLabel(launch.status)} Материалы: {materialsCount} Заметки: {notesCount}
        </span>
      </div>

      {launchesQuery.isError && launchesQuery.data !== undefined ? (
        <StatusNotice
          tone="error"
          title="Не удалось обновить сведения об источнике"
          onRetry={() => {
            void launchesQuery.refetch();
          }}
        />
      ) : null}
    </>
  );
}
