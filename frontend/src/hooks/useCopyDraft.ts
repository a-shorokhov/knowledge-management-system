import { useCallback, useEffect, useRef } from 'react';

import { EMPTY_LAUNCH_FORM_VALUES, isCanonicalSemester } from '../components/LaunchForm';
import { seasonFromSemester, semesterYear } from '../utils/launch';
import { useAppDispatch, useAppSelector } from './reduxHooks';
import { selectCopyWizardDraft, selectCurrentUser } from '../redux/selectors';
import {
  draftDiscarded,
  draftFieldsChanged,
  draftSelectionChanged,
  draftStarted,
  type CopyWizardDraft,
  type CopyWizardFields,
  type CopyYearSource,
} from '../redux/slices/copyWizardSlice';
import type { LaunchView } from '../routes/routes';
import { discardCopyDraft, readCopyDraft, writeCopyDraft } from '../utils/copyJournal';

interface UseCopyDraftOptions {
  moduleId: number;
  sourceLaunchId: number;
  /** List view the wizard was opened from, kept for cancel across steps and reloads. */
  originView: LaunchView;
}

export interface CopyDraftController {
  /** Null until the account-scoped draft is restored (or created) for this screen. */
  draft: CopyWizardDraft | null;
  changeFields: (patch: Partial<CopyWizardFields>) => void;
  /**
   * Reconciles the saved selection with the rows the source currently offers.
   * `defaultSelect` picks every eligible row for a draft opened from step 07.
   */
  reconcileMaterials: (eligibleMaterialIds: readonly number[], defaultSelect: boolean) => void;
  selectMaterials: (materialIds: readonly number[]) => void;
  selectNone: () => void;
  toggleMaterial: (materialId: number) => void;
  discard: () => void;
}

/** Account id used while the session's account snapshot is not loaded yet. */
const UNSCOPED_USER_ID = 0;

function emptyDraft(
  userId: number,
  moduleId: number,
  sourceLaunchId: number,
  originView: LaunchView,
): CopyWizardDraft {
  return {
    userId,
    moduleId,
    sourceLaunchId,
    originView,
    fields: { ...EMPTY_LAUNCH_FORM_VALUES },
    yearSource: null,
    selectionInitialized: false,
    eligibleMaterialIds: [],
    selectedMaterialIds: [],
  };
}

function addMissing(known: readonly number[], additions: readonly number[]): number[] {
  return [...known, ...additions.filter((id) => !known.includes(id))];
}

/**
 * The 07/08 draft: account/module/source scoped, restored only for the matching
 * verified session and persisted to tab storage so a reload or step switch keeps
 * the entered text, the chosen year and the material selection.
 */
export function useCopyDraft({ moduleId, sourceLaunchId, originView }: UseCopyDraftOptions): CopyDraftController {
  const dispatch = useAppDispatch();
  const userId = useAppSelector(selectCurrentUser)?.id ?? null;
  const stored = useAppSelector(selectCopyWizardDraft);
  const discardedScope = useRef<string | null>(null);
  const scopeUserId = userId ?? UNSCOPED_USER_ID;
  const scopeKey = `${String(scopeUserId)}:${String(moduleId)}:${String(sourceLaunchId)}`;
  const usable =
    stored !== null &&
    stored.userId === scopeUserId &&
    stored.moduleId === moduleId &&
    stored.sourceLaunchId === sourceLaunchId;

  useEffect(() => {
    if (usable || discardedScope.current === scopeKey) {
      return;
    }

    const restored =
      userId === null ? null : readCopyDraft({ userId, moduleId, sourceLaunchId });

    dispatch(draftStarted(restored ?? emptyDraft(scopeUserId, moduleId, sourceLaunchId, originView)));
  }, [usable, scopeKey, scopeUserId, userId, moduleId, sourceLaunchId, originView, dispatch]);

  useEffect(() => {
    if (!stored || stored.userId <= UNSCOPED_USER_ID) {
      return;
    }

    writeCopyDraft(stored);
  }, [stored]);

  const changeFields = useCallback(
    (patch: Partial<CopyWizardFields>) => {
      if (!stored) {
        return;
      }

      const fields: CopyWizardFields = { ...stored.fields, ...patch };
      let yearSource: CopyYearSource = stored.yearSource;

      if (patch.year !== undefined) {
        yearSource = 'manual';

        if (patch.semester === undefined) {
          const season = seasonFromSemester(fields.semester);

          if (season !== null) {
            fields.semester = `${season}-${patch.year}`;
          }
        }
      }

      if (patch.semester !== undefined) {
        const year = semesterYear(patch.semester);

        if (isCanonicalSemester(patch.semester) && year !== null) {
          if (patch.year === undefined) {
            fields.year = String(year);
            yearSource = 'derived';
          }
        } else if (patch.semester.trim() === '') {
          fields.year = '';
          yearSource = null;
        }
      }

      dispatch(draftFieldsChanged({ fields, yearSource }));
    },
    [stored, dispatch],
  );

  const reconcileMaterials = useCallback(
    (eligibleMaterialIds: readonly number[], defaultSelect: boolean) => {
      if (!stored) {
        return;
      }

      const eligible = new Set(eligibleMaterialIds);
      const counted = addMissing(stored.eligibleMaterialIds, eligibleMaterialIds);
      const selected = stored.selectionInitialized
        ? stored.selectedMaterialIds.filter((id) => eligible.has(id))
        : defaultSelect
          ? [...eligibleMaterialIds]
          : [];

      if (
        stored.selectionInitialized &&
        counted.length === stored.eligibleMaterialIds.length &&
        selected.length === stored.selectedMaterialIds.length
      ) {
        return;
      }

      dispatch(
        draftSelectionChanged({
          eligibleMaterialIds: counted,
          selectedMaterialIds: selected,
          selectionInitialized: true,
        }),
      );
    },
    [stored, dispatch],
  );

  const selectMaterials = useCallback(
    (materialIds: readonly number[]) => {
      if (!stored) {
        return;
      }

      dispatch(
        draftSelectionChanged({
          eligibleMaterialIds: addMissing(stored.eligibleMaterialIds, materialIds),
          selectedMaterialIds: [...new Set(materialIds)],
          selectionInitialized: true,
        }),
      );
    },
    [stored, dispatch],
  );

  const selectNone = useCallback(() => {
    if (!stored) {
      return;
    }

    dispatch(
      draftSelectionChanged({
        eligibleMaterialIds: stored.eligibleMaterialIds,
        selectedMaterialIds: [],
        selectionInitialized: true,
      }),
    );
  }, [stored, dispatch]);

  const toggleMaterial = useCallback(
    (materialId: number) => {
      if (!stored) {
        return;
      }

      const selected = stored.selectedMaterialIds;
      const next = selected.includes(materialId)
        ? selected.filter((id) => id !== materialId)
        : [...selected, materialId];

      dispatch(
        draftSelectionChanged({
          eligibleMaterialIds: stored.eligibleMaterialIds,
          selectedMaterialIds: next,
          selectionInitialized: true,
        }),
      );
    },
    [stored, dispatch],
  );

  const discard = useCallback(() => {
    discardedScope.current = scopeKey;

    if (userId !== null) {
      discardCopyDraft({ userId, moduleId, sourceLaunchId });
    }

    dispatch(draftDiscarded());
  }, [scopeKey, userId, moduleId, sourceLaunchId, dispatch]);

  return {
    draft: usable ? stored : null,
    changeFields,
    reconcileMaterials,
    selectMaterials,
    selectNone,
    toggleMaterial,
    discard,
  };
}
