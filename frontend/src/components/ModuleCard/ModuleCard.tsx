import type { MouseEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';

import type { ModuleResponse } from '../../redux/api';
import { paths } from '../../routes/routes';
import { ResourceActions } from '../ResourceActions';
import { Icon } from '../ui';
import styles from './ModuleCard.module.scss';

/** `undefined` = pending, `null` = failed; a failed count is never rendered as 0. */
export type ModuleLaunchCount = number | null | undefined;

interface ModuleCardProps {
  module: ModuleResponse;
  launchCount: ModuleLaunchCount;
  onEdit: (module: ModuleResponse) => void;
  onDelete: (module: ModuleResponse) => void;
}

function countLabel(count: ModuleLaunchCount): string {
  if (count === undefined) {
    return 'Запуски: …';
  }

  return count === null ? 'Запуски: —' : `Запуски: ${count}`;
}

export function ModuleCard({ module, launchCount, onEdit, onDelete }: ModuleCardProps) {
  const navigate = useNavigate();

  function handleCardClick(event: MouseEvent<HTMLElement>) {
    if (event.defaultPrevented) {
      return;
    }

    const target = event.target;

    if (target instanceof Element && target.closest('a, button, [role="menu"], [role="menuitem"]')) {
      return;
    }

    navigate(paths.module(module.id));
  }

  return (
    <article className={styles.card} data-testid={`module-card-${module.id}`} onClick={handleCardClick}>
      <div className={styles.body}>
        <div className={styles.header}>
          <span className={styles.iconBox}>
            <Icon name="modules" className={styles.icon} />
          </span>
          <div className={styles.actions}>
            <ResourceActions
              triggerLabel={`Ещё действия: ${module.title}`}
              testId={`module-actions-${module.id}`}
            >
              <button
                type="button"
                role="menuitem"
                className={styles.menuItem}
                onClick={() => onEdit(module)}
              >
                <Icon name="edit" className={styles.menuIcon} />
                Редактировать модуль
              </button>
              <button
                type="button"
                role="menuitem"
                className={styles.menuItem}
                onClick={() => onDelete(module)}
              >
                <Icon name="delete" className={styles.menuIcon} />
                Удалить модуль
              </button>
            </ResourceActions>
          </div>
        </div>
        <h2 className={styles.title}>
          <Link className={styles.titleLink} to={paths.module(module.id)}>
            {module.title}
          </Link>
        </h2>
        {module.description ? <p className={styles.description}>{module.description}</p> : null}
      </div>
      <div className={styles.footer}>{countLabel(launchCount)}</div>
    </article>
  );
}
