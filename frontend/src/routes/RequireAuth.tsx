import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';

import { useAppSelector } from '../hooks';
import { selectAuthStatus } from '../redux/selectors';
import { SessionVerification } from './SessionVerification';
import { paths } from './routes';

interface RequireAuthProps {
  children: ReactNode;
}

/**
 * Route guard. A stored but unverified token is checked with `get_me` first so no
 * protected screen issues reads before the session is confirmed; a signed-out
 * visit redirects to the login route with the internal return location. The
 * server stays the authority for protected data and invalidates on a `401`.
 */
export function RequireAuth({ children }: RequireAuthProps) {
  const status = useAppSelector(selectAuthStatus);
  const location = useLocation();

  if (status === 'authenticated') {
    return children;
  }

  if (status === 'unknown') {
    return <SessionVerification />;
  }

  return <Navigate to={paths.login()} replace state={{ from: location }} />;
}
