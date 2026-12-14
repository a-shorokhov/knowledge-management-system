import { kmsApi as baseApi } from './baseApi';
import { launchTags, moduleTags } from './cacheTags';
import type {
  DeleteModuleApiArg,
  GetModuleApiArg,
  ListLaunchesApiArg,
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
  storedFileTags,
} from './cacheTags';
export type { KmsTag, KmsTagType } from './cacheTags';
export * from './kmsApi.generated';

/**
 * The generated endpoints carry no tag metadata. This single enhancement keeps
 * cache ownership explicit without a second API instance. A module edit
 * invalidates the module list/detail only; the `list_launches` count entries are
 * deliberately left alone.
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
      providesTags: (_result: unknown, _error: unknown, arg: ListLaunchesApiArg) => [
        launchTags.list(arg.moduleId),
      ],
    },
  },
});
