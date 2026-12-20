import { Outlet, useLocation, useParams } from 'react-router-dom';

import { LaunchWorkspaceContext } from '../components/LaunchWorkspace';
import { WorkspaceHeader, WorkspaceNotFound, WorkspaceTabs } from '../components/LaunchWorkspace/LaunchWorkspaceChrome';
import type { WorkspaceTab } from '../components/LaunchWorkspace/LaunchWorkspaceChrome.types';
import {
  MaterialsLoadingSkeleton,
  NotesLoadingSkeleton,
  OverviewLoadingSkeleton,
} from '../components/LaunchWorkspace/WorkspaceSkeletons';
import { StatusNotice } from '../components/StatusNotice';
import {
  useGetLaunchQuery,
  useListMaterialsQuery,
  useListNotesQuery,
  useListSectionsQuery,
} from '../redux/api';
import { normalizeApiError } from '../utils/errors';
import { parseRouteId, paths } from '../routes/routes';
import styles from '../components/LaunchWorkspace/LaunchWorkspace.module.scss';

function activeTabFor(pathname: string, moduleId: number, launchId: number): WorkspaceTab {
  const base = paths.launchOverview(moduleId, launchId);

  if (pathname === `${base}/form`) return 'form';
  if (pathname === `${base}/materials`) return 'materials';
  if (pathname === `${base}/notes`) return 'notes';
  if (pathname === `${base}/reflection`) return 'reflection';
  return 'overview';
}

function queryPending(query: { isLoading: boolean; isError: boolean; data?: unknown }): boolean {
  return query.isLoading || (!query.isError && query.data === undefined);
}

interface WorkspaceShellProps {
  moduleId: number;
  launchId: number;
}

