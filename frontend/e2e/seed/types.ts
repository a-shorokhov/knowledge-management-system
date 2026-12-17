/** Wire shapes used by the seed helper (subset of docs/openapi.yaml v3). */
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

export interface SeedStoredFileSummary {
  id: number;
  original_filename: string;
  mime_type: string;
  size_bytes: number;
}

export interface SeedStoredFile {
  id: number;
  original_filename: string;
  mime_type: string;
  size_bytes: number;
  usage_count: number;
  uploaded_by_id: number;
  deletion_pending: boolean;
  indexing_status: 'pending' | 'processing' | 'ready' | 'failed';
  indexing_error_code: string | null;
  indexed_at: string | null;
  created_at: string;
}

export type SeedMaterialKind = 'plan' | 'presentation' | 'assignment' | 'reading' | 'feedback' | 'other';

export interface SeedMaterial {
  id: number;
  launch_id: number;
  section_id: number | null;
  stored_file_id: number;
  file: SeedStoredFileSummary;
  title: string;
  description: string | null;
  position: number;
  kind: SeedMaterialKind;
  copied_from_material_id: number | null;
  created_at: string;
  updated_at: string;
}

export interface SeedStoredFileReference {
  module_id: number;
  module_title: string;
  launch_id: number;
  launch_title: string;
  material_id: number;
  material_title: string;
}

export type SeedNotePriority = 'low' | 'medium' | 'high';
export type SeedNoteStatus = 'open' | 'in_progress' | 'done';

export interface SeedNote {
  id: number;
  launch_id: number;
  material_id: number | null;
  section_id: number | null;
  author_id: number;
  title: string;
  content: string;
  problem_or_practice: string | null;
  proposed_solution: string | null;
  priority: SeedNotePriority;
  status: SeedNoteStatus;
  created_at: string;
  updated_at: string;
}

export interface SeedDesignPassport {
  category?: string;
  module_type?: 'project' | 'non_project' | 'mixed';
  annotation?: string;
  target_audience?: string;
  duration_weeks?: number;
  duration_academic_hours?: number;
  delivery_format?: 'offline' | 'online' | 'mixed';
  language?: string;
  planned_capacity?: number;
}

export interface SeedDesignConcept {
  relevance?: string;
  goal?: string;
  learning_outcomes?: string[];
  prerequisites?: string;
  success_criteria?: string;
}

export interface SeedDesignStage {
  position?: number;
  student_activity?: string;
  intermediate_result?: string;
}

export interface SeedDesignProject {
  task?: string;
  context?: string;
  partner?: string | null;
  expected_output?: string;
  work_format?: 'individual' | 'team' | 'mixed';
  stages?: SeedDesignStage[];
}

export interface SeedLaunchDesignData {
  passport?: SeedDesignPassport;
  educational_concept?: SeedDesignConcept;
  project?: SeedDesignProject;
}

export interface SeedLaunchDesign {
  launch_id: number;
  template_version: 1;
  data: SeedLaunchDesignData;
  created_at: string | null;
  updated_at: string | null;
}

export interface SeedLaunchReflection {
  launch_id: number;
  what_went_well: string | null;
  recurring_problems: string | null;
  materials_to_update: string | null;
  decisions_to_keep: string | null;
  created_at: string | null;
  updated_at: string | null;
}

export interface SeedDownloadResponse {
  url: string;
  expires_in: number;
}

export interface SeedSession {
  token: string;
  user: SeedUser;
}
