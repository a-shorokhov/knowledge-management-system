import { useCallback, useEffect, useRef, useState } from 'react';

import { launchCopyRequest, validateLaunchForm } from '../components/LaunchForm';
import { useAppDispatch, useAppSelector } from './reduxHooks';
import { selectCurrentUser, selectSessionToken } from '../redux/selectors';
import {
  kmsApi,
  launchTags,
  materialTags,
  useCopyLaunchMutation,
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

type DestinationEvaluation =
  | { problem: null }
  | { problem: string };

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

/**
 * A copy commits only a source the wizard actually read and a selection the
 * reviewer initialized against that read. A pending or failed read leaves no
 * usable selection, so neither a click nor Enter may reach the POST.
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

function normalizedLaunchField(value: unknown): string {
  if (value === null || value === undefined) {
    return '';
  }

  return typeof value === 'string' ? value.trim() : String(value);
}

/**
 * A launch that appeared after the dispatch is only this attempt's copy when it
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
 * Server-selected copy is read-only after creation: the destination must hold
 * exactly one material per selected source ID and nothing else. Any mismatch,
 * extra row, unknown provenance or foreign row stops safe without mutations.
 */
function evaluateDestination(
  materials: readonly MaterialResponse[],
  record: CopyAttemptRecord,
  destinationId: number,
): DestinationEvaluation {
  const selected = new Set(record.selectedMaterialIds);
  const byProvenance = new Map<number, MaterialResponse>();

  for (const material of materials) {
    if (material.launch_id !== destinationId) {
      return {
        problem:
          'В материалах копии найден материал другого запуска. Проверка остановлена, данные не изменялись.',
      };
    }

    const provenance = material.copied_from_material_id;

    if (!isPositiveId(provenance) || !selected.has(provenance)) {
      return {
        problem:
          'В новой копии найден лишний материал или материал с неизвестным происхождением. Проверка остановлена.',
      };
    }

    if (byProvenance.has(provenance)) {
      return {
        problem:
          'В новой копии несколько материалов ссылаются на один исходный. Проверка остановлена.',
      };
    }

    byProvenance.set(provenance, material);
  }

  for (const sourceId of selected) {
    if (!byProvenance.has(sourceId)) {
      return {
        problem:
          'В новой копии не найден выбранный материал. Проверка остановлена, копия не подтверждена.',
      };
    }
  }

  return { problem: null };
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
    canRetryCreation: true,
  };
}

function blockedView(
  message: string,
  detail: string | null,
  canCheckAgain: boolean,
): CopyRecoveryView {
  return {
    message,
    detail,
    candidates: [],
    confirmCandidateId: null,
    canCheckAgain,
    canRetryCreation: false,
  };
}

