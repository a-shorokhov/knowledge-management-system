import { useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';

import { useDeleteLaunchMutation, useGetModuleQuery } from '../../redux/api';
import { paths } from '../../routes/routes';
import { classNames } from '../../utils/classNames';
import { normalizeApiError } from '../../utils/errors';
import { launchStatusLabel } from '../../utils/launch';
import { ConfirmDialog } from '../ConfirmDialog';
import { ResourceActions } from '../ResourceActions';
import { StatusNotice } from '../StatusNotice';
import { Badge, Icon } from '../ui';
import { useLaunchWorkspace } from './context';
import type { WorkspaceTab } from './LaunchWorkspaceChrome.types';
import styles from './LaunchWorkspace.module.scss';

/** Neutral state for invalid, missing or foreign workspace IDs. */
export function WorkspaceNotFound() {
  return (
    <div className={styles.notFound} data-testid="workspace-not-found">
      <StatusNotice title="Не найдено" action={<Link to={paths.modules()}>К списку модулей</Link>}>
        Запуск недоступен.
      </StatusNotice>
    </div>
  );
}

const WORKSPACE_TABS: ReadonlyArray<{
  id: WorkspaceTab;
  label: string;
  path: (moduleId: number, launchId: number) => string;
}> = [
  { id: 'overview', label: 'Основные сведения', path: paths.launchOverview },
  { id: 'form', label: 'Форма запуска', path: paths.launchForm },
  { id: 'materials', label: 'Разделы и материалы', path: paths.launchMaterials },
  { id: 'notes', label: 'Заметки', path: paths.launchNotes },
  { id: 'reflection', label: 'Рефлексия', path: paths.launchReflection },
];

/** F1 route-link aliases; visually hidden secondary navigation keeps both style vocabularies. */
const ROUTE_ALIASES: ReadonlyArray<{
  id: WorkspaceTab;
  label: string;
  path: (moduleId: number, launchId: number) => string;
}> = [
  { id: 'overview', label: 'Обзор', path: paths.launchOverview },
  { id: 'form', label: 'Форма', path: paths.launchForm },
  { id: 'materials', label: 'Материалы', path: paths.launchMaterials },
];

interface WorkspaceTabsProps {
  moduleId: number;
  launchId: number;
  active: WorkspaceTab;
}

export function WorkspaceTabs({ moduleId, launchId, active }: WorkspaceTabsProps) {
  return (
    <>
      <nav className={styles.tabs} aria-label="Разделы запуска">
        {WORKSPACE_TABS.map((tab) => {
          const isActive = tab.id === active;

          return (
            <Link
              key={tab.id}
              to={tab.path(moduleId, launchId)}
              className={isActive ? `${styles.tab} ${styles.tabActive}` : styles.tab}
              aria-current={isActive ? 'page' : undefined}
            >
              {tab.label}
            </Link>
          );
        })}
      </nav>
      <nav className="visually-hidden" aria-label="Навигация запуска">
        {ROUTE_ALIASES.map((tab) => (
          <Link
            key={tab.id}
            to={tab.path(moduleId, launchId)}
            aria-current={tab.id === active ? 'page' : undefined}
          >
            {tab.label}
          </Link>
        ))}
      </nav>
    </>
  );
}

function statusTone(status: 'draft' | 'active' | 'completed'): 'draft' | 'active' | 'completed' {
  if (status === 'active') {
    return 'active';
  }

  return status === 'completed' ? 'completed' : 'draft';
}

export function WorkspaceHeader() {
  const { moduleId, launch } = useLaunchWorkspace();
  const moduleQuery = useGetModuleQuery({ moduleId });
  const navigate = useNavigate();
  const [deleteLaunch] = useDeleteLaunchMutation();
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deletePending, setDeletePending] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const pendingRef = useRef(false);

  const statusClass =
    launch.status === 'active'
      ? styles.statusActive
      : launch.status === 'completed'
        ? styles.statusCompleted
        : styles.statusDraft;

  function openDelete() {
    setDeleteError(null);
    setDeleteOpen(true);
  }

  async function confirmDelete() {
    if (pendingRef.current) {
      return;
    }

    pendingRef.current = true;
    setDeletePending(true);
    setDeleteError(null);

    try {
      await deleteLaunch({ launchId: launch.id }).unwrap();
      setDeleteOpen(false);
      navigate(paths.launches(moduleId, 'cards'), { replace: true });
    } catch (raw) {
      const error = normalizeApiError(raw);

      setDeleteError(error.message);
    } finally {
      pendingRef.current = false;
      setDeletePending(false);
    }
  }

  return (
    <div className={styles.header}>
      <Link className={styles.backLink} to={paths.launches(moduleId, 'cards')}>
        <Icon name="arrowLeft" className={styles.backIcon} />
        <span>{moduleQuery.data?.title ?? ''}</span>
      </Link>
      <div className={styles.headerRow}>
        <div className={styles.titleGroup}>
          <h1 className={styles.title}>{launch.title}</h1>
          <Badge
            tone={statusTone(launch.status)}
            className={classNames(styles.statusBadge, statusClass)}
          >
            {launchStatusLabel(launch.status)}
          </Badge>
        </div>
        <ResourceActions
          triggerLabel="Действия"
          visibleLabel="Действия"
          testId={`launch-actions-${launch.id}`}
        >
          <button
            type="button"
            role="menuitem"
            className={styles.menuItem}
            onClick={() => navigate(paths.launchEdit(moduleId, launch.id))}
          >
            <Icon name="edit" className={styles.menuIcon} />
            Редактировать
          </button>
          <button
            type="button"
            role="menuitem"
            className={styles.menuItem}
            onClick={() =>
              navigate(paths.copyFields(moduleId, launch.id), { state: { originView: 'cards' } })
            }
          >
            <Icon name="copy" className={styles.menuIcon} />
            Скопировать запуск
          </button>
          <div className={styles.menuDivider} role="separator" />
          <button
            type="button"
            role="menuitem"
            className={`${styles.menuItem} ${styles.menuItemDanger}`}
            onClick={openDelete}
          >
            <Icon name="delete" className={styles.menuIcon} />
            Удалить запуск
          </button>
        </ResourceActions>
      </div>

      <ConfirmDialog
        open={deleteOpen}
        title="Удалить запуск?"
        description={
          <>
            <p>
              «{launch.title}» и все его разделы, материалы и заметки будут удалены без
              возможности восстановления. Файлы останутся в библиотеке и не удаляются.
            </p>
            {deleteError ? <p role="alert">{deleteError}</p> : null}
          </>
        }
        confirmLabel="Удалить запуск"
        pending={deletePending}
        onConfirm={() => {
          void confirmDelete();
        }}
        onCancel={() => {
          if (!deletePending) {
            setDeleteOpen(false);
            setDeleteError(null);
          }
        }}
        fallbackFocus={() => document.querySelector<HTMLElement>('[data-testid^="launch-actions-"]')}
      />
    </div>
  );
}
