/**
 * Cache tag skeleton.
 *
 * The generated API defines no automatic tags (`tag: false` in the codegen
 * config) so cache ownership stays explicit in one hand-written place. Entity
 * hooks add `providesTags`/`invalidatesTags` in the implementation phase; the
 * names here are the only accepted tag vocabulary. `src/redux/api/index.ts`
 * applies them to the generated endpoints because the generated file is frozen
 * and this module is imported by the base API itself.
 */
export const KMS_TAG_TYPES = [
  'ModuleList',
  'Module',
  'LaunchList',
  'Launch',
  'MaterialList',
  'SectionList',
  'NoteList',
  'LaunchReflection',
  'StoredFileList',
] as const;

export type KmsTagType = (typeof KMS_TAG_TYPES)[number];

export interface KmsTag {
  type: KmsTagType;
  id?: number;
}

export const moduleTags = {
  list: (): KmsTag => ({ type: 'ModuleList' }),
  detail: (moduleId: number): KmsTag => ({ type: 'Module', id: moduleId }),
};

export const launchTags = {
  /** Launch lists are keyed by module: one `list_launches` cache serves cards and table. */
  list: (moduleId: number): KmsTag => ({ type: 'LaunchList', id: moduleId }),
  detail: (launchId: number): KmsTag => ({ type: 'Launch', id: launchId }),
};

export const sectionTags = {
  list: (launchId: number): KmsTag => ({ type: 'SectionList', id: launchId }),
};

export const materialTags = {
  list: (launchId: number): KmsTag => ({ type: 'MaterialList', id: launchId }),
};

export const noteTags = {
  list: (launchId: number): KmsTag => ({ type: 'NoteList', id: launchId }),
};

export const reflectionTags = {
  detail: (launchId: number): KmsTag => ({ type: 'LaunchReflection', id: launchId }),
};

export const storedFileTags = {
  list: (): KmsTag => ({ type: 'StoredFileList' }),
};
