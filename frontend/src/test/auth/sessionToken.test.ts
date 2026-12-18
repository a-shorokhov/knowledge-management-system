import { describe, expect, it, vi } from 'vitest';

import { clearSessionToken, readSessionToken, writeSessionToken } from '../../utils/sessionToken';

/**
 * The JWT is kept in tab-scoped storage only (SPEC "Session, errors and cache").
 */
describe('session token storage', () => {
  it('starts without a token', () => {
    expect(readSessionToken()).toBeNull();
  });

  it('round-trips the token through tab-scoped storage only', () => {
    writeSessionToken('tab-jwt');

    expect(readSessionToken()).toBe('tab-jwt');
    expect(Object.values(sessionStorage)).toContain('tab-jwt');
    expect(localStorage).toHaveLength(0);
  });

  it('clears the token', () => {
    writeSessionToken('tab-jwt');
    clearSessionToken();

    expect(readSessionToken()).toBeNull();
  });

  it('survives unavailable storage', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('storage quota exceeded');
    });
    expect(() => writeSessionToken('tab-jwt')).not.toThrow();

    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('storage blocked');
    });
    expect(readSessionToken()).toBeNull();

    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new Error('storage blocked');
    });
    expect(() => clearSessionToken()).not.toThrow();
  });
});
