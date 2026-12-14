import type { HTMLAttributes, ReactNode } from 'react';

import { classNames } from '../../utils/classNames';
import styles from './Badge.module.scss';

export type BadgeTone = 'neutral' | 'meta' | 'draft' | 'active' | 'completed' | 'danger';

interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  tone?: BadgeTone;
  children: ReactNode;
}

export function Badge({ tone = 'neutral', children, className, ...rest }: BadgeProps) {
  return (
    <span className={classNames(styles.badge, styles[tone], className)} {...rest}>
      {children}
    </span>
  );
}
