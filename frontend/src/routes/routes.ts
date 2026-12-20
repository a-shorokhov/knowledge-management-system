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
} as const;

export const DEFAULT_LAUNCH_VIEW: LaunchView = 'cards';

export const paths = {
  home: () => ROUTES.home,
  login: () => ROUTES.login,
  modules: () => ROUTES.modules,
  module: (moduleId: number | string) => `/modules/${String(moduleId)}`,
  launches: (moduleId: number | string, view: LaunchView = DEFAULT_LAUNCH_VIEW) =>
    `/modules/${String(moduleId)}?view=${view}`,
  launchOverview: (moduleId: number | string, launchId: number | string) =>
    `/modules/${String(moduleId)}/launches/${String(launchId)}`,
  launchCreate: (moduleId: number | string) => `/modules/${String(moduleId)}/launches/new`,
  launchEdit: (moduleId: number | string, launchId: number | string) =>
    `/modules/${String(moduleId)}/launches/${String(launchId)}/edit`,
  launchForm: (moduleId: number | string, launchId: number | string) =>
    `/modules/${String(moduleId)}/launches/${String(launchId)}/form`,
  launchMaterials: (moduleId: number | string, launchId: number | string) =>
    `/modules/${String(moduleId)}/launches/${String(launchId)}/materials`,
  launchNotes: (moduleId: number | string, launchId: number | string) =>
    `/modules/${String(moduleId)}/launches/${String(launchId)}/notes`,
  launchReflection: (moduleId: number | string, launchId: number | string) =>
    `/modules/${String(moduleId)}/launches/${String(launchId)}/reflection`,
  copyFields: (moduleId: number | string, launchId: number | string) =>
    `/modules/${String(moduleId)}/launches/${String(launchId)}/copy/fields`,
  copyMaterials: (moduleId: number | string, launchId: number | string) =>
    `/modules/${String(moduleId)}/launches/${String(launchId)}/copy/materials`,
  library: () => ROUTES.library,
  assistant: () => ROUTES.assistant,
  profile: () => ROUTES.profile,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/**
 * Only a validated internal protected location may be honored after login.
 * Anything else — an external, protocol-relative or login location — falls back
 * to the module area.
 */
export function resolveReturnPath(state: unknown): string {
  const from = (state as { from?: unknown } | null | undefined)?.from;
  const candidate = isRecord(from)
    ? `${typeof from.pathname === 'string' ? from.pathname : ''}${
        typeof from.search === 'string' ? from.search : ''
      }`
    : typeof from === 'string'
      ? from
      : '';

  if (!candidate.startsWith('/') || candidate.startsWith('//')) {
    return paths.modules();
  }

  if (candidate === paths.login() || candidate.startsWith(`${paths.login()}?`)) {
    return paths.modules();
  }

  return candidate;
}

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
