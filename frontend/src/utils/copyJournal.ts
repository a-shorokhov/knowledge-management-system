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
