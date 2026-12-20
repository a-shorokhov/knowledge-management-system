import { LAUNCH_STATUS_LABELS } from '../../utils/launch';
import {
  DesignDateField,
  DesignSelectField,
  DesignTextAreaField,
  DesignTextField,
  type DesignSelectOption,
} from '../LaunchDesign/DesignFields';
import chevronIcon from '../../assets/icon-chevron-down.svg';
import {
  nextSemesterForSeason,
  nextSemesterForYear,
  seasonOptions,
  selectedSeason,
  type LaunchFormErrors,
  type LaunchFormValues,
} from './launchFormValues';
import styles from './LaunchForm.module.scss';

const STATUS_OPTIONS: DesignSelectOption[] = Object.entries(LAUNCH_STATUS_LABELS).map(
  ([value, label]) => ({
    value,
    label,
  }),
);

interface LaunchFormProps {
  values: LaunchFormValues;
  onChange: (patch: Partial<LaunchFormValues>) => void;
  errors?: LaunchFormErrors;
  /** Read-only source label shown on the copy screen (07). */
  sourceTitle?: string;
}

/**
 * Shared launch form used by the create, edit and copy flows. Year and season
 * are independent inputs; the canonical `spring-YYYY` / `autumn-YYYY` value is
 * composed automatically.
 */
export function LaunchForm({ values, onChange, errors, sourceTitle }: LaunchFormProps) {
  function handleYearChange(raw: string) {
    const year = raw.replace(/\D/g, '').slice(0, 4);

    onChange({ year, semester: nextSemesterForYear(values.semester, year) });
  }

  function handleSemesterChange(season: string) {
    onChange({ semester: nextSemesterForSeason(values.semester, season, values.year) });
  }

  return (
    <div className={styles.formColumns}>
      <div className={styles.formCol}>
        <DesignTextField
          label="Название запуска"
          name="title"
          placeholder="Введите название запуска..."
          value={values.title}
          onChange={(event) => onChange({ title: event.target.value })}
          error={errors?.title}
          maxLength={255}
          required
        />
        <div className={styles.twoColRow}>
          <DesignTextField
            label="Год"
            name="year"
            inputMode="numeric"
            placeholder="ГГГГ"
            maxLength={4}
            value={values.year}
            onChange={(event) => handleYearChange(event.target.value)}
            error={errors?.year}
            required
          />
          <DesignSelectField
            label="Семестр"
            name="semester"
            options={seasonOptions(values.year)}
            placeholder="Выберите семестр..."
            trailingIcon={chevronIcon}
            value={selectedSeason(values.semester)}
            onChange={(event) => handleSemesterChange(event.target.value)}
            error={errors?.semester}
            required
          />
        </div>
        <div className={styles.twoColRow}>
          <DesignDateField
            label="Дата начала"
            name="startsOn"
            value={values.startsOn}
            onValueChange={(next) => onChange({ startsOn: next })}
            error={errors?.startsOn}
          />
          <DesignDateField
            label="Дата окончания"
            name="endsOn"
            value={values.endsOn}
            onValueChange={(next) => onChange({ endsOn: next })}
            error={errors?.endsOn}
          />
        </div>
        <DesignSelectField
          label="Статус"
          name="status"
          options={STATUS_OPTIONS}
          value={values.status}
          onChange={(event) =>
            onChange({ status: event.target.value as LaunchFormValues['status'] })
          }
          error={errors?.status}
        />
        <DesignTextField
          label="Участники"
          name="participantCount"
          type="number"
          min={0}
          step={1}
          placeholder="Введите число участников..."
          value={values.participantCount}
          onChange={(event) => onChange({ participantCount: event.target.value })}
          error={errors?.participantCount}
        />
      </div>

      <div className={styles.formCol}>
        {sourceTitle === undefined ? null : (
          <DesignTextField
            label="Источник копирования"
            name="sourceTitle"
            value={sourceTitle}
            readOnly
            disabled
          />
        )}
        <DesignTextAreaField
          label="Описание запуска"
          name="description"
          rows={3}
          placeholder="Краткое описание особенностей запуска..."
          value={values.description}
          onChange={(event) => onChange({ description: event.target.value })}
          error={errors?.description}
        />
        <DesignTextAreaField
          label="Что изменилось"
          name="changesSummary"
          rows={3}
          placeholder="Какие темы или задания обновляются..."
          value={values.changesSummary}
          onChange={(event) => onChange({ changesSummary: event.target.value })}
          error={errors?.changesSummary}
        />
        <DesignTextAreaField
          label="Причина изменений"
          name="changesReason"
          rows={3}
          placeholder="На основе каких наблюдений внесены правки..."
          value={values.changesReason}
          onChange={(event) => onChange({ changesReason: event.target.value })}
          error={errors?.changesReason}
        />
      </div>
    </div>
  );
}
