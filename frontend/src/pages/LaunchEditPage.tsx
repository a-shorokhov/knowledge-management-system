import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';

import { useLaunchWorkspace } from '../components/LaunchWorkspace';
import {
  LaunchForm,
  launchFieldErrors,
  launchFormValuesFromLaunch,
  launchUpdateRequest,
  semesterOptions,
  validateLaunchForm,
  type LaunchFormErrors,
  type LaunchFormValues,
} from '../components/LaunchForm';
import { StatusNotice } from '../components/StatusNotice';
import { Button } from '../components/ui';
import { useUpdateLaunchMutation } from '../redux/api';
import { paths } from '../routes/routes';
import { normalizeApiError } from '../utils/errors';
import styles from './pages.module.scss';

export function LaunchEditPage() {
  const { moduleId, launch } = useLaunchWorkspace();
  const navigate = useNavigate();
  const [values, setValues] = useState<LaunchFormValues>(() => launchFormValuesFromLaunch(launch));
  const [errors, setErrors] = useState<LaunchFormErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [updateLaunch] = useUpdateLaunchMutation();
  const seasons = useMemo(
    () => semesterOptions(new Date().getFullYear(), launch.semester),
    [launch.semester],
  );

  useEffect(() => {
    if (Object.keys(errors).length > 0 || formError !== null) {
      const main = document.getElementById('main-content');

      main?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
    }
  }, [errors, formError]);

  function changeValues(patch: Partial<LaunchFormValues>) {
    setValues((previous) => ({ ...previous, ...patch }));
    setErrors((previous) => {
      let changed = false;
      const next = { ...previous };

      for (const key of Object.keys(patch) as Array<keyof LaunchFormValues>) {
        if (next[key] !== undefined) {
          delete next[key];
          changed = true;
        }
      }

      return changed ? next : previous;
    });
  }

  async function handleSubmit() {
    if (savingRef.current) {
      return;
    }

    const validation = validateLaunchForm(values);

    if (validation) {
      setFormError(null);
      setErrors(validation);

      return;
    }

    setErrors({});
    setFormError(null);

    const request = launchUpdateRequest(launch, values);

    if (Object.keys(request).length === 0) {
      return;
    }

    savingRef.current = true;
    setSaving(true);

    try {
      await updateLaunch({ launchId: launch.id, launchUpdateRequest: request }).unwrap();
      navigate(paths.launchOverview(moduleId, launch.id), { replace: true });
    } catch (raw) {
      const error = normalizeApiError(raw);
      const mapped = launchFieldErrors(error);

      if (mapped) {
        setErrors(mapped);
        setFormError(null);
      } else {
        setFormError(error.message);
      }
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  return (
    <div className={styles.page} data-testid="launch-edit-page">
      <div className={styles.pageHeader}>
        <div className={styles.titleStack}>
          <h1 className={styles.title}>Редактировать запуск</h1>
          <p className={styles.subtitle}>{launch.title}</p>
        </div>
      </div>

      <form
        className={styles.formSection}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void handleSubmit();
        }}
      >
        <LaunchForm
          values={values}
          onChange={changeValues}
          semesterOptions={seasons}
          errors={errors}
        />

        {formError ? (
          <StatusNotice tone="error" title="Не удалось сохранить запуск">
            {formError}
          </StatusNotice>
        ) : null}

        <div className={styles.formActions}>
          <Link className={styles.cancelLink} to={paths.launchOverview(moduleId, launch.id)}>
            Отмена
          </Link>
          <Button type="submit" disabled={saving}>
            Сохранить
          </Button>
        </div>
      </form>
    </div>
  );
}
