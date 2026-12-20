import type { MouseEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';

import type { LaunchMap, LaunchResponse } from '../../redux/api/kmsApi.generated';
import type { CountState } from '../../hooks/useBoundedCounts';
import { paths, type LaunchView } from '../../routes/routes';
import { classNames } from '../../utils/classNames';
import { formatDateRange } from '../../utils/date';
import { launchOriginLabel, launchStatusLabel, sortLaunchesDescending } from '../../utils/launch';
import { ResourceActions } from '../ResourceActions';
import { Badge, Icon } from '../ui';
import styles from './LaunchList.module.scss';

interface LaunchListProps {
  launches: LaunchMap;
  view: LaunchView;
  materialCounts: ReadonlyMap<number, CountState>;
  noteCounts: ReadonlyMap<number, CountState>;
  onEdit: (launch: LaunchResponse) => void;
  onCopy: (launch: LaunchResponse) => void;
  onDelete: (launch: LaunchResponse) => void;
}

interface LaunchActionsProps {
  launch: LaunchResponse;
  onEdit: (launch: LaunchResponse) => void;
  onCopy: (launch: LaunchResponse) => void;
  onDelete: (launch: LaunchResponse) => void;
}

function countLabel(prefix: string, count: CountState): string {
  if (count === undefined) {
    return `${prefix}: …`;
  }

  return count === null ? `${prefix}: —` : `${prefix}: ${count}`;
}

function statusTone(status: LaunchResponse['status']) {
  return status === 'active' ? 'active' : status === 'completed' ? 'completed' : 'draft';
}

/** Screens 05/06: the per-launch menu, anchored to its card or row. */
function LaunchActions({ launch, onEdit, onCopy, onDelete }: LaunchActionsProps) {
  return (
    <ResourceActions triggerLabel={`Меню ${launch.title}`} testId={`launch-actions-${launch.id}`}>
      <button type="button" role="menuitem" className={styles.menuItem} onClick={() => onEdit(launch)}>
        <Icon name="edit" className={styles.menuIcon} />
        Редактировать
      </button>
      <button type="button" role="menuitem" className={styles.menuItem} onClick={() => onCopy(launch)}>
        <Icon name="copy" className={styles.menuIcon} />
        Скопировать запуск
      </button>
      <div className={styles.menuDivider} role="separator" />
      <button
        type="button"
        role="menuitem"
        className={classNames(styles.menuItem, styles.menuItemDanger)}
        onClick={() => onDelete(launch)}
      >
        <Icon name="delete" className={styles.menuIcon} />
        Удалить запуск
      </button>
    </ResourceActions>
  );
}

/**
 * Screens 03/04 collection: the same descending-ID data rendered as cards or as a
 * table, with per-launch context actions and never a link to a missing workspace.
 */
export function LaunchList({
  launches,
  view,
  materialCounts,
  noteCounts,
  onEdit,
  onCopy,
  onDelete,
}: LaunchListProps) {
  const navigate = useNavigate();
  const ordered = sortLaunchesDescending(launches);

  function handleAreaClick(event: MouseEvent<HTMLElement>, launch: LaunchResponse) {
    if (event.defaultPrevented) {
      return;
    }

    const target = event.target;

    if (target instanceof Element && target.closest('a, button, [role="menu"], [role="menuitem"]')) {
      return;
    }

    navigate(paths.launchOverview(launch.module_id, launch.id));
  }

  if (view === 'table') {
    return (
      <div className={styles.tableWrap} role="region" aria-label="Запуски: таблица" tabIndex={0}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th scope="col">Название</th>
              <th scope="col">Даты</th>
              <th scope="col">Статус</th>
              <th scope="col">Участники</th>
              <th scope="col">
                <span className="visually-hidden">Действия</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {ordered.map((launch) => (
              <tr
                key={launch.id}
                className={styles.clickableRow}
                data-testid={`launch-row-${launch.id}`}
                onClick={(event) => handleAreaClick(event, launch)}
              >
                <td>
                  <div className={styles.rowTitle}>
                    <Link to={paths.launchOverview(launch.module_id, launch.id)}>{launch.title}</Link>
                  </div>
                  <div className={styles.rowSub}>{launchOriginLabel(launch, launches)}</div>
                </td>
                <td>{formatDateRange(launch.starts_on, launch.ends_on)}</td>
                <td>
                  <Badge tone={statusTone(launch.status)}>{launchStatusLabel(launch.status)}</Badge>
                </td>
                <td>{launch.participant_count ?? '—'}</td>
                <td className={styles.actionsCell}>
                  <LaunchActions launch={launch} onEdit={onEdit} onCopy={onCopy} onDelete={onDelete} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  return (
    <section className={styles.grid} aria-label="Запуски: карточки">
      {ordered.map((launch) => (
        <article
          key={launch.id}
          className={styles.card}
          data-testid={`launch-card-${launch.id}`}
          onClick={(event) => handleAreaClick(event, launch)}
        >
          <div className={styles.cardBody}>
            <div className={styles.cardHeader}>
              <Badge tone={statusTone(launch.status)}>{launchStatusLabel(launch.status)}</Badge>
              <div className={styles.actions}>
                <LaunchActions launch={launch} onEdit={onEdit} onCopy={onCopy} onDelete={onDelete} />
              </div>
            </div>
            <div className={styles.metaStack}>
              <h3 className={styles.cardTitle}>
                <Link
                  className={styles.cardTitleLink}
                  to={paths.launchOverview(launch.module_id, launch.id)}
                >
                  {launch.title}
                </Link>
              </h3>
              <div className={styles.meta}>
                {formatDateRange(launch.starts_on, launch.ends_on)} • Участники:{' '}
                {launch.participant_count ?? '—'}
              </div>
            </div>
            {launch.changes_summary ? <p className={styles.description}>{launch.changes_summary}</p> : null}
            <div className={styles.badgeRow}>
              <Badge tone="meta">{countLabel('Материалы', materialCounts.get(launch.id))}</Badge>
              <Badge tone="meta">{countLabel('Заметки', noteCounts.get(launch.id))}</Badge>
            </div>
          </div>
          <div className={styles.cardFooter}>{launchOriginLabel(launch, launches)}</div>
        </article>
      ))}
    </section>
  );
}
