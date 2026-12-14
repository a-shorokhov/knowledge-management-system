# KMS frontend

React + TypeScript (strict) + Vite application for the KMS contract-first program.
`SPEC.md` is the product/behavior specification; `../docs/openapi.yaml` is the canonical
OpenAPI 3.0.3 contract. This scaffold provides the shell, layers, generated API client,
test harness and real-backend E2E stack. Screen behavior is implemented in later phases.

## Prerequisites

- Node.js 24, npm 11
- Docker (for the real-backend E2E stack only)
- Playwright Chromium: `npx playwright install chromium`
  (CI on a bare Linux image: `npx playwright install --with-deps chromium`)

## Install and scripts

```bash
npm ci
npm run dev          # Vite on 127.0.0.1:15173 (strict port)
npm run build        # typecheck + production bundle in dist/
npm run preview      # serve the built bundle
npm run typecheck    # tsc for src and for node/e2e tooling
npm run test         # Vitest watch/UI-less runner; `npm run test -- --run` for CI
npm run test:coverage
npm run e2e          # Playwright; starts Vite itself with VITE_API_URL
npm run gen:api      # regenerate src/redux/api/kmsApi.generated.ts
npm run lint
```

## Environment

| File | Purpose |
|---|---|
| `.env.example` | Documented defaults for new checkouts |
| `.env.development` | Local API at `http://127.0.0.1:8000` (root `compose.yaml`) |
| `.env.production` | Same-origin `/` default; override at build time if the API lives elsewhere |

`VITE_*` values are public build-time configuration: never put secrets, tokens, DB
credentials or S3 keys there. A local `.env`/`.env.local` is ignored by git.

`src/utils/env.ts` resolves `VITE_API_URL` once: full `http(s)://` URL or same-origin path,
trailing slashes removed, invalid values fail fast.

## Layers

```text
src/
  assets/     source SVGs copied from the design archive (modul-html-css.zip)
  styles/     design tokens + global SCSS; components use CSS Modules
  pages/      HomePage, LoginPage, ModulesPage, LaunchesPage, CopyLaunchPage,
              ProfilePage, NotFoundPage
  components/ AppShell (header/sidebar/toasts), AuthForm, ModuleCard, LaunchList,
              LaunchForm, CopyFields, CopyMaterials, ResourceActions, ConfirmDialog,
              StatusNotice, ui/ primitives
  redux/      store.ts, index.ts, api/, slices/, selectors/
  routes/     routes.ts (paths/builders) + AppRoutes.tsx (router-agnostic route tree)
  hooks/      typed Redux hooks
  utils/      env, session token, error normalisation, date/launch mapping
  test/       Vitest + RTL + MSW harness (real store, unhandled requests fail)
```

## API client generation

`rtk-query-codegen.config.ts` points at `../docs/openapi.yaml`, injects all 50 operations
into the single hand-written `src/redux/api/baseApi.ts` and emits
`src/redux/api/kmsApi.generated.ts` with React hooks. Never edit generated code, the
contract or the YAML to satisfy tooling.

