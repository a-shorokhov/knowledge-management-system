import type { ButtonHTMLAttributes } from 'react';

import { classNames } from '../../utils/classNames';
import { Icon, type IconName } from './Icon';
import styles from './Button.module.scss';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'dangerOutline' | 'icon';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  icon?: IconName;
}

export function Button({ variant = 'primary', icon, className, type = 'button', children, ...rest }: ButtonProps) {
  return (
    <button type={type} className={classNames(styles.button, styles[variant], className)} {...rest}>
      {icon ? <Icon name={icon} className={styles.iconAsset} /> : null}
      {children ? <span>{children}</span> : null}
    </button>
  );
}
