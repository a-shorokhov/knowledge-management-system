import type { RootState } from '../store';

export const selectCopyWizardDraft = (state: RootState) => state.copyWizard.draft;

export const selectCopyWizardFields = (state: RootState) => state.copyWizard.draft?.fields ?? null;

export const selectSelectedMaterialIds = (state: RootState) => state.copyWizard.draft?.selectedMaterialIds ?? [];
