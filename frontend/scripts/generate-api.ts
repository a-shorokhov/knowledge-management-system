/**
 * `npm run gen:api` entry point.
 *
 * The codegen CLI loads `.ts` configs through ts-node's CommonJS hook, which
 * conflicts with this project's bundler module resolution. This runner calls the
 * same pinned generator API with the committed config file instead, so the
 * contract-to-client pipeline stays one command with identical output.
 */
import { generateEndpoints, parseConfig } from '@rtk-query/codegen-openapi';

import configFile from '../rtk-query-codegen.config';

async function main(): Promise<void> {
  for (const config of parseConfig(configFile)) {
    console.log(`Generating ${config.outputFile}`);
    await generateEndpoints(config);
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
