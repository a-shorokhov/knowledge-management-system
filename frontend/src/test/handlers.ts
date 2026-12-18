import type { RequestHandler } from 'msw';

/**
 * Default MSW handlers. The scaffold has no screen requests yet; Phase D adds
 * per-test handlers with `server.use(...)`. Unhandled requests fail the test.
 */
export const handlers: RequestHandler[] = [];
