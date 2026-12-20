import { Outlet, Route, Routes } from 'react-router-dom';

import { AppShell } from '../components/AppShell';
import { AssistantPage } from '../pages/AssistantPage';
import { CopyLaunchPage } from '../pages/CopyLaunchPage';
import { HomePage } from '../pages/HomePage';
import { LaunchCreatePage } from '../pages/LaunchCreatePage';
import { LaunchEditPage } from '../pages/LaunchEditPage';
import { LaunchFormPage } from '../pages/LaunchFormPage';
import { LaunchOverviewPage } from '../pages/LaunchOverviewPage';
import { LaunchWorkspaceLayout } from '../pages/LaunchWorkspaceLayout';
import { LaunchesPage } from '../pages/LaunchesPage';
import { LibraryPage } from '../pages/LibraryPage';
import { LoginPage } from '../pages/LoginPage';
import { ModulesPage } from '../pages/ModulesPage';
import { NotFoundPage } from '../pages/NotFoundPage';
import { ProfilePage } from '../pages/ProfilePage';
import { RequireAuth } from './RequireAuth';
import { RouteFocus } from './RouteFocus';
import { ROUTES } from './routes';
import {
  LaunchMaterialsPage,
  LaunchNotesPage,
  LaunchReflectionPage,
} from '../pages/LaunchContentPlaceholders';

function ProtectedLayout() {
  return (
    <RequireAuth>
      <AppShell>
        <Outlet />
      </AppShell>
    </RequireAuth>
  );
}

/** Router-agnostic route tree so tests can mount it under a memory router. */
export function AppRoutes() {
  return (
    <>
      <RouteFocus />
      <Routes>
        <Route path={ROUTES.home} element={<HomePage />} />
        <Route path={ROUTES.login} element={<LoginPage />} />
        <Route element={<ProtectedLayout />}>
          <Route path={ROUTES.modules} element={<ModulesPage />} />
          <Route path={ROUTES.module} element={<LaunchesPage />} />
          <Route path={ROUTES.launchCreate} element={<LaunchCreatePage />} />
          <Route path={ROUTES.launchOverview} element={<LaunchWorkspaceLayout />}>
            <Route index element={<LaunchOverviewPage />} />
            <Route path="edit" element={<LaunchEditPage />} />
            <Route path="form" element={<LaunchFormPage />} />
            <Route path="materials" element={<LaunchMaterialsPage />} />
            <Route path="notes" element={<LaunchNotesPage />} />
            <Route path="reflection" element={<LaunchReflectionPage />} />
          </Route>
          <Route path={ROUTES.copyFields} element={<CopyLaunchPage step="fields" />} />
          <Route path={ROUTES.copyMaterials} element={<CopyLaunchPage step="materials" />} />
          <Route path={ROUTES.library} element={<LibraryPage />} />
          <Route path={ROUTES.assistant} element={<AssistantPage />} />
          <Route path={ROUTES.profile} element={<ProfilePage />} />
        </Route>
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
    </>
  );
}
