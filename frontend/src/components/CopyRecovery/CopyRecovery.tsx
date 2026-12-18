import type { CopyRecoveryView } from '../../hooks/useCopyAttempt';
import { Button } from '../ui';
import styles from './CopyRecovery.module.scss';

interface CopyRecoveryProps {
  view: CopyRecoveryView;
  pending: boolean;
  onCheckAgain: () => void;
  onConfirmCandidate: (launchId: number) => void;
  onRetryFileCleanup: () => void;
  onRetryCreation: () => void;
}

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

/** Creation time of a candidate launch, without inventing a timezone conversion. */
function formatCreatedAt(value: string): string {
  const parsed = new Date(value);

  if (Number.isNaN(parsed.getTime())) {
    return value;
  }

  return `${pad(parsed.getDate())}.${pad(parsed.getMonth() + 1)}.${String(parsed.getFullYear())} ${pad(
    parsed.getHours(),
  )}:${pad(parsed.getMinutes())}`;
}

/**
 * Screen 08 recovery: an uncertain creation outcome, a stopped verification or an
 * unfinished single-file cleanup. Destructive work is never offered here; only a
 * fresh check, an explicitly confirmed candidate, the documented file retry and a
 * duplicate-warned new attempt are actionable.
 */
export function CopyRecovery({
  view,
  pending,
  onCheckAgain,
  onConfirmCandidate,
  onRetryFileCleanup,
  onRetryCreation,
}: CopyRecoveryProps) {
  return (
    <section
      className={styles.card}
      data-testid="copy-recovery"
      aria-labelledby="copy-recovery-title"
    >
      <h2 id="copy-recovery-title" className={styles.title}>
        Восстановление копирования
      </h2>
      <p className={styles.message} role="status">
        {view.message}
      </p>
      {view.detail ? <p className={styles.detail}>{view.detail}</p> : null}

      {view.candidates.length > 0 ? (
        <ul className={styles.candidates}>
          {view.candidates.map((candidate) => (
            <li key={candidate.id} className={styles.candidate} data-testid={`copy-candidate-${candidate.id}`}>
              <span className={styles.candidateTitle}>{candidate.title}</span>
              <span>ID {candidate.id}</span>
              <span>Создан {formatCreatedAt(candidate.createdAt)}</span>
              <span>Год {candidate.year}</span>
            </li>
          ))}
        </ul>
      ) : null}

      {view.protectedFile ? (
        <p className={styles.warning}>
          Файл используется другой записью и не будет удалён автоматически.
        </p>
      ) : null}

      {view.canRetryCreation ? (
        <p className={styles.warning}>
          Повторное создание может привести к дубликату: копия могла быть создана. Проверьте
          список запусков модуля, прежде чем создавать копию ещё раз.
        </p>
      ) : null}

      <div className={styles.actions}>
        {view.canCheckAgain ? (
          <Button variant="secondary" onClick={onCheckAgain} disabled={pending}>
            Проверить снова
          </Button>
        ) : null}
        {view.confirmCandidateId !== null ? (
          <Button onClick={() => onConfirmCandidate(view.confirmCandidateId as number)} disabled={pending}>
            Подтвердить копию
          </Button>
        ) : null}
        {view.pendingFileId !== null ? (
          <Button variant="secondary" onClick={onRetryFileCleanup} disabled={pending}>
            Повторить очистку файла
          </Button>
        ) : null}
        {view.canRetryCreation ? (
          <Button variant="secondary" onClick={onRetryCreation} disabled={pending}>
            Создать копию повторно
          </Button>
        ) : null}
      </div>
    </section>
  );
}
