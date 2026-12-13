import { DEFAULT_SEED_CONFIG, seedWorkspace, waitForApiReady, SeedApiError } from './api';

interface CliOptions {
  apiUrl: string;
}

function parseArgs(argv: string[]): CliOptions {
  const options: CliOptions = { apiUrl: DEFAULT_SEED_CONFIG.apiUrl };

  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === '--api' && argv[index + 1]) {
      options.apiUrl = argv[index + 1] as string;
      index += 1;
    }
  }

  return options;
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  const config = { ...DEFAULT_SEED_CONFIG, apiUrl: options.apiUrl };
  const session = await waitForApiReady(config);
  const workspace = await seedWorkspace(config);

  console.log(
    JSON.stringify(
      {
        apiUrl: config.apiUrl,
        user: session.user,
        module: workspace.module,
        launch: workspace.launch,
        sections: workspace.sections,
        materials: workspace.materials,
      },
      null,
      2,
    ),
  );
}

main().catch((error: unknown) => {
  if (error instanceof SeedApiError) {
    console.error(`Seed failed: ${error.message}`, JSON.stringify(error.body));
  } else {
    console.error(error);
  }

  process.exitCode = 1;
});
