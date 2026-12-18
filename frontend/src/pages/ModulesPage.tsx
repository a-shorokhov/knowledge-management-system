import { useCallback, useMemo, useState } from 'react';

import { ConfirmDialog } from '../components/ConfirmDialog';
import { ModuleCard, type ModuleLaunchCount } from '../components/ModuleCard';
import { ModuleFormDialog } from '../components/ModuleForm';
import { StatusNotice } from '../components/StatusNotice';
import { Button, Icon } from '../components/ui';
import {
  isCommittedParentCleanupFailure,
  useAppDispatch,
  useBoundedCounts,
  useStoredFileCleanup,
  type CountLoader,
} from '../hooks';
import {
  kmsApi,
  useDeleteModuleMutation,
  useListModulesQuery,
  type ModuleResponse,
} from '../redux/api';
import { normalizeApiError } from '../utils/errors';
import styles from './pages.module.scss';

/** Count keys are the module ID; the shared queue deduplicates by key. */
function launchCountKey(moduleId: number): string {
  return String(moduleId);
}

function sortModules(modules: Record<string, ModuleResponse> | undefined): ModuleResponse[] {
  return Object.values(modules ?? {}).sort((left, right) => left.id - right.id);
}

function matchesSearch(module: ModuleResponse, query: string): boolean {
  if (!query) {
    return true;
  }

  return (
    module.title.toLowerCase().includes(query) || module.description.toLowerCase().includes(query)
  );
}

/** Survives any module deletion, so dialog focus never falls back to `<body>`. */
function survivingListControl(): HTMLElement | null {
  return (
    document.querySelector<HTMLElement>('[data-testid^="module-card-"] a') ??
    document.querySelector<HTMLElement>('[data-testid="create-module"]')
  );
}

export function ModulesPage() {
  const dispatch = useAppDispatch();
  const [search, setSearch] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<ModuleResponse | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ModuleResponse | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const { data, isError, isLoading, refetch } = useListModulesQuery();
  const [deleteModule, deleteState] = useDeleteModuleMutation();
  const cleanup = useStoredFileCleanup();

  const modules = useMemo(() => sortModules(data), [data]);
  const countKeys = useMemo(() => modules.map((module) => launchCountKey(module.id)), [modules]);

  const loadLaunchCount = useCallback<CountLoader>(
    (key) =>
      dispatch(kmsApi.endpoints.listLaunches.initiate({ moduleId: Number(key) }, { subscribe: false }))
        .unwrap()
        .then((launches) => Object.keys(launches ?? {}).length)
        .catch(() => null),
    [dispatch],
  );

  const counts = useBoundedCounts(countKeys, loadLaunchCount);

  const query = search.trim().toLowerCase();
  const visibleModules = useMemo(
    () => modules.filter((module) => matchesSearch(module, query)),
    [modules, query],
  );

  const showLoading = isLoading;
  const showInitialReadError = !isLoading && isError && modules.length === 0;
  const showStaleReadError = isError && modules.length > 0;
  const showEmptyCollection = !isLoading && !isError && modules.length === 0;
  const showNoMatches = !isLoading && !isError && modules.length > 0 && visibleModules.length === 0;

  function openEditDialog(module: ModuleResponse) {
    setCreateOpen(false);
    setEditTarget(module);
  }

  function openDeleteDialog(module: ModuleResponse) {
    setDeleteError(null);
    setDeleteTarget(module);
  }

  async function handleConfirmDelete() {
    if (!deleteTarget) {
      return;
    }

    setDeleteError(null);

    try {
      await deleteModule({ moduleId: deleteTarget.id }).unwrap();
      setDeleteTarget(null);
    } catch (raw) {
      const error = normalizeApiError(raw);

      if (isCommittedParentCleanupFailure(error)) {
        // The module was committed as deleted; only the file cleanup is outstanding.
        cleanup.report(error);
        setDeleteTarget(null);
        void refetch();
      } else {
        setDeleteError(error.message);
      }
    }
  }

  return (
    <div className={styles.page} data-testid="modules-page">
      <h1 className={styles.title}>Модули</h1>

      <div className={styles.toolbar}>
        <div className={styles.searchBox}>
          <Icon name="search" className={styles.searchIcon} />
          <input
            type="search"
            className={styles.searchInput}
            aria-label="Поиск модулей"
            placeholder="Поиск..."
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>
        <Button icon="add" data-testid="create-module" onClick={() => setCreateOpen(true)}>
          Создать модуль
        </Button>
      </div>

      {cleanup.warning ? (
        <StatusNotice
          tone="error"
          title={cleanup.warning.message}
          onRetry={
            cleanup.warning.fileIds.length > 0 && !cleanup.running ? cleanup.retry : undefined
          }
        >
          {cleanup.warning.protectedFileIds.length > 0 ? (
            <p>Файл используется другой записью и не будет удалён автоматически.</p>
          ) : null}
        </StatusNotice>
      ) : null}

      {showLoading ? <StatusNotice title="Загрузка модулей…" /> : null}

      {showInitialReadError ? (
        <StatusNotice
          tone="error"
          title="Не удалось загрузить модули"
          onRetry={() => {
            void refetch();
          }}
        />
      ) : null}

      {showStaleReadError ? (
        <StatusNotice
          tone="error"
          title="Не удалось обновить список модулей. Показаны ранее загруженные данные."
          onRetry={() => {
            void refetch();
          }}
        />
      ) : null}

      {showEmptyCollection ? (
        <p className={styles.subtitle}>
          Пока нет модулей. Создайте первый модуль, чтобы начать работу.
        </p>
      ) : null}

      {showNoMatches ? <p className={styles.subtitle}>Ничего не найдено</p> : null}

      <section className={styles.moduleGrid} aria-label="Список модулей" data-testid="module-grid">
        {visibleModules.map((module) => (
          <ModuleCard
            key={module.id}
            module={module}
            launchCount={counts.get(launchCountKey(module.id)) as ModuleLaunchCount}
            onEdit={openEditDialog}
            onDelete={openDeleteDialog}
          />
        ))}
      </section>

      {createOpen ? (
        <ModuleFormDialog
          mode="create"
          onClose={() => setCreateOpen(false)}
          fallbackFocus={survivingListControl}
        />
      ) : null}

      {editTarget ? (
        <ModuleFormDialog
          mode="edit"
          module={editTarget}
          onClose={() => setEditTarget(null)}
          fallbackFocus={survivingListControl}
        />
      ) : null}

      <ConfirmDialog
        open={deleteTarget !== null}
        title={deleteTarget ? `Удалить модуль «${deleteTarget.title}»?` : 'Удалить модуль?'}
        description={
          <>
            <p>
              Вместе с модулем будут удалены все его запуски, материалы, заметки и связанные файлы.
              Действие необратимо.
            </p>
            {deleteError ? <p role="alert">{deleteError}</p> : null}
          </>
        }
        confirmLabel="Удалить модуль"
        pending={deleteState.isLoading}
        onConfirm={() => {
          void handleConfirmDelete();
        }}
        onCancel={() => {
          setDeleteTarget(null);
          setDeleteError(null);
        }}
        fallbackFocus={survivingListControl}
      />
    </div>
  );
}
