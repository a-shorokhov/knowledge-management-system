import { Button } from '../components/ui';
import { useAppSelector } from '../hooks';
import { selectCurrentUser } from '../redux/selectors';
import styles from './pages.module.scss';

/** Profile and local logout. Profile data is owned by the generated `get_me` query. */
export function ProfilePage() {
  const user = useAppSelector(selectCurrentUser);

  return (
    <div className={styles.page} data-testid="profile-page">
      <h1 className={styles.title}>Профиль</h1>

      <dl className={styles.profileDetails}>
        <div className={styles.profileRow}>
          <dt className={styles.profileTerm}>Имя пользователя</dt>
          <dd className={styles.profileValue}>{user?.username ?? '—'}</dd>
        </div>
        <div className={styles.profileRow}>
          <dt className={styles.profileTerm}>Электронная почта</dt>
          <dd className={styles.profileValue}>{user?.email ?? '—'}</dd>
        </div>
      </dl>

      <div className={styles.formActions}>
        <Button variant="secondary" data-testid="logout">
          Выйти
        </Button>
      </div>
    </div>
  );
}
