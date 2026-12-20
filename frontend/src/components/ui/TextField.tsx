import { useId, type InputHTMLAttributes, type ReactNode } from 'react';

import { classNames } from '../../utils/classNames';
import styles from './Field.module.scss';

export interface TextFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'id'> {
  label: string;
  hideLabel?: boolean;
  error?: string;
  hint?: string;
  trailing?: ReactNode;
}

export function TextField({ label, hideLabel = false, error, hint, trailing, className, ...rest }: TextFieldProps) {
  const id = useId();
  const errorId = `${id}-error`;
  const hintId = `${id}-hint`;
  const describedBy = [error ? errorId : null, hint ? hintId : null].filter(Boolean).join(' ') || undefined;

  return (
    <div className={styles.field}>
      <label className={classNames(styles.label, hideLabel ? 'visually-hidden' : undefined)} htmlFor={id}>
        {label}
      </label>
      <div className={classNames(styles.control, error ? styles.invalid : undefined)}>
        <input
          id={id}
          className={classNames(styles.input, className)}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          {...rest}
        />
        {trailing}
      </div>
      {hint ? (
        <p id={hintId} className={styles.hint}>
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={errorId} className={styles.error} role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
