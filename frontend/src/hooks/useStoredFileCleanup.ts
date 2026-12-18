import { useCallback, useRef, useState } from 'react';

import { useDeleteStoredFileMutation } from '../redux/api';
import { normalizeApiError, type ErrorContextValue, type NormalizedApiError } from '../utils/errors';

/**
 * One post-commit file cleanup. `fileIds` stays as the retryable remainder;
 * ids the API reports as `FILE_IN_USE` move to `protectedFileIds` and are never
 * retried. A `409 FILE_DELETION_CONFLICT` is not that claim: it only means the
 * two-phase delete collided, so the same file stays in the retryable remainder.
 */
export interface StoredFileCleanupWarning {
  message: string;
  fileIds: readonly number[];
  protectedFileIds: readonly number[];
}

export interface StoredFileCleanup {
  warning: StoredFileCleanupWarning | null;
  running: boolean;
  /** Registers the validated `ErrorContext.file_ids` of a committed parent delete. */
  report: (error: NormalizedApiError) => void;
  retry: () => void;
}

/** Parent delete responses where only the physical file cleanup is outstanding. */
export function isCommittedParentCleanupFailure(error: NormalizedApiError): boolean {
  return error.code === 'FILE_CLEANUP_FAILED';
}

/** Keeps only positive safe integers from the typed cleanup context, deduplicated. */
function validatedFileIds(context: Record<string, ErrorContextValue> | null): number[] {
  const value = context?.file_ids;

  if (!Array.isArray(value)) {
    return [];
  }

  const ids: number[] = [];

  for (const entry of value) {
    if (typeof entry === 'number' && Number.isSafeInteger(entry) && entry > 0 && !ids.includes(entry)) {
      ids.push(entry);
    }
  }

  return ids;
}

/**
 * Recovery for `FILE_CLEANUP_FAILED` after a parent delete: the parent is already
 * gone, so this only ever retries the validated stored-file IDs, one at a time,
 * and never the parent itself.
 */
export function useStoredFileCleanup(): StoredFileCleanup {
  const [deleteStoredFile] = useDeleteStoredFileMutation();
  const [warning, setWarning] = useState<StoredFileCleanupWarning | null>(null);
  const [running, setRunning] = useState(false);
  const runningRef = useRef(false);

  const report = useCallback((error: NormalizedApiError) => {
    if (!isCommittedParentCleanupFailure(error)) {
      return;
    }

    setWarning({ message: error.message, fileIds: validatedFileIds(error.context), protectedFileIds: [] });
  }, []);

  const retry = useCallback(() => {
    if (runningRef.current || !warning || warning.fileIds.length === 0) {
      return;
    }

    runningRef.current = true;
    setRunning(true);

    const { message } = warning;
    const ids = [...warning.fileIds];
    const protectedIds = [...warning.protectedFileIds];

    void (async () => {
      const remaining: number[] = [];
      let stop = false;

      for (const fileId of ids) {
        if (stop) {
          remaining.push(fileId);
          continue;
        }

        try {
          await deleteStoredFile({ fileId }).unwrap();
        } catch (raw) {
          const error = normalizeApiError(raw);

          // The file row is already gone: this cleanup item is finished.
          if (error.code === 'FILE_NOT_FOUND') {
            continue;
          }

          // Only the authoritative in-use response protects a shared file; stop
          // retrying that ID alone. Any other outcome, including
          // `409 FILE_DELETION_CONFLICT`, leaves this exact file retryable.
          if (error.code === 'FILE_IN_USE') {
            protectedIds.push(fileId);
            continue;
          }

          remaining.push(fileId);
          stop = true;
        }
      }

      runningRef.current = false;
      setRunning(false);
      setWarning(
        remaining.length === 0 && protectedIds.length === 0
          ? null
          : { message, fileIds: remaining, protectedFileIds: protectedIds },
      );
    })();
  }, [deleteStoredFile, warning]);

  return { warning, running, report, retry };
}
