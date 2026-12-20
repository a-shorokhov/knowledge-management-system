import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  type KeyboardEvent,
  type ReactNode,
} from 'react';

import closeIcon from '../../assets/icon-close-w4.svg';
import styles from './WorkspaceDialog.module.scss';

interface WorkspaceDialogProps {
  title: string;
  pending?: boolean;
  onClose: () => void;
  fallbackFocus?: () => HTMLElement | null;
  /** Changes to this value move focus to the first invalid control inside the dialog. */
  focusInvalidToken?: unknown;
  /** Reference `.modal-dialog.is-wide` width (580px) for wide forms. */
  wide?: boolean;
  children: ReactNode;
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
 * Shared modal shell for the content workspace: labelled dialog, header close
 * control, initial focus inside the dialog without highlighting a form field,
 * Tab trap, Escape dismissal only when no mutation is pending, and focus
 * restoration to the invoker or a surviving fallback control.
 */
export function WorkspaceDialog({
  title,
  pending = false,
  onClose,
  fallbackFocus,
  focusInvalidToken,
  wide = false,
  children,
}: WorkspaceDialogProps) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const invokerRef = useRef<HTMLElement | null>(null);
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
    const active = document.activeElement;
    const activeInsideDialog =
      active instanceof Node ? dialogRef.current?.contains(active) === true : false;

    if (!activeInsideDialog && active instanceof HTMLElement && active !== document.body) {
      invokerRef.current = active;
    }

    const target =
      dialogRef.current?.querySelector<HTMLElement>('[data-autofocus="true"]') ??
      dialogRef.current?.querySelector<HTMLElement>(
        'button:not([disabled]), a[href], input:not([type="hidden"]), select, textarea',
      ) ??
      dialogRef.current;

    target?.focus();
  }, []);

  useEffect(() => restoreFocus, [restoreFocus]);

  useEffect(() => {
    if (!focusInvalidToken) {
      return;
    }

    dialogRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [focusInvalidToken]);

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

  return (
    <div className={styles.backdrop}>
      <div
        ref={dialogRef}
        className={wide ? `${styles.dialog} ${styles.wide}` : styles.dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onKeyDown={handleKeyDown}
      >
        <div className={styles.header}>
          <h2 id={titleId} className={styles.title}>
            {title}
          </h2>
          <button
            type="button"
            className={styles.close}
            aria-label="Закрыть"
            onClick={onClose}
          >
            <img className={styles.closeIcon} src={closeIcon} alt="" aria-hidden="true" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
