import { useAppDispatch, useAppSelector } from '../../hooks';
import { selectToasts } from '../../redux/selectors';
import { toastDismissed } from '../../redux/slices/uiSlice';
import { Icon } from '../ui';
import styles from './AppShell.module.scss';

/** Supplementary announcements only; actionable errors stay inline on screens. */
export function ToastRegion() {
  const dispatch = useAppDispatch();
  const toasts = useAppSelector(selectToasts);

  return (
    <div className={styles.toastRegion} role="status" aria-live="polite" data-testid="toast-region">
      {toasts.map((toast) => (
        <div key={toast.id} className={styles.toast} data-testid="toast" data-tone={toast.tone}>
          <span>{toast.message}</span>
          <button
            type="button"
            className={styles.toastDismiss}
            aria-label={`Закрыть уведомление: ${toast.message}`}
            onClick={() => dispatch(toastDismissed(toast.id))}
          >
            <Icon name="close" className={styles.toastIcon} />
          </button>
        </div>
      ))}
    </div>
  );
}
