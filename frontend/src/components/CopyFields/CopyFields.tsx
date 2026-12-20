import { LaunchForm, type LaunchFormErrors, type LaunchFormValues } from '../LaunchForm';

interface CopyFieldsProps {
  values: LaunchFormValues;
  onChange: (patch: Partial<LaunchFormValues>) => void;
  errors?: LaunchFormErrors;
  sourceTitle: string;
}

/** Screen 07 body: the shared launch form with a read-only copy source. */
export function CopyFields({ values, onChange, errors, sourceTitle }: CopyFieldsProps) {
  return (
    <LaunchForm
      values={values}
      onChange={onChange}
      errors={errors}
      sourceTitle={sourceTitle}
    />
  );
}
