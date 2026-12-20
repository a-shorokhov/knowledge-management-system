import { NavLink } from 'react-router-dom';

import { Icon } from '../ui';
import { paths } from '../../routes/routes';
import { classNames } from '../../utils/classNames';
import styles from './AppShell.module.scss';

export function Sidebar() {
  return (
    <nav className={styles.sidebar} aria-label="Основная навигация">
      <NavLink
        to={paths.modules()}
        className={({ isActive }) => classNames(styles.navItem, isActive ? styles.navItemSelected : undefined)}
      >
        <Icon name="folder" className={styles.navIcon} />
        <span>Модули</span>
      </NavLink>
      <button type="button" className={styles.navItem} disabled aria-disabled="true">
        <Icon name="library" className={styles.navIcon} />
        <span>Библиотека</span>
      </button>
      <NavLink
        to={paths.assistant()}
        className={({ isActive }) => classNames(styles.navItem, isActive ? styles.navItemSelected : undefined)}
      >
        {({ isActive }) => (
          <>
            <Icon name={isActive ? 'assistantActive' : 'assistant'} className={styles.navIcon} />
            <span>Ассистент</span>
          </>
        )}
      </NavLink>
    </nav>
  );
}
