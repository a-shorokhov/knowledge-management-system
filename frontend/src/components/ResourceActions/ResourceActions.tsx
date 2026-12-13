import { useId, useState, type ReactNode } from 'react';

import { Icon } from '../ui';
import styles from './ResourceActions.module.scss';

interface ResourceActionsProps {
  /** Contextual trigger name, e.g. «Меню Запуск 2». */
  triggerLabel: string;
  children: ReactNode;
  testId?: string;
}

/**
 * Anchored actions menu skeleton. Arrow-key navigation, outside dismissal and
 * focus restoration are implemented in the implementation phase.
 */
export function ResourceActions({ triggerLabel, children, testId }: ResourceActionsProps) {
  const [open, setOpen] = useState(false);
  const menuId = useId();

  return (
    <div className={styles.anchor}>
      <button
        type="button"
        className={styles.trigger}
        aria-label={triggerLabel}
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        data-testid={testId}
        onClick={() => setOpen((value) => !value)}
      >
        <Icon name="more" className={styles.icon} />
      </button>
      {open ? (
        <div id={menuId} className={styles.menu} role="menu" aria-label={triggerLabel}>
          {children}
        </div>
      ) : null}
    </div>
  );
}
