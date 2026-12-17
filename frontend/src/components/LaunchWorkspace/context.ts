import { createContext, useContext } from 'react';

import type { LaunchResponse } from '../../redux/api';

export interface LaunchWorkspaceContextValue {
  moduleId: number;
  launch: LaunchResponse;
}

export const LaunchWorkspaceContext = createContext<LaunchWorkspaceContextValue | null>(null);

/** Shared launch workspace context for every workspace tab page (including P5 content). */
export function useLaunchWorkspace(): LaunchWorkspaceContextValue {
  const context = useContext(LaunchWorkspaceContext);

  if (!context) {
    throw new Error('useLaunchWorkspace must be used inside the launch workspace layout');
  }

  return context;
}
