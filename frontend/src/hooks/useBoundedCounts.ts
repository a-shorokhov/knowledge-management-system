import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * One secondary count read, keyed by operation and ID, e.g. `launches:3` or
 * `materials:12`. Keys are the deduplication unit of the shared count queue.
 */
export type CountKey = string;

/** `undefined` = pending, `null` = failed; a failed count is never reported as 0. */
export type CountState = number | null | undefined;

/** Resolves one key to its item count, or `null` when the read failed. */
export type CountLoader = (key: CountKey) => Promise<CountState>;

/** Maximum concurrent secondary count reads (SPEC: count fan-out). */
export const COUNT_READ_CONCURRENCY = 4;

/**
 * Runs secondary count reads through one bounded queue: at most `limit` keys are
 * in flight, each key is read once, and keys that leave the requested set are not
 * started. Results stay available per key, so filtering a collection locally does
 * not repeat a read.
 */
export function useBoundedCounts(
  keys: readonly CountKey[],
  load: CountLoader,
  limit = COUNT_READ_CONCURRENCY,
): ReadonlyMap<CountKey, CountState> {
  const [counts, setCounts] = useState<ReadonlyMap<CountKey, CountState>>(() => new Map());
  const pendingRef = useRef<Map<CountKey, Promise<void>>>(new Map());
  const startedRef = useRef<Set<CountKey>>(new Set());
  // Replaced by every effect run, so a settling read always drains the latest queue.
  const pumpRef = useRef<() => void>(() => {});

  const record = useCallback((key: CountKey, value: CountState) => {
    setCounts((previous) => {
      if (previous.get(key) === value) {
        return previous;
      }

      const next = new Map(previous);
      next.set(key, value);

      return next;
    });
  }, []);

  useEffect(() => {
    pumpRef.current = () => {
      for (const key of keys) {
        if (pendingRef.current.size >= limit) {
          return;
        }

        if (startedRef.current.has(key)) {
          continue;
        }

        startedRef.current.add(key);

        const task = Promise.resolve()
          .then(() => load(key))
          .then((value) => {
            record(key, value);
          })
          .catch(() => {
            record(key, null);
          })
          .finally(() => {
            pendingRef.current.delete(key);
            pumpRef.current();
          });

        pendingRef.current.set(key, task);
      }
    };

    pumpRef.current();

    return () => {
      // A settling read must not start new work for an unmounted collection.
      pumpRef.current = () => {};
    };
  }, [keys, limit, load, record]);

  return counts;
}
