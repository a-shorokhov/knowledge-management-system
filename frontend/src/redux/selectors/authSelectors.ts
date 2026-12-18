import type { RootState } from '../store';

export const selectAuthState = (state: RootState) => state.auth;

export const selectAuthStatus = (state: RootState) => state.auth.status;

export const selectCurrentUser = (state: RootState) => state.auth.user;

export const selectSessionToken = (state: RootState) => state.auth.token;

export const selectIsAuthenticated = (state: RootState) => state.auth.status === 'authenticated';
