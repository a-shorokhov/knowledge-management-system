import { Outlet, Route, Routes } from 'react-router-dom';

import { AppShell } from '../components/AppShell';
import { CopyLaunchPage } from '../pages/CopyLaunchPage';
import { HomePage } from '../pages/HomePage';
import { LaunchesPage } from '../pages/LaunchesPage';
import { LoginPage } from '../pages/LoginPage';
import { ModulesPage } from '../pages/ModulesPage';
import { NotFoundPage } from '../pages/NotFoundPage';
import { ProfilePage } from '../pages/ProfilePage';
import { RequireAuth } from './RequireAuth';
import { RouteFocus } from './RouteFocus';
import { ROUTES } from './routes';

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
          <Route path={ROUTES.copyFields} element={<CopyLaunchPage step="fields" />} />
          <Route path={ROUTES.copyMaterials} element={<CopyLaunchPage step="materials" />} />
          <Route path={ROUTES.profile} element={<ProfilePage />} />
        </Route>
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
    </>
  );
}
