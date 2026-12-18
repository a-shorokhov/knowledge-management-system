import {
  MaterialsWorkspace,
  NotesWorkspace,
  ReflectionWorkspace,
} from '../components/WorkspaceContent';

/**
 * P5 workspace content tabs mounted under the shared LaunchWorkspaceLayout.
 * Routes and the shared launch context remain unchanged.
 */
export function LaunchMaterialsPage() {
  return <MaterialsWorkspace />;
}

export function LaunchNotesPage() {
  return <NotesWorkspace />;
}

export function LaunchReflectionPage() {
  return <ReflectionWorkspace />;
}
