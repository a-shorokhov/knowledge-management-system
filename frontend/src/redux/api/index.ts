import { kmsApi as baseApi } from './baseApi';
import {
  launchTags,
  materialTags,
  moduleTags,
  noteTags,
  reflectionTags,
  sectionTags,
  storedFileTags,
} from './cacheTags';
import type {
  CopyLaunchApiArg,
  CreateLaunchApiArg,
  CreateMaterialApiArg,
  CreateNoteApiArg,
  CreateSectionApiArg,
  DeleteLaunchApiArg,
  DeleteModuleApiArg,
  GetLaunchApiArg,
  GetLaunchReflectionApiArg,
  GetModuleApiArg,
  LaunchMap,
  LaunchResponse,
  ListLaunchesApiArg,
  ListMaterialsApiArg,
  ListNotesApiArg,
  ListSectionsApiArg,
  UpdateLaunchApiArg,
  UpdateModuleApiArg,
} from './kmsApi.generated';

// The generated module exports the injected API (same instance as `baseApi`), so
// consumers get typed `endpoints` instead of the empty pre-injection definition.
export { kmsApi } from './kmsApi.generated';
export { kmsBaseQuery, serializeLoginRequest } from './baseQuery';
export type { KmsBaseQuery, KmsBaseQueryError } from './baseQuery';
export {
  KMS_TAG_TYPES,
  launchTags,
  materialTags,
  moduleTags,
  noteTags,
  reflectionTags,
  sectionTags,
  storedFileTags,
} from './cacheTags';
export type { KmsTag, KmsTagType } from './cacheTags';
export * from './kmsApi.generated';

/**
 * The generated endpoints carry no tag metadata. This single enhancement keeps
 * cache ownership explicit without a second API instance. A module edit
 * invalidates the module list/detail only; the `list_launches` count entries are
 * deliberately left alone. Launch writes invalidate the launch list by the
 * returned module ID, and `list_materials`/`list_notes` provide the tags the
 * shared count queue reuses.
 */
baseApi.enhanceEndpoints({
  endpoints: {
    listModules: { providesTags: [moduleTags.list()] },
    getModule: {
      providesTags: (_result: unknown, _error: unknown, arg: GetModuleApiArg) => [
        moduleTags.detail(arg.moduleId),
      ],
    },
    createModule: { invalidatesTags: [moduleTags.list()] },
    updateModule: {
      invalidatesTags: (_result: unknown, _error: unknown, arg: UpdateModuleApiArg) => [
        moduleTags.list(),
        moduleTags.detail(arg.moduleId),
      ],
    },
    deleteModule: {
      invalidatesTags: (_result: unknown, _error: unknown, arg: DeleteModuleApiArg) => [
        moduleTags.list(),
        moduleTags.detail(arg.moduleId),
      ],
    },
    listLaunches: {
      // A list also owns the detail tag of every launch it contains, so a launch
      // deletion can invalidate the module list that holds it without the deleting
      // page having to know or still own that list.
      providesTags: (result: LaunchMap | undefined, _error: unknown, arg: ListLaunchesApiArg) => [
        launchTags.list(arg.moduleId),
        ...Object.values(result ?? {}).map((launch) => launchTags.detail(launch.id)),
      ],
    },
    getLaunch: {
      providesTags: (_result: unknown, _error: unknown, arg: GetLaunchApiArg) => [
        launchTags.detail(arg.launchId),
      ],
    },
    createLaunch: {
      invalidatesTags: (_result: unknown, _error: unknown, arg: CreateLaunchApiArg) => [
        launchTags.list(arg.moduleId),
      ],
    },
    updateLaunch: {
      invalidatesTags: (result: LaunchResponse | undefined, _error: unknown, arg: UpdateLaunchApiArg) =>
        result
          ? [launchTags.list(result.module_id), launchTags.detail(arg.launchId)]
          : [launchTags.detail(arg.launchId)],
    },
    deleteLaunch: {
      // The delete payload carries no module ID. Retiring this launch's detail tag
      // also invalidates every cached launch list that provides it, keyed by module,
      // so the deletion stays committed in the cache after the page is left.
      invalidatesTags: (_result: unknown, _error: unknown, arg: DeleteLaunchApiArg) => [
        launchTags.detail(arg.launchId),
        sectionTags.list(arg.launchId),
        materialTags.list(arg.launchId),
        noteTags.list(arg.launchId),
        reflectionTags.detail(arg.launchId),
      ],
    },
    copyLaunch: {
      invalidatesTags: (result: LaunchResponse | undefined, _error: unknown, _arg: CopyLaunchApiArg) =>
        result ? [launchTags.list(result.module_id), launchTags.detail(result.id)] : [],
    },
    listSections: {
      providesTags: (_result: unknown, _error: unknown, arg: ListSectionsApiArg) => [
        sectionTags.list(arg.launchId),
      ],
    },
    createSection: {
      invalidatesTags: (_result: unknown, _error: unknown, arg: CreateSectionApiArg) => [
        sectionTags.list(arg.launchId),
      ],
    },
    listMaterials: {
      providesTags: (_result: unknown, _error: unknown, arg: ListMaterialsApiArg) => [
        materialTags.list(arg.launchId),
      ],
    },
    createMaterial: {
      invalidatesTags: (_result: unknown, _error: unknown, arg: CreateMaterialApiArg) => [
        materialTags.list(arg.launchId),
        storedFileTags.list(),
      ],
    },
    listNotes: {
      providesTags: (_result: unknown, _error: unknown, arg: ListNotesApiArg) => [
        noteTags.list(arg.launchId),
      ],
    },
    createNote: {
      invalidatesTags: (_result: unknown, _error: unknown, arg: CreateNoteApiArg) => [
        noteTags.list(arg.launchId),
      ],
    },
    getLaunchReflection: {
      providesTags: (_result: unknown, _error: unknown, arg: GetLaunchReflectionApiArg) => [
        reflectionTags.detail(arg.launchId),
      ],
    },
    listStoredFiles: {
      providesTags: [storedFileTags.list()],
    },
    createStoredFile: {
      invalidatesTags: [storedFileTags.list()],
    },
  },
});
