import type { DesignPassport } from '../../redux/api/kmsApi.generated';
import { DesignSelectField, DesignTextAreaField, DesignTextField, type DesignSelectOption } from './DesignFields';
import chevronIcon from '../../assets/icon-chevron-down.svg';
import type { DesignFieldErrors } from './designData';
import styles from './LaunchDesign.module.scss';

const MODULE_TYPES: DesignSelectOption[] = [
  { value: 'project', label: 'Проектный' },
  { value: 'non_project', label: 'Непроектный' },
  { value: 'mixed', label: 'Смешанный' },
];

const CREATE_DELIVERY_FORMATS: DesignSelectOption[] = [
  { value: 'mixed', label: 'Смешанный' },
  { value: 'offline', label: 'Очный' },
  { value: 'online', label: 'Дистанционный' },
];

const FORM_DELIVERY_FORMATS: DesignSelectOption[] = [
  { value: 'mixed', label: 'Смешанный' },
  { value: 'offline', label: 'Очный' },
  { value: 'online', label: 'Онлайн' },
];

interface DesignPassportFieldsProps {
  value: DesignPassport;
  onChange: (next: DesignPassport) => void;
  errors?: DesignFieldErrors;
  variant?: 'create' | 'form';
}

function textChange(value: string): string | undefined {
  return value === '' ? undefined : value;
}

function numberChange(value: string): number | undefined | null {
  if (value.trim() === '') {
    return undefined;
  }

  const parsed = Number(value);

  return Number.isFinite(parsed) ? parsed : null;
}

function applyPatch(value: DesignPassport, patch: Partial<DesignPassport>): DesignPassport {
  const next: DesignPassport = { ...value, ...patch };

  for (const key of Object.keys(patch) as (keyof DesignPassport)[]) {
    if (patch[key] === undefined) {
      delete next[key];
    }
  }

  return next;
}

export function DesignPassportFields({
  value,
  onChange,
  errors,
  variant = 'form',
}: DesignPassportFieldsProps) {
  function update<K extends keyof DesignPassport>(key: K, nextValue: DesignPassport[K] | undefined) {
    onChange(applyPatch(value, { [key]: nextValue } as Pick<DesignPassport, K>));
  }

  function handleNumber(
    key: 'duration_weeks' | 'duration_academic_hours' | 'planned_capacity',
    raw: string,
  ) {
    const parsed = numberChange(raw);

    if (parsed === null) {
      return;
    }

    update(key, parsed);
  }

  if (variant === 'create') {
    return (
      <div className={styles.editFormStack}>
        <div className={styles.threeColRow}>
          <DesignTextField
            label="Категория"
            name="category"
            value={value.category ?? ''}
            onChange={(event) => update('category', textChange(event.target.value))}
          />
          <DesignSelectField
            label="Тип модуля"
            name="module_type"
            options={MODULE_TYPES}
            trailingIcon={chevronIcon}
            value={value.module_type ?? ''}
            onChange={(event) =>
              update(
                'module_type',
                event.target.value === ''
                  ? undefined
                  : (event.target.value as DesignPassport['module_type']),
              )
            }
          />
          <DesignSelectField
            label="Формат"
            name="delivery_format"
            options={CREATE_DELIVERY_FORMATS}
            trailingIcon={chevronIcon}
            value={value.delivery_format ?? ''}
            onChange={(event) =>
              update(
                'delivery_format',
                event.target.value === ''
                  ? undefined
                  : (event.target.value as DesignPassport['delivery_format']),
              )
            }
          />
        </div>

        <div className={styles.threeColRow}>
          <DesignTextField
            label="Недель"
            name="duration_weeks"
            type="number"
            min={1}
            step={1}
            value={value.duration_weeks ?? ''}
            onChange={(event) => handleNumber('duration_weeks', event.target.value)}
            error={errors?.duration_weeks}
          />
          <DesignTextField
            label="Ак. часов"
            name="duration_academic_hours"
            type="number"
            min={1}
            step={1}
            value={value.duration_academic_hours ?? ''}
            onChange={(event) => handleNumber('duration_academic_hours', event.target.value)}
            error={errors?.duration_academic_hours}
          />
          <DesignTextField
            label="Вместимость"
            name="planned_capacity"
            type="number"
            min={0}
            step={1}
            value={value.planned_capacity ?? ''}
            onChange={(event) => handleNumber('planned_capacity', event.target.value)}
            error={errors?.planned_capacity}
          />
        </div>

        <DesignTextField
          label="Целевая аудитория"
          name="target_audience"
          value={value.target_audience ?? ''}
          onChange={(event) => update('target_audience', textChange(event.target.value))}
        />

        <DesignTextAreaField
          label="Аннотация"
          name="annotation"
          rows={3}
          value={value.annotation ?? ''}
          onChange={(event) => update('annotation', textChange(event.target.value))}
        />
      </div>
    );
  }

  return (
    <div className={styles.passportGrid}>
      <DesignTextField
        label="Категория"
        name="category"
        value={value.category ?? ''}
        onChange={(event) => update('category', textChange(event.target.value))}
      />
      <DesignSelectField
        label="Тип модуля"
        name="module_type"
        options={MODULE_TYPES}
        trailingIcon={chevronIcon}
        value={value.module_type ?? ''}
        onChange={(event) =>
          update(
            'module_type',
            event.target.value === ''
              ? undefined
              : (event.target.value as DesignPassport['module_type']),
          )
        }
      />
      <DesignSelectField
        label="Формат проведения"
        name="delivery_format"
        options={FORM_DELIVERY_FORMATS}
        trailingIcon={chevronIcon}
        value={value.delivery_format ?? ''}
        onChange={(event) =>
          update(
            'delivery_format',
            event.target.value === ''
              ? undefined
              : (event.target.value as DesignPassport['delivery_format']),
          )
        }
      />
      <DesignTextField
        label="Продолжительность, недели"
        name="duration_weeks"
        type="number"
        min={1}
        step={1}
        value={value.duration_weeks ?? ''}
        onChange={(event) => handleNumber('duration_weeks', event.target.value)}
        error={errors?.duration_weeks}
      />
      <DesignTextField
        label="Объём, ак. часов"
        name="duration_academic_hours"
        type="number"
        min={1}
        step={1}
        value={value.duration_academic_hours ?? ''}
        onChange={(event) => handleNumber('duration_academic_hours', event.target.value)}
        error={errors?.duration_academic_hours}
      />
      <DesignTextField
        label="Плановая вместимость, студенты"
        name="planned_capacity"
        type="number"
        min={0}
        step={1}
        value={value.planned_capacity ?? ''}
        onChange={(event) => handleNumber('planned_capacity', event.target.value)}
        error={errors?.planned_capacity}
      />
      <DesignTextField
        label="Язык обучения"
        name="language"
        value={value.language ?? ''}
        onChange={(event) => update('language', textChange(event.target.value))}
      />
      <DesignTextField
        label="Целевая аудитория"
        name="target_audience"
        className={styles.passportSpan2}
        value={value.target_audience ?? ''}
        onChange={(event) => update('target_audience', textChange(event.target.value))}
      />
    </div>
  );
}
