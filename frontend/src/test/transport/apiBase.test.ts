import { describe, expect, it } from 'vitest';

import { API_BASE_URL, resolveApiBaseUrl } from '../../utils/env';

/**
 * `VITE_API_URL` is resolved once and must fail fast on invalid configuration
 * (SPEC "Environments", api-contract §8). The Vitest config pins the local value.
 */
describe('API base resolution', () => {
  it('applies the configured local API origin to the client', () => {
    expect(API_BASE_URL).toBe('http://127.0.0.1:8000');
  });

  it.each<[string, string]>([
    ['http://127.0.0.1:8000', 'http://127.0.0.1:8000'],
    ['  http://127.0.0.1:8000/  ', 'http://127.0.0.1:8000'],
    ['https://kms.example.test', 'https://kms.example.test'],
    ['https://kms.example.test/api/', 'https://kms.example.test/api'],
    ['https://kms.example.test/api//', 'https://kms.example.test/api'],
    ['/', ''],
    ['/api/', '/api'],
  ])('resolves %s without duplicate slashes', (raw, expected) => {
    expect(resolveApiBaseUrl(raw)).toBe(expected);
  });

  it.each<[string, string | undefined]>([
    ['missing value', undefined],
    ['empty value', ''],
    ['blank value', '   '],
    ['protocol-relative host', '//kms.example.test'],
    ['value without a scheme', 'kms.example.test:8000'],
    ['non-http scheme', 'ftp://kms.example.test'],
    ['value with a query string', 'http://kms.example.test/api?x=1'],
    ['value with a fragment', 'http://kms.example.test/api#frag'],
  ])('rejects %s with a configuration error', (_label, raw) => {
    expect(() => resolveApiBaseUrl(raw)).toThrow(/VITE_API_URL/);
  });
});
