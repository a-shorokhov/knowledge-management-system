import { useEffect } from 'react';

import { StatusNotice } from '../components/StatusNotice';
import { Button } from '../components/ui';
import { useAppDispatch, useAppSelector } from '../hooks';
import { useGetMeQuery } from '../redux/api';
import { selectCurrentUser } from '../redux/selectors';
import { profileLoaded, sessionCleared } from '../redux/slices/authSlice';
import { clearSessionToken } from '../utils/sessionToken';
import styles from './pages.module.scss';

/** Profile from `get_me`, plus local logout. There is no profile edit here. */
export function ProfilePage() {
  const dispatch = useAppDispatch();
  const storedUser = useAppSelector(selectCurrentUser);
  const { data, isError, refetch } = useGetMeQuery();

  useEffect(() => {
    if (data) {
      dispatch(profileLoaded(data));
    }
  }, [data, dispatch]);

  const account = data ?? storedUser;

  function logout() {
    // The guard replaces navigation with `/login` and keeps the internal return
    // location; the store drops the account cache in the same dispatch.
    clearSessionToken();
    dispatch(sessionCleared());
  }

  return (
    <div className={styles.page} data-testid="profile-page">
      <h1 className={styles.title}>Профиль</h1>

      {isError ? (
        <StatusNotice
          tone="error"
          title="Не удалось загрузить профиль"
          onRetry={() => {
            void refetch();
          }}
        >
          Проверьте подключение и повторите попытку.
        </StatusNotice>
      ) : null}

      <dl className={styles.profileDetails}>
        <div className={styles.profileRow}>
          <dt className={styles.profileTerm}>Имя пользователя</dt>
          <dd className={styles.profileValue}>{account?.username ?? '—'}</dd>
        </div>
        <div className={styles.profileRow}>
          <dt className={styles.profileTerm}>Электронная почта</dt>
          <dd className={styles.profileValue}>{account?.email ?? '—'}</dd>
        </div>
      </dl>

      <div className={styles.formActions}>
        <Button variant="secondary" data-testid="logout" onClick={logout}>
          Выйти
        </Button>
      </div>
    </div>
  );
}
