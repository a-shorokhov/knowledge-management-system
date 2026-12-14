import type { RootState } from '../store';

export const selectCopyWizardDraft = (state: RootState) => state.copyWizard.draft;

export const selectCopyWizardFields = (state: RootState) => state.copyWizard.draft?.fields ?? null;

/** Destination list view to return to when the draft is cancelled. */
export const selectCopyDraftOriginView = (state: RootState) => state.copyWizard.draft?.originView ?? null;

export const selectSelectedMaterialIds = (state: RootState) => state.copyWizard.draft?.selectedMaterialIds ?? [];
