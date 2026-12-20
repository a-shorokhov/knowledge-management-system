# KMS frontend

React + TypeScript (strict) + Vite application for KMS.
`SPEC.md` is the product/behavior specification; `../docs/openapi.yaml` is the canonical
OpenAPI 3.1.0 contract (50 operations). The app implements the nine reference screens plus
the core launch workspace (launch create/overview/edit, form design, sections and materials,
notes, reflection), the stored-file Library page with attach-from-library material upload,
the Assistant RAG screen, the generated RTK Query client, server-selected copy with
recovery journal, and the real-backend Vitest/Playwright suite.

## Prerequisites

- Node.js 24, npm 11
- Docker (for the real-backend E2E stack only)
- Playwright Chromium: `npx playwright install chromium`
  (CI on a bare Linux image: `npx playwright install --with-deps chromium`;
  NixOS runs the specs through the flake's `playwright-fhs` sandbox, see below)

The pinned toolchain is `flake.nix`'s frontend shell (Node 24, npm 11, the Playwright FHS
wrapper). Neither Nix nor its packages own the npm dependencies — `frontend/package-lock.json`
does — and every test, typecheck, build and lint gate is a plain `npm` script, so a host
Node 24/npm 11 install without Nix runs the identical commands. The frontend's production
artifact is the static `dist/` bundle from `npm run build`; the root `Dockerfile` builds only
the API image (with `docs/openapi.yaml` copied in for the opt-in runtime validation).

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

The required gate is one recipe chain, also what CI runs:

```bash
nix develop .#frontend --no-update-lock-file --command just fe-install fe-test fe-typecheck fe-build fe-lint
```

`fe-test` is `npm run test -- --run` (single run, no watch); `fe-test-coverage` adds the v8
coverage gate.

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
              AssistantPage, LibraryPage, ProfilePage, NotFoundPage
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
- Error bodies are normalised into `NormalizedApiError` (business envelope, validation
  `detail[]`, transport `detail`, network/parsing) by shape, not status alone.

## Session, token and logout

- The JWT lives in Redux memory plus tab-scoped `sessionStorage` — not `localStorage` and
  not a cookie — and `prepareHeaders` attaches it as `Authorization: Bearer <JWT>` on
  protected calls only. Passwords are never persisted and the token is never logged.
- Any script on the origin can read `sessionStorage`, so an XSS bug could exfiltrate the
  token. That is the deliberate trade-off for surviving a reload without a cookie/CSRF
  surface: server and user text is rendered as React text (never raw HTML) and `VITE_*`
  values stay public and secret-free.
- A reload restores the stored token only after `GET /auth/me` confirms it, so protected
  screens never render from an unverified token; a transient verification failure offers
  retry instead of a false credential error.
- Tokens live `TOKEN_LIFETIME_MINUTES` (server default 30 minutes; the repository
  `.env.example` demonstrates 15). There is no refresh endpoint and no refresh token, so
  expiry simply ends the session.
- Expiry behaves like any protected `401`: the token, account data and RTK Query cache are
  cleared and login is offered with the internal return route preserved. A public login
  `401` stays a form error and keeps the form usable.
- Logout is local: it clears the same client state and replaces the route with `/login`.
  The API keeps no session store, so this is not server-side JWT revocation — a leaked
  token stays valid until it expires.

## Test harness

Vitest + jsdom + React Testing Library + MSW with the real Redux store and generated
endpoints. `src/test/setup.ts` fails any unhandled request, resets MSW handlers, session
storage and timers after each test; `renderWithProviders` creates a per-test store and a
memory router. The suite covers transport/auth/session, modules, launches, the copy
draft/readiness/recovery paths, Library/attach-from-library and Assistant flows, accessibility
and responsive behavior; `TEST_MATRIX.md`
maps requirements and post-review cases to files. `npm run test -- --run` runs 444 tests in
68 files and `npx playwright test --list` lists 74 browser cases in 23 files.
`src/test/transport/contractFixtures.test.ts` also pins the generated surface itself: 50
endpoints, no `listUsers`/`getUser`/`replaceMaterialFile`, and the retained `getMe`,
login/register, update/delete and stored-file/material operations.

## Real-backend E2E stack

