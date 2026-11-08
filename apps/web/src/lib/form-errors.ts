import type { FieldValues, Path, UseFormReturn } from 'react-hook-form';
import { toast } from 'sonner';
import { isApiError } from '@dms/api-client';
import { translateError } from '@dms/i18n';
import { i18n } from './i18n';

/**
 * Shows an API failure on a form: field errors go next to their fields (when
 * the form has that field), everything else becomes a translated toast.
 */
export function handleFormError<T extends FieldValues>(
  form: UseFormReturn<T, unknown, unknown> | UseFormReturn<T>,
  error: unknown,
  knownFields: readonly string[],
): void {
  if (isApiError(error)) {
    const fields = error.fieldErrors.filter((f) => knownFields.includes(f.path));
    if (fields.length > 0) {
      for (const [i, f] of fields.entries()) {
        form.setError(
          f.path as Path<T>,
          { type: 'server', message: f.code },
          { shouldFocus: i === 0 },
        );
      }
      return;
    }
  }
  showApiError(error);
}

export function showApiError(error: unknown): void {
  if (isApiError(error)) {
    const field = error.fieldErrors[0];
    if (error.code === 'VALIDATION_FAILED' && field) {
      toast.error(
        i18n.t(field.code.replace(/^validation\./, ''), { ns: 'validation', ...field.params }),
      );
      return;
    }
    toast.error(translateError(i18n, error.code));
    return;
  }
  toast.error(translateError(i18n, undefined));
}
