import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';

/** The single page title rendered by each screen. */
function pageHeading(root: HTMLElement): HTMLElement | undefined {
  return root.getElementsByTagName('h1')[0];
}

function focusHeading(heading: HTMLElement): void {
  if (!heading.hasAttribute('tabindex')) {
    heading.setAttribute('tabindex', '-1');
  }

  heading.focus();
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

    if (heading) {
      focusHeading(heading);

      return;
    }

    /**
     * A screen whose title waits for its own read (the copy wizard renders the
     * heading only once the source launch arrives) has no heading on the route
     * change itself. Wait for that title instead of leaving focus on `<body>`,
     * then stop: later local updates must not move focus again.
     */
    const observer = new MutationObserver(() => {
      const appeared = pageHeading(main);

      if (!appeared) {
        return;
      }

      observer.disconnect();
      focusHeading(appeared);
    });

    observer.observe(main, { childList: true, subtree: true });

    return () => observer.disconnect();
  }, [pathname]);

  return null;
}
