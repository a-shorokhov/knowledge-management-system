import { useState } from 'react';
import { Navigate } from 'react-router-dom';

import logoUrl from '../assets/logo-large.svg';
import { AuthForm, type AuthFormValues } from '../components/AuthForm';
import { useAppSelector } from '../hooks';
import { selectAuthStatus } from '../redux/selectors';
import { paths } from '../routes/routes';
import styles from './pages.module.scss';

const EMPTY_VALUES: AuthFormValues = { username: '', email: '', password: '' };

/** Screen 01. Submission, registration dialog and session verification land in the implementation phase. */
export function LoginPage() {
  const status = useAppSelector(selectAuthStatus);
  const [values, setValues] = useState<AuthFormValues>(EMPTY_VALUES);

  if (status === 'authenticated') {
    return <Navigate to={paths.modules()} replace />;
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

        <AuthForm
          mode="login"
          values={values}
          onChange={(patch) => setValues((current) => ({ ...current, ...patch }))}
        />

        <div className={styles.authFooter}>
          <span className={styles.authFooterText}>Нет аккаунта?</span>
          <button type="button" className={styles.authFooterLink} data-testid="open-registration">
            Зарегистрироваться
          </button>
        </div>
      </section>
    </main>
  );
}
