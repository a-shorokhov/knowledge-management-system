import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react';

import {
  useCreateModuleMutation,
  useUpdateModuleMutation,
  type ModuleResponse,
  type ModuleUpdateRequest,
} from '../../redux/api';
import { normalizeApiError, type NormalizedApiError } from '../../utils/errors';
import { Button, TextAreaField, TextField } from '../ui';
import styles from './ModuleForm.module.scss';

const TITLE_MAX_LENGTH = 255;

export interface ModuleFormValues {
  title: string;
  description: string;
}

export type ModuleFormErrors = Partial<Record<keyof ModuleFormValues, string>>;

interface ModuleFormDialogProps {
  mode: 'create' | 'edit';
  /** Edited module; required in `edit` mode. */
  module?: ModuleResponse;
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

function initialValues(mode: 'create' | 'edit', module?: ModuleResponse): ModuleFormValues {
  return mode === 'edit' && module
    ? { title: module.title, description: module.description }
    : { title: '', description: '' };
}

function validate(values: ModuleFormValues): ModuleFormErrors | null {
  const errors: ModuleFormErrors = {};

  if (!values.title.trim()) {
    errors.title = 'Укажите название модуля';
  } else if (values.title.length > TITLE_MAX_LENGTH) {
    errors.title = `Название не должно превышать ${String(TITLE_MAX_LENGTH)} символов`;
  }

  return Object.keys(errors).length > 0 ? errors : null;
}

/** PATCH only the values the user actually changed. */
function changedFields(module: ModuleResponse, values: ModuleFormValues): ModuleUpdateRequest {
  const patch: ModuleUpdateRequest = {};

  if (values.title !== module.title) {
    patch.title = values.title;
  }

  if (values.description !== module.description) {
    patch.description = values.description;
  }

  return patch;
}

const FIELD_ERRORS: Record<'title' | 'description', string> = {
  title: 'Проверьте название модуля: от 1 до 255 символов',
  description: 'Проверьте описание модуля',
};

function isModuleField(field: string | null): field is 'title' | 'description' {
  return field === 'title' || field === 'description';
}

/** Maps server validation/business errors to the module form controls. */
function fieldErrors(error: NormalizedApiError): ModuleFormErrors | null {
  const errors: ModuleFormErrors = {};

  for (const issue of error.issues) {
    if (isModuleField(issue.field)) {
      errors[issue.field] = error.kind === 'validation' ? FIELD_ERRORS[issue.field] : error.message;
    }
  }

  if (isModuleField(error.field)) {
    errors[error.field] = error.kind === 'validation' ? FIELD_ERRORS[error.field] : error.message;
  }

  return Object.keys(errors).length > 0 ? errors : null;
}

/**
 * Create/edit module dialog: required 1–255 title, description sent on create and
 * only changed fields on edit, local validation, server field/form errors and no
 * request on cancel or an unchanged edit.
 */
export function ModuleFormDialog({ mode, module, onClose, fallbackFocus }: ModuleFormDialogProps) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const invokerRef = useRef<HTMLElement | null>(null);
  const fallbackFocusRef = useRef(fallbackFocus);
  const [values, setValues] = useState(() => initialValues(mode, module));
  const [errors, setErrors] = useState<ModuleFormErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [createModule, createState] = useCreateModuleMutation();
  const [updateModule, updateState] = useUpdateModuleMutation();
  const pending = createState.isLoading || updateState.isLoading;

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
    dialogRef.current?.querySelector<HTMLElement>('input, textarea')?.focus();
  }, []);

  useEffect(() => restoreFocus, [restoreFocus]);

  useEffect(() => {
    if (Object.keys(errors).length === 0 && formError === null) {
      return;
    }

    dialogRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [errors, formError]);

  function changeValue(field: keyof ModuleFormValues, value: string) {
    setValues((previous) => ({ ...previous, [field]: value }));
    setErrors((previous) => {
      if (!previous[field]) {
        return previous;
      }

      const next = { ...previous };
      delete next[field];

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

    const validation = validate(values);

    if (validation) {
      setFormError(null);
      setErrors(validation);

      return;
    }

    setErrors({});
    setFormError(null);

    try {
      if (mode === 'edit' && module) {
        const patch = changedFields(module, values);

        if (Object.keys(patch).length === 0) {
          onClose();

          return;
        }

        await updateModule({ moduleId: module.id, moduleUpdateRequest: patch }).unwrap();
      } else {
        await createModule({
          moduleCreateRequest: { title: values.title, description: values.description },
        }).unwrap();
      }

      onClose();
    } catch (raw) {
      const error = normalizeApiError(raw);
      const mapped = fieldErrors(error);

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
        <h2 id={titleId} className={styles.title}>
          {mode === 'edit' ? 'Редактировать модуль' : 'Новый модуль'}
        </h2>
        <form className={styles.form} onSubmit={(event) => void handleSubmit(event)} noValidate>
          <TextField
            label="Название модуля"
            name="title"
            value={values.title}
            onChange={(event) => changeValue('title', event.target.value)}
            error={errors.title}
            autoComplete="off"
            required
          />
          <TextAreaField
            label="Описание модуля"
            name="description"
            rows={4}
            value={values.description}
            onChange={(event) => changeValue('description', event.target.value)}
            error={errors.description}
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
              {mode === 'edit' ? 'Сохранить' : 'Создать модуль'}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