The Playwright browser tests live in `e2e/`. The harness starts a
disposable Compose project: PostgreSQL 18 + pgvector (root `compose.yaml`), pinned Garage
(`dxflrs/garage:v2.6.0`, config in `e2e/garage.toml`), a one-shot idempotent
`garage-init` service, the API built from the root Dockerfile (Alembic migrations run
in `app/start.py`), and the background indexing `worker`. The stack uses the
deterministic test-only `AI_PROVIDER=mock` with `AI_ENABLED=true` (no network calls or
real keys), waits for API readiness before starting the worker, binds the API to
`127.0.0.1:18000`, sets `CORS_ORIGINS` = exactly `["http://127.0.0.1:15173"]` and points
S3 at `http://garage:3900` (region `us-east-1`, bucket `kms-e2e`).

Garage's image is built `FROM scratch` — it contains only `/garage`, with no shell, so a
`sh -c` init script or a chained CLI one-liner is impossible. `garage-init` therefore runs
`e2e/garage_init.py` (standard library only) against Garage's admin API on port 3903 and
waits with bounded deadlines: it polls `/v2/GetClusterStatus` until the API answers, assigns
the single-node layout and applies it, waits for `/health` to report the cluster operational
(that endpoint is `503` until the layout exists), then ensures the bucket, imports the fixed
access/secret pair from `e2e/e2e.env` via `ImportKey` and grants read/write/owner. Every step
is an ensure-* operation, so a second `just e2e-up` is a no-op, and the service exits
non-zero without printing any secret if a step or its deadline fails. The `garage`
healthcheck (`/garage status`) only proves the node answers; the cluster-level gate for the
API is `garage-init` completing successfully.

All values come from `e2e/e2e.env` (test-only credentials, disposable project). Playwright
starts Vite on `http://127.0.0.1:15173` with `VITE_API_URL=http://127.0.0.1:18000`
(override both sides with `E2E_API_URL` only if you also change the Compose env).

Run from the repository root (`frontend/`'s parent):

```bash
E2E_ENV=frontend/e2e/e2e.env
E2E_PROJECT=kms-frontend-e2e
COMPOSE="docker compose --env-file $E2E_ENV -p $E2E_PROJECT -f compose.yaml -f frontend/e2e/compose.yaml"

# 1. Start database, Garage, garage init, API and worker (build included).
$COMPOSE up -d --build api garage garage-init worker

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
- Compose logs on failure: `$COMPOSE logs --no-color api worker garage garage-init`.
- Playwright traces/reports, test output and storage state stay out of git.
- `npx playwright test --list` works without a browser download; it only lists the 68
  tests and is not an E2E run. See "Browser execution on NixOS" below for a runnable
  Chromium.
- The seed helper authenticates as `e2e-teacher` with the credentials in
  `e2e/seed/api.ts`; they are independent of the Compose service credentials.

### Browser execution on NixOS

Executing the browser specs needs a Chromium that can start on the host. Plain Linux/CI
installs Playwright's bundled browser with `npx playwright install --with-deps chromium`.
On NixOS that download cannot load its FHS loader and shared libraries, so Playwright runs
inside the flake's `buildFHSEnv` sandbox — `packages.<system>.playwright-fhs` in
`flake.nix`. It supplies the Chromium runtime libraries (`libgbm`, GTK3, NSS/nspr, ALSA,
cups, the X libraries, …) plus Node 24/npm, so the test runner, the browser and the Vite
web server Playwright starts all run in one FHS root. `$HOME` is bound, so Playwright
reuses `~/.cache/ms-playwright`; download the browser once with
`npx playwright install chromium` (the sandbox does not ship a browser build).

Build the wrapper once and run it with an explicit `-c` command:

```bash
nix build .#playwright-fhs
./result/bin/kms-playwright-fhs -c 'cd frontend && npm run e2e'
```

The dev shells export `KMS_PLAYWRIGHT_FHS` pointing at that wrapper and `just fe-e2e` uses
it when set, so the whole flow goes through the recipes:

```bash
nix develop --command just e2e-up              # disposable Compose stack
nix develop --command just fe-e2e-seed         # fixtures
nix develop .#frontend --command just fe-e2e   # 65 Chromium specs inside the sandbox
nix develop --command just e2e-down            # always, including on failure
```

Outside the shells `just fe-e2e` falls back to a plain `npm run e2e`; on non-Nix Linux use
that or the CI Playwright image. Earlier revisions hard-coded a host-specific
`/nix/store/…-kms-playwright-fhs` path — that is legacy, use the flake package instead. No
tracked recipe contains a store path.
