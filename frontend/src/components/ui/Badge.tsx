import type { ReactNode } from 'react';

import { classNames } from '../../utils/classNames';
import styles from './Badge.module.scss';

export type BadgeTone = 'neutral' | 'meta' | 'draft' | 'active' | 'completed' | 'danger';

interface BadgeProps {
  tone?: BadgeTone;
  children: ReactNode;
  className?: string;
}

export function Badge({ tone = 'neutral', children, className }: BadgeProps) {
  return <span className={classNames(styles.badge, styles[tone], className)}>{children}</span>;
}
