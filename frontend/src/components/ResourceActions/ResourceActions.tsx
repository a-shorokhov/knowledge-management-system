import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';

import { Icon } from '../ui';
import { classNames } from '../../utils/classNames';
import styles from './ResourceActions.module.scss';

interface ResourceActionsProps {
  /** Contextual trigger name, e.g. «Меню Запуск 2». */
  triggerLabel: string;
  /** Visible trigger text; omitted for the icon-only contextual row triggers. */
  visibleLabel?: string;
  /** Menu items; each one is a `role="menuitem"` control supplied by the caller. */
  children: ReactNode;
  testId?: string;
}

const VIEWPORT_PADDING = 8;
const MENU_GAP = 6;

interface MenuPosition {
  top: number;
  left: number;
}

function menuItems(container: HTMLElement | null): HTMLElement[] {
  if (!container) {
    return [];
  }

  return Array.from(container.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled])'));
}

/**
 * Contextual actions menu: labelled disclosure trigger, arrow/Enter/Space/Escape
 * keys, outside-pointer dismissal and an overlay that escapes scroll clipping.
 */
export function ResourceActions({ triggerLabel, visibleLabel, children, testId }: ResourceActionsProps) {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<MenuPosition>({ top: 0, left: 0 });
  const menuId = useId();
  const anchorRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const pendingFocusRef = useRef<'first' | 'last' | null>(null);

  const close = useCallback((restoreTriggerFocus: boolean) => {
    setOpen(false);

    if (restoreTriggerFocus) {
      triggerRef.current?.focus();
    }
  }, []);

  const positionMenu = useCallback(() => {
    const trigger = triggerRef.current;
    const menu = menuRef.current;

    if (!trigger || !menu) {
      return;
    }

    const triggerRect = trigger.getBoundingClientRect();
    const menuRect = menu.getBoundingClientRect();
    const maxLeft = window.innerWidth - menuRect.width - VIEWPORT_PADDING;
    const left = Math.max(VIEWPORT_PADDING, Math.min(triggerRect.right - menuRect.width, maxLeft));
    const below = triggerRect.bottom + MENU_GAP;
    const above = triggerRect.top - menuRect.height - MENU_GAP;
    const top =
      below + menuRect.height > window.innerHeight && above >= VIEWPORT_PADDING ? above : below;

    setPosition({ top, left });
  }, []);

  useLayoutEffect(() => {
    if (!open) {
      return;
    }

    positionMenu();

    const pendingFocus = pendingFocusRef.current;
    pendingFocusRef.current = null;

    if (pendingFocus) {
      const items = menuItems(menuRef.current);
      const item = pendingFocus === 'first' ? items[0] : items[items.length - 1];
      item?.focus();
    }

    window.addEventListener('scroll', positionMenu, true);
    window.addEventListener('resize', positionMenu);

    return () => {
      window.removeEventListener('scroll', positionMenu, true);
      window.removeEventListener('resize', positionMenu);
    };
  }, [open, positionMenu]);

  useEffect(() => {
    if (!open) {
      return;
    }

    function handlePointerDown(event: PointerEvent) {
      const target = event.target;

      if (!(target instanceof Node)) {
        return;
      }

      if (anchorRef.current?.contains(target) || menuRef.current?.contains(target)) {
        return;
      }

      setOpen(false);
    }

    document.addEventListener('pointerdown', handlePointerDown);

    return () => document.removeEventListener('pointerdown', handlePointerDown);
  }, [open]);

  function handleKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (!open) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        pendingFocusRef.current = event.key === 'ArrowDown' ? 'first' : 'last';
        setOpen(true);
      } else if (event.key === 'Space') {
        // Spacebar activation arrives as `key: ' '` in a browser and as
        // `key: 'Space'` from the automation key descriptor; only the latter has
        // no native click, so it is opened here.
        event.preventDefault();
        setOpen(true);
      }

      return;
    }

    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close(true);

      return;
    }

    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') {
      return;
    }

    const items = menuItems(menuRef.current);

    if (items.length === 0) {
      return;
    }

    event.preventDefault();
    const step = event.key === 'ArrowDown' ? 1 : -1;
    const active = document.activeElement;
    const current = active instanceof HTMLElement ? items.indexOf(active) : -1;
    const next =
      current === -1 ? (step === 1 ? 0 : items.length - 1) : (current + step + items.length) % items.length;

    items[next]?.focus();
  }

  function handleMenuClick(event: MouseEvent<HTMLDivElement>) {
    const target = event.target;

    if (target instanceof Element && target.closest('[role="menuitem"]')) {
      close(false);
    }
  }

  return (
    <div className={styles.anchor} ref={anchorRef}>
      <button
        ref={triggerRef}
        type="button"
        className={classNames(styles.trigger, visibleLabel ? styles.triggerWithLabel : undefined)}
        aria-label={triggerLabel}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        data-testid={testId}
        onClick={() => setOpen((value) => !value)}
        onKeyDown={handleKeyDown}
      >
        <Icon name="more" className={styles.icon} />
        {visibleLabel ? <span className={styles.label}>{visibleLabel}</span> : null}
      </button>
      {open
        ? createPortal(
            <div
              ref={menuRef}
              id={menuId}
              className={styles.menu}
              style={{ top: position.top, left: position.left }}
              role="menu"
              aria-label={triggerLabel}
              onClick={handleMenuClick}
              onKeyDown={handleKeyDown}
            >
              {children}
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
