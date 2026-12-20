import { Link, useLocation } from 'react-router-dom';

import { classNames } from '../../utils/classNames';
import styles from './LaunchDesign.module.scss';

export type DesignTab = 'basic' | 'passport' | 'concept' | 'project';

const CREATE_TABS: ReadonlyArray<{ id: DesignTab; label: string }> = [
  { id: 'basic', label: 'Основные сведения' },
  { id: 'passport', label: 'Паспорт' },
  { id: 'concept', label: 'Образовательный замысел' },
  { id: 'project', label: 'Проект' },
];

const FORM_TABS: ReadonlyArray<{ id: Exclude<DesignTab, 'basic'>; label: string }> = [
  { id: 'passport', label: '1. Паспорт' },
  { id: 'concept', label: '2. Образовательный замысел' },
  { id: 'project', label: '3. Проект' },
];

interface CreateTabsProps {
  active: DesignTab;
  onChange: (tab: DesignTab) => void;
}

/** Document tabs on the create wizard (plan 01/01b/01c/01d). */
export function LaunchCreateTabs({ active, onChange }: CreateTabsProps) {
  const location = useLocation();

  return (
    <nav className={styles.createTabs} aria-label="Разделы формы">
      {CREATE_TABS.map((tab) => {
        const isActive = active === tab.id;

        return (
          <Link
            key={tab.id}
            to={location.pathname}
            className={classNames(styles.createTab, isActive ? styles.createTabActive : undefined)}
            aria-current={isActive ? 'page' : undefined}
            onClick={(event) => {
              event.preventDefault();
              onChange(tab.id);
            }}
          >
            {tab.label}
          </Link>
        );
      })}
    </nav>
  );
}

interface FormSubTabsProps {
  active: Exclude<DesignTab, 'basic'>;
  onChange: (tab: DesignTab) => void;
}

/** Segmented subtab list on the launch form screen (plans 07-11). */
export function LaunchFormSubTabs({ active, onChange }: FormSubTabsProps) {
  const location = useLocation();

  return (
    <div className={styles.segmentedTabs} role="tablist">
      {FORM_TABS.map((tab) => {
        const isActive = active === tab.id;

        return (
          <a
            key={tab.id}
            role="tab"
            href={location.pathname}
            aria-selected={isActive}
            className={classNames(
              styles.segmentedTab,
              isActive ? styles.segmentedTabActive : undefined,
            )}
            onClick={(event) => {
              event.preventDefault();
              onChange(tab.id);
            }}
          >
            {tab.label}
          </a>
        );
      })}
    </div>
  );
}

interface DesignTabsProps {
  active: DesignTab;
  onChange: (tab: DesignTab) => void;
  includeBasic?: boolean;
  headingLevel?: 'h1' | 'h2';
}

/**
 * Backwards-compatible tab entry point. Create screens include the basic tab
 * (document tabs); form screens exclude it (segmented subtabs).
 */
export function LaunchDesignSubTabs({ active, onChange, includeBasic = true }: DesignTabsProps) {
  if (includeBasic) {
    return <LaunchCreateTabs active={active} onChange={onChange} />;
  }

  const formActive: Exclude<DesignTab, 'basic'> = active === 'basic' ? 'passport' : active;

  return <LaunchFormSubTabs active={formActive} onChange={onChange} />;
}
