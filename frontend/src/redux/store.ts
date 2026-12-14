import { combineReducers, configureStore, type Middleware } from '@reduxjs/toolkit';

import { kmsApi } from './api/baseApi';
import { authReducer, sessionCleared } from './slices/authSlice';
import { copyWizardReducer } from './slices/copyWizardSlice';
import { allToastsCleared, uiReducer } from './slices/uiSlice';

const rootReducer = combineReducers({
  [kmsApi.reducerPath]: kmsApi.reducer,
  auth: authReducer,
  ui: uiReducer,
  copyWizard: copyWizardReducer,
});

export type RootState = ReturnType<typeof rootReducer>;

/**
 * A session end (explicit logout or a protected `401`) leaves no account data
 * behind: account UI state is dropped at once and the RTK Query cache is reset as
 * soon as the requests still in flight have settled, so their outcomes are not
 * cancelled by the reset itself. Registered before the API middleware so the
 * outcome of the failing request is captured before the cache is dropped.
 */
function createSessionEndMiddleware(): Middleware {
  let cacheResetPending = false;

  return (api) => (next) => (action) => {
    const result = next(action);

    if (sessionCleared.match(action)) {
      cacheResetPending = true;
      api.dispatch(allToastsCleared());
    }

    if (cacheResetPending) {
      const { queries } = (api.getState() as RootState).kmsApi;
      const requestInFlight = Object.values(queries).some((query) => query?.status === 'pending');

      if (!requestInFlight) {
        cacheResetPending = false;
        api.dispatch(kmsApi.util.resetApiState());
      }
    }

    return result;
  };
}

/** Creates an isolated store; tests call this for a clean cache and session. */
export function createAppStore(preloadedState?: Partial<RootState>) {
  return configureStore({
    reducer: rootReducer,
    preloadedState,
    middleware: (getDefaultMiddleware) =>
      getDefaultMiddleware().concat(createSessionEndMiddleware(), kmsApi.middleware),
  });
}

export const store = createAppStore();

export type AppStore = typeof store;
export type AppDispatch = AppStore['dispatch'];
