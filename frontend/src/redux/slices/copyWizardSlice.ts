import { createSlice, type PayloadAction } from '@reduxjs/toolkit';

import type { LaunchResponse } from '../api/kmsApi.generated';
import type { LaunchView } from '../../routes/routes';

export type LaunchStatus = LaunchResponse['status'];

/**
 * Copy-wizard draft: UI state only.
 *
 * The wizard form values and material selection live here so both tabs (07/08)
 * share one draft. Persistence/attempt journals belong to the copy orchestration
 * hooks added in the implementation phase; this slice holds the in-memory draft.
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

export interface CopyWizardDraft {
  /** Account + module + source scope; drafts never cross accounts. */
  scopeKey: string;
  moduleId: number;
  sourceLaunchId: number;
  originView: LaunchView;
  fields: CopyWizardFields;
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
    draftFieldsChanged(state, action: PayloadAction<Partial<CopyWizardFields>>) {
      if (!state.draft) {
        return;
      }

      state.draft.fields = { ...state.draft.fields, ...action.payload };
    },
    draftSelectionChanged(state, action: PayloadAction<number[]>) {
      if (!state.draft) {
        return;
      }

      state.draft.selectedMaterialIds = action.payload;
    },
    draftDiscarded(state) {
      state.draft = null;
    },
  },
});

export const { draftStarted, draftFieldsChanged, draftSelectionChanged, draftDiscarded } =
  copyWizardSlice.actions;
export const copyWizardReducer = copyWizardSlice.reducer;
