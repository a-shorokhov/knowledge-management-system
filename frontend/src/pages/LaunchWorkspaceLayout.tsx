import { useEffect, useState } from 'react';
import { Outlet, useLocation, useParams } from 'react-router-dom';

import { LaunchWorkspaceContext } from '../components/LaunchWorkspace';
import { WorkspaceHeader, WorkspaceNotFound, WorkspaceTabs } from '../components/LaunchWorkspace/LaunchWorkspaceChrome';
import type { WorkspaceTab } from '../components/LaunchWorkspace/LaunchWorkspaceChrome.types';
import { StatusNotice } from '../components/StatusNotice';
import { useGetLaunchQuery } from '../redux/api';
import { normalizeApiError } from '../utils/errors';
import { parseRouteId, paths } from '../routes/routes';

function activeTabFor(pathname: string, moduleId: number, launchId: number): WorkspaceTab {
  const base = paths.launchOverview(moduleId, launchId);

  if (pathname === `${base}/form`) return 'form';
  if (pathname === `${base}/materials`) return 'materials';
  if (pathname === `${base}/notes`) return 'notes';
  if (pathname === `${base}/reflection`) return 'reflection';
  return 'overview';
}

interface WorkspaceShellProps {
  moduleId: number;
  launchId: number;
}

function WorkspaceShell({ moduleId, launchId }: WorkspaceShellProps) {
  const query = useGetLaunchQuery({ launchId });
  const location = useLocation();
  const error = query.error ? normalizeApiError(query.error) : null;
  const launch = query.data;
  const [loadingVisible, setLoadingVisible] = useState(false);

  useEffect(() => {
    if (launch !== undefined || error) {
      return;
    }

    const timer = window.setTimeout(() => setLoadingVisible(true), 20);

    return () => window.clearTimeout(timer);
  }, [launch, error]);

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
    return (
      <div className="workspace-page" data-testid="launch-workspace-page">
        {loadingVisible ? <StatusNotice title="Загрузка запуска…" /> : null}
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

  const active = activeTabFor(location.pathname, moduleId, launch.id);

  return (
    <LaunchWorkspaceContext.Provider value={{ moduleId, launch }}>
      <div className="workspace-page" data-testid="launch-workspace-page">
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

