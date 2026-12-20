import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';

import {
  DesignDateField,
  DesignSelectField,
  DesignTextAreaField,
  DesignTextField,
  type DesignSelectOption,
} from '../components/LaunchDesign/DesignFields';
import { designHasContent } from '../components/LaunchDesign';
import designStyles from '../components/LaunchDesign/LaunchDesign.module.scss';
import { useLaunchWorkspace } from '../components/LaunchWorkspace';
import {
  launchFieldErrors,
  launchFormValuesFromLaunch,
  launchUpdateRequest,
  nextSemesterForSeason,
  nextSemesterForYear,
  seasonOptions,
  selectedSeason,
  validateLaunchForm,
  type LaunchFormErrors,
  type LaunchFormValues,
} from '../components/LaunchForm';
import { StatusNotice } from '../components/StatusNotice';
import {
  useGetLaunchDesignQuery,
  useGetLaunchReflectionQuery,
  useListMaterialsQuery,
  useListNotesQuery,
  useUpdateLaunchMutation,
} from '../redux/api';
import { paths } from '../routes/routes';
import { normalizeApiError } from '../utils/errors';
import { LAUNCH_STATUS_LABELS } from '../utils/launch';
import chevronIcon from '../assets/icon-chevron-down.svg';
import saveIcon from '../assets/design-save.svg';
import styles from './pages.module.scss';

const STATUS_OPTIONS: DesignSelectOption[] = Object.entries(LAUNCH_STATUS_LABELS).map(
  ([value, label]) => ({
    value,
    label,
  }),
);

function summaryCount(state: { data?: Record<string, unknown>; isLoading: boolean }): string {
  if (state.data !== undefined) {
    return String(Object.keys(state.data).length);
  }

  return state.isLoading ? '…' : '0';
}

