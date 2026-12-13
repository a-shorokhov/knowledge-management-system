import type { LaunchStatus } from '../../redux/slices/copyWizardSlice';
import { LAUNCH_STATUS_LABELS } from '../../utils/launch';
import { SelectField, TextAreaField, TextField, type SelectOption } from '../ui';
import styles from './LaunchForm.module.scss';

export interface LaunchFormValues {
  title: string;
  semester: string;
  year: string;
  status: LaunchStatus;
  startsOn: string;
  endsOn: string;
  participantCount: string;
  description: string;
  changesSummary: string;
  changesReason: string;
}

export type LaunchFormErrors = Partial<Record<keyof LaunchFormValues, string>>;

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
  showYear?: boolean;
}

/**
 * Shared launch form used by create/edit dialogs and the copy wizard.
 * Validation, year derivation and submission live in the implementation phase.
 */
export function LaunchForm({
  values,
  onChange,
  semesterOptions,
  errors,
  sourceTitle,
  showYear = false,
}: LaunchFormProps) {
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
          options={semesterOptions}
          placeholder="Выберите семестр"
          value={values.semester}
          onChange={(event) => onChange({ semester: event.target.value })}
          error={errors?.semester}
          required
        />
        {showYear ? (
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
          onChange={(event) => onChange({ status: event.target.value as LaunchStatus })}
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
