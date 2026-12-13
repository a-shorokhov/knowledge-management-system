import { useState } from 'react';

import { Button, Icon } from '../components/ui';
import styles from './pages.module.scss';

/** Screen 02 shell. Collection, counts, search filtering and dialogs are implementation tasks. */
export function ModulesPage() {
  const [search, setSearch] = useState('');

  return (
    <div className={styles.page} data-testid="modules-page">
      <h1 className={styles.title}>Модули</h1>

      <div className={styles.toolbar}>
        <div className={styles.searchBox}>
          <Icon name="search" className={styles.searchIcon} />
          <input
            type="search"
            className={styles.searchInput}
            aria-label="Поиск модулей"
            placeholder="Поиск..."
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>
        <Button icon="add" data-testid="create-module">
          Создать модуль
        </Button>
      </div>

      <section className={styles.moduleGrid} aria-label="Список модулей" data-testid="module-grid" />
    </div>
  );
}