/**
 * Journaled `copy_launch` attempt for the server-selected v3 contract.
 *
 * The guard is synchronous, the preflight launch list is forced fresh, and the
 * intent (including the explicit `material_ids` selection) is persisted before
 * the single POST; an unwritable journal fails closed. A verified 201 persists
 * `new_id` before any destination read; a malformed or uncertain outcome stays
 * `create_uncertain` with no automatic replay. Destination verification is
 * read-only and exact; there are no cleanup deletes.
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
  const readinessRef = useRef(sourceReadiness);
  const sessionRef = useRef<SessionSnapshot>({ userId, token });
  const candidatesRef = useRef<CopyRecoveryCandidate[]>([]);
  const onSucceededRef = useRef(onSucceeded);
  const onResumeSelectionRef = useRef(onResumeSelection);

  useEffect(() => {
    activeRef.current = true;

    return () => {
      activeRef.current = false;
    };
  }, []);

  useEffect(() => {
    draftRef.current = draft;
  }, [draft]);

  useEffect(() => {
    readinessRef.current = sourceReadiness;
  }, [sourceReadiness]);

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

  const saveAttempt = useCallback((record: CopyAttemptRecord): CopyAttemptRecord => {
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

      // Await the refresh so the list opens on the created copy; a failed read is
      // a read-only list recovery, never another copy attempt.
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

  const verifyRef = useRef<(record: CopyAttemptRecord) => Promise<void>>(async () => {});

  const verify = useCallback(
    async (record: CopyAttemptRecord): Promise<void> => {
      if (!activeRef.current) {
        return;
      }

      if (!sameSession(record)) {
        setRecovery(
          blockedView('Сессия или аккаунт изменились. Проверка копии остановлена.', null, false),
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
        if (!activeRef.current) {
          return;
        }

        const error = normalizeApiError(raw);

        setRecovery(
          blockedView(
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
          blockedView('Сессия или аккаунт изменились. Проверка копии остановлена.', null, false),
        );

        return;
      }

      const currentDraft = draftRef.current;

      if (
        currentDraft?.selectionInitialized === true &&
        !sameIdSet(currentDraft.selectedMaterialIds, record.selectedMaterialIds)
      ) {
        setRecovery(
          blockedView(
            'Выбор материалов изменился во время копирования.',
            'Проверьте выбор и повторите проверку.',
            true,
          ),
        );

        return;
      }

      const evaluation = evaluateDestination(materials, record, destinationId);

      if (evaluation.problem !== null) {
        setRecovery(
          blockedView(
            'Копия создана, но состав материалов не совпадает с подтверждённым выбором.',
            evaluation.problem,
            false,
          ),
        );

        return;
      }

      await finish(record);
    },
    [finish, readDestination, sameSession],
  );

  useEffect(() => {
    verifyRef.current = verify;
  }, [verify]);

  const runVerify = useCallback(
    async (record: CopyAttemptRecord): Promise<void> => {
      try {
        await verifyRef.current(record);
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

      const requestBody = launchCopyRequest(
        draftSnapshot.fields,
        draftSnapshot.selectedMaterialIds,
      );
      const record: CopyAttemptRecord = {
        userId: userIdSnapshot,
        moduleId,
        sourceLaunchId,
        attemptedAt: new Date().toISOString(),
        title: draftSnapshot.fields.title,
        body: requestBody,
        knownLaunchIds: [],
        selectedMaterialIds: [...draftSnapshot.selectedMaterialIds],
        phase: 'intent',
        newId: null,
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
          launchCopyRequest: requestBody,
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

      // The destination ID is persisted before it is used for any read.
      const created = saveAttempt({ ...record, phase: 'created', newId: destination.id });

      await runVerify(created);
    },
    [
      copyLaunch,
      enterUncertain,
      moduleId,
      readLaunches,
      runVerify,
      saveAttempt,
      scopeOf,
      sourceLaunchId,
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
    if (!reviewedSourceSelection(draftSnapshot, readinessRef.current)) {
      return;
    }

    if (validateLaunchForm(draftSnapshot.fields) !== null) {
      return;
    }

    void runNewAttempt(draftSnapshot, userIdSnapshot);
  }, [runNewAttempt]);

  const checkAgain = useCallback((): void => {
    const record = attemptRef.current;

    if (!activeRef.current || busyRef.current || !record) {
      return;
    }

    // A known destination only re-reads it; an unknown outcome re-reads the list.
    if (record.newId !== null) {
      busyRef.current = true;
      setPending(true);
      void runVerify(record);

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

        if (activeRef.current) {
          setRecovery(candidateView(record, candidatesRef.current, error.message));
        }
      } finally {
        busyRef.current = false;
        setPending(false);
      }
    })();
  }, [moduleId, readLaunches, runVerify]);

  const confirmCandidate = useCallback(
    (launchId: number): void => {
      const record = attemptRef.current;

      if (busyRef.current || !record || record.newId !== null) {
        return;
      }

      if (!candidatesRef.current.some((candidate) => candidate.id === launchId)) {
        return;
      }

      const created = saveAttempt({ ...record, phase: 'created', newId: launchId });

      busyRef.current = true;
      setPending(true);
      void runVerify(created);
    },
    [runVerify, saveAttempt],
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

    if (!reviewedSourceSelection(draftSnapshot, readinessRef.current)) {
      return;
    }

    const previous = attemptRef.current;

    if (previous) {
      clearCopyAttempt(scopeOf(previous));
    }

    attemptRef.current = null;
    setHasAttempt(false);
    void runNewAttempt(draftSnapshot, userIdSnapshot);
  }, [runNewAttempt, scopeOf]);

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

      busyRef.current = true;
      setPending(true);
      void runVerify(record);
    },
    [runVerify],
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
      if (activeRef.current && resumedRef.current) {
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
    retryCreation,
  };
}
