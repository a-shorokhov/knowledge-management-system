import { createSlice, type PayloadAction } from '@reduxjs/toolkit';

import type { LaunchResponse } from '../api/kmsApi.generated';
import type { LaunchView } from '../../routes/routes';

export type LaunchStatus = LaunchResponse['status'];

/**
 * Copy-wizard draft: UI state only.
 *
 * The wizard form values and material selection live here so both steps (07/08)
 * share one draft. The draft is scoped by account, module and source launch; it
 * is persisted by `useCopyDraft` through `utils/copyJournal` and reloaded only
 * for the matching verified session. Submission/recovery state is not part of
 * this slice.
 */
export interface CopyWizardFields {
  title: string;
  semester: string;
  year: string;
  status: LaunchStatus;
  startsOn: string;
  endsOn: string;
  participantCount: string;
  description: string;
  changesSummary: string;
  changesReason: string;
}

/** How the current «Год» value came about, so a derived value can be replaced. */
export type CopyYearSource = 'derived' | 'manual' | null;

export interface CopyWizardDraft {
  userId: number;
  moduleId: number;
  sourceLaunchId: number;
  originView: LaunchView;
  fields: CopyWizardFields;
  yearSource: CopyYearSource;
  /** False until step 08 has seen the source's eligible rows for this draft. */
  selectionInitialized: boolean;
  /**
   * Eligible rows the draft has counted so far. The scope only grows: newly
   * eligible rows are counted (but never auto-selected), and a row the source no
   * longer returns is dropped from the selection without silently shrinking the
   * count. `feedback` rows never enter it.
   */
  eligibleMaterialIds: number[];
  selectedMaterialIds: number[];
}

export interface CopyWizardState {
  draft: CopyWizardDraft | null;
}

const initialState: CopyWizardState = {
  draft: null,
};

const copyWizardSlice = createSlice({
  name: 'copyWizard',
  initialState,
  reducers: {
    draftStarted(state, action: PayloadAction<CopyWizardDraft>) {
      state.draft = action.payload;
    },
    draftFieldsChanged(
      state,
      action: PayloadAction<{ fields: Partial<CopyWizardFields>; yearSource: CopyYearSource }>,
    ) {
      if (!state.draft) {
        return;
      }

      state.draft.fields = { ...state.draft.fields, ...action.payload.fields };
      state.draft.yearSource = action.payload.yearSource;
    },
    draftSelectionChanged(
      state,
      action: PayloadAction<{
        eligibleMaterialIds: number[];
        selectedMaterialIds: number[];
        selectionInitialized: boolean;
      }>,
    ) {
      if (!state.draft) {
        return;
      }

      state.draft.eligibleMaterialIds = action.payload.eligibleMaterialIds;
      state.draft.selectedMaterialIds = action.payload.selectedMaterialIds;
      state.draft.selectionInitialized = action.payload.selectionInitialized;
    },
    draftDiscarded(state) {
      state.draft = null;
    },
  },
});

export const { draftStarted, draftFieldsChanged, draftSelectionChanged, draftDiscarded } =
  copyWizardSlice.actions;
export const copyWizardReducer = copyWizardSlice.reducer;
