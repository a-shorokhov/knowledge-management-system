import { NavLink } from 'react-router-dom';

import folderMutedIcon from '../../assets/design-folder-muted.svg';
import libraryActiveIcon from '../../assets/design-library-active.svg';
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
        {({ isActive }) => (
          <>
            {isActive ? (
              <Icon name="folder" className={styles.navIcon} />
            ) : (
              <img className={styles.navIcon} src={folderMutedIcon} alt="" aria-hidden="true" />
            )}
            <span>Модули</span>
          </>
        )}
      </NavLink>
      <NavLink
        to={paths.library()}
        className={({ isActive }) => classNames(styles.navItem, isActive ? styles.navItemSelected : undefined)}
      >
        {({ isActive }) => (
          <>
            {isActive ? (
              <img className={styles.navIcon} src={libraryActiveIcon} alt="" aria-hidden="true" />
            ) : (
              <Icon name="library" className={styles.navIcon} />
            )}
            <span>Библиотека</span>
          </>
        )}
      </NavLink>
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
