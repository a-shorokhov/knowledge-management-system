import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';

import { useAppSelector } from '../hooks';
import { selectAuthStatus } from '../redux/selectors';
import { paths } from './routes';

interface RequireAuthProps {
  children: ReactNode;
}

/**
 * Route guard. A missing/unverified session is redirected to the login route
 * with the internal return location; the server is the real authority for
 * protected data and invalidates the session on a protected `401`.
 */
export function RequireAuth({ children }: RequireAuthProps) {
  const status = useAppSelector(selectAuthStatus);
  const location = useLocation();

  if (status !== 'authenticated') {
    return <Navigate to={paths.login()} replace state={{ from: location }} />;
  }

  return children;
}
