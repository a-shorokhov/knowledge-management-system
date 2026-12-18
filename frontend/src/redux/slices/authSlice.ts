import { createSlice, type PayloadAction } from '@reduxjs/toolkit';

import type { UserResponse } from '../api/kmsApi.generated';
import { readSessionToken } from '../../utils/sessionToken';

/**
 * Session state only. Server data (including the profile) is owned by RTK Query;
 * the verified `UserResponse` snapshot is kept here because the route guard and
 * the shell need it before any screen query runs.
 */
export type AuthStatus = 'unknown' | 'anonymous' | 'authenticated';

export interface AuthState {
  status: AuthStatus;
  token: string | null;
  user: UserResponse | null;
}

const restoredToken = readSessionToken();

const initialState: AuthState = {
  // A stored token is unverified until `get_me` succeeds, hence `unknown`.
  status: restoredToken ? 'unknown' : 'anonymous',
  token: restoredToken,
  user: null,
};

const authSlice = createSlice({
  name: 'auth',
  initialState,
  reducers: {
    setSessionToken(state, action: PayloadAction<string>) {
      state.token = action.payload;
      state.user = null;
      state.status = 'unknown';
    },
    /**
     * The credentials themselves were accepted, but the account snapshot could
     * not be read. The protected area opens without a verified identity only so a
     * transient `get_me` failure is not reported as rejected credentials; screens
     * keep their own read errors and account-scoped work stays closed.
     */
    sessionStarted(state, action: PayloadAction<string>) {
      state.token = action.payload;
      state.user = null;
      state.status = 'authenticated';
    },
    sessionVerified(state, action: PayloadAction<{ token: string; user: UserResponse }>) {
      state.token = action.payload.token;
      state.user = action.payload.user;
      state.status = 'authenticated';
    },
    profileLoaded(state, action: PayloadAction<UserResponse>) {
      state.user = action.payload;
    },
    sessionCleared(state) {
      state.token = null;
      state.user = null;
      state.status = 'anonymous';
    },
  },
});

export const { setSessionToken, sessionStarted, sessionVerified, profileLoaded, sessionCleared } =
  authSlice.actions;
export const authReducer = authSlice.reducer;
