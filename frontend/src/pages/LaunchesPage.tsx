import { useCallback, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';

import { ConfirmDialog } from '../components/ConfirmDialog';
import { LaunchFormDialog } from '../components/LaunchForm';
import { LaunchList } from '../components/LaunchList';
import { ModuleFormDialog } from '../components/ModuleForm';
import { ResourceActions } from '../components/ResourceActions';
import { StatusNotice } from '../components/StatusNotice';
import { Button, Icon } from '../components/ui';
import {
  isCommittedParentCleanupFailure,
  useAppDispatch,
  useBoundedCounts,
  useStoredFileCleanup,
  type CountKey,
  type CountLoader,
  type CountState,
} from '../hooks';
import {
  kmsApi,
  useDeleteLaunchMutation,
  useDeleteModuleMutation,
  useGetModuleQuery,
  useListLaunchesQuery,
  type LaunchResponse,
} from '../redux/api';
import { parseLaunchView, parseRouteId, paths, type LaunchView } from '../routes/routes';
import { classNames } from '../utils/classNames';
import { normalizeApiError } from '../utils/errors';
import { sortLaunchesDescending } from '../utils/launch';
import pageStyles from './pages.module.scss';
import styles from './LaunchesPage.module.scss';

const MATERIALS = 'materials';
const NOTES = 'notes';

/** Count keys are operation-scoped so one queue serves both launch counts. */
function countKey(operation: typeof MATERIALS | typeof NOTES, launchId: number): CountKey {
  return `${operation}:${launchId}`;
}

function ViewSwitch({ moduleId, view }: { moduleId: number; view: LaunchView }) {
  return (
    <div className={pageStyles.viewSwitcher} role="group" aria-label="Переключатель вида">
      <Link
        to={paths.launches(moduleId, 'table')}
        className={classNames(
          pageStyles.viewSegment,
          view === 'table' ? pageStyles.viewSegmentActive : undefined,
        )}
        aria-current={view === 'table' ? 'true' : undefined}
      >
        <Icon name="table" className={pageStyles.segmentIcon} />
        <span>Таблица</span>
      </Link>
      <Link
        to={paths.launches(moduleId, 'cards')}
        className={classNames(
          pageStyles.viewSegment,
          view === 'cards' ? pageStyles.viewSegmentActive : undefined,
        )}
        aria-current={view === 'cards' ? 'true' : undefined}
      >
        <Icon name="cards" className={pageStyles.segmentIcon} />
        <span>Карточки</span>
      </Link>
    </div>
  );
}

/** Neutral state for an invalid, missing or foreign module: no ownership disclosure. */
function MissingModuleNotice() {
  return (
    <StatusNotice title="Не найдено" action={<Link to={paths.modules()}>К списку модулей</Link>}>
      Модуль не найден.
    </StatusNotice>
  );
}

/** Survives any launch deletion, so dialog focus never falls back to `<body>`. */
function survivingListControl(): HTMLElement | null {
  return (
    document.querySelector<HTMLElement>('[data-testid="create-launch"]') ??
    document.querySelector<HTMLElement>('[data-testid^="launch-actions-"]')
  );
}

interface DeleteFailure {
  launchId: number;
  message: string;
  /** A transport failure leaves the outcome unknown; the list is re-read instead. */
  unconfirmed: boolean;
}

interface LaunchAreaProps {
  moduleId: number;
  view: LaunchView;
}

function LaunchArea({ moduleId, view }: LaunchAreaProps) {
  const dispatch = useAppDispatch();
  const navigate = useNavigate();
  const moduleQuery = useGetModuleQuery({ moduleId });
  const launchesQuery = useListLaunchesQuery({ moduleId });
  const [deleteLaunch] = useDeleteLaunchMutation();
  const [deleteModule, moduleDeleteState] = useDeleteModuleMutation();
  const cleanup = useStoredFileCleanup();
  const [createOpen, setCreateOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<LaunchResponse | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<LaunchResponse | null>(null);
  const [deleteFailure, setDeleteFailure] = useState<DeleteFailure | null>(null);
  const [moduleFormOpen, setModuleFormOpen] = useState(false);
  const [moduleDeleteOpen, setModuleDeleteOpen] = useState(false);
  const [moduleDeleteError, setModuleDeleteError] = useState<string | null>(null);

  const moduleError = moduleQuery.error ? normalizeApiError(moduleQuery.error) : null;
  const launchesError = launchesQuery.error ? normalizeApiError(launchesQuery.error) : null;
  const launches = launchesQuery.data;
  const orderedLaunches = useMemo(() => (launches ? sortLaunchesDescending(launches) : []), [launches]);
  const countsEnabled = !moduleError && !launchesError && view === 'cards';

  const countKeys = useMemo<CountKey[]>(
    () =>
      countsEnabled
        ? orderedLaunches.flatMap((launch) => [
            countKey(MATERIALS, launch.id),
            countKey(NOTES, launch.id),
          ])
        : [],
    [countsEnabled, orderedLaunches],
  );

  const loadCount = useCallback<CountLoader>(
    (key) => {
      const [operation, rawId] = key.split(':');
      const launchId = Number(rawId);

      if (operation === MATERIALS) {
        return dispatch(kmsApi.endpoints.listMaterials.initiate({ launchId }, { subscribe: false }))
          .unwrap()
          .then((materials) => Object.keys(materials ?? {}).length)
          .catch(() => null);
      }

      return dispatch(kmsApi.endpoints.listNotes.initiate({ launchId }, { subscribe: false }))
        .unwrap()
        .then((notes) => Object.keys(notes ?? {}).length)
        .catch(() => null);
    },
    [dispatch],
  );

  const counts = useBoundedCounts(countKeys, loadCount);

  const materialCounts = useMemo(() => {
    const map = new Map<number, CountState>();

    for (const launch of orderedLaunches) {
      map.set(launch.id, counts.get(countKey(MATERIALS, launch.id)));
    }

    return map;
  }, [orderedLaunches, counts]);

  const noteCounts = useMemo(() => {
    const map = new Map<number, CountState>();

    for (const launch of orderedLaunches) {
      map.set(launch.id, counts.get(countKey(NOTES, launch.id)));
    }

    return map;
  }, [orderedLaunches, counts]);

  if (moduleError?.httpStatus === 404 || launchesError?.httpStatus === 404) {
    return (
      <div className={pageStyles.page} data-testid="launches-page">
        {cleanup.warning ? (
          <StatusNotice
            tone="error"
            title={cleanup.warning.message}
            onRetry={cleanup.warning.fileIds.length > 0 && !cleanup.running ? cleanup.retry : undefined}
          />
        ) : null}
        <MissingModuleNotice />
      </div>
    );
  }

  const module = moduleQuery.data;
  const loadingTitle =
    !module && !moduleError
      ? 'Загрузка запусков…'
      : module && launchesQuery.isLoading && !launches
        ? 'Загрузка запусков…'
        : null;

  async function runDeleteLaunch(launchId: number): Promise<void> {
    setDeleteFailure(null);

    try {
      await deleteLaunch({ launchId }).unwrap();
      // The mutation retires this launch's detail tag, which invalidates every cached
      // module launch list that contains it, so the committed removal reaches the cache
      // even when this page was left while the DELETE was outstanding.
    } catch (raw) {
      const error = normalizeApiError(raw);

      if (isCommittedParentCleanupFailure(error)) {
        cleanup.report(error);

        return;
      }

      if (error.kind === 'network') {
        // No response: the launch may already be gone, so re-read instead of guessing.
        await launchesQuery.refetch();
        setDeleteFailure({ launchId, message: error.message, unconfirmed: true });

        return;
      }

      if (error.httpStatus === 404) {
        // Already absent, which is the requested end state; the invalidation confirms it.
        return;
      }

      setDeleteFailure({ launchId, message: error.message, unconfirmed: false });
    }
  }

  function handleConfirmDelete() {
    const target = deleteTarget;

    if (!target) {
      return;
    }

    // Confirming ends the dialog's job: closing it here hands focus back to a
    // surviving list control even when the row's own trigger is removed.
    setDeleteTarget(null);
    void runDeleteLaunch(target.id);
  }

  async function handleConfirmModuleDelete() {
    setModuleDeleteError(null);

    try {
      await deleteModule({ moduleId }).unwrap();
      navigate(paths.modules());
    } catch (raw) {
      const error = normalizeApiError(raw);

      if (isCommittedParentCleanupFailure(error)) {
        // The module is already gone; the neutral state replaces the header and the
        // cleanup warning stays reachable on this screen.
        cleanup.report(error);
        setModuleDeleteOpen(false);
      } else {
        setModuleDeleteError(error.message);
      }
    }
  }

  return (
    <div className={pageStyles.page} data-testid="launches-page">
      {cleanup.warning ? (
        <StatusNotice
          tone="error"
          title={cleanup.warning.message}
          onRetry={cleanup.warning.fileIds.length > 0 && !cleanup.running ? cleanup.retry : undefined}
        >
          {cleanup.warning.protectedFileIds.length > 0 ? (
            <p>Файл используется другой записью и не будет удалён автоматически.</p>
          ) : null}
        </StatusNotice>
      ) : null}

      {deleteFailure ? (
        <StatusNotice
          tone="error"
          title={
            deleteFailure.unconfirmed
              ? 'Не удалось подтвердить удаление запуска'
              : 'Не удалось удалить запуск'
          }
          onRetry={
            deleteFailure.unconfirmed
              ? undefined
              : () => {
                  void runDeleteLaunch(deleteFailure.launchId);
                }
          }
        >
          {deleteFailure.unconfirmed
            ? `${deleteFailure.message}. Список запусков перечитан: запуск может быть уже удалён, проверьте его перед повтором.`
            : deleteFailure.message}
        </StatusNotice>
      ) : null}

      {moduleError ? (
        <StatusNotice
          tone="error"
          title="Не удалось загрузить модуль"
          onRetry={() => {
            void moduleQuery.refetch();
          }}
        />
      ) : null}

      {module ? (
        <>
          <div className={pageStyles.pageHeader}>
            <Link className={pageStyles.backLink} to={paths.modules()}>
              <Icon name="arrowLeft" className={pageStyles.backIcon} />
              <span>Все модули</span>
            </Link>
            <div className={pageStyles.pageHeaderRow}>
              <div className={pageStyles.titleStack}>
                <h1 className={pageStyles.title}>{module.title}</h1>
                {module.description ? <p className={pageStyles.subtitle}>{module.description}</p> : null}
              </div>
              <ResourceActions triggerLabel="Действия" visibleLabel="Действия" testId="module-launch-actions">
                <button
                  type="button"
                  role="menuitem"
                  className={styles.menuItem}
                  onClick={() => setModuleFormOpen(true)}
                >
                  <Icon name="edit" className={styles.menuIcon} />
                  Редактировать модуль
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className={styles.menuItem}
                  onClick={() => {
                    setModuleDeleteError(null);
                    setModuleDeleteOpen(true);
                  }}
                >
                  <Icon name="delete" className={styles.menuIcon} />
                  Удалить модуль
                </button>
              </ResourceActions>
            </div>
          </div>

          <div className={pageStyles.sectionHeader}>
            <div className={pageStyles.sectionTitleRow}>
              <h2 className={pageStyles.sectionTitle}>Запуски</h2>
              <span className={pageStyles.sectionCount}>{orderedLaunches.length}</span>
            </div>
            <div className={pageStyles.toolbar}>
              <ViewSwitch moduleId={moduleId} view={view} />
              <Button icon="add" data-testid="create-launch" onClick={() => setCreateOpen(true)}>
                Создать запуск
              </Button>
            </div>
          </div>
        </>
      ) : null}

      {loadingTitle ? <StatusNotice title={loadingTitle} /> : null}

      {module ? (
        <>
          {launchesError && !launches ? (
            <StatusNotice
              tone="error"
              title="Не удалось загрузить запуски"
              onRetry={() => {
                void launchesQuery.refetch();
              }}
            />
          ) : null}

          {launchesError && launches ? (
            <StatusNotice
              tone="error"
              title="Не удалось обновить список запусков. Показаны ранее загруженные данные."
              onRetry={() => {
                void launchesQuery.refetch();
              }}
            />
          ) : null}

          {!launchesQuery.isLoading && !launchesError && orderedLaunches.length === 0 ? (
            <p className={pageStyles.subtitle}>
              Пока нет запусков. Создайте первый запуск, чтобы начать работу.
            </p>
          ) : null}

          <section className={pageStyles.listRegion} aria-label="Список запусков" data-testid="launch-list">
            {launches && orderedLaunches.length > 0 ? (
              <LaunchList
                launches={launches}
                view={view}
                materialCounts={materialCounts}
                noteCounts={noteCounts}
                onEdit={(launch) => setEditTarget(launch)}
                onCopy={(launch) => {
                  // The wizard owns the draft; the origin view travels with the route.
                  navigate(paths.copyFields(moduleId, launch.id), { state: { originView: view } });
                }}
                onDelete={(launch) => {
                  setDeleteFailure(null);
                  setDeleteTarget(launch);
                }}
              />
            ) : null}
          </section>

          {createOpen ? (
            <LaunchFormDialog
              mode="create"
              moduleId={moduleId}
              onClose={() => setCreateOpen(false)}
              fallbackFocus={survivingListControl}
            />
          ) : null}

          {editTarget ? (
            <LaunchFormDialog
              mode="edit"
              moduleId={moduleId}
              launch={editTarget}
              onClose={() => setEditTarget(null)}
              fallbackFocus={survivingListControl}
            />
          ) : null}

          {moduleFormOpen ? (
            <ModuleFormDialog
              mode="edit"
              module={module}
              onClose={() => setModuleFormOpen(false)}
              fallbackFocus={survivingListControl}
            />
          ) : null}

          <ConfirmDialog
            open={deleteTarget !== null}
            title={deleteTarget ? `Удалить запуск «${deleteTarget.title}»?` : 'Удалить запуск?'}
            description={
              <p>Запуск, его материалы, заметки и связанные файлы будут удалены. Действие необратимо.</p>
            }
            confirmLabel="Удалить запуск"
            preferFallbackOnConfirm
            onConfirm={handleConfirmDelete}
            onCancel={() => {
              setDeleteTarget(null);
            }}
            fallbackFocus={survivingListControl}
          />

          <ConfirmDialog
            open={moduleDeleteOpen}
            title={`Удалить модуль «${module.title}»?`}
            description={
              <>
                <p>
                  Вместе с модулем будут удалены все его запуски, материалы, заметки и связанные файлы.
                  Действие необратимо.
                </p>
                {moduleDeleteError ? <p role="alert">{moduleDeleteError}</p> : null}
              </>
            }
            confirmLabel="Удалить модуль"
            pending={moduleDeleteState.isLoading}
            onConfirm={() => {
              void handleConfirmModuleDelete();
            }}
            onCancel={() => {
              setModuleDeleteOpen(false);
              setModuleDeleteError(null);
            }}
            fallbackFocus={survivingListControl}
          />
        </>
      ) : null}
    </div>
  );
}

/** Screens 03/04: one cached launch collection rendered as cards or as a table. */
export function LaunchesPage() {
  const { moduleId: moduleIdParam } = useParams();
  const [searchParams] = useSearchParams();
  const moduleId = parseRouteId(moduleIdParam);
  const view = parseLaunchView(searchParams.get('view'));

  if (moduleId === null) {
    return (
      <div className={pageStyles.page} data-testid="launches-page">
        <MissingModuleNotice />
      </div>
    );
  }

  return <LaunchArea moduleId={moduleId} view={view} />;
}
