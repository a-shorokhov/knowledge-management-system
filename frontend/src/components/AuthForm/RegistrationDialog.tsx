import { useId, useRef, useState, type KeyboardEvent } from 'react';

import { useRegisterUserMutation } from '../../redux/api';
import { normalizeApiError } from '../../utils/errors';
import { Button } from '../ui';
import { AuthForm, type AuthFormErrors, type AuthFormValues } from './AuthForm';
import { mapAuthError } from './authErrors';
import styles from './AuthForm.module.scss';

interface RegistrationDialogProps {
  onCancel: () => void;
  onRegistered: (username: string) => void;
}

const EMPTY_VALUES: AuthFormValues = { username: '', email: '', password: '' };
const FIELDS = ['username', 'email', 'password'] as const;

/** Controls a Tab press can move through inside the dialog. */
function focusableControls(container: HTMLElement): HTMLElement[] {
  return Array.from(container.getElementsByTagName('*')).filter(
    (element): element is HTMLElement =>
      element instanceof HTMLElement && element.tabIndex >= 0 && !element.hasAttribute('disabled'),
  );
}

/**
 * Registration contract (SPEC screen 01 / `userCreateRequest`): the same policy as
 * the server, checked locally so a weak password never leaves the tab.
 */
function passwordProblem(password: string): string | null {
  if (!password) {
    return 'Введите пароль';
  }

  if (password.length < 8) {
    return 'Пароль должен быть не короче 8 символов';
  }

  if (!/[A-Za-zА-Яа-яЁё]/.test(password)) {
    return 'Пароль должен содержать буквы';
  }

  if (!/[A-ZА-ЯЁ]/.test(password) || !/\d/.test(password)) {
    return 'Пароль должен содержать заглавную букву и цифру';
  }

  return null;
}

/**
 * Registration dialog. It never logs in: the caller prefills the login username
 * and moves focus to the password so the new account is entered explicitly.
 */
export function RegistrationDialog({ onCancel, onRegistered }: RegistrationDialogProps) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const [values, setValues] = useState<AuthFormValues>(EMPTY_VALUES);
  const [fieldErrors, setFieldErrors] = useState<AuthFormErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [focusField, setFocusField] = useState<keyof AuthFormValues | null>('username');
  const [registerUser, { isLoading }] = useRegisterUserMutation();

  const update = (patch: Partial<AuthFormValues>) => {
    setValues((current) => ({ ...current, ...patch }));
    setFocusField(null);
  };

  function validate(): AuthFormErrors {
    const errors: AuthFormErrors = {};
    const email = values.email.trim();

    if (!values.username.trim()) {
      errors.username = 'Введите имя пользователя';
    }

    if (!email) {
      errors.email = 'Введите электронную почту';
    } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      errors.email = 'Проверьте формат электронной почты';
    }

    const problem = passwordProblem(values.password);

    if (problem) {
      errors.password = problem;
    }

    return errors;
  }

  async function submit() {
    if (isLoading) {
      return;
    }

    const errors = validate();
    setFieldErrors(errors);
    setFormError(null);

    if (Object.keys(errors).length > 0) {
      setFocusField(FIELDS.find((field) => errors[field]) ?? null);

      return;
    }

    try {
      await registerUser({
        userCreateRequest: {
          username: values.username.trim(),
          email: values.email.trim(),
          password: values.password,
        },
      }).unwrap();
      onRegistered(values.username.trim());
    } catch (error) {
      const mapping = mapAuthError(normalizeApiError(error), FIELDS);

      setFieldErrors(mapping.fieldErrors);
      setFormError(mapping.formError);
      setFocusField(FIELDS.find((field) => mapping.fieldErrors[field]) ?? null);
    }
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') {
      event.stopPropagation();
      event.preventDefault();

      if (!isLoading) {
        onCancel();
      }

      return;
    }

    if (event.key !== 'Tab') {
      return;
    }

    const dialog = dialogRef.current;
    const focusables = dialog ? focusableControls(dialog) : [];
    const first = focusables[0];
    const last = focusables[focusables.length - 1];

    if (!first || !last) {
      event.preventDefault();

      return;
    }

    const active = document.activeElement;
    const inside = active instanceof Node && dialog?.contains(active) === true;

    if (event.shiftKey && (!inside || active === first)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && (!inside || active === last)) {
      event.preventDefault();
      first.focus();
    }
  }

  return (
    <div className={styles.backdrop}>
      <div
        ref={dialogRef}
        className={styles.dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onKeyDown={handleKeyDown}
      >
        <h2 id={titleId} className={styles.dialogTitle}>
          Регистрация
        </h2>
        <AuthForm
          mode="register"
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
        <div className={styles.dialogActions}>
          <Button variant="ghost" onClick={onCancel} disabled={isLoading}>
            Отмена
          </Button>
        </div>
      </div>
    </div>
  );
}
