# Phase F: frontend implementation plan

Sources: [SPEC.md](SPEC.md), [TEST_MATRIX.md](TEST_MATRIX.md), [README.md](README.md), [`../docs/openapi.yaml`](../docs/openapi.yaml) and its companion [API guide](../docs/api-contract.md#7-интеграция-с-макетом-фронтенда).

## Baseline and release conditions

Frozen at `c904cd6` (`Correct unsafe frontend copy test fixtures`) on `feature/kms-frontend`: Vitest **50 files / 297 tests**, **121 passed, 176 expected scaffold failures**, zero skips; Playwright **12 tests in 7 files listed**, not executed at freeze; typecheck clean. D4 is 69 tests with 61 expected scaffold failures (`copyUncertain.test.tsx`: 9). The generated API covers 50 canonical OpenAPI 3.0.3 operations and is fixed.

| Frozen owner / suite (relative to `frontend/`) | Tests / expected failures | F owner and expected failure families |
|---|---:|---|
| `src/test/{transport,auth,router,profile}/` and `src/test/smoke.test.tsx` | 98 / 19 | F02: transport auth, restore/epoch, login/register dialogs and errors, return-route/profile logout. Includes existing env/codegen/type/shape and scaffold guards. |
| All `src/test/modules/` | 25 / 25 | F03: ordered cards/search, read states, fan-out/counts, form/mutation/cache, partial-delete cleanup. |
| All `src/test/launches/` | 52 / 51 | F04: cards/table, view history, validity/ownership, counts, CRUD/date/PATCH, actions, cache and cleanup. |
| `src/test/copy/copy{Draft,Fields,Materials,Selection,SourceGuard,Year}.test.tsx` | 35 / 27 | F05: source/step guards, dynamic year, draft/selection persistence, materials/enrichment and read errors. |
| `src/test/copy/copy{Submit,Uncertain,Reconciliation,Cleanup,Success}.test.tsx` | 34 / 34 | F06: single-flight POST, attempt intent, candidate safety, fresh/known-ID reconciliation, file recovery, one-time success. |
| All `src/test/cross-cutting/` | 53 / 20 | F07: interactive, focus, formatting, mobile/long content, labels and announcement failures; hygiene and matrix guards. F01 also runs the shared-primitives subset early. |
| `e2e/harness.spec.ts` and all `e2e/specs/*.spec.ts` | 12 / not run | F08: 1 harness, 2 auth + 2 session (F02), 2 modules + 1 parent cleanup fault (F03), 3 launches (F04), 1 copy (F05–F06). Browser failures route to the indicated implementation task. |

Fixtures/helpers participate in their directory's suites and remain read-only: `src/test/{setup.ts,server.ts,handlers.ts,renderWithProviders.tsx}` across F01–F07; zone `*Fixtures.tsx`/`locationProbe.tsx` plus `cross-cutting/repositorySources.ts` within their zones; `e2e/specs/support.ts` and `e2e/seed/` in F08. `TEST_MATRIX.md` remains a frozen inventory. There is no unowned `.test.*` or `.spec.*` file.

The corrected D4 cases are intentional safety gates. Material deletion accepts single-file cleanup only for `DELETED_MATERIAL_CLEANUP_FAILED` with the deleted material's own `file_id`; the parent-only `FILE_CLEANUP_FAILED` on a material DELETE is unexpected and triggers a warning, no file DELETE and no success. The parent fault is exercised separately in `e2e/specs/faults.spec.ts`. For uncertain copies, preflight look-alikes remain inconclusive and cannot be adopted/pruned; only matching post-dispatch candidates qualify for explicit confirmation.

## Ordered tasks

One async workflow owns F01 → F02 → F03 → F04 → F05 → F06 → F07 → F08 and the full-gate fix cycles. For every task use a sequential `implementer`/`worker` on `opencode-go/deepseek-v4.1-flash:high`. Paths and focused commands below are relative to `frontend/`; unchanged scaffold exports and accessible names are seams for the frozen tests. Paths listed for integrations are exceptions to ownership for that narrow behavior only. Report exact commands and discovered/pass/fail counts at each handoff.

### F01 — Shared interaction primitives and tokens

- **Depends on:** frozen baseline `c904cd6`. **Owns:** `src/components/{ConfirmDialog,ResourceActions,StatusNotice,ui}/`, `src/styles/`, `src/components/AppShell/AppShell.module.scss`, `src/pages/pages.module.scss` (shared styles). Other tasks consume these primitives; F07 may adjust integration and styles after screens exist.
- Ensure reusable labeled modal/content shell with a trap, initial focus, Escape/pending handling, invoker or optional fallback focus; named cascade confirmation; `ResourceActions` with real menu items and arrow/Enter/Space/Escape/outside handling, trigger state and anchored overlay that stays reachable in scrollers. Field errors use correct label/input/error IDs; `StatusNotice` supports urgent failure and functional retry; keep CSS token fidelity and adaptable widths. Preserve public primitive interfaces used directly by D6 tests.
- **Exit command:** `npm run test -- --run src/test/cross-cutting/focusMenus.test.tsx -t 'moves focus between items|closes on Escape|dismisses on an outside|is a labelled button|opens with|activates the focused item'` and `npm run test -- --run src/test/cross-cutting/focusDialogs.test.tsx -t 'exposes a labelled modal|moves focus into|traps Tab|closes on Escape|keeps a pending|keeps both dialog'`. The surviving-list focus test belongs to F07 after launch deletion exists.

### F02 — Auth, router, shell and profile

- **Depends on:** F01. **Owns:** `src/redux/api/{baseApi,baseQuery}.ts`, `src/redux/{store,index}.ts`, `src/redux/{slices/authSlice,selectors/authSelectors}.ts`, `src/utils/{env,sessionToken,errors,user}.ts`, `src/components/AuthForm/`, `src/components/AppShell/{AppHeader,AppShell,Sidebar,ToastRegion}.tsx`, `src/pages/{LoginPage,ProfilePage,HomePage,NotFoundPage}.tsx`, `src/routes/`, `src/{App,main}.tsx` only as wiring requires. No changes to the generated API or frozen public exports.
- Keep one `createApi` and bearer only for protected calls; keep the narrow login form adapter and error normalization. Route fields by code/`loc`. Successful login verifies `get_me` before rendering protected data, while signed-out route access issues no protected reads. Registration leaves login unauthed, prefills only username and focuses password; failed login never dispatches global logout. Logout/protected `401` clears account UI and cache, replaces with `/login`, and retains a validated internal return path; transient verification errors allow retry. Couple transport and async work to the initiating session (including concurrent 401 and old success), not just the current token after response. Preserve exact public auth state shape and support preloaded test auth; keep any request generation metadata outside that shape. Never persist credentials. Shell links, profile data and route focus honor the spec; search-only view switches don't move focus to a heading.
- **Exit command:** `npm run test -- --run src/test/transport src/test/auth src/test/router src/test/profile src/test/smoke.test.tsx`. Keep both error `422` branches, transport `400`, generated hook wiring and existing token tests green.

### F03 — Modules, shared bounded counts and deletion recovery

- **Depends on:** F01–F02. **Owns:** `src/pages/ModulesPage.tsx`, `src/components/ModuleCard/`, new `src/components/ModuleForm/` if needed, `src/redux/api/{cacheTags,index}.ts`, `src/redux/{slices/uiSlice,selectors/uiSelectors}.ts`, shared new `src/hooks/useBoundedCounts.ts`, `src/hooks/useStoredFileCleanup.ts` as needed, and `src/hooks/index.ts` for exports only. F04 and F06 use the shared count/cleanup interfaces and add only their own cache integrations.
- Render ascending numeric-key cards, accessible independent actions, title/description search with no HTTP per keystroke, first-module/no-match separation, loading and inline/stale-error retry. Use same generated `list_launches` entries as the launch page; bound all secondary count reads to four concurrent requests, dedup by endpoint/ID, retire obsolete queued work. Module create sends required keys; edit sends only changed values; no-write cancel/unchanged. Explicit confirmation names cascade; committed deletion plus `FILE_CLEANUP_FAILED` removes the parent and retries only validated `file_ids`, never the parent. Normal failure keeps the resource. Implement cache tags as enhancement on generated endpoints (no second API); module edit invalidates its module list/detail but not launch count entries. Recovery uses same account and no speculative writes.
- **Exit command:** `npm run test -- --run src/test/modules` (25 tests). E2E follow-up coverage: `e2e/specs/modules.spec.ts` and `e2e/specs/faults.spec.ts` in F08.

### F04 — Launch views, CRUD, common launch validation and cache

- **Depends on:** F01–F03. **Owns:** `src/pages/LaunchesPage.tsx`, `src/components/{LaunchList,LaunchForm}/`, `src/utils/{date,launch}.ts`, `src/redux/api/cacheTags.ts` launch/detail mutations and counts only. Integrate F03's module actions for the module header without creating a duplicate client. Export shared typed launch-form mapping/validation from `src/components/LaunchForm/launchFormValues.ts` for F05.
- Reject invalid route IDs without reads; module or launch-list 404 shows neutral not-found. Sort descending numeric ID; same cached collection/history for cards/table, labeled table scroll region (`tabindex="0"`), contextual actions, dynamic origin/status labels and date-only formatting, no zero/null mixups. Reuse shared count queue and generated `list_materials`/`list_notes` entries. Implement accessible create/edit/delete actions and dialogs; shared launch form supports year/semester choices, custom semester, required/range/cross-date checks, omitted vs explicit-null PATCH, no timezone conversion, server 422 field attribution. Validate merged dates before PATCH and use a thin launch-specific cache integration for mutation outcomes, including copy hook invalidation by the **returned module ID** (required even when the hook is triggered outside the wizard) and parent cleanup split. Do not copy from the list; route to the wizard for the chosen launch and preserve originating view.
- **Exit command:** `npm run test -- --run src/test/launches` (52 tests), plus `npm run test -- --run src/test/cross-cutting/formatting.test.tsx`. E2E follow-up: `e2e/specs/launches.spec.ts` in F08.

### F05 — Copy draft, source guard, fields and material selection

- **Depends on:** F02–F04. **Owns:** `src/pages/CopyLaunchPage.tsx`, `src/components/{CopyFields,CopyMaterials}/`, `src/redux/{slices/copyWizardSlice,selectors/copyWizardSelectors}.ts`, new `src/hooks/useCopyDraft.ts` and `src/utils/copyJournal.ts` as needed for validated account/module/source-scoped draft storage. Hand off that seam to F06 for the attempt record. Consume shared forms from F04; only amend common form validation through the F04 owner/seam (no duplicate DTO rules).
- Keep 07 and 08 as two steps of the same draft; verify account and source belongs to route module, don't read on invalid IDs, show neutral 404/mismatch, restore the original view on cancel. Render source title and disabled as-is tabs; 07 validates and navigates without a POST, 08 allows review but redirects invalid submit to 07. Inline derived year is reviewable and explicit when ambiguous; persist unaltered form text and saved selection on reload. Sort by position/id, enrich labels from file map without blocking, show feedback disabled/not counted, retain or drop choices according to eligibility, don't auto-select/count unseen additions, support all/none and genuine empty/feedback-only/failed-read states. Step navigation and errors use accessible names. Keep credentials and foreign-scope drafts out of UI/store rehydration.
- **Exit command:** `npm run test -- --run src/test/copy/copyDraft.test.tsx src/test/copy/copyFields.test.tsx src/test/copy/copyMaterials.test.tsx src/test/copy/copySelection.test.tsx src/test/copy/copySourceGuard.test.tsx src/test/copy/copyYear.test.tsx` (35 tests). No submission recovery behavior needed before F06.

### F06 — Journaled copy POST, recovery and verified success

- **Depends on:** F04–F05. **Owns:** `src/pages/CopyLaunchPage.tsx` submit/recovery integration, `src/components/CopyMaterials/` recovery presentation or new `src/components/CopyRecovery/`, `src/hooks/useCopyAttempt.ts` (or equivalent dedicated file), `src/utils/copyJournal.ts` attempt record, copy UI state/selector extensions in `src/redux/`, `src/redux/api/cacheTags.ts` material/file/copy hooks as necessary, `src/pages/LaunchesPage.tsx` one-time success reception, `src/components/AppShell/ToastRegion.tsx` only if needed for that handoff. No new transport endpoints.
- Acquire a synchronous single-flight guard; force and await fresh preflight launches, snapshot body/scope/known IDs/time/eligible and selected material IDs, persist intent before POST or stop safely. Dispatch one `copy_launch`; accept a `201` destination only if its ID is a positive safe integer distinct from the source and absent from the preflight IDs, with matching module/provenance and current session. Persist `new_id` before using it. Restore interrupted journal in the same scope without repeating the POST. On ambiguous or malformed/lost outcome, remain `create_uncertain`; only post-dispatch fresh candidates can be confirmable, with evidence checks and explicit user confirmation. Preflight-existing rows are inconclusive; multiple, stale or mismatched rows never trigger deletes. An explicitly confirmed new attempt warns of duplicates and requires the user's independent verification; no empty-list auto-retry.
- For a verified known destination, await a forced post-mutation network read (not a pre-mutation in-flight result), prove identity/provenance/eligibility and currently selected rows, and prune just unselected destination copies sequentially. Stop on unknown/duplicate provenance, wrong scope, `feedback` or selection drift; a failed GET isn't empty. Re-read before resume and after repeated material 404, persist checkpoints, keep unknown cleanup unresolved. Retain only documented cleanup context for the affected material and never request physical deletion of a selected/source file on an unexpected response. Keep in-use protected files and report them; same-session and correct-scope guard before *every* destructive follow-up. Complete only on a fresh exact selected-set comparison with no unresolved cleanup. Invalidate/refresh relevant lists and counts, transition once to table with `copy-success` toast and no replay after reload; list refresh error is read-only recovery, not another copy.
- **Exit command:** `npm run test -- --run src/test/copy src/test/launches/launchesCache.test.tsx` (69 D4 tests and 2 launch-copy cache tests). E2E follow-up: `e2e/specs/copy.spec.ts` in F08.

### F07 — Cross-cutting interaction and design fidelity

- **Depends on:** F01–F06. **Owns:** styling and a11y integration in `src/styles/`, `src/pages/pages.module.scss`, affected component `*.module.scss`; narrow markup/focus/announcement adjustments in the shell, `src/routes/AppRoutes.tsx`, relevant page/component files with named failure evidence. No domain rewrite, no tests/fixtures edits.
- Resolve heading and focus-trap/return regressions (including surviving controls after a confirmed delete), honest error/status announcements, disabled/tab state, untruncated accessible names, contextual buttons, keyboard reachability (including the copy-recovery area), date-only display even outside UTC, and contained overflow. Review all reference states including menus and toast; app matches reference surfaces, layout and breakpoints, with only the documented accessible/contract deviations. Keep labels and input hints stable.
- **Exit command:** `npm run test -- --run src/test/cross-cutting` (53 tests); `npm run typecheck && npm run build && npm run lint`. Record only the known frozen fixture lint warning if it remains. Browser geometry and real keyboard checks are mandatory in the full gate, not inferred from jsdom.

### F08 — Real-backend integration and full gate

- **Depends on:** F01–F07. **Owns:** `frontend/README.md` run instructions if needed and only demonstrated infrastructure repairs in `frontend/{playwright.config.ts,vite.config.ts,e2e/compose.yaml,e2e/e2e.env}`; never change test discovery filters, fixtures, isolated fault behavior, service topology, or assertions to get green. If a browser case fails on product behavior, route a bounded fix to its owning F task. Escalate a backend/image incompatibility that cannot be handled by the documented, approved real-stack setup. No backend/contract edits in a frontend repair task.
- **Exit command:** from `frontend/`, `npx playwright test --list` (12 tests in 7 specs); in the real Docker environment below run `npm run e2e -- e2e/harness.spec.ts e2e/specs` (all 12). Confirm the disposable API is built and migrated, CPU/browser timeout is bounded, MinIO bucket/authenticated fixture seed succeeds, and the tests make real HTTP calls. Keep the one frozen isolated intentional cleanup response interception; never swap in mocks, hit external services, or hide infra errors as test exclusions.

## Workflow and aggregate gate commands

One writer in this worktree at a time; don't spawn another implementation workflow for retries. Before work, verify the branch, diff and freeze SHA `c904cd6`; make no changes outside assigned files without explicit handoff. Each task completes its subset before downstream tasks. After F08, group any failures by owner: D1/F02, D2/F03, D3/F04, D4/F05–F06, D6/F01/F07, environment/F08; route browser failures by actual failed flow. Re-run each affected subset, then the combined gate. At most six repair cycles; new actionable failures, unchanged failures or blockers require an evidence-backed checkpoint, and unresolved contradictions go to the planner/operator, not a weaker assertion. Do not change any frozen spec, test, fixture, generated file, or API contract. Do not skip/focus/mute tests or add test-only branches in application code. Codegen can be run using the pinned command solely to prove deterministic zero drift; a different generated output is a blocker, not a file to hand edit.

From `frontend/` (Node 24/npm 11):

```bash
npm ci
# Each regeneration must match the tracked output byte-for-byte.
npm run gen:api && git diff --exit-code -- src/redux/api/kmsApi.generated.ts
npm run gen:api && git diff --exit-code -- src/redux/api/kmsApi.generated.ts
npm run typecheck
npm run build
npm run test -- --run
npm run test:coverage
npm run lint
npx playwright test --list
npx playwright install chromium
```

Use `npx playwright install --with-deps chromium` on bare Linux CI; on NixOS use the supported FHS/nix-ld shell or the CI Playwright image if Chromium lacks its ELF loader/libraries. Don't misreport browser discovery as execution. From the repository root, use the exact services/env in `README.md` with cleanup on failure (use a clean disposable project; never use root `.env` or an existing deployment):

```bash
(
  set -e
  E2E_ENV=frontend/e2e/e2e.env
  E2E_PROJECT=kms-frontend-e2e
  compose=(docker compose --env-file "$E2E_ENV" -p "$E2E_PROJECT" -f compose.yaml -f frontend/e2e/compose.yaml)
  trap '"${compose[@]}" down -v --remove-orphans' EXIT
  "${compose[@]}" up -d --build api minio bucket-init
  if ! (cd frontend && npm run e2e:seed && npm run e2e); then
    "${compose[@]}" logs --no-color api minio bucket-init
    exit 1
  fi
)
```

The seed command waits for authenticated API readiness and creates disposable data through REST (`text/plain` fixture uploads and feedback). Playwright starts Vite (`127.0.0.1:15173`) with `VITE_API_URL=http://127.0.0.1:18000`; Compose supplies that API port, exact frontend CORS, private MinIO, no worker, `AI_ENABLED=false`. On port collision stop and identify the conflicting process, never use production infrastructure. For manual visual checking reserve a separate disposable run of that stack, seed again, run `VITE_API_URL=http://127.0.0.1:18000 npm run dev` from `frontend/` after Playwright releases the Vite port, then stop Vite and run the same Compose teardown. Capture logs/reports/screenshots outside Git; do not capture credentials or use production records.

## Final acceptance checklist

- [ ] **297/297 Vitest green**, 0 skip/todo; **12/12 Playwright green** against the real backend in a disposable project. Save command exits, counts, coverage report and environment evidence; do not equate any test retries with resolving persistent flakiness.
- [ ] Typecheck/build/lint gate; two identical API regenerations with no tracked drift from the freeze. Frozen tests and fixtures, codegen inputs/config/output, backend and contract unchanged. From repo root: `git diff --exit-code c904cd6 -- frontend/src/test frontend/e2e/specs frontend/e2e/seed frontend/e2e/harness.spec.ts frontend/TEST_MATRIX.md frontend/SPEC.md frontend/rtk-query-codegen.config.ts frontend/scripts/generate-api.ts frontend/src/redux/api/kmsApi.generated.ts docs app alembic`. Check `git status --short --branch` for untracked additions under frozen paths as well.
- [ ] In Chromium compare the **running** app to all nine extracted references at desktop and 360×640: login, modules, launch cards, table, both action menus, copy fields, material list, success/table + toast. Extract archive only into a temporary directory, seed reference-like values, use actual routes/states/keyboard actions, and record one route/state plus desktop/narrow capture or observation per reference. Verify focus return/ARIA and long labels, no page-level horizontal overflow, keyboard-scrollable labeled table, viewport-bounded dialogs, and reachable recovery actions. Record expected differences (username-only login, dynamic year, disabled feedback, stateful success) versus regressions; don't claim fidelity from green tests alone.
- [ ] Stage only explicit reviewed paths, no `git add -A`; preserve tests, archive, `IMPLEMENTATION_PLAN.md`, `.env` and generated file. Commit scoped milestones as `Implement frontend screens` and, if needed, `Fix frontend integration failures`. No unrelated edits or merges. Record hashes and baseline-to-final diff; tear the disposable stack down.

## Phase G handoff

One `reviewer-sol-cpa` on `cpa/gpt-6.2-sol:high` takes the exact freeze/ref, Phase F commits, commands/results, browser trace paths for issues, nine-screen comparison, and known limitations. Review the final implementation against `SPEC.md` and the wire contract rather than treating test green as proof. Prioritize user-visible broken flows, privacy/session races, stale cache reads, double/uncertain POSTs, wrong-destination deletion, selected/shared-file safety, incomplete cleanup and misleading success, errors/navigation and a11y failures likely to block real users. For each actionable finding supply severity, small reproduction, affected files/flow, real impact and whether a frozen check already detects it. If not, propose a focused observable test and the appropriate zone/fixture; distinguish infrastructure from product defects. Phase E's planner (same context) records which proposals justify adding tests and why. Only the approved extension phase can add those tests; after any fixes repeat full gates, without claiming final independent approval of unreviewed changes.
