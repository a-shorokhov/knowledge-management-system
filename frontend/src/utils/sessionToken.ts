/**
 * Tab-scoped JWT storage.
 *
 * `sessionStorage` limits the blast radius of token theft across browser tabs;
 * any script running in the origin can still read it, which is an accepted
 * XSS trade-off documented in frontend/SPEC.md.
 */
const SESSION_TOKEN_KEY = 'kms.session-token';

/**
 * Increments whenever the tab session identity is written or cleared. Async work
 * captures the value when it starts so a response belonging to an earlier
 * session can be ignored instead of ending or overwriting the current one.
 */
let sessionEpoch = 0;

export function readSessionEpoch(): number {
  return sessionEpoch;
}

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
    sessionEpoch += 1;
  } catch {
    // Storage can be unavailable (private mode/quota); the in-memory token still works.
  }
}

export function clearSessionToken(): void {
  try {
    sessionStorage.removeItem(SESSION_TOKEN_KEY);
    sessionEpoch += 1;
  } catch {
    // Ignore: nothing to clear.
  }
}
