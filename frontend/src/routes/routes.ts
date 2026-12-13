/**
 * Route paths and builders. Route parameters carry IDs only; server values never
 * travel in query strings except the reloadable launch view switch.
 */
export type LaunchView = 'cards' | 'table';

export const ROUTES = {
  home: '/',
  login: '/login',
  modules: '/modules',
  module: '/modules/:moduleId',
  copyFields: '/modules/:moduleId/launches/:launchId/copy/fields',
  copyMaterials: '/modules/:moduleId/launches/:launchId/copy/materials',
  profile: '/profile',
} as const;

export const DEFAULT_LAUNCH_VIEW: LaunchView = 'cards';

export const paths = {
  home: () => ROUTES.home,
  login: () => ROUTES.login,
  modules: () => ROUTES.modules,
  module: (moduleId: number | string) => `/modules/${String(moduleId)}`,
  launches: (moduleId: number | string, view: LaunchView = DEFAULT_LAUNCH_VIEW) =>
    `/modules/${String(moduleId)}?view=${view}`,
  copyFields: (moduleId: number | string, launchId: number | string) =>
    `/modules/${String(moduleId)}/launches/${String(launchId)}/copy/fields`,
  copyMaterials: (moduleId: number | string, launchId: number | string) =>
    `/modules/${String(moduleId)}/launches/${String(launchId)}/copy/materials`,
  profile: () => ROUTES.profile,
};

/** Reads the reloadable `?view=` switch; anything unknown falls back to cards. */
export function parseLaunchView(value: string | null): LaunchView {
  return value === 'table' ? 'table' : DEFAULT_LAUNCH_VIEW;
}

/** Route IDs must be positive safe integers; anything else must not hit the API. */
export function parseRouteId(value: string | undefined): number | null {
  if (!value || !/^\d+$/.test(value)) {
    return null;
  }

  const parsed = Number(value);

  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}
