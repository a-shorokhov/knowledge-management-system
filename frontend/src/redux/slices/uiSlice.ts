import { createSlice, nanoid, type PayloadAction } from '@reduxjs/toolkit';

/** UI-only state: supplementary toasts. Actionable errors stay inline on screens. */
export type ToastTone = 'success' | 'error' | 'info';

export interface Toast {
  id: string;
  message: string;
  tone: ToastTone;
}

export interface UiState {
  toasts: Toast[];
}

const initialState: UiState = {
  toasts: [],
};

const uiSlice = createSlice({
  name: 'ui',
  initialState,
  reducers: {
    toastShown: {
      reducer(state, action: PayloadAction<Toast>) {
        state.toasts.push(action.payload);
      },
      prepare(payload: { message: string; tone?: ToastTone }) {
        return { payload: { id: nanoid(), message: payload.message, tone: payload.tone ?? 'info' } };
      },
    },
    toastDismissed(state, action: PayloadAction<string>) {
      state.toasts = state.toasts.filter((toast) => toast.id !== action.payload);
    },
    allToastsCleared(state) {
      state.toasts = [];
    },
  },
});

export const { toastShown, toastDismissed, allToastsCleared } = uiSlice.actions;
export const uiReducer = uiSlice.reducer;
