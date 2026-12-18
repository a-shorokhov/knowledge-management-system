import type { ReactNode } from 'react';

import { classNames } from '../../utils/classNames';
import { Button } from '../ui';
import styles from './StatusNotice.module.scss';

export type StatusTone = 'info' | 'error' | 'success';

interface StatusNoticeProps {
  tone?: StatusTone;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
  /** Read failure retry: renders the standard «Повторить» control. */
  onRetry?: () => void;
  className?: string;
}

/** Inline read/mutation notice; errors are announced urgently and offer retry. */
export function StatusNotice({ tone = 'info', title, children, action, onRetry, className }: StatusNoticeProps) {
  const urgent = tone === 'error';

  return (
    <div
      className={classNames(styles.notice, styles[tone], className)}
      role={urgent ? 'alert' : 'status'}
      aria-live={urgent ? 'assertive' : 'polite'}
    >
      <p className={styles.title}>{title}</p>
      {children ? <div className={styles.body}>{children}</div> : null}
      {onRetry || action ? (
        <div className={styles.action}>
          {onRetry ? (
            <Button variant="secondary" onClick={onRetry}>
              Повторить
            </Button>
          ) : null}
          {action}
        </div>
      ) : null}
    </div>
  );
}
