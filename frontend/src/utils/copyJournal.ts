import type { LaunchCreateRequest } from '../redux/api/kmsApi.generated';
import type { CopyWizardDraft, CopyWizardFields } from '../redux/slices/copyWizardSlice';
import type { LaunchView } from '../routes/routes';

/**
 * Tab-scoped copy-draft storage.
 *
 * A draft is keyed by the authenticated account, module and source launch, and
 * the stored record repeats that scope so a record can never be restored across
 * accounts or launches. Only UI draft data is stored: no token, credential or
 * server-owned field. Submission journals belong to the copy attempt and use
 * separate keys.
 */
export const COPY_DRAFT_VERSION = 1;

const DRAFT_KEY_PREFIX = 'kms.copy-draft.v1';
const STATUSES: readonly string[] = ['draft', 'active', 'completed'];
const FIELD_KEYS: readonly (keyof CopyWizardFields)[] = [
  'title',
  'semester',
  'year',
  'status',
  'startsOn',
  'endsOn',
  'participantCount',
  'description',
  'changesSummary',
  'changesReason',
];

export interface CopyDraftScope {
  userId: number;
  moduleId: number;
  sourceLaunchId: number;
}

export function copyDraftStorageKey(scope: CopyDraftScope): string {
  return `${DRAFT_KEY_PREFIX}:${String(scope.userId)}:${String(scope.moduleId)}:${String(scope.sourceLaunchId)}`;
}

