import { Navigate } from 'react-router-dom';

import { paths } from '../routes/routes';

/** `/` is only a redirect to the module area. */
export function HomePage() {
  return <Navigate to={paths.modules()} replace />;
}
