/**
 * Tab-scoped JWT storage.
 *
 * `sessionStorage` limits the blast radius of token theft across browser tabs;
 * any script running in the origin can still read it, which is an accepted
 * XSS trade-off documented in frontend/SPEC.md.
 */
const SESSION_TOKEN_KEY = 'kms.session-token';

export function readSessionToken(): string | null {
  try {
    return sessionStorage.getItem(SESSION_TOKEN_KEY);
  } catch {
    return null;
  }
}

export function writeSessionToken(token: string): void {
  try {
    sessionStorage.setItem(SESSION_TOKEN_KEY, token);
  } catch {
    // Storage can be unavailable (private mode/quota); the in-memory token still works.
  }
}

export function clearSessionToken(): void {
  try {
    sessionStorage.removeItem(SESSION_TOKEN_KEY);
  } catch {
    // Ignore: nothing to clear.
  }
}
