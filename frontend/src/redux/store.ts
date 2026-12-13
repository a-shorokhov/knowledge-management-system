import { combineReducers, configureStore } from '@reduxjs/toolkit';

import { kmsApi } from './api/baseApi';
import { authReducer } from './slices/authSlice';
import { copyWizardReducer } from './slices/copyWizardSlice';
import { uiReducer } from './slices/uiSlice';

const rootReducer = combineReducers({
  [kmsApi.reducerPath]: kmsApi.reducer,
  auth: authReducer,
  ui: uiReducer,
  copyWizard: copyWizardReducer,
});

export type RootState = ReturnType<typeof rootReducer>;

/** Creates an isolated store; tests call this for a clean cache and session. */
export function createAppStore(preloadedState?: Partial<RootState>) {
  return configureStore({
    reducer: rootReducer,
    preloadedState,
    middleware: (getDefaultMiddleware) => getDefaultMiddleware().concat(kmsApi.middleware),
  });
}

export const store = createAppStore();

export type AppStore = typeof store;
export type AppDispatch = AppStore['dispatch'];
