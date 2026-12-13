import { Link } from 'react-router-dom';

import type { ModuleResponse } from '../../redux/api/kmsApi.generated';
import { paths } from '../../routes/routes';
import { Icon } from '../ui';
import styles from './ModuleCard.module.scss';

interface ModuleCardProps {
  module: ModuleResponse;
  /** `undefined` = pending, `null` = failed; the card never renders a failed count as 0. */
  launchCount: number | null | undefined;
  onOpenActions: () => void;
}

export function ModuleCard({ module, launchCount, onOpenActions }: ModuleCardProps) {
  const countLabel = launchCount === undefined ? 'Запуски: …' : launchCount === null ? 'Запуски: —' : `Запуски: ${launchCount}`;

  return (
    <article className={styles.card} data-testid={`module-card-${module.id}`}>
      <div className={styles.body}>
        <div className={styles.header}>
          <span className={styles.iconBox}>
            <Icon name="modules" className={styles.icon} />
          </span>
          <button
            type="button"
            className={styles.actionsButton}
            aria-label={`Ещё действия: ${module.title}`}
            data-testid={`module-actions-${module.id}`}
            onClick={onOpenActions}
          >
            <Icon name="more" className={styles.icon} />
          </button>
        </div>
        <h2 className={styles.title}>
          <Link className={styles.titleLink} to={paths.module(module.id)}>
            {module.title}
          </Link>
        </h2>
        <p className={styles.description}>{module.description}</p>
      </div>
      <div className={styles.footer}>{countLabel}</div>
    </article>
  );
}
