import { createApi } from '@reduxjs/toolkit/query/react';

import { kmsBaseQuery } from './baseQuery';
import { KMS_TAG_TYPES } from './cacheTags';

/**
 * The single hand-written API definition. Transport endpoints are generated into
 * `kmsApi.generated.ts`; this file only owns the reducer path, base query and the
 * tag vocabulary.
 */
export const kmsApi = createApi({
  reducerPath: 'kmsApi',
  baseQuery: kmsBaseQuery,
  tagTypes: KMS_TAG_TYPES,
  endpoints: () => ({}),
});
