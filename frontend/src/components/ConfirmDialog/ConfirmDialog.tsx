import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  type KeyboardEvent,
  type ReactNode,
} from 'react';

import { Button } from '../ui';
import styles from './ConfirmDialog.module.scss';

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  pending?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  /**
   * Resolves the control that takes focus when the invoker no longer exists,
   * e.g. the delete confirmation opened from a launch row removed on success.
   */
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

/**
 * Modal confirmation shell: labelled dialog, initial focus, Tab trap, Escape when
 * no mutation is pending, and focus restored to the invoker or the caller's fallback.
 */
export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
  cancelLabel = 'Отмена',
  pending = false,
  onConfirm,
  onCancel,
  fallbackFocus,
}: ConfirmDialogProps) {
  const titleId = useId();
  const descriptionId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const invokerRef = useRef<HTMLElement | null>(null);
  const wasOpenRef = useRef(false);
  const fallbackFocusRef = useRef(fallbackFocus);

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
    if (!open) {
      return;
    }

    const active = document.activeElement;
    invokerRef.current = active instanceof HTMLElement && active !== document.body ? active : null;
    dialogRef.current?.focus();
  }, [open]);

  useEffect(() => {
    if (open) {
      wasOpenRef.current = true;

      return;
    }

    if (wasOpenRef.current) {
      wasOpenRef.current = false;
      restoreFocus();
    }
  }, [open, restoreFocus]);

  // A dialog unmounted while open (instead of toggling `open`) still hands focus back.
  useEffect(() => restoreFocus, [restoreFocus]);

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') {
      event.stopPropagation();
      event.preventDefault();

      if (!pending) {
        onCancel();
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

  if (!open) {
    return null;
  }

  return (
    <div className={styles.backdrop}>
      <div
        ref={dialogRef}
        className={styles.dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        tabIndex={-1}
        onKeyDown={handleKeyDown}
      >
        <h2 id={titleId} className={styles.title}>
          {title}
        </h2>
        <div id={descriptionId} className={styles.description}>
          {description}
        </div>
        <div className={styles.actions}>
          <Button variant="ghost" onClick={onCancel} disabled={pending}>
            {cancelLabel}
          </Button>
          <Button onClick={onConfirm} disabled={pending}>
            {confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}
