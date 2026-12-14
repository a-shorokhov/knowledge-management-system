import type { NormalizedApiError } from '../../utils/errors';

export type AuthField = 'username' | 'email' | 'password';

export interface AuthErrorMapping {
  fieldErrors: Partial<Record<AuthField, string>>;
  formError: string | null;
}

/**
 * Routes an API failure to the field controls by reported `ErrorField` or the last
 * `loc` segment. A failure no control can own stays a form-level message so the
 * user still sees it once.
 */
export function mapAuthError(
  error: NormalizedApiError,
  fields: readonly AuthField[],
): AuthErrorMapping {
  const issues =
    error.issues.length > 0
      ? error.issues
      : error.field
        ? [{ field: error.field, message: error.message }]
        : [];
  const fieldErrors: Partial<Record<AuthField, string>> = {};

  for (const issue of issues) {
    const field = fields.find((candidate) => candidate === issue.field);

    if (field && !fieldErrors[field]) {
      fieldErrors[field] = issue.message;
    }
  }

  return {
    fieldErrors,
    formError: Object.keys(fieldErrors).length > 0 ? null : error.message,
  };
}
