import { useLocation } from 'react-router-dom';

/** Renders the memory-router location so route changes can be asserted by URL. */
export function LocationProbe() {
  const location = useLocation();

  return <div data-testid="location-probe">{`${location.pathname}${location.search}`}</div>;
}
