import { Link, useLocation } from 'react-router-dom';

import { classNames } from '../../utils/classNames';
import styles from './LaunchDesign.module.scss';

export type DesignTab = 'basic' | 'passport' | 'concept' | 'project';

interface DesignTabsProps {
  active: DesignTab;
  onChange: (tab: DesignTab) => void;
  includeBasic?: boolean;
  headingLevel?: 'h1' | 'h2';
}

const TAB_LABELS: ReadonlyArray<{ id: DesignTab; label: string }> = [
  { id: 'basic', label: 'Основные сведения' },
  { id: 'passport', label: 'Паспорт' },
  { id: 'concept', label: 'Образовательный замысел' },
  { id: 'project', label: 'Проект' },
];

/**
 * Design document tab controls shared by the create wizard and form screen.
 * The base tab is a local tab widget (its label can also be a route link on the
 * form screen); the three document tabs are links with local tab semantics.
 */
export function LaunchDesignSubTabs({
  active,
  onChange,
  includeBasic = true,
}: DesignTabsProps) {
  const location = useLocation();
  const tabs = includeBasic ? TAB_LABELS : TAB_LABELS.filter((tab) => tab.id !== 'basic');

  return (
    <div className={styles.designTabs} role="tablist" aria-label="Разделы формы запуска">
      {tabs.map((tab) => {
        const isActive = active === tab.id;
        const className = classNames(styles.designTab, isActive ? styles.designTabActive : undefined);

        if (tab.id === 'basic') {
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              className={className}
              onClick={() => onChange(tab.id)}
            >
              {tab.label}
            </button>
          );
        }

        return (
          <Link
            key={tab.id}
            to={location.pathname}
            className={className}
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
    </div>
  );
}
