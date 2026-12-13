import { LaunchForm, type LaunchFormErrors, type LaunchFormValues } from '../LaunchForm';
import type { SelectOption } from '../ui';

interface CopyFieldsProps {
  values: LaunchFormValues;
  onChange: (patch: Partial<LaunchFormValues>) => void;
  semesterOptions: SelectOption[];
  errors?: LaunchFormErrors;
  sourceTitle: string;
}

/** Screen 07 body: the shared launch form with a read-only copy source. */
export function CopyFields({ values, onChange, semesterOptions, errors, sourceTitle }: CopyFieldsProps) {
  return (
    <LaunchForm
      values={values}
      onChange={onChange}
      semesterOptions={semesterOptions}
      errors={errors}
      sourceTitle={sourceTitle}
      showYear
    />
  );
}
