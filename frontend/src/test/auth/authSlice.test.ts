import { describe, expect, it, vi } from 'vitest';

import {
  authReducer,
  profileLoaded,
  sessionCleared,
  sessionVerified,
  setSessionToken,
  type AuthState,
} from '../../redux/slices/authSlice';
import { writeSessionToken } from '../../utils/sessionToken';

const teacher = { id: 7, username: 'e2e-teacher', email: 'teacher@example.test' };

const initAction = { type: 'authSlice/init' } as const;

describe('auth slice', () => {
  it('treats a restored token as unverified until get_me succeeds', async () => {
    writeSessionToken('restored-jwt');
    vi.resetModules();

    const restored = await import('../../redux/slices/authSlice');
    const state = restored.authReducer(undefined, initAction) as AuthState;

    expect(state).toEqual({ status: 'unknown', token: 'restored-jwt', user: null });
  });

  it('starts anonymous without a restored token', async () => {
    vi.resetModules();

    const restored = await import('../../redux/slices/authSlice');
    const state = restored.authReducer(undefined, initAction) as AuthState;

    expect(state).toEqual({ status: 'anonymous', token: null, user: null });
  });

  it('moves a new token to unverified and the verified snapshot to authenticated', () => {
    const pending = authReducer(undefined, setSessionToken('fresh-jwt'));
    expect(pending).toEqual({ status: 'unknown', token: 'fresh-jwt', user: null });

    const verified = authReducer(pending, sessionVerified({ token: 'fresh-jwt', user: teacher }));
    expect(verified).toEqual({ status: 'authenticated', token: 'fresh-jwt', user: teacher });

    const refreshed = authReducer(
      verified,
      profileLoaded({ ...teacher, email: 'renamed@example.test' }),
    );
    expect(refreshed.status).toBe('authenticated');
    expect(refreshed.user?.email).toBe('renamed@example.test');
  });

  it('clears the account on session end', () => {
    const authenticated = authReducer(
      undefined,
      sessionVerified({ token: 'fresh-jwt', user: teacher }),
    );

    expect(authReducer(authenticated, sessionCleared())).toEqual({
      status: 'anonymous',
      token: null,
      user: null,
    });
  });
});
