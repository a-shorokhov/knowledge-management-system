import { Link } from 'react-router-dom';

import logoUrl from '../../assets/logo.svg';
import { useAppSelector } from '../../hooks';
import { selectCurrentUser } from '../../redux/selectors';
import { accountInitials } from '../../utils/user';
import { paths } from '../../routes/routes';
import styles from './AppShell.module.scss';

export function AppHeader() {
  const user = useAppSelector(selectCurrentUser);
  const accountLabel = user?.username ?? 'Профиль';

  return (
    <header className={styles.header}>
      <Link className={styles.brand} to={paths.modules()} aria-label="Модуль — к списку модулей">
        <img className={styles.brandLogo} src={logoUrl} alt="" aria-hidden="true" />
        <span className={styles.brandName}>Модуль</span>
      </Link>
      <div className={styles.account}>
        <span className={styles.accountName}>{user?.username ?? 'Гость'}</span>
        <Link
          className={styles.avatar}
          to={paths.profile()}
          aria-label={`Открыть профиль: ${accountLabel}`}
          data-testid="account-control"
        >
          {accountInitials(user?.username)}
        </Link>
      </div>
    </header>
  );
}