- `npm run gen:api` runs the pinned `@rtk-query/codegen-openapi` through
  `scripts/generate-api.ts` (its CLI loads `.ts` configs via ts-node, which conflicts with
  this project's bundler module resolution).
- Generation is deterministic: two runs produce byte-identical output, and
  `git diff --exit-code -- src/redux/api/kmsApi.generated.ts` must stay clean.
- The login operation is declared `application/x-www-form-urlencoded`, but the generator
  emits a plain object body. `src/redux/api/baseQuery.ts` rewrites only that request with a
  typed URL-encoded adapter and the explicit form content type; no transport endpoint is
  hand-written.
- `src/redux/api/cacheTags.ts` owns the tag vocabulary. The generated endpoints declare no
  automatic tags so cache ownership stays explicit.
- JWT is attached in `prepareHeaders`; a protected `401` clears the tab-scoped token and
  session state. Error bodies are normalised into `NormalizedApiError` (business envelope,
  validation `detail[]`, transport `detail`, network/parsing) by shape, not status alone.

## Test harness

Vitest + jsdom + React Testing Library + MSW with the real Redux store and generated
endpoints. `src/test/setup.ts` fails any unhandled request, resets MSW handlers, session
storage and timers after each test; `renderWithProviders` creates a per-test store and a
memory router. The single scaffold smoke test proves router + shell render and that a
generated endpoint round-trips through the store middleware against MSW.

## Real-backend E2E stack

The Playwright browser tests live in `e2e/` (added in the test phase). The harness starts a
disposable Compose project: PostgreSQL 18 + pgvector (root `compose.yaml`), pinned MinIO
(`bitnamilegacy/minio:2025.4.22`), a one-shot idempotent bucket initializer, and the API
built from the root Dockerfile (Alembic migrations run in `app/start.py`). `AI_ENABLED=false`,
no worker, API bound to `127.0.0.1:18000`, `CORS_ORIGINS` = exactly
`["http://127.0.0.1:15173"]`, S3 pointed at `http://minio:9000`.

MinIO's entrypoint stops the server once after its own setup phase, so its healthcheck can
go green just before that stop. `bucket-init` therefore retries the idempotent alias and
bucket creation in a bounded loop instead of failing on the first refused connection;
exhausting the loop still exits non-zero so the API never starts without its bucket.

All values come from `e2e/e2e.env` (test-only credentials, disposable project). Playwright
starts Vite on `http://127.0.0.1:15173` with `VITE_API_URL=http://127.0.0.1:18000`
(override both sides with `E2E_API_URL` only if you also change the Compose env).

Run from the repository root (`frontend/`'s parent):

```bash
E2E_ENV=frontend/e2e/e2e.env
E2E_PROJECT=kms-frontend-e2e
COMPOSE="docker compose --env-file $E2E_ENV -p $E2E_PROJECT -f compose.yaml -f frontend/e2e/compose.yaml"

# 1. Start database, MinIO, bucket init and API (build included).
$COMPOSE up -d --build api minio bucket-init

# 2. Wait for readiness with a successful authenticated read and seed fixtures.
cd frontend && npm run e2e:seed

# 3. Run browser tests (Vite is started by Playwright).
npm run e2e

# 4. Tear down the disposable project, including volumes. Always run this,
#    also on failure; never against a non-disposable project name.
cd ..
$COMPOSE down -v --remove-orphans
```

`npm run e2e:seed` polls with a bounded deadline (no fixed sleeps): it registers the E2E
user (idempotent), logs in, verifies `GET /auth/me`, then creates a module, a source launch,
two sections and three `text/plain` materials (one `feedback`). It prints the created IDs as
JSON for assertions.

Notes:

- Ports are fixed and strict: occupying `15173` or `18000` fails instead of shifting.
- Readiness requires a successful authenticated read; `/docs` returning 200 is not enough.
- Compose logs on failure: `$COMPOSE logs --no-color api minio bucket-init`.
- Playwright traces/reports, test output and storage state stay out of git.
- `npx playwright test --list` works without a browser download; it only lists the 12
  tests and is not an E2E run. See "Browser execution on NixOS" below for a runnable
  Chromium.
- The seed helper authenticates as `e2e-teacher` with the credentials in
  `e2e/seed/api.ts`; they are independent of the Compose service credentials.

### Browser execution on NixOS

Executing the browser specs needs a Chromium that can start on the host. Plain Linux/CI
installs Playwright's bundled browser with `npx playwright install --with-deps chromium`.
On NixOS that download cannot load its FHS loader and shared libraries, so Playwright must
run inside a `buildFHSEnv` wrapper that provides `libgbm`, GTK, NSS, ALSA and the X
libraries.

The working wrapper on this host is
`/nix/store/ck5c1xpcph6ljxzhl1ngwppbhmm6x938-kms-playwright-fhs/bin/kms-playwright-fhs`;
the older `/nix/store/9cdd613988w9qg39y1brnva2xn2b9ljx-kms-playwright-fhs` build cannot
load `libgbm.so.1` and must not be used. With the Compose stack up and seeded, execute the
specs from the repository root as:

```bash
/nix/store/ck5c1xpcph6ljxzhl1ngwppbhmm6x938-kms-playwright-fhs/bin/kms-playwright-fhs \
  -c 'cd frontend && npm run e2e'
```

The store hash is host-specific: rebuild the wrapper with the same package list on another
NixOS machine, or use the CI Playwright image. Report only commands that actually started
Chromium as executed E2E runs; `--list` output proves discovery alone.

## Not implemented in the scaffold

Screens render the design shell, route structure, form primitives and stable accessible
names/test ids only. Data loading, mutations, dialogs, menus, copy-wizard orchestration,
recovery journals, cache invalidation and validation are implemented in later phases; the
scaffold contains no fabricated API behavior and no hand-written transport endpoints.
