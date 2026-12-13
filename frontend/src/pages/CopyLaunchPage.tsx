import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';

import { CopyFields } from '../components/CopyFields';
import { CopyMaterials } from '../components/CopyMaterials';
import { StatusNotice } from '../components/StatusNotice';
import { Button, Icon } from '../components/ui';
import { EMPTY_LAUNCH_FORM_VALUES, type LaunchFormValues } from '../components/LaunchForm';
import { parseRouteId, paths } from '../routes/routes';
import { classNames } from '../utils/classNames';
import styles from './pages.module.scss';

interface CopyLaunchPageProps {
  step: 'fields' | 'materials';
}

const DISABLED_TABS = ['Паспорт', 'Образовательный замысел', 'Проект'];

/** Screens 07/08 shell. Draft persistence, submission and recovery are implementation tasks. */
export function CopyLaunchPage({ step }: CopyLaunchPageProps) {
  const { moduleId: moduleIdParam, launchId: launchIdParam } = useParams();
  const moduleId = parseRouteId(moduleIdParam);
  const launchId = parseRouteId(launchIdParam);
  const [values, setValues] = useState<LaunchFormValues>(EMPTY_LAUNCH_FORM_VALUES);

  if (moduleId === null || launchId === null) {
    return (
      <div className={styles.page} data-testid="copy-launch-page">
        <StatusNotice title="Не найдено" action={<Link to={paths.modules()}>К списку модулей</Link>}>
          Запуск не найден.
        </StatusNotice>
      </div>
    );
  }

  return (
    <div className={styles.page} data-testid="copy-launch-page" data-step={step}>
      <div className={styles.pageHeader}>
        <Link className={styles.backLink} to={paths.launches(moduleId, 'table')}>
          <Icon name="arrowLeft" className={styles.backIcon} />
          <span>Модуль</span>
        </Link>
        <div className={styles.pageHeaderRow}>
          <div className={styles.titleStack}>
            <h1 className={styles.title}>Скопировать запуск</h1>
            <p className={styles.subtitle}>
              Перед созданием копии проверьте перенос данных и исключите устаревшие материалы
            </p>
          </div>
        </div>
      </div>

      <nav className={styles.tabs} aria-label="Разделы формы">
        <Link
          to={paths.copyFields(moduleId, launchId)}
          className={classNames(styles.tab, step === 'fields' ? styles.tabActive : undefined)}
          aria-current={step === 'fields' ? 'step' : undefined}
        >
          Основные сведения
        </Link>
        {DISABLED_TABS.map((label) => (
          <span key={label} className={styles.tab} aria-disabled="true">
            {label}
          </span>
        ))}
        <Link
          to={paths.copyMaterials(moduleId, launchId)}
          className={classNames(styles.tab, step === 'materials' ? styles.tabActive : undefined)}
          aria-current={step === 'materials' ? 'step' : undefined}
        >
          Материалы
        </Link>
      </nav>

      <form className={styles.formSection} onSubmit={(event) => event.preventDefault()}>
        {step === 'fields' ? (
          <CopyFields
            values={values}
            onChange={(patch) => setValues((current) => ({ ...current, ...patch }))}
            semesterOptions={[]}
            sourceTitle=""
          />
        ) : (
          <CopyMaterials materials={{}} selectedMaterialIds={[]} originalFilenames={new Map()} onToggle={() => {}} />
        )}

        <div className={styles.formActions}>
          <Link className={styles.cancelLink} to={paths.launches(moduleId, 'table')}>
            Отмена
          </Link>
          <Button type="submit" data-testid="submit-copy">
            Создать копию
          </Button>
        </div>
      </form>
    </div>
  );
}