export function LaunchEditPage() {
  const { moduleId, launch } = useLaunchWorkspace();
  const navigate = useNavigate();
  const [values, setValues] = useState<LaunchFormValues>(() => launchFormValuesFromLaunch(launch));
  const [errors, setErrors] = useState<LaunchFormErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [updateLaunch] = useUpdateLaunchMutation();
  const materialsQuery = useListMaterialsQuery({ launchId: launch.id });
  const notesQuery = useListNotesQuery({ launchId: launch.id });
  const designQuery = useGetLaunchDesignQuery({ launchId: launch.id });
  const reflectionQuery = useGetLaunchReflectionQuery({ launchId: launch.id });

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

  function handleYearChange(raw: string) {
    const year = raw.replace(/\D/g, '').slice(0, 4);

    changeValues({ year, semester: nextSemesterForYear(values.semester, year) });
  }

  function handleSemesterChange(season: string) {
    changeValues({ semester: nextSemesterForSeason(values.semester, season, values.year) });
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

  const reflection = reflectionQuery.data;
  const reflectionFilled =
    reflection !== undefined &&
    [reflection.what_went_well, reflection.recurring_problems, reflection.materials_to_update, reflection.decisions_to_keep].some(
      (item) => item !== null && item.trim() !== '',
    );
  const formFilled =
    designQuery.data !== undefined ? designHasContent(designQuery.data.data) : false;

  return (
    <div className={styles.overviewGrid} data-testid="launch-edit-page">
      <form
        className={`${designStyles.panelCard} ${designStyles.panelCardEditing}`}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void handleSubmit();
        }}
      >
        <div className={designStyles.panelHeader}>
          <h2 className={designStyles.panelTitle}>Обзор</h2>
          <div className={designStyles.panelActions}>
            <Link
              className={`${designStyles.btn} ${designStyles.btnGhost} ${designStyles.btnSm}`}
              to={paths.launchOverview(moduleId, launch.id)}
            >
              Отмена
            </Link>
            <button
              type="submit"
              className={`${designStyles.btn} ${designStyles.btnPrimary} ${designStyles.btnSm}`}
              disabled={saving}
            >
              <img src={saveIcon} alt="" aria-hidden="true" className={designStyles.btnIcon} />
              <span>Сохранить</span>
            </button>
          </div>
        </div>

        <div className={designStyles.editFormStack}>
          <div className={designStyles.threeColRow}>
            <DesignTextField
              label="Название запуска"
              name="title"
              value={values.title}
              onChange={(event) => changeValues({ title: event.target.value })}
              error={errors.title}
              maxLength={255}
              required
            />
            <DesignTextField
              label="Участники"
              name="participantCount"
              type="number"
              min={0}
              step={1}
              value={values.participantCount}
              onChange={(event) => changeValues({ participantCount: event.target.value })}
              error={errors.participantCount}
            />
            <DesignSelectField
              label="Статус"
              name="status"
              options={STATUS_OPTIONS}
              trailingIcon={chevronIcon}
              value={values.status}
              onChange={(event) =>
                changeValues({ status: event.target.value as LaunchFormValues['status'] })
              }
              error={errors.status}
            />
          </div>

          <div className={designStyles.twoColRow}>
            <DesignDateField
              label="Дата начала"
              name="startsOn"
              value={values.startsOn}
              onValueChange={(next) => changeValues({ startsOn: next })}
              error={errors.startsOn}
            />
            <DesignDateField
              label="Дата окончания"
              name="endsOn"
              value={values.endsOn}
              onValueChange={(next) => changeValues({ endsOn: next })}
              error={errors.endsOn}
            />
          </div>

          <div className={designStyles.twoColRow}>
            <DesignTextField
              label="Год"
              name="year"
              inputMode="numeric"
              placeholder="ГГГГ"
              maxLength={4}
              value={values.year}
              onChange={(event) => handleYearChange(event.target.value)}
              error={errors.year}
              required
            />
            <DesignSelectField
              label="Семестр"
              name="semester"
              options={seasonOptions(values.year)}
              trailingIcon={chevronIcon}
              value={selectedSeason(values.semester)}
              onChange={(event) => handleSemesterChange(event.target.value)}
              error={errors.semester}
              required
            />
          </div>

          <DesignTextAreaField
            label="Описание запуска"
            name="description"
            rows={2}
            value={values.description}
            onChange={(event) => changeValues({ description: event.target.value })}
            error={errors.description}
          />
          <DesignTextAreaField
            label="Что изменилось"
            name="changesSummary"
            rows={2}
            value={values.changesSummary}
            onChange={(event) => changeValues({ changesSummary: event.target.value })}
            error={errors.changesSummary}
          />
          <DesignTextAreaField
            label="Причина изменений"
            name="changesReason"
            rows={2}
            value={values.changesReason}
            onChange={(event) => changeValues({ changesReason: event.target.value })}
            error={errors.changesReason}
          />
        </div>

        {formError ? (
          <StatusNotice tone="error" title="Не удалось сохранить запуск">
            {formError}
          </StatusNotice>
        ) : null}
      </form>

      <aside className={designStyles.panelCardSubtle}>
        <div className={designStyles.panelHeader}>
          <h2 className={designStyles.panelTitle}>Сводка</h2>
        </div>
        <div className={designStyles.summaryList}>
          <div className={designStyles.summaryRow}>
            <span className={designStyles.summaryLabel}>Материалы</span>
            <span className={designStyles.summaryValue}>
              {summaryCount(materialsQuery)}
            </span>
          </div>
          <div className={designStyles.summaryRow}>
            <span className={designStyles.summaryLabel}>Заметки</span>
            <span className={designStyles.summaryValue}>{summaryCount(notesQuery)}</span>
          </div>
          <div className={designStyles.summaryRow}>
            <span className={designStyles.summaryLabel}>Форма запуска</span>
            <span className={designStyles.summaryValue}>
              {designQuery.data === undefined ? '…' : formFilled ? 'Заполнена' : 'Не заполнена'}
            </span>
          </div>
          <div className={designStyles.summaryRow}>
            <span className={designStyles.summaryLabel}>Рефлексия</span>
            <span className={designStyles.summaryValue}>
              {reflectionQuery.data === undefined
                ? '…'
                : reflectionFilled
                  ? 'Заполнена'
                  : 'Не заполнена'}
            </span>
          </div>
        </div>
      </aside>
    </div>
  );
}
