import type { ReactNode } from 'react';

import { classNames } from '../../utils/classNames';
import styles from './StatusNotice.module.scss';

export type StatusTone = 'info' | 'error' | 'success';

interface StatusNoticeProps {
  tone?: StatusTone;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
  className?: string;
}

/** Inline read/mutation notice; errors are announced urgently. */
export function StatusNotice({ tone = 'info', title, children, action, className }: StatusNoticeProps) {
  return (
    <div
      className={classNames(styles.notice, styles[tone], className)}
      role={tone === 'error' ? 'alert' : 'status'}
    >
      <p className={styles.title}>{title}</p>
      {children ? <div className={styles.body}>{children}</div> : null}
      {action ? <div className={styles.action}>{action}</div> : null}
    </div>
  );
}
