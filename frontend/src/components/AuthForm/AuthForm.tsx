import { useState, type FormEvent } from 'react';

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
}

const SUBMIT_LABELS: Record<AuthFormMode, string> = {
  login: 'Войти',
  register: 'Зарегистрироваться',
};

/** Shared login/registration form. Submission is wired by the implementation phase. */
export function AuthForm({
  mode,
  values,
  onChange,
  onSubmit,
  pending = false,
  fieldErrors,
  formError,
}: AuthFormProps) {
  const [passwordVisible, setPasswordVisible] = useState(false);

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    onSubmit?.();
  };

  return (
    <form className={styles.form} onSubmit={handleSubmit} noValidate data-testid={`auth-form-${mode}`}>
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
            aria-label={passwordVisible ? 'Скрыть пароль' : 'Показать пароль'}
            aria-pressed={passwordVisible}
            onClick={() => setPasswordVisible((visible) => !visible)}
          >
            <Icon name="eye" className={styles.passwordIcon} />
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
