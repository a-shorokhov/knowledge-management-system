import { useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';

import closeIcon from '../assets/icon-close.svg';
import downloadIcon from '../assets/icon-download.svg';
import libraryIcon from '../assets/icon-library.svg';
import searchActiveIcon from '../assets/icon-search.svg';
import searchMutedIcon from '../assets/icon-search-muted-w4.svg';
import trashOutlineIcon from '../assets/design-trash-outline.svg';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { StatusNotice } from '../components/StatusNotice';
import { useAppDispatch } from '../hooks';
import {
  kmsApi,
  storedFileTags,
  useCreateStoredFileDeletionMutation,
  useDeleteStoredFileMutation,
  useListStoredFileReferencesQuery,
  useListStoredFilesQuery,
  type StoredFileResponse,
} from '../redux/api';
import { paths } from '../routes/routes';
import { classNames } from '../utils/classNames';
import { normalizeApiError } from '../utils/errors';
import {
  filterStoredFiles,
  formatStoredFileDate,
  formatStoredFileSize,
  formatUsageCount,
  storedFileTypeLabel,
  uniqueAffectedLaunches,
  type LibraryFilter,
} from '../utils/library';
import styles from './LibraryPage.module.scss';

const FILTER_OPTIONS: ReadonlyArray<{ value: LibraryFilter; label: string }> = [
  { value: 'all', label: 'Все' },
  { value: 'used', label: 'Используются' },
  { value: 'unused', label: 'Не используются' },
];

function survivingLibraryControl(): HTMLElement | null {
  return (
    document.querySelector<HTMLElement>('[data-testid="library-search"]') ??
    document.querySelector<HTMLElement>('[data-testid="library-page"] button')
  );
}

interface SkeletonBarProps {
  width: number;
  height: number;
  strong?: boolean;
  marginBottom?: number;
  marginLeft?: 'auto';
}

function SkeletonBar({ width, height, strong = false, marginBottom, marginLeft }: SkeletonBarProps) {
  return (
    <span
      className={classNames(styles.skel, strong ? styles.skelStrong : undefined)}
      style={{ width, height, marginBottom, marginLeft }}
    />
  );
}

function LibraryLoadingSkeleton() {
  return (
    <div className={styles.page} data-testid="library-page">
      <span role="status" className="visually-hidden">
        Загрузка библиотеки…
      </span>
      <div className={styles.pageHeaderBlock}>
        <SkeletonBar width={164} height={34} strong />
      </div>
      <div className={styles.toolbarRow}>
        <div className={styles.filterChips}>
          <SkeletonBar width={42} height={28} strong />
          <SkeletonBar width={98} height={28} />
          <SkeletonBar width={118} height={28} />
        </div>
        <SkeletonBar width={240} height={38} />
      </div>
      <div className={styles.libraryTableWrap}>
        <table className={styles.libraryTable}>
          <thead>
            <tr>
              <th>
                <SkeletonBar width={52} height={12} strong />
              </th>
              <th>
                <SkeletonBar width={92} height={12} strong />
              </th>
              <th>
                <SkeletonBar width={68} height={12} strong />
              </th>
              <th>
                <SkeletonBar width={60} height={12} strong marginLeft="auto" />
              </th>
            </tr>
          </thead>
          <tbody>
            {[0, 1, 2, 3, 4, 5].map((row) => (
              <tr key={row}>
                <td>
                  <SkeletonBar width={170} height={14} strong marginBottom={6} />
                  <SkeletonBar width={80} height={11} />
                </td>
                <td>
                  <SkeletonBar width={92} height={14} />
                </td>
                <td>
                  <SkeletonBar width={74} height={14} />
                </td>
                <td>
                  <div className={styles.tableActionsCell}>
                    <SkeletonBar width={30} height={30} />
                    <SkeletonBar width={30} height={30} />
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

interface LibraryDeleteDialogProps {
  file: StoredFileResponse;
  onClose: () => void;
}

function LibraryDeleteDialog({ file, onClose }: LibraryDeleteDialogProps) {
  const dispatch = useAppDispatch();
  const referenced = file.usage_count > 0;
  const referencesQuery = useListStoredFileReferencesQuery(
    { fileId: file.id },
    { skip: !referenced },
  );
  const [deleteStoredFile, deleteState] = useDeleteStoredFileMutation();
  const [createStoredFileDeletion, cascadeState] = useCreateStoredFileDeletionMutation();
  const [error, setError] = useState<string | null>(null);
  const pendingRef = useRef(false);
  const [submitting, setSubmitting] = useState(false);
  const pending = submitting || deleteState.isLoading || cascadeState.isLoading;
  const references = referencesQuery.data ?? [];
  const referencesError = referencesQuery.error
    ? normalizeApiError(referencesQuery.error)
    : null;
  const affectedLaunches = uniqueAffectedLaunches(references);

  async function confirm() {
    if (pendingRef.current) {
      return;
    }

    pendingRef.current = true;
    setSubmitting(true);
    setError(null);

    try {
      if (file.usage_count === 0) {
        await deleteStoredFile({ fileId: file.id }).unwrap();
      } else {
        await createStoredFileDeletion({
          fileId: file.id,
          storedFileDeletionRequest: { include_referencing_materials: true },
        }).unwrap();
      }

      dispatch(
        kmsApi.util.invalidateTags([
          storedFileTags.list(),
          { type: 'MaterialList' },
          { type: 'NoteList' },
        ]),
      );
      pendingRef.current = false;
      setSubmitting(false);
      onClose();
    } catch (raw) {
      pendingRef.current = false;
      setSubmitting(false);
      setError(normalizeApiError(raw).message);
    }
  }

  function handleClose() {
    if (pending) {
      return;
    }

    setError(null);
    onClose();
  }

  return (
    <ConfirmDialog
      open
      title="Удалить файл?"
      description={
        <div className={styles.deleteDescription}>
          <p className={styles.modalDesc}>
            {referenced ? (
              <>
                Файл <strong>{file.original_filename}</strong> будет удалён из библиотеки и из
                материалов следующих запусков:
              </>
            ) : (
              <>
                Файл <strong>{file.original_filename}</strong> будет удалён из библиотеки.
              </>
            )}
          </p>
          {referenced ? (
            <div className={styles.affectedLaunchesBox}>
              {referencesQuery.isLoading ? (
                <div role="status">Загрузка списка запусков…</div>
              ) : referencesError ? (
                <div role="alert">
                  <div>Не удалось загрузить список запусков. {referencesError.message}</div>
                  <button
                    type="button"
                    className={classNames(styles.btn, styles.btnSecondary, styles.btnSmall)}
                    onClick={() => {
                      void referencesQuery.refetch();
                    }}
                  >
                    Повторить
                  </button>
                </div>
              ) : affectedLaunches.length > 0 ? (
                affectedLaunches.map((launch) => <div key={launch.key}>{launch.label}</div>)
              ) : (
                <div>Файл не используется в материалах запусков</div>
              )}
            </div>
          ) : null}
          {error ? (
            <p className={styles.dialogError} role="alert">
              {error}
            </p>
          ) : null}
        </div>
      }
      confirmLabel="Удалить файл"
      pending={pending}
      onConfirm={() => {
        void confirm();
      }}
      onCancel={handleClose}
      fallbackFocus={survivingLibraryControl}
      preferFallbackOnConfirm
    />
  );
}

/** Screens 28–31: stored-file library list, filters, search and explicit deletion. */
export function LibraryPage() {
  const dispatch = useAppDispatch();
  const filesQuery = useListStoredFilesQuery();
  const [filter, setFilter] = useState<LibraryFilter>('all');
  const [search, setSearch] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<StoredFileResponse | null>(null);
  const [downloadErrors, setDownloadErrors] = useState<Record<number, string>>({});
  const searchRef = useRef<HTMLInputElement>(null);

  const files = useMemo(
    () => Object.values(filesQuery.data ?? {}).sort((left, right) => left.id - right.id),
    [filesQuery.data],
  );
  const filteredFiles = useMemo(
    () => filterStoredFiles(files, filter, search),
    [files, filter, search],
  );
  const readError = filesQuery.error ? normalizeApiError(filesQuery.error) : null;
  const loading = filesQuery.isLoading || (filesQuery.data === undefined && !readError);
  const initialError = readError !== null && filesQuery.data === undefined;
  const staleError = readError !== null && filesQuery.data !== undefined;
  const hasSearch = search.trim() !== '';
  const hasActiveFilter = filter !== 'all';
  const showEmpty = !loading && !initialError && files.length === 0 && !hasSearch;
  const showNoResults =
    !loading &&
    !initialError &&
    !showEmpty &&
    (hasSearch || hasActiveFilter) &&
    filteredFiles.length === 0;
  const showTable = !loading && !initialError && !showEmpty && !showNoResults;

  function resetSearch() {
    setSearch('');
    setFilter('all');
    searchRef.current?.focus();
  }

  async function handleDownload(file: StoredFileResponse) {
    setDownloadErrors((previous) => {
      const next = { ...previous };
      delete next[file.id];

      return next;
    });

    try {
      const result = await dispatch(
        kmsApi.endpoints.downloadStoredFile.initiate(
          { fileId: file.id },
          { subscribe: false, forceRefetch: true },
        ),
      ).unwrap();

      if (!result || typeof result.url !== 'string' || result.url.trim() === '') {
        setDownloadErrors((previous) => ({
          ...previous,
          [file.id]: 'Не удалось получить ссылку на скачивание',
        }));

        return;
      }

      window.open(result.url, '_blank', 'noopener,noreferrer');
    } catch (raw) {
      setDownloadErrors((previous) => ({
        ...previous,
        [file.id]: normalizeApiError(raw).message,
      }));
    }
  }

  if (loading) {
    return <LibraryLoadingSkeleton />;
  }

  return (
    <div className={styles.page} data-testid="library-page">
      <div className={styles.pageHeaderBlock}>
        <h1 className={styles.title}>Библиотека</h1>
      </div>

      {initialError ? (
        <StatusNotice
          tone="error"
          title="Не удалось загрузить библиотеку"
          onRetry={() => {
            void filesQuery.refetch();
          }}
        >
          {readError.message}
        </StatusNotice>
      ) : null}

      {!initialError ? (
        <>
          <div className={styles.toolbarRow}>
            <div className={styles.filterChips} role="group" aria-label="Фильтр файлов">
              {FILTER_OPTIONS.map((option) => {
                const active = filter === option.value;

                return (
                  <button
                    key={option.value}
                    type="button"
                    className={classNames(styles.filterChip, active ? styles.filterChipActive : undefined)}
                    aria-pressed={active}
                    onClick={() => setFilter(option.value)}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>
            <div
              className={classNames(
                styles.searchInputWrap,
                hasSearch ? styles.searchInputWrapFilled : undefined,
              )}
            >
              <img
                className={styles.searchIcon}
                src={hasSearch ? searchActiveIcon : searchMutedIcon}
                alt=""
                aria-hidden="true"
              />
              <input
                ref={searchRef}
                type="search"
                className={styles.searchInput}
                aria-label="Поиск файлов"
                placeholder="Поиск..."
                value={search}
                data-testid="library-search"
                onChange={(event) => setSearch(event.target.value)}
              />
              {hasSearch ? (
                <button
                  type="button"
                  className={styles.searchClearBtn}
                  aria-label="Очистить"
                  onClick={resetSearch}
                >
                  <img
                    className={styles.searchClearIcon}
                    src={closeIcon}
                    alt=""
                    aria-hidden="true"
                  />
                </button>
              ) : null}
            </div>
          </div>

          {staleError ? (
            <StatusNotice
              tone="error"
              title="Не удалось обновить библиотеку. Показаны ранее загруженные данные."
              onRetry={() => {
                void filesQuery.refetch();
              }}
            >
              {readError.message}
            </StatusNotice>
          ) : null}

          {showEmpty ? (
            <section className={styles.emptyStateBox} data-testid="library-empty-state">
              <div className={styles.emptyStateIcon}>
                <img className={styles.emptyStateIconAsset} src={libraryIcon} alt="" aria-hidden="true" />
              </div>
              <h2 className={styles.emptyStateTitle}>Файлов в библиотеке пока нет</h2>
              <p className={styles.emptyStateDesc}>
                Загруженные материалы запусков автоматически появляются здесь, чтобы их можно было
                переиспользовать в других запусках.
              </p>
              <Link to={paths.modules()} className={classNames(styles.btn, styles.btnPrimary)}>
                Перейти к модулям
              </Link>
            </section>
          ) : null}

          {showNoResults ? (
            <section className={styles.emptyStateBox} data-testid="library-empty-state">
              <div className={styles.emptyStateIcon}>
                <img
                  className={styles.emptyStateIconAsset}
                  src={searchActiveIcon}
                  alt=""
                  aria-hidden="true"
                />
              </div>
              <h2 className={styles.emptyStateTitle}>Ничего не найдено</h2>
              <p className={styles.emptyStateDesc}>
                {hasSearch ? (
                  <>
                    По запросу «{search.trim()}» файлы не найдены.
                    <br />
                    Попробуйте изменить запрос или сбросить поиск.
                  </>
                ) : (
                  <>
                    Файлы по выбранному фильтру не найдены.
                    <br />
                    Попробуйте изменить фильтр или сбросить поиск.
                  </>
                )}
              </p>
              <button
                type="button"
                className={classNames(styles.btn, styles.btnSecondary)}
                onClick={resetSearch}
              >
                {hasSearch ? 'Сбросить поиск' : 'Сбросить фильтр'}
              </button>
            </section>
          ) : null}

          {showTable ? (
            <div
              className={styles.libraryTableWrap}
              data-testid="library-table-wrap"
              role="region"
              aria-label="Файлы библиотеки"
              tabIndex={0}
            >
              <table className={styles.libraryTable}>
                <thead>
                  <tr>
                    <th scope="col">Файл</th>
                    <th scope="col">Использование</th>
                    <th scope="col">Загружен</th>
                    <th scope="col">Действия</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredFiles.map((file) => (
                    <tr key={file.id} data-testid={`library-row-${String(file.id)}`}>
                      <td>
                        <div className={styles.fileCellName}>{file.original_filename}</div>
                        <div className={styles.fileCellMeta}>
                          {storedFileTypeLabel(file)} • {formatStoredFileSize(file.size_bytes)}
                        </div>
                        {downloadErrors[file.id] ? (
                          <p className={styles.rowError} role="alert">
                            {downloadErrors[file.id]}
                          </p>
                        ) : null}
                      </td>
                      <td>{formatUsageCount(file.usage_count)}</td>
                      <td>{formatStoredFileDate(file.created_at)}</td>
                      <td>
                        <div className={styles.tableActionsCell}>
                          <button
                            type="button"
                            className={classNames(styles.iconBtnBordered, styles.downloadButton)}
                            aria-label={`Скачать ${file.original_filename}`}
                            onClick={() => {
                              void handleDownload(file);
                            }}
                          >
                            <img src={downloadIcon} alt="" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            className={classNames(styles.iconBtnBordered, styles.deleteButton)}
                            aria-label={`Удалить ${file.original_filename}`}
                            onClick={() => setDeleteTarget(file)}
                          >
                            <img src={trashOutlineIcon} alt="" aria-hidden="true" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </>
      ) : null}

      {deleteTarget ? (
        <LibraryDeleteDialog file={deleteTarget} onClose={() => setDeleteTarget(null)} />
      ) : null}
    </div>
  );
}
