import { Link, useParams, useSearchParams } from 'react-router-dom';

import { StatusNotice } from '../components/StatusNotice';
import { Button, Icon } from '../components/ui';
import { parseLaunchView, parseRouteId, paths, type LaunchView } from '../routes/routes';
import { classNames } from '../utils/classNames';
import styles from './pages.module.scss';

function ViewSwitch({ moduleId, view }: { moduleId: number; view: LaunchView }) {
  return (
    <div className={styles.viewSwitcher} role="group" aria-label="Переключатель вида">
      <Link
        to={paths.launches(moduleId, 'table')}
        className={classNames(styles.viewSegment, view === 'table' ? styles.viewSegmentActive : undefined)}
        aria-current={view === 'table' ? 'true' : undefined}
      >
        <Icon name="table" className={styles.segmentIcon} />
        <span>Таблица</span>
      </Link>
      <Link
        to={paths.launches(moduleId, 'cards')}
        className={classNames(styles.viewSegment, view === 'cards' ? styles.viewSegmentActive : undefined)}
        aria-current={view === 'cards' ? 'true' : undefined}
      >
        <Icon name="cards" className={styles.segmentIcon} />
        <span>Карточки</span>
      </Link>
    </div>
  );
}

/** Screens 03/04 shell. Module data, sorting, counts and actions are implementation tasks. */
export function LaunchesPage() {
  const { moduleId: moduleIdParam } = useParams();
  const [searchParams] = useSearchParams();
  const moduleId = parseRouteId(moduleIdParam);
  const view = parseLaunchView(searchParams.get('view'));

  if (moduleId === null) {
    return (
      <div className={styles.page} data-testid="launches-page">
        <StatusNotice title="Не найдено" action={<Link to={paths.modules()}>К списку модулей</Link>}>
          Модуль не найден.
        </StatusNotice>
      </div>
    );
  }

  return (
    <div className={styles.page} data-testid="launches-page">
      <div className={styles.pageHeader}>
        <Link className={styles.backLink} to={paths.modules()}>
          <Icon name="arrowLeft" className={styles.backIcon} />
          <span>Все модули</span>
        </Link>
        <div className={styles.pageHeaderRow}>
          <h1 className={styles.title} data-testid="module-title">
            Модуль
          </h1>
          <Button variant="secondary" icon="more" data-testid="module-launch-actions">
            Действия
          </Button>
        </div>
      </div>

      <div className={styles.sectionHeader}>
        <div className={styles.sectionTitleRow}>
          <h2 className={styles.sectionTitle}>Запуски</h2>
        </div>
        <div className={styles.toolbar}>
          <ViewSwitch moduleId={moduleId} view={view} />
          <Button icon="add" data-testid="create-launch">
            Создать запуск
          </Button>
        </div>
      </div>

      <section aria-label="Список запусков" data-testid="launch-list" className={styles.listRegion} />
    </div>
  );
}