function getStore(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isMaterialId(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function isMaterialIdList(value: unknown): value is number[] {
  return Array.isArray(value) && value.every(isMaterialId);
}

function isLaunchView(value: unknown): value is LaunchView {
  return value === 'cards' || value === 'table';
}

function parseFields(value: unknown): CopyWizardFields | null {
  if (!isRecord(value)) {
    return null;
  }

  for (const key of FIELD_KEYS) {
    if (typeof value[key] !== 'string') {
      return null;
    }
  }

  if (!STATUSES.includes(value.status as string)) {
    return null;
  }

  return {
    title: value.title as string,
    semester: value.semester as string,
    year: value.year as string,
    status: value.status as CopyWizardFields['status'],
    startsOn: value.startsOn as string,
    endsOn: value.endsOn as string,
    participantCount: value.participantCount as string,
    description: value.description as string,
    changesSummary: value.changesSummary as string,
    changesReason: value.changesReason as string,
  };
}

/** A record is usable only when every field validates and its scope matches. */
function parseCopyDraft(raw: string, scope: CopyDraftScope): CopyWizardDraft | null {
  let parsed: unknown;

  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }

  if (!isRecord(parsed) || parsed.version !== COPY_DRAFT_VERSION) {
    return null;
  }

  if (
    parsed.userId !== scope.userId ||
    parsed.moduleId !== scope.moduleId ||
    parsed.sourceLaunchId !== scope.sourceLaunchId
  ) {
    return null;
  }

  const fields = parseFields(parsed.fields);

  if (
    !fields ||
    !isLaunchView(parsed.originView) ||
    (parsed.yearSource !== 'derived' && parsed.yearSource !== 'manual' && parsed.yearSource !== null) ||
    typeof parsed.selectionInitialized !== 'boolean' ||
    !isMaterialIdList(parsed.eligibleMaterialIds) ||
    !isMaterialIdList(parsed.selectedMaterialIds)
  ) {
    return null;
  }

  return {
    userId: scope.userId,
    moduleId: scope.moduleId,
    sourceLaunchId: scope.sourceLaunchId,
    originView: parsed.originView,
    fields,
    yearSource: parsed.yearSource,
    selectionInitialized: parsed.selectionInitialized,
    eligibleMaterialIds: parsed.eligibleMaterialIds,
    selectedMaterialIds: parsed.selectedMaterialIds,
  };
}

/** Restores the draft for this exact scope; unreadable data is discarded. */
export function readCopyDraft(scope: CopyDraftScope): CopyWizardDraft | null {
  const store = getStore();

  if (!store) {
    return null;
  }

  const key = copyDraftStorageKey(scope);
  const raw = store.getItem(key);

  if (raw === null) {
    return null;
  }

  const record = parseCopyDraft(raw, scope);

  if (!record) {
    store.removeItem(key);
  }

  return record;
}

export function writeCopyDraft(draft: CopyWizardDraft): void {
  const store = getStore();

  if (!store) {
    return;
  }

  try {
    store.setItem(
      copyDraftStorageKey(draft),
      JSON.stringify({ version: COPY_DRAFT_VERSION, ...draft }),
    );
  } catch {
    // A full or blocked tab storage only costs reload persistence, never the draft itself.
  }
}

/** Drops the draft of this scope; an unresolved submission journal is untouched. */
export function discardCopyDraft(scope: CopyDraftScope): void {
  const store = getStore();

  store?.removeItem(copyDraftStorageKey(scope));
}

/**
 * Copy-attempt journal.
 *
 * A submission is journaled under the same account/module/source scope as the
 * draft: the intent (body, preflight IDs, selection, attempt time) is written
 * before the `copy_launch` POST, and the accepted destination ID and cleanup
 * checkpoints are written as they become known. A reload can then resume the
 * same attempt without repeating the POST. No token or server secret is stored.
 * The POST is only dispatched once the intent record is durably written.
 */
export const COPY_ATTEMPT_VERSION = 1;

const ATTEMPT_KEY_PREFIX = 'kms.copy-attempt.v1';

/** Cleanup outcome for one deleted destination material; unknown stays unresolved. */
export interface CopyCleanupCheckpoint {
  materialId: number;
  /** The deleted material's own file, only for the documented single-file context. */
  fileId: number | null;
  code: string | null;
  message: string;
  /** True while the file may still be deleted through the documented context. */
  retryable: boolean;
  /** True when the server reported the file as shared; never retried. */
  protectedFile: boolean;
}

export interface CopyAttemptRecord extends CopyDraftScope {
  attemptedAt: string;
  title: string;
  body: LaunchCreateRequest;
  /** Launch IDs the forced preflight returned before the POST. */
  knownLaunchIds: number[];
  eligibleMaterialIds: number[];
  selectedMaterialIds: number[];
  phase: 'intent' | 'created';
  newId: number | null;
  cleanedMaterialIds: number[];
  unresolvedCleanup: CopyCleanupCheckpoint[];
}

export function copyAttemptStorageKey(scope: CopyDraftScope): string {
  return `${ATTEMPT_KEY_PREFIX}:${String(scope.userId)}:${String(scope.moduleId)}:${String(scope.sourceLaunchId)}`;
}

function isPositiveId(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function isLaunchIdList(value: unknown): value is number[] {
  return Array.isArray(value) && value.every(isPositiveId);
}

function parseAttemptBody(value: unknown): LaunchCreateRequest | null {
  if (!isRecord(value)) {
    return null;
  }

  const { title, semester, year, status, description } = value;

  if (
    typeof title !== 'string' ||
    typeof semester !== 'string' ||
    !isPositiveId(year) ||
    (status !== 'draft' && status !== 'active' && status !== 'completed')
  ) {
    return null;
  }

  const body: LaunchCreateRequest = { title, semester, year, status };

  if (description !== undefined) {
    if (typeof description !== 'string') {
      return null;
    }

    body.description = description;
  }

  for (const key of ['starts_on', 'ends_on'] as const) {
    const optional = value[key];

    if (optional !== undefined && optional !== null && typeof optional !== 'string') {
      return null;
    }

    if (optional !== undefined) {
      body[key] = optional;
    }
  }

  const participantCount = value.participant_count;

  if (
    participantCount !== undefined &&
    participantCount !== null &&
    !(typeof participantCount === 'number' && Number.isSafeInteger(participantCount))
  ) {
    return null;
  }

  if (participantCount !== undefined) {
    body.participant_count = participantCount;
  }

  for (const key of ['changes_summary', 'changes_reason'] as const) {
    const optional = value[key];

    if (optional !== undefined && optional !== null && typeof optional !== 'string') {
      return null;
    }

    if (optional !== undefined) {
      body[key] = optional;
    }
  }

  return body;
}

function parseCleanupCheckpoint(value: unknown): CopyCleanupCheckpoint | null {
  if (!isRecord(value) || !isPositiveId(value.materialId)) {
    return null;
  }

  if (value.fileId !== null && !isPositiveId(value.fileId)) {
    return null;
  }

  if (
    typeof value.message !== 'string' ||
    typeof value.retryable !== 'boolean' ||
    typeof value.protectedFile !== 'boolean' ||
    (value.code !== null && typeof value.code !== 'string')
  ) {
    return null;
  }

  return {
    materialId: value.materialId,
    fileId: value.fileId,
    code: value.code,
    message: value.message,
    retryable: value.retryable,
    protectedFile: value.protectedFile,
  };
}

function parseCopyAttempt(raw: string, scope: CopyDraftScope): CopyAttemptRecord | null {
  let parsed: unknown;

  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }

  if (!isRecord(parsed) || parsed.version !== COPY_ATTEMPT_VERSION) {
    return null;
  }

  if (
    parsed.userId !== scope.userId ||
    parsed.moduleId !== scope.moduleId ||
    parsed.sourceLaunchId !== scope.sourceLaunchId
  ) {
    return null;
  }

  const body = parseAttemptBody(parsed.body);

  if (
    !body ||
    typeof parsed.title !== 'string' ||
    typeof parsed.attemptedAt !== 'string' ||
    !Number.isFinite(Date.parse(parsed.attemptedAt)) ||
    (parsed.phase !== 'intent' && parsed.phase !== 'created') ||
    !isLaunchIdList(parsed.knownLaunchIds) ||
    !isMaterialIdList(parsed.eligibleMaterialIds) ||
    !isMaterialIdList(parsed.selectedMaterialIds) ||
    !isLaunchIdList(parsed.cleanedMaterialIds) ||
    !Array.isArray(parsed.unresolvedCleanup)
  ) {
    return null;
  }

  const newId = parsed.newId;

  if (parsed.phase === 'created' ? !isPositiveId(newId) : newId !== null) {
    return null;
  }

  const unresolvedCleanup: CopyCleanupCheckpoint[] = [];

  for (const entry of parsed.unresolvedCleanup) {
    const checkpoint = parseCleanupCheckpoint(entry);

    if (!checkpoint) {
      return null;
    }

    unresolvedCleanup.push(checkpoint);
  }

  return {
    userId: scope.userId,
    moduleId: scope.moduleId,
    sourceLaunchId: scope.sourceLaunchId,
    attemptedAt: parsed.attemptedAt,
    title: parsed.title,
    body,
    knownLaunchIds: parsed.knownLaunchIds,
    eligibleMaterialIds: parsed.eligibleMaterialIds,
    selectedMaterialIds: parsed.selectedMaterialIds,
    phase: parsed.phase,
    newId: parsed.phase === 'created' ? (newId as number) : null,
    cleanedMaterialIds: parsed.cleanedMaterialIds,
    unresolvedCleanup,
  };
}

/** Restores the attempt of this exact scope; an unusable journal is discarded. */
export function readCopyAttempt(scope: CopyDraftScope): CopyAttemptRecord | null {
  const store = getStore();

  if (!store) {
    return null;
  }

  const key = copyAttemptStorageKey(scope);
  const raw = store.getItem(key);

  if (raw === null) {
    return null;
  }

  const record = parseCopyAttempt(raw, scope);

  if (!record) {
    store.removeItem(key);
  }

  return record;
}

/**
 * Persists the attempt and reports whether it is durable.
 *
 * The submission intent must be readable after a reload, so a caller that is
 * about to send the copy POST fails closed when this returns false. Later
 * checkpoints stay best-effort: they only refine a copy that already exists.
 */
export function writeCopyAttempt(record: CopyAttemptRecord): boolean {
  const store = getStore();

  if (!store) {
    return false;
  }

  try {
    store.setItem(
      copyAttemptStorageKey(record),
      JSON.stringify({ version: COPY_ATTEMPT_VERSION, ...record }),
    );

    return true;
  } catch {
    return false;
  }
}

/** Drops the attempt of this scope once it succeeded or was explicitly abandoned. */
export function clearCopyAttempt(scope: CopyDraftScope): void {
  const store = getStore();

  store?.removeItem(copyAttemptStorageKey(scope));
}
