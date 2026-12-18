import type { ConfigFile } from '@rtk-query/codegen-openapi';

const config: ConfigFile = {
  schemaFile: '../docs/openapi.yaml',
  apiFile: './src/redux/api/baseApi.ts',
  apiImport: 'kmsApi',
  outputFile: './src/redux/api/kmsApi.generated.ts',
  exportName: 'kmsApi',
  hooks: true,
  tag: false,
  unionUndefined: false,
};

export default config;
