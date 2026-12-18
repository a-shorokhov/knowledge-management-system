import { combineReducers, configureStore, type Middleware } from '@reduxjs/toolkit';

import { kmsApi } from './api/baseApi';
import { authReducer, sessionCleared, sessionStarted, setSessionToken } from './slices/authSlice';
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
 * Account data never outlives its session identity. A session end (explicit
 * logout or a protected `401`) drops account UI state at once but lets requests
 * still in flight settle so their `401` outcome is not cancelled by the reset;
 * a session start (login) drops the previous account's cache and in-flight
 * results immediately, so nothing of the previous account can repopulate the new
 * one. Registered before the API middleware so a failing request's outcome is
 * captured before the cache is dropped.
 */
function createSessionCacheMiddleware(): Middleware {
  let cacheResetPending = false;

  return (api) => (next) => (action) => {
    const result = next(action);

    if (sessionCleared.match(action)) {
      cacheResetPending = true;
      api.dispatch(allToastsCleared());
    }

    if (setSessionToken.match(action) || sessionStarted.match(action)) {
      cacheResetPending = false;
      api.dispatch(kmsApi.util.resetApiState());

      return result;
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
      getDefaultMiddleware().concat(createSessionCacheMiddleware(), kmsApi.middleware),
  });
}

export const store = createAppStore();

export type AppStore = typeof store;
export type AppDispatch = AppStore['dispatch'];
