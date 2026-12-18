import type { ReactNode } from 'react';

import { AppHeader } from './AppHeader';
import { Sidebar } from './Sidebar';
import { ToastRegion } from './ToastRegion';
import styles from './AppShell.module.scss';

interface AppShellProps {
  children: ReactNode;
}

export function AppShell({ children }: AppShellProps) {
  return (
    <div className={styles.shell}>
      <AppHeader />
      <div className={styles.body}>
        <Sidebar />
        <main id="main-content" className={styles.main} tabIndex={-1}>
          {children}
        </main>
      </div>
      <ToastRegion />
    </div>
  );
}
