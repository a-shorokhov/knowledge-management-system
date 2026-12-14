import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';

/** The single page title rendered by each screen. */
function pageHeading(root: HTMLElement): HTMLElement | undefined {
  return root.getElementsByTagName('h1')[0];
}

/**
 * Moves focus to the page heading after a route change so keyboard and screen
 * reader users land on the new screen. Search-only changes (the launch view
 * switch) keep focus on the control the user activated.
 */
export function RouteFocus() {
  const { pathname } = useLocation();
  const previousPathname = useRef(pathname);

  useEffect(() => {
    if (previousPathname.current === pathname) {
      return;
    }

    previousPathname.current = pathname;

    const main = document.getElementById('main-content');

    if (!main) {
      return;
    }

    const heading = pageHeading(main);

    if (!heading) {
      return;
    }

    if (!heading.hasAttribute('tabindex')) {
      heading.setAttribute('tabindex', '-1');
    }

    heading.focus();
  }, [pathname]);

  return null;
}
