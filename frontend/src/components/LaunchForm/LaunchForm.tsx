import { useState } from 'react';

import { LAUNCH_STATUS_LABELS } from '../../utils/launch';
import { SelectField, TextAreaField, TextField, type SelectOption } from '../ui';
import {
  CUSTOM_SEMESTER_VALUE,
  deriveLaunchYear,
  isCustomSemester,
  type LaunchFormErrors,
  type LaunchFormValues,
} from './launchFormValues';
import styles from './LaunchForm.module.scss';

const STATUS_OPTIONS: SelectOption[] = Object.entries(LAUNCH_STATUS_LABELS).map(([value, label]) => ({
  value,
  label,
}));

interface LaunchFormProps {
  values: LaunchFormValues;
  onChange: (patch: Partial<LaunchFormValues>) => void;
  semesterOptions: SelectOption[];
  errors?: LaunchFormErrors;
  /** Read-only source label shown on the copy screen (07). */
  sourceTitle?: string;
  /**
   * Keep «Год» visible even when the semester or the dates yield it. The copy
   * step always shows the submitted year; the dialogs show it only when the
   * clues are absent or disagree, per the form rules.
   */
  showYear?: boolean;
}

/**
 * Shared launch form used by create/edit dialogs and the copy wizard: season
 * codes with a custom semester escape hatch, reviewable year and the contract's
 * label/error wiring.
 */
export function LaunchForm({
  values,
  onChange,
  semesterOptions,
  errors,
  sourceTitle,
  showYear = false,
}: LaunchFormProps) {
  const [customSemesterChosen, setCustomSemesterChosen] = useState(() => isCustomSemester(values.semester));
  const customSemester = isCustomSemester(values.semester) || (customSemesterChosen && values.semester === '');
  const hasDerivedYear = deriveLaunchYear(values.semester, values.startsOn, values.endsOn) !== null;
  const showYearField = showYear || errors?.year !== undefined || !hasDerivedYear;

  function handleSemesterChange(value: string) {
    if (value === CUSTOM_SEMESTER_VALUE) {
      setCustomSemesterChosen(true);
      onChange({ semester: '' });

      return;
    }

    setCustomSemesterChosen(false);
    onChange({ semester: value });
  }

  return (
    <div className={styles.columns}>
      <div className={styles.column}>
        <TextField
          label="Название запуска"
          name="title"
          value={values.title}
          onChange={(event) => onChange({ title: event.target.value })}
          error={errors?.title}
          maxLength={255}
          required
        />
        <SelectField
          label="Семестр"
          name="semester"
          options={[...semesterOptions, { value: CUSTOM_SEMESTER_VALUE, label: 'Другой семестр' }]}
          placeholder="Выберите семестр"
          value={customSemester ? CUSTOM_SEMESTER_VALUE : values.semester}
          onChange={(event) => handleSemesterChange(event.target.value)}
          error={customSemester ? undefined : errors?.semester}
          required
        />
        {customSemester ? (
          <TextField
            label="Свой семестр"
            name="customSemester"
            value={values.semester}
            onChange={(event) => onChange({ semester: event.target.value })}
            error={errors?.semester}
            maxLength={32}
            hint="Укажите нестандартный семестр, например «осень-2026-интенсив»"
            required
          />
        ) : null}
        {showYearField ? (
          <TextField
            label="Год"
            name="year"
            inputMode="numeric"
            value={values.year}
            onChange={(event) => onChange({ year: event.target.value })}
            error={errors?.year}
            hint="Укажите год, если его нельзя определить по семестру или датам"
            required
          />
        ) : null}
        <div className={styles.dateRow}>
          <TextField
            label="Дата начала"
            name="startsOn"
            type="date"
            value={values.startsOn}
            onChange={(event) => onChange({ startsOn: event.target.value })}
            error={errors?.startsOn}
          />
          <TextField
            label="Дата окончания"
            name="endsOn"
            type="date"
            value={values.endsOn}
            onChange={(event) => onChange({ endsOn: event.target.value })}
            error={errors?.endsOn}
          />
        </div>
        <SelectField
          label="Статус"
          name="status"
          options={STATUS_OPTIONS}
          value={values.status}
          onChange={(event) => onChange({ status: event.target.value as LaunchFormValues['status'] })}
          error={errors?.status}
        />
        <TextField
          label="Участники"
          name="participantCount"
          type="number"
          min={0}
          step={1}
          value={values.participantCount}
          onChange={(event) => onChange({ participantCount: event.target.value })}
          error={errors?.participantCount}
        />
      </div>

      <div className={styles.column}>
        {sourceTitle === undefined ? null : (
          <TextField label="Источник копирования" name="sourceTitle" value={sourceTitle} readOnly disabled />
        )}
        <TextAreaField
          label="Описание запуска"
          name="description"
          value={values.description}
          onChange={(event) => onChange({ description: event.target.value })}
          error={errors?.description}
        />
        <TextAreaField
          label="Что изменилось"
          name="changesSummary"
          placeholder="Опишите отличия от предыдущего запуска..."
          value={values.changesSummary}
          onChange={(event) => onChange({ changesSummary: event.target.value })}
          error={errors?.changesSummary}
        />
        <TextAreaField
          label="Причина изменений"
          name="changesReason"
          placeholder="На основе каких наблюдений внесены правки..."
          value={values.changesReason}
          onChange={(event) => onChange({ changesReason: event.target.value })}
          error={errors?.changesReason}
        />
      </div>
    </div>
  );
}
