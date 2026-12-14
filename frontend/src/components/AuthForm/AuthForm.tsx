import { useLayoutEffect, useRef, useState, type FormEvent } from 'react';

import { Button, Icon, TextField } from '../ui';
import styles from './AuthForm.module.scss';

export type AuthFormMode = 'login' | 'register';

export interface AuthFormValues {
  username: string;
  email: string;
  password: string;
}

export type AuthFormErrors = Partial<Record<keyof AuthFormValues, string>>;

interface AuthFormProps {
  mode: AuthFormMode;
  values: AuthFormValues;
  onChange: (patch: Partial<AuthFormValues>) => void;
  onSubmit?: () => void;
  pending?: boolean;
  fieldErrors?: AuthFormErrors;
  formError?: string;
  /**
   * Field that should take focus after this render: the first invalid control
   * after a local validation failure, or the password after registration.
   */
  focusField?: keyof AuthFormValues | null;
}

const SUBMIT_LABELS: Record<AuthFormMode, string> = {
  login: 'Войти',
  register: 'Зарегистрироваться',
};

/** Shared login/registration form. Submission is owned by the calling screen. */
export function AuthForm({
  mode,
  values,
  onChange,
  onSubmit,
  pending = false,
  fieldErrors,
  formError,
  focusField = null,
}: AuthFormProps) {
  const [passwordVisible, setPasswordVisible] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);

  // Layout effect: the focus request belongs to the commit that renders the field
  // state, including the commit that removes the registration dialog.
  useLayoutEffect(() => {
    if (!focusField) {
      return;
    }

    const control = formRef.current?.elements.namedItem(focusField);

    if (control instanceof HTMLElement) {
      control.focus();
    }
  }, [focusField]);

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    onSubmit?.();
  };

  return (
    <form
      ref={formRef}
      className={styles.form}
      onSubmit={handleSubmit}
      noValidate
      data-testid={`auth-form-${mode}`}
    >
      <TextField
        label="Имя пользователя"
        name="username"
        autoComplete="username"
        value={values.username}
        onChange={(event) => onChange({ username: event.target.value })}
        error={fieldErrors?.username}
        required
      />

      {mode === 'register' ? (
        <TextField
          label="Электронная почта"
          name="email"
          type="email"
          autoComplete="email"
          value={values.email}
          onChange={(event) => onChange({ email: event.target.value })}
          error={fieldErrors?.email}
          hint="Не более 320 символов"
          required
        />
      ) : null}

      <TextField
        label="Пароль"
        name="password"
        type={passwordVisible ? 'text' : 'password'}
        autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
        value={values.password}
        onChange={(event) => onChange({ password: event.target.value })}
        error={fieldErrors?.password}
        required
        trailing={
          <button
            type="button"
            className={styles.passwordToggle}
            aria-pressed={passwordVisible}
            onClick={() => setPasswordVisible((visible) => !visible)}
          >
            <Icon name="eye" className={styles.passwordIcon} />
            {/*
             * The name comes from the hidden text, not `aria-label`: a labelled
             * "Пароль" would make the toggle the second control matched by the
             * password field's own label.
             */}
            <span className="visually-hidden">
              {passwordVisible ? 'Скрыть пароль' : 'Показать пароль'}
            </span>
          </button>
        }
      />

      {formError ? (
        <p className={styles.formError} role="alert">
          {formError}
        </p>
      ) : null}

      <Button type="submit" variant="primary" className={styles.submit} disabled={pending}>
        {SUBMIT_LABELS[mode]}
      </Button>
    </form>
  );
}
