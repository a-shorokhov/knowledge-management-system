import { useCallback, useEffect, useRef, useState } from 'react';

import { launchCreateRequest, validateLaunchForm } from '../components/LaunchForm';
import { useAppDispatch, useAppSelector } from './reduxHooks';
import { selectCurrentUser, selectSessionToken } from '../redux/selectors';
import {
  kmsApi,
  launchTags,
  materialTags,
  useCopyLaunchMutation,
  useDeleteMaterialMutation,
  useDeleteStoredFileMutation,
  type LaunchMap,
  type LaunchResponse,
  type MaterialMap,
  type MaterialResponse,
} from '../redux/api';
import type { CopyWizardDraft } from '../redux/slices/copyWizardSlice';
import {
  clearCopyAttempt,
  readCopyAttempt,
  writeCopyAttempt,
  type CopyAttemptRecord,
  type CopyCleanupCheckpoint,
} from '../utils/copyJournal';
import { normalizeApiError, type NormalizedApiError } from '../utils/errors';

/** A launch that appeared after the dispatched copy POST and may be its result. */
export interface CopyRecoveryCandidate {
  id: number;
  title: string;
  year: number;
  createdAt: string;
}

/** Everything the recovery region renders; no attempt without a journal entry. */
export interface CopyRecoveryView {
  message: string;
  detail: string | null;
  candidates: CopyRecoveryCandidate[];
  /** Exactly one post-dispatch candidate may be adopted, and only by explicit click. */
  confirmCandidateId: number | null;
  canCheckAgain: boolean;
  /** Documented single-file cleanup of the deleted material, still retryable. */
  pendingFileId: number | null;
  protectedFile: boolean;
  /** A brand-new attempt may be started, but the duplicate warning is explicit. */
  canRetryCreation: boolean;
}

export interface CopyAttemptController {
  pending: boolean;
  recovery: CopyRecoveryView | null;
  /** A definite server rejection of a copy that was never created. */
  submitError: string | null;
  /** A journaled attempt of this scope exists, so leaving must not discard it. */
  hasAttempt: boolean;
  submit: () => void;
  checkAgain: () => void;
  confirmCandidate: (launchId: number) => void;
  retryFileCleanup: () => void;
  retryCreation: () => void;
}

/** The source-material state the reviewer actually saw on step 08. */
export interface CopySourceReadiness {
  /** A successful read of the current source; a failed read is not an empty list. */
  read: boolean;
  /** Selectable row ids of that read, in read order. */
  materialIds: readonly number[];
  /** The saved selection was reconciled with those rows. */
  selectionInitialized: boolean;
}

interface UseCopyAttemptOptions {
  moduleId: number;
  sourceLaunchId: number;
  /** Null until the account-scoped draft is restored; its selection is the snapshot. */
  draft: CopyWizardDraft | null;
  /** Current source read and reviewed selection; a copy never commits without both. */
  sourceReadiness: CopySourceReadiness;
  /** Applies the attempt's own selection when the restored draft has none of its own. */
  onResumeSelection: (selectedMaterialIds: readonly number[]) => void;
  /** Called once after the destination and its materials are verified. */
  onSucceeded: (title: string) => void;
}

interface SessionSnapshot {
  userId: number | null;
  token: string | null;
}

interface DestinationEvaluation {
  problem: string | null;
  outstanding: MaterialResponse[];
}

type DeleteOutcome =
  | { kind: 'deleted' }
  | { kind: 'retry-file'; fileId: number; code: string | null; message: string }
  | { kind: 'unresolved'; code: string | null; message: string };

