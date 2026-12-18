import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type RefObject,
} from 'react';

import {
  useCreateLaunchMutation,
  useUpdateLaunchMutation,
  type LaunchResponse,
} from '../../redux/api';
import { normalizeApiError } from '../../utils/errors';
import { Button } from '../ui';
import { LaunchForm } from './LaunchForm';
import {
  EMPTY_LAUNCH_FORM_VALUES,
  deriveLaunchYear,
  launchCreateRequest,
  launchFieldErrors,
  launchFormValuesFromLaunch,
  launchUpdateRequest,
  semesterOptions,
  validateLaunchForm,
  type LaunchFormErrors,
  type LaunchFormValues,
} from './launchFormValues';
import styles from './LaunchForm.module.scss';

interface LaunchFormDialogProps {
  mode: 'create' | 'edit';
  moduleId: number;
  /** Edited launch; required in `edit` mode. */
  launch?: LaunchResponse;
  onClose: () => void;
  /** Surviving control to focus when the dialog invoker no longer exists. */
  fallbackFocus?: () => HTMLElement | null;
}

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

function focusableElements(container: HTMLElement | null): HTMLElement[] {
  if (!container) {
    return [];
  }

  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
}

function focusFirstControl(dialog: RefObject<HTMLDivElement | null>): void {
  dialog.current?.querySelector<HTMLElement>('input, textarea')?.focus();
}

/**
 * Create/edit launch dialog: local validation before any request, contract
 * mapping for create and changed-only PATCH, server field attribution, and an
 * unchanged edit closes without writing.
 */
export function LaunchFormDialog({ mode, moduleId, launch, onClose, fallbackFocus }: LaunchFormDialogProps) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const invokerRef = useRef<HTMLElement | null>(null);
  const fallbackFocusRef = useRef(fallbackFocus);
  // The year is not stored in `fields`: it follows the semester/date clues unless
  // the user supplies an explicit one, so the reviewed value is always derived.
  const [fields, setFields] = useState<LaunchFormValues>(() =>
    mode === 'edit' && launch
      ? { ...launchFormValuesFromLaunch(launch), year: '' }
      : EMPTY_LAUNCH_FORM_VALUES,
  );
  const [yearInput, setYearInput] = useState(() => (mode === 'edit' && launch ? String(launch.year) : ''));
  const [errors, setErrors] = useState<LaunchFormErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [createLaunch, createState] = useCreateLaunchMutation();
  const [updateLaunch, updateState] = useUpdateLaunchMutation();
  const pending = createState.isLoading || updateState.isLoading;

  const derivedYear = deriveLaunchYear(fields.semester, fields.startsOn, fields.endsOn);
  const values: LaunchFormValues = { ...fields, year: derivedYear !== null ? String(derivedYear) : yearInput };

  useEffect(() => {
    fallbackFocusRef.current = fallbackFocus;
  }, [fallbackFocus]);

  const restoreFocus = useCallback(() => {
    const invoker = invokerRef.current;
    invokerRef.current = null;

    if (invoker?.isConnected) {
      invoker.focus();

      return;
    }

    fallbackFocusRef.current?.()?.focus();
  }, []);

  useLayoutEffect(() => {
    const active = document.activeElement;
    invokerRef.current = active instanceof HTMLElement && active !== document.body ? active : null;
    focusFirstControl(dialogRef);
  }, []);

  useEffect(() => restoreFocus, [restoreFocus]);

  useEffect(() => {
    if (Object.keys(errors).length === 0 && formError === null) {
      return;
    }

    dialogRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [errors, formError]);

  function changeValues(patch: Partial<LaunchFormValues>) {
    if (patch.year !== undefined) {
      setYearInput(patch.year);
    }

    setFields((previous) => ({ ...previous, ...patch }));
    setErrors((previous) => {
      const changed = Object.keys(patch).filter((field) => previous[field as keyof LaunchFormValues]);

      if (changed.length === 0) {
        return previous;
      }

      const next = { ...previous };

      for (const field of changed) {
        delete next[field as keyof LaunchFormValues];
      }

      return next;
    });
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') {
      event.stopPropagation();
      event.preventDefault();

      if (!pending) {
        onClose();
      }

      return;
    }

    if (event.key !== 'Tab') {
      return;
    }

    const focusables = focusableElements(dialogRef.current);
    const active = document.activeElement;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];

    if (!first || !last) {
      event.preventDefault();
      dialogRef.current?.focus();

      return;
    }

    const inside = active instanceof Node ? dialogRef.current?.contains(active) === true : false;

    if (event.shiftKey && (!inside || active === first)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && (!inside || active === last)) {
      event.preventDefault();
      first.focus();
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (pending) {
      return;
    }

    const validation = validateLaunchForm(values);

    if (validation) {
      setFormError(null);
      setErrors(validation);

      return;
    }

    setErrors({});
    setFormError(null);

    try {
      if (mode === 'edit' && launch) {
        const request = launchUpdateRequest(launch, values);

        if (Object.keys(request).length === 0) {
          onClose();

          return;
        }

        await updateLaunch({ launchId: launch.id, launchUpdateRequest: request }).unwrap();
      } else {
        await createLaunch({ moduleId, launchCreateRequest: launchCreateRequest(values) }).unwrap();
      }

      onClose();
    } catch (raw) {
      const error = normalizeApiError(raw);
      const mapped = launchFieldErrors(error);

      if (mapped) {
        setErrors(mapped);
        setFormError(null);
      } else {
        setFormError(error.message);
      }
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
          {mode === 'edit' ? 'Редактировать запуск' : 'Создать запуск'}
        </h2>
        <form className={styles.form} onSubmit={(event) => void handleSubmit(event)} noValidate>
          <LaunchForm
            values={values}
            onChange={changeValues}
            semesterOptions={semesterOptions()}
            errors={errors}
          />
          {formError ? (
            <p className={styles.formError} role="alert">
              {formError}
            </p>
          ) : null}
          <div className={styles.actions}>
            <Button variant="ghost" onClick={onClose} disabled={pending}>
              Отмена
            </Button>
            <Button type="submit" disabled={pending}>
              {mode === 'edit' ? 'Сохранить' : 'Создать запуск'}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
