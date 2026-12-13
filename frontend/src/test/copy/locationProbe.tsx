import { screen } from '@testing-library/react';
import { useLocation } from 'react-router-dom';

/** Renders the memory-router location so tests can assert navigation by URL. */
export function LocationProbe() {
  const location = useLocation();

  return <div data-testid="location-probe">{`${location.pathname}${location.search}`}</div>;
}

/** Current path and query as seen by the rendered tree. */
export function currentLocation(): string {
  return screen.getByTestId('location-probe').textContent ?? '';
}
