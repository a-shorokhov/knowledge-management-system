import { useRef, useState } from 'react';
import { Navigate, useLocation } from 'react-router-dom';

import logoUrl from '../assets/logo-large.svg';
import {
  AuthForm,
  RegistrationDialog,
  mapAuthError,
  type AuthFormErrors,
  type AuthFormValues,
} from '../components/AuthForm';
import { StatusNotice } from '../components/StatusNotice';
import { useAppDispatch, useAppSelector } from '../hooks';
import { useLoginUserMutation } from '../redux/api';
import { selectAuthStatus } from '../redux/selectors';
import { sessionStarted } from '../redux/slices/authSlice';
import { resolveReturnPath } from '../routes/routes';
import { normalizeApiError } from '../utils/errors';
import { writeSessionToken } from '../utils/sessionToken';
import styles from './pages.module.scss';

const EMPTY_VALUES: AuthFormValues = { username: '', email: '', password: '' };
const LOGIN_FIELDS = ['username', 'password'] as const;

/** Screen 01: credential login, registration dialog and the registered-account handoff. */
export function LoginPage() {
  const dispatch = useAppDispatch();
  const status = useAppSelector(selectAuthStatus);
  const location = useLocation();
  const registrationTriggerRef = useRef<HTMLButtonElement>(null);
  const [values, setValues] = useState<AuthFormValues>(EMPTY_VALUES);
  const [fieldErrors, setFieldErrors] = useState<AuthFormErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [focusField, setFocusField] = useState<keyof AuthFormValues | null>(null);
  const [registrationOpen, setRegistrationOpen] = useState(false);
  const [registeredUsername, setRegisteredUsername] = useState<string | null>(null);
  const [loginUser, { isLoading }] = useLoginUserMutation();

  if (status === 'authenticated') {
    return <Navigate to={resolveReturnPath(location.state)} replace />;
  }

  const update = (patch: Partial<AuthFormValues>) => {
    setValues((current) => ({ ...current, ...patch }));
    setFocusField(null);
  };

  async function submit() {
    if (isLoading) {
      return;
    }

    const errors: AuthFormErrors = {};

    // Login takes the credentials verbatim: no trimming and no registration policy.
    if (!values.username.trim()) {
      errors.username = 'Введите имя пользователя';
    }

    if (!values.password) {
      errors.password = 'Введите пароль';
    }

    setFieldErrors(errors);
    setFormError(null);

    if (Object.keys(errors).length > 0) {
      setFocusField(LOGIN_FIELDS.find((field) => errors[field]) ?? null);

      return;
    }

    try {
      const token = await loginUser({
        body: { username: values.username, password: values.password },
      }).unwrap();

      writeSessionToken(token.access_token);
      // The response itself authenticated the credentials; the redirect above
      // opens the validated return location before the account snapshot is read.
      dispatch(sessionStarted(token.access_token));
    } catch (error) {
      const mapping = mapAuthError(normalizeApiError(error), LOGIN_FIELDS);
      const { fieldErrors: apiFieldErrors, formError: apiFormError } = mapping;

      setFieldErrors(apiFieldErrors);
      setFormError(apiFormError);
      setFocusField(LOGIN_FIELDS.find((field) => apiFieldErrors[field]) ?? null);
    }
  }

  function closeRegistration() {
    setRegistrationOpen(false);
    registrationTriggerRef.current?.focus();
  }

  function completeRegistration(username: string) {
    setRegistrationOpen(false);
    setValues({ username, email: '', password: '' });
    setFieldErrors({});
    setFormError(null);
    setRegisteredUsername(username);
    setFocusField('password');
  }

  return (
    <main className={styles.authPage} data-testid="login-page">
      <section className={styles.authPanel} aria-labelledby="login-title">
        <header className={styles.authHeader}>
          <img className={styles.authLogo} src={logoUrl} alt="Логотип Модуль" />
          <h1 id="login-title" className={styles.authTitle}>
            С возвращением в Модуль!
          </h1>
          <p className={styles.authSubtitle}>Войдите в свой аккаунт</p>
        </header>

        {registeredUsername ? (
          <StatusNotice tone="success" title="Аккаунт зарегистрирован">
            Войдите с новым паролем, чтобы открыть модули.
          </StatusNotice>
        ) : null}

        <AuthForm
          mode="login"
          values={values}
          onChange={update}
          onSubmit={() => {
            void submit();
          }}
          pending={isLoading}
          fieldErrors={fieldErrors}
          formError={formError ?? undefined}
          focusField={focusField}
        />

        <div className={styles.authFooter}>
          <span className={styles.authFooterText}>Нет аккаунта?</span>
          <button
            ref={registrationTriggerRef}
            type="button"
            className={styles.authFooterLink}
            data-testid="open-registration"
            onClick={() => setRegistrationOpen(true)}
          >
            Зарегистрироваться
          </button>
        </div>
      </section>

      {registrationOpen ? (
        <RegistrationDialog onCancel={closeRegistration} onRegistered={completeRegistration} />
      ) : null}
    </main>
  );
}
