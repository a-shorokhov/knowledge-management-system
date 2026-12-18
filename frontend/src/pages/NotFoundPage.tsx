import { Link } from 'react-router-dom';

import { StatusNotice } from '../components/StatusNotice';
import { paths } from '../routes/routes';
import styles from './pages.module.scss';

export function NotFoundPage() {
  return (
    <main className={styles.authPage} data-testid="not-found-page">
      <StatusNotice
        title="Не найдено"
        action={<Link to={paths.modules()}>К списку модулей</Link>}
      >
        Страница недоступна или ресурс не найден.
      </StatusNotice>
      <p className={styles.hint}>
        <Link to={paths.modules()}>Вернуться к модулям</Link>
      </p>
    </main>
  );
}
