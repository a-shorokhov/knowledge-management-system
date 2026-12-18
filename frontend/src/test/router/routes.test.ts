import { describe, expect, it } from 'vitest';

import {
  DEFAULT_LAUNCH_VIEW,
  ROUTES,
  parseLaunchView,
  parseRouteId,
  paths,
} from '../../routes/routes';

describe('route table', () => {
  it('matches the documented screen routes', () => {
    expect(ROUTES).toEqual({
      home: '/',
      login: '/login',
      modules: '/modules',
      module: '/modules/:moduleId',
      copyFields: '/modules/:moduleId/launches/:launchId/copy/fields',
      copyMaterials: '/modules/:moduleId/launches/:launchId/copy/materials',
      profile: '/profile',
    });
    expect(DEFAULT_LAUNCH_VIEW).toBe('cards');
  });

  it('builds paths from IDs only', () => {
    expect(paths.modules()).toBe('/modules');
    expect(paths.login()).toBe('/login');
    expect(paths.profile()).toBe('/profile');
    expect(paths.module(12)).toBe('/modules/12');
    expect(paths.launches(12)).toBe('/modules/12?view=cards');
    expect(paths.launches(12, 'table')).toBe('/modules/12?view=table');
    expect(paths.copyFields(12, 34)).toBe('/modules/12/launches/34/copy/fields');
    expect(paths.copyMaterials(12, 34)).toBe('/modules/12/launches/34/copy/materials');
  });
});

describe('route parameter parsing', () => {
  it.each<[string, number | null]>([
    ['1', 1],
    ['42', 42],
    ['9007199254740991', 9007199254740991],
    ['0', null],
    ['-3', null],
    ['1.5', null],
    ['abc', null],
    ['', null],
    ['9007199254740992', null],
    ['12abc', null],
  ])('parses %s as %s', (raw, expected) => {
    expect(parseRouteId(raw)).toBe(expected);
  });

  it('rejects a missing parameter', () => {
    expect(parseRouteId(undefined)).toBeNull();
  });

  it('accepts only the reloadable launch views', () => {
    expect(parseLaunchView('table')).toBe('table');
    expect(parseLaunchView('cards')).toBe('cards');
    expect(parseLaunchView(null)).toBe('cards');
    expect(parseLaunchView('list')).toBe('cards');
  });
});
