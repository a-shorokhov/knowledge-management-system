/** Wire shapes used by the seed helper (subset of docs/openapi.yaml). */
export interface SeedUser {
  id: number;
  username: string;
  email: string;
}

export interface SeedToken {
  access_token: string;
  token_type: string;
}

export interface SeedModule {
  id: number;
  owner_id: number;
  title: string;
  description: string;
  created_at: string;
  updated_at: string;
}

export interface SeedLaunch {
  id: number;
  module_id: number;
  title: string;
  description: string;
  year: number;
  semester: string;
  status: 'draft' | 'active' | 'completed';
  copied_from_launch_id: number | null;
  starts_on: string | null;
  ends_on: string | null;
  participant_count: number | null;
  changes_summary: string | null;
  changes_reason: string | null;
  created_at: string;
  updated_at: string;
}

export interface SeedSection {
  id: number;
  launch_id: number;
  title: string;
  description: string | null;
  position: number;
}

export interface SeedMaterial {
  id: number;
  launch_id: number;
  stored_file_id: number;
  title: string;
  position: number;
  kind: 'plan' | 'presentation' | 'assignment' | 'reading' | 'feedback' | 'other';
  copied_from_material_id: number | null;
}

export interface SeedSession {
  token: string;
  user: SeedUser;
}