function WorkspaceShell({ moduleId, launchId }: WorkspaceShellProps) {
  const query = useGetLaunchQuery({ launchId });
  const location = useLocation();
  const isMaterialsRoute = location.pathname === paths.launchMaterials(moduleId, launchId);
  const isNotesRoute = location.pathname === paths.launchNotes(moduleId, launchId);
  const isOverviewRoute = location.pathname === paths.launchOverview(moduleId, launchId);
  const sectionsQuery = useListSectionsQuery({ launchId }, { skip: !isMaterialsRoute });
  const materialsQuery = useListMaterialsQuery(
    { launchId },
    { skip: !(isMaterialsRoute || isNotesRoute) },
  );
  const notesQuery = useListNotesQuery({ launchId }, { skip: !isNotesRoute });

  const error = query.error ? normalizeApiError(query.error) : null;
  const launch = query.data;

  if (error) {
    if (error.httpStatus === 404) {
      return (
        <div className="workspace-page" data-testid="launch-workspace-page">
          <WorkspaceNotFound />
        </div>
      );
    }

    return (
      <div className="workspace-page" data-testid="launch-workspace-page">
        <StatusNotice
          tone="error"
          title="Не удалось загрузить запуск"
          onRetry={() => {
            void query.refetch();
          }}
        >
          {error.message}
        </StatusNotice>
      </div>
    );
  }

  if (launch === undefined) {
    if (isMaterialsRoute) {
      return (
        <div className="workspace-page" data-testid="launch-workspace-page">
          <div className="workspace-page" data-testid="launch-materials-page">
            <MaterialsLoadingSkeleton />
          </div>
        </div>
      );
    }

    if (isNotesRoute) {
      return (
        <div className="workspace-page" data-testid="launch-workspace-page">
          <div className="workspace-page" data-testid="launch-notes-page">
            <NotesLoadingSkeleton />
          </div>
        </div>
      );
    }

    return (
      <div className="workspace-page" data-testid="launch-workspace-page">
        <OverviewLoadingSkeleton />
      </div>
    );
  }

  if (launch.module_id !== moduleId) {
    return (
      <div className="workspace-page" data-testid="launch-workspace-page">
        <WorkspaceNotFound />
      </div>
    );
  }

  const materialsLoading =
    isMaterialsRoute && (queryPending(sectionsQuery) || queryPending(materialsQuery));
  if (materialsLoading) {
    return (
      <div className="workspace-page" data-testid="launch-workspace-page">
        <div className="workspace-page" data-testid="launch-materials-page">
          <MaterialsLoadingSkeleton />
        </div>
      </div>
    );
  }

  const notesLoading = isNotesRoute && (queryPending(notesQuery) || queryPending(materialsQuery));
  if (notesLoading) {
    return (
      <div className="workspace-page" data-testid="launch-workspace-page">
        <div className="workspace-page" data-testid="launch-notes-page">
          <NotesLoadingSkeleton />
        </div>
      </div>
    );
  }

  const active = activeTabFor(location.pathname, moduleId, launch.id);
  const sectionsError =
    isMaterialsRoute && sectionsQuery.error ? normalizeApiError(sectionsQuery.error) : null;
  const materialsError =
    (isMaterialsRoute || isNotesRoute) && materialsQuery.error
      ? normalizeApiError(materialsQuery.error)
      : null;
  const notesError = isNotesRoute && notesQuery.error ? normalizeApiError(notesQuery.error) : null;
  const sectionsInitialError =
    sectionsError !== null && sectionsQuery.data === undefined ? sectionsError : null;
  const materialsInitialError =
    materialsError !== null && materialsQuery.data === undefined ? materialsError : null;
  const notesInitialError =
    notesError !== null && notesQuery.data === undefined ? notesError : null;

  if (sectionsInitialError || materialsInitialError || notesInitialError) {
    return (
      <LaunchWorkspaceContext.Provider value={{ moduleId, launch }}>
        <div
          className="workspace-page"
          data-testid={isOverviewRoute ? 'launch-overview-page' : 'launch-workspace-page'}
        >
          <WorkspaceHeader />
          <WorkspaceTabs moduleId={moduleId} launchId={launch.id} active={active} />
          <h2 className={styles.routeTitle}>
            {isMaterialsRoute ? 'Разделы и материалы' : 'Заметки'}
          </h2>
          {sectionsInitialError ? (
            <StatusNotice
              tone="error"
              title="Не удалось загрузить разделы"
              onRetry={() => {
                void sectionsQuery.refetch();
              }}
            >
              {sectionsInitialError.message}
            </StatusNotice>
          ) : null}
          {materialsInitialError ? (
            <StatusNotice
              tone="error"
              title="Не удалось загрузить материалы"
              onRetry={() => {
                void materialsQuery.refetch();
              }}
            >
              {materialsInitialError.message}
            </StatusNotice>
          ) : null}
          {notesInitialError ? (
            <StatusNotice
              tone="error"
              title="Не удалось загрузить заметки"
              onRetry={() => {
                void notesQuery.refetch();
              }}
            >
              {notesInitialError.message}
            </StatusNotice>
          ) : null}
        </div>
      </LaunchWorkspaceContext.Provider>
    );
  }

  return (
    <LaunchWorkspaceContext.Provider value={{ moduleId, launch }}>
      <div
        className="workspace-page"
        data-testid={isOverviewRoute ? 'launch-overview-page' : 'launch-workspace-page'}
      >
        <WorkspaceHeader />
        <WorkspaceTabs moduleId={moduleId} launchId={launch.id} active={active} />
        <Outlet />
      </div>
    </LaunchWorkspaceContext.Provider>
  );
}

export function LaunchWorkspaceLayout() {
  const params = useParams();
  const moduleId = parseRouteId(params.moduleId);
  const launchId = parseRouteId(params.launchId);

  if (moduleId === null || launchId === null) {
    return (
      <div className="workspace-page" data-testid="launch-workspace-page">
        <WorkspaceNotFound />
      </div>
    );
  }

  return <WorkspaceShell moduleId={moduleId} launchId={launchId} />;
}
