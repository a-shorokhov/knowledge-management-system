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
      launchOverview: '/modules/:moduleId/launches/:launchId',
      launchCreate: '/modules/:moduleId/launches/new',
      launchEdit: '/modules/:moduleId/launches/:launchId/edit',
      launchForm: '/modules/:moduleId/launches/:launchId/form',
      launchMaterials: '/modules/:moduleId/launches/:launchId/materials',
      launchNotes: '/modules/:moduleId/launches/:launchId/notes',
      launchReflection: '/modules/:moduleId/launches/:launchId/reflection',
      copyFields: '/modules/:moduleId/launches/:launchId/copy/fields',
      copyMaterials: '/modules/:moduleId/launches/:launchId/copy/materials',
      library: '/library',
      assistant: '/assistant',
      profile: '/profile',
    });
    expect(DEFAULT_LAUNCH_VIEW).toBe('cards');
  });

  it('builds paths from IDs only', () => {
    expect(paths.modules()).toBe('/modules');
    expect(paths.login()).toBe('/login');
    expect(paths.library()).toBe('/library');
    expect(paths.assistant()).toBe('/assistant');
    expect(paths.profile()).toBe('/profile');
    expect(paths.module(12)).toBe('/modules/12');
    expect(paths.launches(12)).toBe('/modules/12?view=cards');
    expect(paths.launches(12, 'table')).toBe('/modules/12?view=table');
    expect(paths.launchOverview(12, 34)).toBe('/modules/12/launches/34');
    expect(paths.launchCreate(12)).toBe('/modules/12/launches/new');
    expect(paths.launchEdit(12, 34)).toBe('/modules/12/launches/34/edit');
    expect(paths.launchForm(12, 34)).toBe('/modules/12/launches/34/form');
    expect(paths.launchMaterials(12, 34)).toBe('/modules/12/launches/34/materials');
    expect(paths.launchNotes(12, 34)).toBe('/modules/12/launches/34/notes');
    expect(paths.launchReflection(12, 34)).toBe('/modules/12/launches/34/reflection');
    expect(paths.copyFields(12, 34)).toBe('/modules/12/launches/34/copy/fields');
    expect(paths.copyMaterials(12, 34)).toBe('/modules/12/launches/34/copy/materials');
  });

  it('keeps every workspace route under the module hierarchy with literal ID-only parameters', () => {
    expect(ROUTES.launchOverview).toBe('/modules/:moduleId/launches/:launchId');
    expect(ROUTES.launchCreate).toBe('/modules/:moduleId/launches/new');
    expect(ROUTES.launchEdit).toBe('/modules/:moduleId/launches/:launchId/edit');
    expect(ROUTES.launchForm).toBe('/modules/:moduleId/launches/:launchId/form');
    expect(ROUTES.launchMaterials).toBe('/modules/:moduleId/launches/:launchId/materials');
    expect(ROUTES.launchNotes).toBe('/modules/:moduleId/launches/:launchId/notes');
    expect(ROUTES.launchReflection).toBe('/modules/:moduleId/launches/:launchId/reflection');

    for (const path of [
      paths.launchOverview(7, 9),
      paths.launchEdit(7, 9),
      paths.launchForm(7, 9),
      paths.launchMaterials(7, 9),
      paths.launchNotes(7, 9),
      paths.launchReflection(7, 9),
    ]) {
      expect(path).toMatch(/^\/modules\/7\/launches\/9(?:\/(?:edit|form|materials|notes|reflection))?$/);
      expect(path).not.toContain('?');
    }

    expect(paths.launchCreate(7)).toMatch(/^\/modules\/7\/launches\/new$/);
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