function isPositiveId(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function sameIdSet(left: readonly number[], right: readonly number[]): boolean {
  if (left.length !== right.length) {
    return false;
  }

  const expected = new Set(right);

  return left.every((id) => expected.has(id));
}

function launchRows(map: LaunchMap): LaunchResponse[] {
  return Object.values(map);
}

function materialRows(map: MaterialMap): MaterialResponse[] {
  return Object.values(map);
}

/** Only a definite 4xx rejection proves that no copy was created. */
function isDefiniteRejection(error: NormalizedApiError): boolean {
  return error.httpStatus !== null && error.httpStatus >= 400 && error.httpStatus < 500;
}

/** The deleted material's own file, from the documented single-file context only. */
function singleContextFileId(context: Record<string, unknown> | null): number | null {
  const value = context?.file_id;

  return isPositiveId(value) ? value : null;
}

/**
 * A copy commits only a source the wizard actually read and a selection the
 * reviewer initialized against that read. A pending or failed read leaves no
 * usable selection, so neither the click nor the key press may reach the POST.
 */
function reviewedSourceSelection(
  draft: CopyWizardDraft,
  readiness: CopySourceReadiness,
): boolean {
  if (!readiness.read || !readiness.selectionInitialized) {
    return false;
  }

  const rows = new Set(readiness.materialIds);

  return draft.selectedMaterialIds.every((id) => rows.has(id));
}

const JOURNAL_UNAVAILABLE =
  'Не удалось сохранить данные попытки в этой вкладке, поэтому копия не создана. ' +
  'Разрешите хранилище браузера или освободите место и повторите.';

/** Launch fields a candidate must repeat from the copy request this attempt sent. */
const SUBMITTED_LAUNCH_FIELDS = [
  'title',
  'description',
  'year',
  'semester',
  'status',
  'starts_on',
  'ends_on',
  'participant_count',
  'changes_summary',
  'changes_reason',
] as const;

/**
 * One comparable form of a launch field: an omitted optional key and an explicit
 * `null` are the same empty value, and surrounding space is not a difference.
 */
function normalizedLaunchField(value: unknown): string {
  if (value === null || value === undefined) {
    return '';
  }

  return typeof value === 'string' ? value.trim() : String(value);
}

/**
 * A launch that appears after the dispatch is only this attempt's copy when it
 * repeats every submitted field. Sharing the module, the source and the title is
 * not enough: a look-alike of another semester or date range must never be
 * offered as the created copy.
 */
function matchesSubmittedCopy(launch: LaunchResponse, body: CopyAttemptRecord['body']): boolean {
  return SUBMITTED_LAUNCH_FIELDS.every(
    (field) => normalizedLaunchField(launch[field]) === normalizedLaunchField(body[field]),
  );
}

function candidateOf(launch: LaunchResponse, record: CopyAttemptRecord): CopyRecoveryCandidate | null {
  if (!isPositiveId(launch.id) || launch.id === record.sourceLaunchId) {
    return null;
  }

  if (record.knownLaunchIds.includes(launch.id)) {
    return null;
  }

  if (launch.module_id !== record.moduleId || launch.copied_from_launch_id !== record.sourceLaunchId) {
    return null;
  }

  if (!matchesSubmittedCopy(launch, record.body)) {
    return null;
  }

  const createdAt = Date.parse(launch.created_at);
  const attemptedAt = Date.parse(record.attemptedAt);

  if (!Number.isFinite(createdAt) || !Number.isFinite(attemptedAt) || createdAt < attemptedAt) {
    return null;
  }

  return { id: launch.id, title: launch.title, year: launch.year, createdAt: launch.created_at };
}

/**
 * A 201 is only a destination when it is a new launch of this module, copied
 * from this source, in the same verified session, and absent from the preflight.
 */
function acceptedDestination(
  result: unknown,
  record: CopyAttemptRecord,
  token: string | null,
  current: SessionSnapshot,
): LaunchResponse | null {
  if (!isRecord(result) || !isPositiveId(result.id)) {
    return null;
  }

  if (result.id === record.sourceLaunchId || record.knownLaunchIds.includes(result.id)) {
    return null;
  }

  if (result.module_id !== record.moduleId || result.copied_from_launch_id !== record.sourceLaunchId) {
    return null;
  }

  if (current.userId === null || current.userId !== record.userId) {
    return null;
  }

  if (token !== null && current.token !== token) {
    return null;
  }

  return result as unknown as LaunchResponse;
}

/**
 * Fresh destination rows must all belong to the confirmed destination and are then
 * matched to source rows by `copied_from_material_id`. A row of another launch,
 * unknown or duplicated provenance, or a missing selected row stops every delete.
 */
function evaluateDestination(
  materials: readonly MaterialResponse[],
  record: CopyAttemptRecord,
  destinationId: number,
): DestinationEvaluation {
  const eligible = new Set(record.eligibleMaterialIds);
  const selected = new Set(record.selectedMaterialIds);
  const byProvenance = new Map<number, MaterialResponse[]>();

  for (const material of materials) {
    // A foreign row is never pruned, whatever its kind says about it.
    if (material.launch_id !== destinationId) {
      return {
        problem:
          'В материалах копии найден материал другого запуска. Данные несогласованы, удаление остановлено.',
        outstanding: [],
      };
    }

    // `feedback` is never copied, so a feedback row is outside this comparison.
    if (material.kind === 'feedback') {
      continue;
    }

    const provenance = material.copied_from_material_id;

    if (!isPositiveId(provenance) || !eligible.has(provenance)) {
      return {
        problem:
          'В новой копии найден материал с неизвестным происхождением. Удаление остановлено.',
        outstanding: [],
      };
    }

    const rows = byProvenance.get(provenance);

    if (rows) {
      rows.push(material);
    } else {
      byProvenance.set(provenance, [material]);
    }
  }

  for (const rows of byProvenance.values()) {
    if (rows.length > 1) {
      return {
        problem:
          'В новой копии несколько материалов ссылаются на один исходный. Удаление остановлено.',
        outstanding: [],
      };
    }
  }

  for (const sourceId of selected) {
    if (!byProvenance.has(sourceId)) {
      return {
        problem:
          'В новой копии не найден выбранный материал. Проверка не завершена, удаление не выполнялось.',
        outstanding: [],
      };
    }
  }

  const outstanding = [...byProvenance.entries()]
    .filter(([sourceId]) => !selected.has(sourceId))
    .map(([, rows]) => rows[0] as MaterialResponse)
    .sort((left, right) => left.id - right.id);

  return { problem: null, outstanding };
}

function verificationBlocked(
  record: CopyAttemptRecord,
  message: string,
  detail: string | null,
  canResume: boolean,
): CopyRecoveryView {
  return {
    message,
    detail,
    candidates: [],
    confirmCandidateId: null,
    canCheckAgain: record.newId === null ? false : canResume,
    pendingFileId: null,
    protectedFile: false,
    canRetryCreation: false,
  };
}

function cleanupView(record: CopyAttemptRecord): CopyRecoveryView {
  const checkpoint = record.unresolvedCleanup[0] as CopyCleanupCheckpoint;

  return {
    message: 'Копия создана, но удаление лишних материалов не завершено.',
    detail: checkpoint.message,
    candidates: [],
    confirmCandidateId: null,
    canCheckAgain: false,
    pendingFileId: checkpoint.retryable ? checkpoint.fileId : null,
    protectedFile: checkpoint.protectedFile,
    canRetryCreation: false,
  };
}

/**
 * A checkpoint without a documented file retry and without a protected file: the
 * material DELETE itself was never confirmed, so only a fresh destination read can
 * say whether that row is still there and may be deleted again.
 */
function hasUnconfirmedCleanup(record: CopyAttemptRecord): boolean {
  return record.unresolvedCleanup.some(
    (checkpoint) => !checkpoint.retryable && checkpoint.fileId === null,
  );
}

function candidateView(
  record: CopyAttemptRecord,
  candidates: readonly CopyRecoveryCandidate[],
  detail: string | null,
): CopyRecoveryView {
  return {
    message:
      candidates.length > 0
        ? 'Копия могла быть создана. Подтвердите подходящий запуск вручную.'
        : 'Не удалось подтвердить создание копии.',
    detail,
    candidates: [...candidates],
    confirmCandidateId: candidates.length === 1 ? (candidates[0] as CopyRecoveryCandidate).id : null,
    canCheckAgain: record.newId === null,
    pendingFileId: null,
    protectedFile: false,
    canRetryCreation: true,
  };
}

/**
 * Journaled `copy_launch` attempt.
 *
 * The guard is synchronous, the preflight launch list is forced fresh, and the
 * intent is persisted before the single POST; if that intent cannot be persisted
 * the submission fails closed with an inline error. A verified 201 persists
 * `new_id` before any destination read; an ambiguous outcome stays
 * `create_uncertain` with no automatic retry. Cleanup only runs after a fresh
 * destination read matches the attempt's snapshot, and every destructive
 * follow-up re-checks the session and the current selection. An interrupted
 * material DELETE resumes from a fresh destination read: that row is deleted again
 * only while it is still listed, and a row that is already gone never turns an
 * unknown physical cleanup into success.
 */
export function useCopyAttempt({
  moduleId,
  sourceLaunchId,
  draft,
  sourceReadiness,
  onResumeSelection,
  onSucceeded,
}: UseCopyAttemptOptions): CopyAttemptController {
  const dispatch = useAppDispatch();
  const userId = useAppSelector(selectCurrentUser)?.id ?? null;
  const token = useAppSelector(selectSessionToken);
  const [copyLaunch] = useCopyLaunchMutation();
  const [deleteMaterial] = useDeleteMaterialMutation();
  const [deleteStoredFile] = useDeleteStoredFileMutation();
  const [pending, setPending] = useState(false);
  const [recovery, setRecovery] = useState<CopyRecoveryView | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [hasAttempt, setHasAttempt] = useState(false);

  const busyRef = useRef(false);
  const activeRef = useRef(true);
  const attemptRef = useRef<CopyAttemptRecord | null>(null);
  const tokenRef = useRef<string | null>(null);
  const resumedRef = useRef(false);
  const completedRef = useRef(false);
  const draftRef = useRef<CopyWizardDraft | null>(draft);
  const sessionRef = useRef<SessionSnapshot>({ userId, token });
  const candidatesRef = useRef<CopyRecoveryCandidate[]>([]);
  const onSucceededRef = useRef(onSucceeded);
  const onResumeSelectionRef = useRef(onResumeSelection);

  useEffect(() => {
    activeRef.current = true;

    return () => {
      // Unmounting stops further reads and destructive follow-ups: the journal
      // stays for the same scope to resume, but nothing runs against a dead page.
      activeRef.current = false;
    };
  }, []);

  useEffect(() => {
    draftRef.current = draft;
  }, [draft]);

  useEffect(() => {
    sessionRef.current = { userId, token };
  }, [userId, token]);

  useEffect(() => {
    onSucceededRef.current = onSucceeded;
  }, [onSucceeded]);

  useEffect(() => {
    onResumeSelectionRef.current = onResumeSelection;
  }, [onResumeSelection]);

  const scopeOf = useCallback(
    (record: { userId: number }) => ({
      userId: record.userId,
      moduleId,
      sourceLaunchId,
    }),
    [moduleId, sourceLaunchId],
  );

  const sameSession = useCallback((record: CopyAttemptRecord): boolean => {
    const current = sessionRef.current;

    if (current.userId === null || current.userId !== record.userId) {
      return false;
    }

    return tokenRef.current === null || current.token === tokenRef.current;
  }, []);

  const save = useCallback((record: CopyAttemptRecord): CopyAttemptRecord => {
    attemptRef.current = record;
    writeCopyAttempt(record);

    return record;
  }, []);

  const readLaunches = useCallback(
    async (targetModuleId: number): Promise<LaunchResponse[]> => {
      const launches = await dispatch(
        kmsApi.endpoints.listLaunches.initiate(
          { moduleId: targetModuleId },
          { forceRefetch: true, subscribe: false },
        ),
      ).unwrap();

      return launchRows(launches);
    },
    [dispatch],
  );

  const readDestination = useCallback(
    async (launchId: number): Promise<MaterialResponse[]> => {
      const materials = await dispatch(
        kmsApi.endpoints.listMaterials.initiate(
          { launchId },
          { forceRefetch: true, subscribe: false },
        ),
      ).unwrap();

      return materialRows(materials);
    },
    [dispatch],
  );

  const finish = useCallback(
    async (record: CopyAttemptRecord): Promise<void> => {
      if (completedRef.current || record.newId === null || !activeRef.current) {
        return;
      }

      completedRef.current = true;
      attemptRef.current = null;
      setHasAttempt(false);

      dispatch(
        kmsApi.util.invalidateTags([
          launchTags.list(record.moduleId),
          launchTags.detail(record.newId),
          materialTags.list(record.newId),
        ]),
      );

      // Await the refresh so the table opens on the created copy; a failed read is
      // a read-only recovery on the table, never another copy attempt.
      try {
        await readLaunches(record.moduleId);
      } catch {
        // The launch list keeps its last confirmed data and offers its own retry.
      }

      clearCopyAttempt(scopeOf(record));
      setRecovery(null);
      onSucceededRef.current(record.title);
    },
    [dispatch, readLaunches, scopeOf],
  );

  const deleteCopyRow = useCallback(
    async (row: MaterialResponse): Promise<DeleteOutcome> => {
      try {
        await deleteMaterial({ materialId: row.id }).unwrap();

        return { kind: 'deleted' };
      } catch (raw) {
        const error = normalizeApiError(raw);

        // The row is gone; the following fresh read confirms it before success.
        if (error.httpStatus === 404 || error.code === 'MATERIAL_NOT_FOUND') {
          return { kind: 'deleted' };
        }

        if (error.code === 'DELETED_MATERIAL_CLEANUP_FAILED') {
          const fileId = singleContextFileId(error.context);

          if (fileId !== null && fileId === row.stored_file_id) {
            return { kind: 'retry-file', fileId, code: error.code, message: error.message };
          }
        }

        return { kind: 'unresolved', code: error.code, message: error.message };
      }
    },
    [deleteMaterial],
  );

  const rememberCleaned = useCallback(
    (record: CopyAttemptRecord, materialId: number): CopyAttemptRecord =>
      save({
        ...record,
        cleanedMaterialIds: record.cleanedMaterialIds.includes(materialId)
          ? record.cleanedMaterialIds
          : [...record.cleanedMaterialIds, materialId],
        unresolvedCleanup: record.unresolvedCleanup.filter(
          (checkpoint) => checkpoint.materialId !== materialId,
        ),
      }),
    [save],
  );

  const rememberCleanup = useCallback(
    (record: CopyAttemptRecord, checkpoint: CopyCleanupCheckpoint): CopyAttemptRecord =>
      save({
        ...record,
        unresolvedCleanup: [
          ...record.unresolvedCleanup.filter((entry) => entry.materialId !== checkpoint.materialId),
          checkpoint,
        ],
      }),
    [save],
  );

  /** Verifies a known destination and sequentially prunes only unselected copies. */
  const reconcileRef = useRef<(record: CopyAttemptRecord) => Promise<void>>(async () => {});

  const reconcile = useCallback(
    async (initial: CopyAttemptRecord): Promise<void> => {
      let record = initial;
      const notFoundRows = new Set<number>();

      for (;;) {
        if (!activeRef.current) {
          return;
        }

        if (!sameSession(record)) {
          setRecovery(
            verificationBlocked(
              record,
              'Сессия или аккаунт изменились. Копирование остановлено.',
              null,
              false,
            ),
          );

          return;
        }

        const destinationId = record.newId;

        if (destinationId === null) {
          setRecovery(candidateView(record, candidatesRef.current, null));

          return;
        }

        let materials: MaterialResponse[];

        try {
          materials = await readDestination(destinationId);
        } catch (raw) {
          const error = normalizeApiError(raw);

          setRecovery(
            verificationBlocked(
              record,
              'Не удалось проверить материалы новой копии.',
              `${error.message} Копия уже создана: повторное создание не выполняется.`,
              true,
            ),
          );

          return;
        }

        if (!activeRef.current) {
          return;
        }

        if (!sameSession(record)) {
          setRecovery(
            verificationBlocked(
              record,
              'Сессия или аккаунт изменились. Копирование остановлено.',
              null,
              false,
            ),
          );

          return;
        }

        if (!sameIdSet(draftRef.current?.selectedMaterialIds ?? [], record.selectedMaterialIds)) {
          setRecovery(
            verificationBlocked(
              record,
              'Выбор материалов изменился во время копирования.',
              'Удаление остановлено; проверьте выбор и повторите проверку.',
              true,
            ),
          );

          return;
        }

        const evaluation = evaluateDestination(materials, record, destinationId);

        if (evaluation.problem !== null) {
          setRecovery(verificationBlocked(record, evaluation.problem, null, false));

          return;
        }

        if (evaluation.outstanding.some((row) => notFoundRows.has(row.id))) {
          setRecovery(
            verificationBlocked(
              record,
              'Материал не найден на сервере, но всё ещё виден в копии.',
              'Повторное удаление не выполняется.',
              false,
            ),
          );

          return;
        }

        const row = evaluation.outstanding[0];

        if (!row) {
          if (record.unresolvedCleanup.length > 0) {
            setRecovery(cleanupView(record));

            return;
          }

          await finish(record);

          return;
        }

        if (!activeRef.current) {
          return;
        }

        const outcome = await deleteCopyRow(row);

        if (outcome.kind === 'deleted') {
          notFoundRows.delete(row.id);
          record = rememberCleaned(record, row.id);

          continue;
        }

        if (outcome.kind === 'retry-file') {
          record = rememberCleanup(record, {
            materialId: row.id,
            fileId: outcome.fileId,
            code: outcome.code,
            message: outcome.message,
            retryable: true,
            protectedFile: false,
          });
          setRecovery(cleanupView(record));

          return;
        }

        // Unknown or mismatched cleanup outcome: confirm the row's state once more.
        let stillPresent: boolean | null = null;

        try {
          const after = await readDestination(destinationId);
          stillPresent = after.some((material) => material.id === row.id);
        } catch {
          stillPresent = null;
        }

        record = rememberCleanup(record, {
          materialId: row.id,
          fileId: null,
          code: outcome.code,
          message: outcome.message,
          retryable: false,
          protectedFile: false,
        });
        setRecovery(
          verificationBlocked(
            record,
            'Копия создана, но очистка не завершена.',
            `${outcome.message}${
              stillPresent === true ? ' Материал всё ещё на месте; удаление не подтверждено.' : ''
            }`,
            false,
          ),
        );

        return;
      }
    },
    [deleteCopyRow, finish, readDestination, rememberCleaned, rememberCleanup, sameSession],
  );

  useEffect(() => {
    reconcileRef.current = reconcile;
  }, [reconcile]);

  const verifyAndPrune = useCallback(
    async (record: CopyAttemptRecord): Promise<void> => {
      try {
        await reconcileRef.current(record);
      } finally {
        busyRef.current = false;
        setPending(false);
      }
    },
    [],
  );

  const enterUncertain = useCallback(
    async (record: CopyAttemptRecord, detail: string | null): Promise<void> => {
      if (!activeRef.current) {
        return;
      }

      // A forced list read is safe evidence gathering; the POST is never replayed.
      let candidates: CopyRecoveryCandidate[] = [];

      try {
        const launches = await readLaunches(moduleId);
        candidates = launches
          .map((launch) => candidateOf(launch, record))
          .filter((candidate): candidate is CopyRecoveryCandidate => candidate !== null);
      } catch {
        candidates = [];
      }

      if (!activeRef.current) {
        return;
      }

      candidatesRef.current = candidates;
      setRecovery(candidateView(record, candidates, detail));
    },
    [moduleId, readLaunches],
  );

  const runNewAttempt = useCallback(
    async (draftSnapshot: CopyWizardDraft, userIdSnapshot: number): Promise<void> => {
      busyRef.current = true;
      completedRef.current = false;
      setPending(true);
      setSubmitError(null);
      setRecovery(null);
      candidatesRef.current = [];
      tokenRef.current = sessionRef.current.token;

      const record: CopyAttemptRecord = {
        userId: userIdSnapshot,
        moduleId,
        sourceLaunchId,
        attemptedAt: new Date().toISOString(),
        title: draftSnapshot.fields.title,
        body: launchCreateRequest(draftSnapshot.fields),
        knownLaunchIds: [],
        eligibleMaterialIds: [...draftSnapshot.eligibleMaterialIds],
        selectedMaterialIds: [...draftSnapshot.selectedMaterialIds],
        phase: 'intent',
        newId: null,
        cleanedMaterialIds: [],
        unresolvedCleanup: [],
      };

      let launches: LaunchResponse[];

      try {
        launches = await readLaunches(moduleId);
      } catch (raw) {
        const error = normalizeApiError(raw);

        setSubmitError(
          `Не удалось безопасно проверить список запусков: ${error.message}`,
        );
        busyRef.current = false;
        setPending(false);

        return;
      }

      if (!activeRef.current) {
        busyRef.current = false;
        setPending(false);

        return;
      }

      record.knownLaunchIds = launches.map((launch) => launch.id).filter(isPositiveId);

      // Intent must be durable before the one POST: an unwritable journal cannot
      // recover the attempt, so nothing is sent and the draft stays intact.
      if (!writeCopyAttempt(record)) {
        busyRef.current = false;
        setPending(false);
        setSubmitError(JOURNAL_UNAVAILABLE);

        return;
      }

      attemptRef.current = record;
      setHasAttempt(true);

      if (!activeRef.current) {
        busyRef.current = false;
        setPending(false);

        return;
      }

      let result: LaunchResponse;

      try {
        result = await copyLaunch({
          launchId: sourceLaunchId,
          launchCreateRequest: record.body,
        }).unwrap();
      } catch (raw) {
        const error = normalizeApiError(raw);

        busyRef.current = false;
        setPending(false);

        if (isDefiniteRejection(error)) {
          // A rejected copy never existed, so this intent is settled without recovery.
          clearCopyAttempt(scopeOf(record));
          attemptRef.current = null;
          setHasAttempt(false);
          setSubmitError(error.message);

          return;
        }

        if (activeRef.current) {
          await enterUncertain(record, error.message);
        }

        return;
      }

      if (!activeRef.current) {
        busyRef.current = false;
        setPending(false);

        return;
      }

      const destination = acceptedDestination(
        result,
        record,
        tokenRef.current,
        sessionRef.current,
      );

      if (!destination) {
        busyRef.current = false;
        setPending(false);
        await enterUncertain(record, 'Сервер вернул неожиданный идентификатор копии.');

        return;
      }

      // The destination ID is persisted before it is used for any read or delete.
      const created = save({ ...record, phase: 'created', newId: destination.id });

      await verifyAndPrune(created);
    },
    [
      copyLaunch,
      enterUncertain,
      moduleId,
      readLaunches,
      save,
      scopeOf,
      sourceLaunchId,
      verifyAndPrune,
    ],
  );

  const submit = useCallback((): void => {
    if (busyRef.current || attemptRef.current !== null) {
      return;
    }

    const draftSnapshot = draftRef.current;
    const userIdSnapshot = sessionRef.current.userId;

    if (!draftSnapshot || userIdSnapshot === null) {
      return;
    }

    // Event-independent guard: a pending, failed or unreviewed source read never posts.
    if (!reviewedSourceSelection(draftSnapshot, sourceReadiness)) {
      return;
    }

    if (validateLaunchForm(draftSnapshot.fields) !== null) {
      return;
    }

    resumedRef.current = true;
    void runNewAttempt(draftSnapshot, userIdSnapshot);
  }, [runNewAttempt, sourceReadiness]);

  const checkAgain = useCallback((): void => {
    const record = attemptRef.current;

    if (!activeRef.current || busyRef.current || !record) {
      return;
    }

    // A known destination only re-reads it; an unknown outcome re-reads the list.
    if (record.newId !== null) {
      busyRef.current = true;
      setPending(true);
      void verifyAndPrune(record);

      return;
    }

    busyRef.current = true;
    setPending(true);

    void (async () => {
      try {
        const launches = await readLaunches(moduleId);
        const candidates = launches
          .map((launch) => candidateOf(launch, record))
          .filter((candidate): candidate is CopyRecoveryCandidate => candidate !== null);

        if (!activeRef.current) {
          return;
        }

        candidatesRef.current = candidates;
        setRecovery(candidateView(record, candidates, null));
      } catch (raw) {
        const error = normalizeApiError(raw);

        setRecovery(candidateView(record, candidatesRef.current, error.message));
      } finally {
        busyRef.current = false;
        setPending(false);
      }
    })();
  }, [moduleId, readLaunches, verifyAndPrune]);

  const confirmCandidate = useCallback(
    (launchId: number): void => {
      const record = attemptRef.current;

      if (busyRef.current || !record || record.newId !== null) {
        return;
      }

      if (!candidatesRef.current.some((candidate) => candidate.id === launchId)) {
        return;
      }

      const created = save({ ...record, phase: 'created', newId: launchId });

      busyRef.current = true;
      setPending(true);
      void verifyAndPrune(created);
    },
    [save, verifyAndPrune],
  );

  const retryCreation = useCallback((): void => {
    if (busyRef.current) {
      return;
    }

    // Only an unconfirmed creation may be retried; a known destination never is.
    if (attemptRef.current !== null && attemptRef.current.newId !== null) {
      return;
    }

    const draftSnapshot = draftRef.current;
    const userIdSnapshot = sessionRef.current.userId;

    if (!draftSnapshot || userIdSnapshot === null) {
      return;
    }

    if (!reviewedSourceSelection(draftSnapshot, sourceReadiness)) {
      return;
    }

    const previous = attemptRef.current;

    if (previous) {
      clearCopyAttempt(scopeOf(previous));
    }

    attemptRef.current = null;
    setHasAttempt(false);
    void runNewAttempt(draftSnapshot, userIdSnapshot);
  }, [runNewAttempt, scopeOf, sourceReadiness]);

  const retryFileCleanup = useCallback((): void => {
    const record = attemptRef.current;

    if (!activeRef.current || busyRef.current || !record) {
      return;
    }

    const checkpoint = record.unresolvedCleanup.find(
      (entry) => entry.retryable && entry.fileId !== null,
    );

    if (!checkpoint || checkpoint.fileId === null) {
      return;
    }

    if (!sameSession(record)) {
      setRecovery(
        verificationBlocked(
          record,
          'Сессия или аккаунт изменились. Очистка остановлена.',
          null,
          false,
        ),
      );

      return;
    }

    const fileId = checkpoint.fileId;

    busyRef.current = true;
    setPending(true);

    void (async () => {
      try {
        await deleteStoredFile({ fileId }).unwrap();

        if (!activeRef.current) {
          return;
        }

        const next = rememberCleaned(record, checkpoint.materialId);

        await reconcileRef.current(next);
      } catch (raw) {
        if (!activeRef.current) {
          return;
        }

        const error = normalizeApiError(raw);

        if (error.code === 'FILE_IN_USE') {
          // Only the authoritative in-use response protects a shared file: report
          // it and stop retrying this ID.
          rememberCleanup(record, {
            ...checkpoint,
            retryable: false,
            protectedFile: true,
            code: error.code,
            message: `${checkpoint.message} ${error.message}`,
          });
          setRecovery(cleanupView(attemptRef.current as CopyAttemptRecord));

          return;
        }

        if (error.code === 'FILE_NOT_FOUND' || error.httpStatus === 404) {
          const next = rememberCleaned(record, checkpoint.materialId);

          await reconcileRef.current(next);

          return;
        }

        if (error.code === 'FILE_DELETION_CONFLICT') {
          // The two-phase delete collided with a new reference. That is not a
          // shared-file claim: the same file stays retryable with its own words.
          rememberCleanup(record, {
            ...checkpoint,
            code: error.code,
            message: `${checkpoint.message} ${error.message}`,
          });
          setRecovery(cleanupView(attemptRef.current as CopyAttemptRecord));

          return;
        }

        rememberCleanup(record, { ...checkpoint, code: error.code, message: error.message });
        setRecovery(cleanupView(attemptRef.current as CopyAttemptRecord));
      } finally {
        busyRef.current = false;
        setPending(false);
      }
    })();
  }, [deleteStoredFile, rememberCleanup, rememberCleaned, sameSession]);

  const draftReady = draft !== null;

  /** Restores an interrupted attempt of this exact scope without repeating the POST. */
  const resumeJournal = useCallback(
    (record: CopyAttemptRecord): void => {
      attemptRef.current = record;
      setHasAttempt(true);
      tokenRef.current = sessionRef.current.token;

      // The journaled selection is what this attempt submitted. A draft that has no
      // selection of its own resumes on that immutable subset instead of blocking.
      if (draftRef.current?.selectionInitialized !== true) {
        onResumeSelectionRef.current(record.selectedMaterialIds);
      }

      if (record.phase !== 'created' || record.newId === null) {
        // The POST outcome was never recorded: remain create_uncertain, never replay it.
        setRecovery(candidateView(record, [], 'Предыдущая попытка не завершилась.'));

        return;
      }

      // A confirmed row removal only offers its documented file retry. An
      // unconfirmed material DELETE is settled by a fresh destination read, which
      // deletes that row again only while it is still listed.
      if (record.unresolvedCleanup.length > 0 && !hasUnconfirmedCleanup(record)) {
        setRecovery(cleanupView(record));

        return;
      }

      busyRef.current = true;
      setPending(true);
      void verifyAndPrune(record);
    },
    [verifyAndPrune],
  );

  useEffect(() => {
    if (!draftReady || userId === null) {
      return;
    }

    if (resumedRef.current || busyRef.current || attemptRef.current !== null) {
      return;
    }

    const record = readCopyAttempt({ userId, moduleId, sourceLaunchId });

    if (!record) {
      return;
    }

    resumedRef.current = true;
    // The journal is external state; hydration happens outside the effect body.
    queueMicrotask(() => {
      if (resumedRef.current) {
        resumeJournal(record);
      }
    });
  }, [draftReady, userId, moduleId, sourceLaunchId, resumeJournal]);

  return {
    pending,
    recovery,
    submitError,
    hasAttempt,
    submit,
    checkAgain,
    confirmCandidate,
    retryFileCleanup,
    retryCreation,
  };
}
