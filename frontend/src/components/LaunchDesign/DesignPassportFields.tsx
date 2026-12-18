import type { DesignPassport } from '../../redux/api/kmsApi.generated';
import { SelectField, TextAreaField, TextField, type SelectOption } from '../ui';
import type { DesignFieldErrors } from './designData';

const MODULE_TYPES: SelectOption[] = [
  { value: 'project', label: 'Проектный' },
  { value: 'non_project', label: 'Непроектный' },
  { value: 'mixed', label: 'Смешанный' },
];

const DELIVERY_FORMATS: SelectOption[] = [
  { value: 'offline', label: 'Очно' },
  { value: 'online', label: 'Онлайн' },
  { value: 'mixed', label: 'Смешанный' },
];

interface DesignPassportFieldsProps {
  value: DesignPassport;
  onChange: (next: DesignPassport) => void;
  errors?: DesignFieldErrors;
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

function applyPatch(
  value: DesignPassport,
  patch: Partial<DesignPassport>,
): DesignPassport {
  const next: DesignPassport = { ...value, ...patch };

  for (const key of Object.keys(patch) as (keyof DesignPassport)[]) {
    if (patch[key] === undefined) {
      delete next[key];
    }
  }

  return next;
}

export function DesignPassportFields({ value, onChange, errors }: DesignPassportFieldsProps) {
  function update<K extends keyof DesignPassport>(key: K, nextValue: DesignPassport[K] | undefined) {
    onChange(applyPatch(value, { [key]: nextValue } as Pick<DesignPassport, K>));
  }

  function handleNumber(key: 'duration_weeks' | 'duration_academic_hours' | 'planned_capacity', raw: string) {
    const parsed = numberChange(raw);

    if (parsed === null) {
      return;
    }

    update(key, parsed);
  }

  return (
    <div>
      <TextField
        label="Категория"
        name="category"
        value={value.category ?? ''}
        onChange={(event) => update('category', textChange(event.target.value))}
      />
      <SelectField
        label="Тип модуля"
        name="module_type"
        options={MODULE_TYPES}
        placeholder="Выберите тип"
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
      <TextAreaField
        label="Аннотация"
        name="annotation"
        value={value.annotation ?? ''}
        onChange={(event) => update('annotation', textChange(event.target.value))}
      />
      <TextField
        label="Целевая аудитория"
        name="target_audience"
        value={value.target_audience ?? ''}
        onChange={(event) => update('target_audience', textChange(event.target.value))}
      />
      <TextField
        label="Недель"
        name="duration_weeks"
        type="number"
        min={1}
        step={1}
        value={value.duration_weeks ?? ''}
        onChange={(event) => handleNumber('duration_weeks', event.target.value)}
        error={errors?.duration_weeks}
      />
      <TextField
        label="Академических часов"
        name="duration_academic_hours"
        type="number"
        min={1}
        step={1}
        value={value.duration_academic_hours ?? ''}
        onChange={(event) => handleNumber('duration_academic_hours', event.target.value)}
        error={errors?.duration_academic_hours}
      />
      <SelectField
        label="Формат проведения"
        name="delivery_format"
        options={DELIVERY_FORMATS}
        placeholder="Выберите формат"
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
      <TextField
        label="Язык обучения"
        name="language"
        value={value.language ?? ''}
        onChange={(event) => update('language', textChange(event.target.value))}
      />
      <TextField
        label="Планируемая вместимость"
        name="planned_capacity"
        type="number"
        min={0}
        step={1}
        value={value.planned_capacity ?? ''}
        onChange={(event) => handleNumber('planned_capacity', event.target.value)}
        error={errors?.planned_capacity}
      />
    </div>
  );
}
