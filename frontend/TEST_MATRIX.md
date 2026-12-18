# Frontend test matrix (Phase D freeze)

Frozen test inventory for `frontend/`. Tests target the user-visible contract in
[`SPEC.md`](SPEC.md) and the wire contract in [`../docs/openapi.yaml`](../docs/openapi.yaml)
/ [`../docs/api-contract.md`](../docs/api-contract.md) §7. Implementation is still the C
scaffold, so a test that asserts unimplemented behavior fails by name; every such failure is
listed as an expected pre-implementation failure. No test is skipped, focused or snapshot-only.

Scope of this document: the nine reference screens, the supporting flows agreed in SPEC.md,
the D1–D6 zone ownership, the exact commands, fixture ownership, the measured frozen baseline
and the checks that cannot run in jsdom.

## Screen coverage

| Reference | Route / state | Unit tests | Browser E2E | Fixture owner | Expected pre-implementation failures |
|---|---|---|---|---|---|
| 01-login.html | `/login` | `src/test/auth/loginUi.test.tsx`, `src/test/cross-cutting/screenLabels.test.tsx`, `src/test/cross-cutting/announcements.test.tsx` | `e2e/specs/auth.spec.ts` | D1 (login fixtures), D6 (labels) | login submit/error/registration flow, field-error announcements |
| 02-modules.html | `/modules` | `src/test/modules/modulesList.test.tsx`, `src/test/modules/moduleForms.test.tsx`, `src/test/modules/moduleDelete.test.tsx`, `src/test/modules/moduleCounts.test.tsx`, `src/test/modules/moduleCache.test.tsx`, `src/test/cross-cutting/narrowViewport.test.tsx`, `src/test/cross-cutting/announcements.test.tsx` | `e2e/specs/modules.spec.ts` | D2 (`src/test/modules/moduleFixtures.tsx`), D6 (`src/test/cross-cutting/a11yFixtures.tsx`) | cards, counts, dialogs, delete confirmation, read-error retry |
| 03-launches-cards.html | `/modules/:moduleId?view=cards` | `src/test/launches/launchesCards.test.tsx`, `src/test/launches/launchesCounts.test.tsx`, `src/test/launches/launchesActionsMenu.test.tsx`, `src/test/cross-cutting/narrowViewport.test.tsx` | `e2e/specs/launches.spec.ts` | D3 (`src/test/launches/launchFixtures.tsx`) | rows, counts, per-card actions |
| 04-launches-table.html | `/modules/:moduleId?view=table` | `src/test/launches/launchesTable.test.tsx`, `src/test/launches/launchesViewHistory.test.tsx`, `src/test/cross-cutting/focusRoutes.test.tsx`, `src/test/cross-cutting/formatting.test.tsx` | `e2e/specs/launches.spec.ts` | D3, D6 | table rendering, scroll region, timezone-safe dates |
| 05-launch-menu-cards.html | open card menu | `src/test/launches/launchesActionsMenu.test.tsx`, `src/test/cross-cutting/focusMenus.test.tsx` | `e2e/specs/launches.spec.ts`, `e2e/specs/copy.spec.ts` | D3, D6 | menu items, keyboard navigation, Escape/outside dismissal |
| 06-launch-menu-table.html | open row menu | `src/test/launches/launchesActionsMenu.test.tsx`, `src/test/launches/launchesTable.test.tsx`, `src/test/cross-cutting/focusMenus.test.tsx`, `src/test/cross-cutting/focusDialogs.test.tsx` | `e2e/specs/launches.spec.ts` | D3, D6 | row menu, dialog focus trap, focus restore after deletion |
| 07-copy-launch-fields.html | `/modules/:moduleId/launches/:launchId/copy/fields` | `src/test/copy/copyFields.test.tsx`, `src/test/copy/copyDraft.test.tsx`, `src/test/copy/copyYear.test.tsx`, `src/test/cross-cutting/screenLabels.test.tsx` | `e2e/specs/copy.spec.ts` | D4 (`src/test/copy/copyFixtures.tsx`), D6 | read-only source prefill, tabs, year fallback, no POST from 07 |
| 08-copy-launch-materials.html | `/modules/:moduleId/launches/:launchId/copy/materials` | `src/test/copy/copyMaterials.test.tsx`, `src/test/copy/copySelection.test.tsx`, `src/test/copy/copySubmit.test.tsx`, `src/test/cross-cutting/narrowViewport.test.tsx` | `e2e/specs/copy.spec.ts` | D4, D6 | material rows, feedback exclusion, recovery controls at 360 px |
| 09-copy-created.html | return to `/modules/:moduleId?view=table` with one-time success | `src/test/copy/copySuccess.test.tsx`, `src/test/copy/copyReconciliation.test.tsx`, `src/test/cross-cutting/announcements.test.tsx` | `e2e/specs/copy.spec.ts` | D4, D6 | verified success, single toast, polite announcement |
| shell (`AppShell`, sidebar, account control) | all protected routes | `src/test/router/guard.test.tsx`, `src/test/cross-cutting/screenLabels.test.tsx` | `e2e/specs/session.spec.ts` | D1, D6 | none (shell exists in scaffold); disabled sidebar entries pass |
| `/profile` | `ProfilePage` | `src/test/profile/profile.test.tsx`, `src/test/auth/sessionEnd.test.ts` | `e2e/specs/session.spec.ts` | D1 | logout clearing protected cache/return route |
| `/` redirect, `/login` redirect, unknown route | router states | `src/test/router/guard.test.tsx`, `src/test/router/routes.test.ts`, `src/test/cross-cutting/focusRoutes.test.tsx` | `e2e/specs/session.spec.ts` | D1, D6 | route-change focus on the main heading |

## Requirement coverage

Legend: **PP** = expected pre-implementation failure (placeholder behavior), **G** = guard that
already passes on the scaffold and must keep passing. Every row is exercised with the real
generated hooks, real store/middleware and MSW at the HTTP boundary.

### Scope, routes and screens (SPEC.md "Routes and screens")

| Requirement | Tests | Owner | State |
|---|---|---|---|
| Nine screens, one shell, only «Модули» active in the module area | `src/test/cross-cutting/screenLabels.test.tsx`, `src/test/router/guard.test.tsx` | D6, D1 | G |
| Invalid route IDs (not positive safe integers) must not issue API calls | `src/test/router/routes.test.ts`, `src/test/launches/launchesNotFound.test.tsx`, `src/test/copy/copySourceGuard.test.tsx` | D1, D3, D4 | G (ID parsing), PP (screen behavior) |
| Missing/foreign IDs show neutral «Не найдено» with a return link | `src/test/launches/launchesNotFound.test.tsx`, `src/test/copy/copySourceGuard.test.tsx` | D3, D4 | PP |
| `/` redirects to `/modules`; guard redirects signed-out access to `/login`; validated internal return location | `src/test/router/guard.test.tsx`, `src/test/router/routes.test.ts` | D1 | PP (return-location restore) |
| Authenticated `/login` visit redirects to modules after session verification | `src/test/router/guard.test.tsx`, `src/test/cross-cutting/focusRoutes.test.tsx` | D1, D6 | PP (focus) |
| `/profile` shows username/email from `get_me` and «Выйти» | `src/test/profile/profile.test.tsx` | D1 | G |
| Unknown routes render a local not-found state | `src/test/router/guard.test.tsx` | D1 | G |
| Copy source must belong to the URL module before the wizard is enabled | `src/test/copy/copySourceGuard.test.tsx` | D4 | PP |
| View switch is reloadable, responds to Back/Forward, does not refetch on view change | `src/test/launches/launchesViewHistory.test.tsx`, `src/test/cross-cutting/focusRoutes.test.tsx` | D3, D6 | PP (history), G (link semantics) |

### Visual and interaction rules (SPEC.md "Visual and interaction rules")

| Requirement | Tests | Owner | State |
|---|---|---|---|
| Reference palette/tokens/geometry, nine rendered states vs the design at desktop | Manual design comparison (see "Manual and browser checks"); no automated assertion | D6/F | not automatable in jsdom |
| Shell 240 px desktop, ≤960 px and ≤720 px breakpoints; table scrolls inside a labelled region | `src/test/cross-cutting/narrowViewport.test.tsx` (region `tabindex=0`, labelled), CSS/media rules manual | D6 | PP (region) |
| Dialog stays in the viewport and recovery controls are reachable at 360 px | `src/test/cross-cutting/narrowViewport.test.tsx` | D6 | PP |
| Keyboard-operable controls instead of hover-only actions | `src/test/cross-cutting/focusMenus.test.tsx`, `src/test/cross-cutting/focusDialogs.test.tsx`, `src/test/cross-cutting/narrowViewport.test.tsx` | D6 | PP |
| Read states: skeletons + labelled loading, inline error + «Повторить», stale content on failed refresh, count `—` | `src/test/modules/modulesList.test.tsx`, `src/test/modules/moduleCounts.test.tsx`, `src/test/launches/launchesReadStates.test.tsx`, `src/test/cross-cutting/announcements.test.tsx` | D2, D3, D6 | PP |
| Mutations keep values, block repeat submission, show inline field/form errors; toasts are supplementary | `src/test/modules/moduleForms.test.tsx`, `src/test/launches/launchesCreateForm.test.tsx`, `src/test/copy/copySubmit.test.tsx`, `src/test/cross-cutting/announcements.test.tsx` | D2, D3, D4, D6 | PP |
| Labeled native fields, `aria-invalid`/`aria-describedby`, focus first invalid field, urgent `role="alert"`, polite success | `src/test/cross-cutting/screenLabels.test.tsx`, `src/test/cross-cutting/announcements.test.tsx` | D6 | G (labels/alert wiring), PP (validation focus) |
| Route changes move focus to the main heading; local toggles retain focus | `src/test/cross-cutting/focusRoutes.test.tsx` | D6 | PP (heading), G (toggle) |
| Menus: `aria-expanded`, Enter/Space, arrows, Escape, outside click, trigger-focus restore | `src/test/cross-cutting/focusMenus.test.tsx` | D6 | G (toggle/Enter/Space), PP (arrows/Escape/outside) |
| Dialogs: labeled modal, focus trap, focus restore to invoker or surviving list control | `src/test/cross-cutting/focusDialogs.test.tsx` | D6 | G (labels), PP (trap/restore) |
| Destructive confirmation names the resource and cascade scope; «Отмена» makes no request | `src/test/cross-cutting/focusDialogs.test.tsx`, `src/test/modules/moduleDelete.test.tsx`, `src/test/launches/launchesDelete.test.tsx` | D6, D2, D3 | G (copy semantics), PP (cascade content) |
| View switches use accessible links with current-state semantics; wizard tabs are step links | `src/test/cross-cutting/focusRoutes.test.tsx`, `src/test/cross-cutting/screenLabels.test.tsx` | D6 | G |
| Stable test IDs (`module-card-{id}`, `launch-row-{id}`, `copy-material-{id}`, `copy-recovery`, …) and contextual action names | `src/test/cross-cutting/narrowViewport.test.tsx`, all zone tests | D6 + all | PP (where rows are missing), G (existing IDs) |

### Frontend layers and API integration (SPEC.md "UI operations and data")

| Requirement | Tests | Owner | State |
|---|---|---|---|
| `VITE_API_URL` base resolution, bearer on protected calls, URL-encoded public login, no credentials in JSON/query | `src/test/transport/apiBase.test.ts`, `src/test/transport/loginSerialization.test.ts` | D1 | G (public login), PP (bearer on protected) |
| All 48 generated operations usable (the inventory pins no `listUsers`/`getUser` and keeps `getMe`, login/register, update/delete); representative nullable/optional/`oneOf` types | `src/test/transport/generatedHooks.test.tsx`, `src/test/transport/contractFixtures.test.ts` | D1 | G |
| ID-keyed maps, no pagination, module cards ascending, launches descending | `src/test/modules/modulesList.test.tsx`, `src/test/launches/launchesCards.test.tsx`, `src/test/launches/launchesTable.test.tsx` | D2, D3 | PP |
| Origin label, status labels, date ranges, `—` endpoints, `0` participants | `src/test/launches/launchesCards.test.tsx`, `src/test/launches/launchesTable.test.tsx`, `src/test/cross-cutting/formatting.test.tsx` | D3, D6 | PP (rendered), G (formatters) |
| Count fan-out bounded to four reads, deduplicated, `—` on failure | `src/test/modules/moduleCounts.test.tsx`, `src/test/launches/launchesCounts.test.tsx` | D2, D3 | PP |
| Cache tags/invalidation and forced fresh reads for copy reconciliation | `src/test/modules/moduleCache.test.tsx`, `src/test/launches/launchesCache.test.tsx`, `src/test/copy/copyReconciliation.test.tsx` | D2, D3, D4 | PP |

### Session, errors and cache (SPEC.md "Session, errors and cache")

| Requirement | Tests | Owner | State |
|---|---|---|---|
| Token kept in memory + tab `sessionStorage`, restored only after `get_me`, transient failure shows retry | `src/test/auth/sessionToken.test.ts`, `src/test/auth/sessionRestore.test.tsx`, `src/test/auth/authSlice.test.ts` | D1 | PP (restore), G (storage) |
| Logout is local: clears token, account data and RTK Query cache, then replaces with `/login` | `src/test/auth/sessionEnd.test.ts`, `src/test/profile/profile.test.tsx` | D1 | PP |
| Protected `401` ends the session and preserves the return route; public login `401` stays on the form | `src/test/auth/loginUi.test.tsx`, `src/test/auth/sessionEnd.test.ts` | D1 | PP |
| Stale-session generation guards an old account's requests | `src/test/auth/sessionRestore.test.tsx`, `src/test/auth/sessionEnd.test.ts` | D1 | PP |
| Three error shapes normalized (business, `422` validation, transport `detail`), no raw payloads | `src/test/transport/errorEnvelopes.test.ts`, `src/test/transport/contractFixtures.test.ts` | D1 | G |
| Errors routed to fields, form summary, or urgent alert; counts not disguised as zero | `src/test/cross-cutting/announcements.test.tsx`, `src/test/modules/moduleCounts.test.tsx` | D6, D2 | PP |

### Forms (SPEC.md "Forms")

| Requirement | Tests | Owner | State |
|---|---|---|---|
| Login labels/autocomplete; password never trimmed; «Показать/Скрыть пароль» | `src/test/cross-cutting/screenLabels.test.tsx`, `src/test/auth/loginUi.test.tsx` | D6, D1 | G (labels), PP (submit) |
| Register validation (4–32, email ≤320, password policy, `new-password`) and dialog flow | `src/test/auth/loginUi.test.tsx` | D1 | PP |
| Module title 1–255, description key on create, PATCH only changed values | `src/test/modules/moduleForms.test.tsx` | D2 | PP |
| Launch title/semester/year, «Весна/Осень YYYY» options, custom semester preserved | `src/test/copy/copyYear.test.tsx`, `src/test/launches/launchesCreateForm.test.tsx` | D4, D3 | PP |
| Year derivation from semester/dates, explicit «Год» when ambiguous | `src/test/copy/copyYear.test.tsx` | D4 | PP |
| Date fields: `ДД.ММ.ГГГГ` display, `YYYY-MM-DD` submission, no timezone conversion, merged PATCH validation | `src/test/cross-cutting/formatting.test.tsx`, `src/test/launches/launchesEditForm.test.tsx` | D6, D3 | G (formatting), PP (form validation) |
| Status/participants: enum labels, integer 0–2147483647, number not string | `src/test/launches/launchesCreateForm.test.tsx`, `src/test/cross-cutting/formatting.test.tsx` | D3, D6 | G (labels), PP (validation) |
| No server-owned fields in request bodies | `src/test/launches/launchesCreateForm.test.tsx`, `src/test/copy/copySubmit.test.tsx` | D3, D4 | PP |

### Copy, uncertain outcomes and cleanup (SPEC.md "Copy, uncertain outcomes and cleanup" 1–6)

| Requirement | Tests | Owner | State |
|---|---|---|---|
| Draft scoped by account/module/source, restored only after verified session, originating view | `src/test/copy/copyDraft.test.tsx`, `src/test/copy/copyFields.test.tsx` | D4 | PP |
| Direct 08 access with invalid/missing fields sends the user to 07 | `src/test/copy/copySourceGuard.test.tsx` | D4 | PP |
| Material rows sorted by `position` then `id`; filename enrichment; feedback disabled and uncounted | `src/test/copy/copyMaterials.test.tsx`, `src/test/cross-cutting/screenLabels.test.tsx` | D4, D6 | PP (page), G (component labels) |
| Eligibility refresh keeps still-eligible choices, drops ineligible, never counts unseen additions | `src/test/copy/copySelection.test.tsx` | D4 | PP |
| Single-flight submission with persisted snapshot before one `copy_launch` POST; no POST from 07 | `src/test/copy/copySubmit.test.tsx`, `src/test/copy/copyFields.test.tsx` | D4 | PP |
| `create_uncertain` with zero/one/multiple post-dispatch candidates, preflight look-alikes kept inconclusive, explicit confirmation only, no auto-retry | `src/test/copy/copyUncertain.test.tsx` | D4 | PP |
| Known `new_id` reconciliation: fresh destination read, only confirmed eligible unselected copies deleted | `src/test/copy/copyReconciliation.test.tsx`, `src/test/copy/copyCleanup.test.tsx` | D4 | PP |
| `404 MATERIAL_NOT_FOUND`, `503 DELETED_MATERIAL_CLEANUP_FAILED` (`file_id` only, never a selected/source file), safe rejection of parent-only `503 FILE_CLEANUP_FAILED` on material delete, `409 FILE_IN_USE` handling | `src/test/copy/copyCleanup.test.tsx`, `e2e/specs/faults.spec.ts` | D4, D5 | PP |
| Verified success shown once with one toast, list refresh, no replay on refresh/navigation | `src/test/copy/copySuccess.test.tsx`, `src/test/cross-cutting/announcements.test.tsx` | D4, D6 | PP |

### Environments and Playwright harness (SPEC.md "Environments and Playwright harness")

| Requirement | Tests | Owner | State |
|---|---|---|---|
| `.env.example`/`.env.development`/`.env.production` bases, single resolution, invalid config fails clearly | `src/test/transport/apiBase.test.ts` | D1 | G |
| Disposable Compose overlay, real API/Migrate/Garage, seed per test, bounded waits | `e2e/compose.yaml`, `e2e/seed/api.ts`, `e2e/seed/workspace.ts`, `e2e/seed/assertions.ts`, `e2e/seed/cli.ts`, `e2e/seed/types.ts` | D5 | requires Docker (not run in Phase D) |
| Browser flows: login, CRUD, view switch, subset copy, session/401, isolated fault interception | `e2e/harness.spec.ts`, `e2e/specs/auth.spec.ts`, `e2e/specs/modules.spec.ts`, `e2e/specs/launches.spec.ts`, `e2e/specs/copy.spec.ts`, `e2e/specs/session.spec.ts`, `e2e/specs/faults.spec.ts`, `e2e/specs/support.ts` | D5 | requires Docker; discovered with `npx playwright test --list` |
| No focused/skipped tests, no snapshot-only or CSS-selector assertions, no fixed sleeps | `src/test/cross-cutting/testSuiteHygiene.test.ts` | D6 | G |
| Matrix maps requirements, files, commands and A/B fixtures | `src/test/cross-cutting/testMatrixDoc.test.ts` | D6 | G |
| Coverage and command report | "Commands" and "Frozen baseline" below; `npm run test:coverage` | D6 | see note |

## Zone and file coverage

`tests` = collected tests, `PP` = expected pre-implementation failures at freeze. Fixture
ownership is exclusive: a zone writes its own fixture module; only D1 may extend the shared
`src/test/handlers.ts`.

| D1 | File | Tests | PP | Fixture owner |
|---|---|---|---|---|
| D1 | `src/test/transport/apiBase.test.ts` | 16 | 0 | none (env module) |
| D1 | `src/test/transport/contractFixtures.test.ts` | 11 | 0 | D1 |
| D1 | `src/test/transport/errorEnvelopes.test.ts` | 8 | 0 | D1 |
| D1 | `src/test/transport/generatedHooks.test.tsx` | 5 | 0 | D1 |
| D1 | `src/test/transport/loginSerialization.test.ts` | 7 | 2 | D1 |
| D1 | `src/test/auth/authSlice.test.ts` | 4 | 0 | D1 |
| D1 | `src/test/auth/loginUi.test.tsx` | 12 | 9 | D1 |
| D1 | `src/test/auth/sessionEnd.test.ts` | 4 | 2 | D1 |
| D1 | `src/test/auth/sessionRestore.test.tsx` | 3 | 3 | D1 |
| D1 | `src/test/auth/sessionToken.test.ts` | 4 | 0 | D1 |
| D1 | `src/test/profile/profile.test.tsx` | 2 | 1 | D1 |
| D1 | `src/test/router/guard.test.tsx` | 7 | 2 | D1 |
| D1 | `src/test/router/routes.test.ts` | 14 | 0 | D1 |
| D2 | `src/test/modules/moduleCache.test.tsx` | 2 | 2 | D2 |
| D2 | `src/test/modules/moduleCounts.test.tsx` | 4 | 4 | D2 |
| D2 | `src/test/modules/moduleDelete.test.tsx` | 3 | 3 | D2 |
| D2 | `src/test/modules/moduleFixtures.tsx` | fixture module, 0 tests | — | D2 |
| D2 | `src/test/modules/moduleForms.test.tsx` | 9 | 9 | D2 |
| D2 | `src/test/modules/modulesList.test.tsx` | 7 | 7 | D2 |
| D3 | `src/test/launches/launchFixtures.tsx` | fixture module, 0 tests | — | D3 |
| D3 | `src/test/launches/launchesActionsMenu.test.tsx` | 5 | 5 | D3 |
| D3 | `src/test/launches/launchesCache.test.tsx` | 2 | 2 | D3 |
| D3 | `src/test/launches/launchesCards.test.tsx` | 4 | 4 | D3 |
| D3 | `src/test/launches/launchesCounts.test.tsx` | 3 | 3 | D3 |
| D3 | `src/test/launches/launchesCreateForm.test.tsx` | 8 | 8 | D3 |
| D3 | `src/test/launches/launchesDelete.test.tsx` | 4 | 4 | D3 |
| D3 | `src/test/launches/launchesEditForm.test.tsx` | 10 | 10 | D3 |
| D3 | `src/test/launches/launchesNotFound.test.tsx` | 5 | 4 | D3 |
| D3 | `src/test/launches/launchesReadStates.test.tsx` | 2 | 2 | D3 |
| D3 | `src/test/launches/launchesTable.test.tsx` | 4 | 4 | D3 |
| D3 | `src/test/launches/launchesViewHistory.test.tsx` | 5 | 5 | D3 |
| D4 | `src/test/copy/copyCleanup.test.tsx` | 6 | 6 | D4 |
| D4 | `src/test/copy/copyDraft.test.tsx` | 3 | 3 | D4 |
| D4 | `src/test/copy/copyFields.test.tsx` | 8 | 5 | D4 |
| D4 | `src/test/copy/copyFixtures.tsx` | fixture module, 0 tests | — | D4 |
| D4 | `src/test/copy/copyMaterials.test.tsx` | 7 | 7 | D4 |
| D4 | `src/test/copy/copyReconciliation.test.tsx` | 8 | 8 | D4 |
| D4 | `src/test/copy/copySelection.test.tsx` | 5 | 5 | D4 |
| D4 | `src/test/copy/copySourceGuard.test.tsx` | 7 | 2 | D4 |
| D4 | `src/test/copy/copySubmit.test.tsx` | 8 | 8 | D4 |
| D4 | `src/test/copy/copySuccess.test.tsx` | 3 | 3 | D4 |
| D4 | `src/test/copy/copyUncertain.test.tsx` | 9 | 9 | D4 |
| D4 | `src/test/copy/copyYear.test.tsx` | 5 | 5 | D4 |
| D6 | `src/test/cross-cutting/a11yFixtures.tsx` | fixture module, 0 tests | — | D6 |
| D6 | `src/test/cross-cutting/announcements.test.tsx` | 4 | 3 | D6 |
| D6 | `src/test/cross-cutting/focusDialogs.test.tsx` | 7 | 4 | D6 |
| D6 | `src/test/cross-cutting/focusMenus.test.tsx` | 7 | 3 | D6 |
| D6 | `src/test/cross-cutting/focusRoutes.test.tsx` | 4 | 2 | D6 |
| D6 | `src/test/cross-cutting/formatting.test.tsx` | 6 | 1 | D6 |
| D6 | `src/test/cross-cutting/locationProbe.tsx` | helper, 0 tests | — | D6 |
| D6 | `src/test/cross-cutting/narrowViewport.test.tsx` | 7 | 6 | D6 |
| D6 | `src/test/cross-cutting/repositorySources.ts` | helper, 0 tests | — | D6 |
| D6 | `src/test/cross-cutting/screenLabels.test.tsx` | 6 | 1 | D6 |
| D6 | `src/test/cross-cutting/testMatrixDoc.test.ts` | 5 | 0 | D6 |
| D6 | `src/test/cross-cutting/testSuiteHygiene.test.ts` | 7 | 0 | D6 |
| C | `src/test/smoke.test.tsx` | 2 | 0 | C (shared harness) |
| D5 | `e2e/harness.spec.ts` | 1 browser test | n/a (needs Docker) | D5 |
| D5 | `e2e/specs/auth.spec.ts` | 2 browser tests | n/a (needs Docker) | D5 |
| D5 | `e2e/specs/copy.spec.ts` | 1 browser test | n/a (needs Docker) | D5 |
| D5 | `e2e/specs/faults.spec.ts` | 1 browser test | n/a (needs Docker) | D5 |
| D5 | `e2e/specs/launches.spec.ts` | 3 browser tests | n/a (needs Docker) | D5 |
| D5 | `e2e/specs/modules.spec.ts` | 2 browser tests | n/a (needs Docker) | D5 |
| D5 | `e2e/specs/session.spec.ts` | 2 browser tests | n/a (needs Docker) | D5 |
| D5 | `e2e/specs/support.ts` | helper, 0 tests | — | D5 |

## Commands

Run from `frontend/`.

| Command | Purpose | Expected result before implementation |
|---|---|---|
| `npm run test -- --run` | full unit suite | 50 files, 297 tests collected and executed; 176 expected placeholder failures, 121 passing; no import/config/discovery error |
| `npm run test -- --run src/test/cross-cutting` | D6 focused suite | 9 files, 53 tests; 20 expected placeholder failures, 33 passing |
| `npm run typecheck` | strict TS (`tsc -p tsconfig.json` + node config) | passes |
| `npm run test:coverage` | v8 coverage over `src/**` | runs the suite; Vitest prints the v8 report only for a green run, so pre-implementation it produces no numbers. The pipeline is verified with a green subset: `npx vitest run --coverage src/test/cross-cutting/testSuiteHygiene.test.ts` prints a coverage summary |
| `npx playwright test --list` | E2E discovery only | 12 tests in 7 files |
| `npm run lint` | ESLint | 0 errors, 1 pre-existing warning in `src/test/copy/locationProbe.tsx` |
| `npm run e2e` | real Docker browser suite | not run in Phase D (no Docker browser suite); see D5 |

Present-day result of the same commands on the migration branch (PR #15: OpenAPI 3.1.0,
API version 2.0.0, 48 operations): `npm run test -- --run` = 58 files, 312 tests, 0 failed,
0 skipped; `npm run typecheck`, `npm run build` and `npm run lint` clean;
`npx playwright test --list` = 14 tests in 9 files. The single transport case added since the
freeze is the generated endpoint inventory in `src/test/transport/contractFixtures.test.ts`
(10 → 11). The pinned gate is the same recipes in the flake shell:
`nix develop .#frontend --no-update-lock-file --command just fe-install fe-test fe-typecheck
fe-build fe-lint`, plus `just fe-test-coverage`.

## Fixture ownership

| Fixture | Owner | Contents and rules |
|---|---|---|
| `src/test/setup.ts`, `src/test/server.ts`, `src/test/renderWithProviders.tsx` | C (shared harness) | MSW lifecycle with unhandled requests as errors, per-test cleanup of DOM/handlers/timers/session storage; per-test store with `kmsApi` reducer + middleware |
| `src/test/handlers.ts` | C, extensible by D1 only | shared default handlers; other zones add handlers with `server.use` inside their own files |
| `src/test/modules/moduleFixtures.tsx` | D2 | module maps, request log, module page render helpers |
| `src/test/launches/launchFixtures.tsx` | D3 | module/launch/material/note fixtures, launch-screen server, location probe helpers |
| `src/test/copy/copyFixtures.tsx` | D4 | stateful copy server (source reads, POST, destination reads, cleanup deletes), preflight/post-dispatch candidate helpers, draft/journal fixtures |
| `src/test/cross-cutting/a11yFixtures.tsx` | D6 | module area read handlers, viewport/`matchMedia` stubs, keyboard-reachability helper, focus helper |
| `src/test/cross-cutting/repositorySources.ts` | D6 | raw Vite glob of `src/**` and `e2e/**` for the hygiene and matrix meta tests |
| `e2e/seed/api.ts`, `e2e/seed/workspace.ts`, `e2e/seed/assertions.ts`, `e2e/seed/cli.ts`, `e2e/seed/types.ts` | D5 | REST seeding, isolated accounts, API assertions |

## Expected pre-implementation failures

All failures below are assertions against unimplemented behavior; none is a load, import,
config or discovery failure. The authoritative per-test name list is the output of
`npm run test -- --run`.

D6 named failures (20):

- `announcements.test.tsx`: "announces a failed read urgently and offers a working retry", "associates login validation errors with their fields and focuses the first invalid one", "keeps a failed module creation inline, retains the values and leaves the dialog open"
- `focusDialogs.test.tsx`: "moves focus into the dialog when it opens", "traps Tab and Shift+Tab inside the dialog", "closes on Escape and restores focus to the invoker", "restores focus to a surviving list control after a confirmed launch deletion"
- `focusMenus.test.tsx`: "moves focus between items with ArrowDown and ArrowUp", "closes on Escape and returns focus to the trigger", "dismisses on an outside pointer down and collapses the trigger state"
- `focusRoutes.test.tsx`: "moves focus to the page heading after a protected route change", "moves focus to the module heading when an authenticated /login visit redirects"
- `formatting.test.tsx`: "renders table dates without timezone shifting outside UTC"
- `narrowViewport.test.tsx`: "keeps the wizard tabs and copy recovery controls keyboard reachable", "renders a long material title in full inside the checkbox name", "keeps a long module title intact in the card link name", "keeps the launch table in a labelled, keyboard-scrollable region", "keeps the module card actions as a separate button, never nested in the card link", "keeps each launch actions trigger a separate button with a contextual name"
- `screenLabels.test.tsx`: "prefills the read-only copy source with the source launch title"

Other zones (themes; counts in "Frozen baseline"):

- D1 (19 of 96): registration dialog and login submission, login error copy, verified-session restore, protected-`401` return route, stale-session generation, bearer on protected calls.
- D2 (25 of 25): module cards/search/empty-vs-no-match, count fan-out, create/edit/delete dialogs and post-commit cleanup.
- D3 (51 of 52): both launch views, sorting/origin/date/zero display, counts, create/edit/delete, merged date validation, menus and cleanup warnings.
- D4 (61 of 69): draft persistence, year fallback, selection policy, single POST, uncertain outcomes, known-ID reconciliation/cleanup, one-time success.
- D5: not executed in Phase D; `npx playwright test --list` succeeds, the flows need the disposable Docker stack.

## Frozen baseline

Measured with `npm run test -- --run` (Vitest 5.1.2, jsdom, MSW at the HTTP boundary):

- 50 test files, 297 tests, 176 expected failures, 121 passing, 0 skipped, 0 todo.
- Per file (tests / expected failures): see the "Zone and file coverage" table above.
- `npx playwright test --list`: 12 tests in 7 files.
- `npm run typecheck`: clean.

The baseline is frozen with the Phase D commit. Later phases must not edit these tests,
fixtures or assertions; only an explicitly approved test-extension phase may add new ones.

## Manual and browser checks

These cannot be asserted in jsdom (no layout engine, no real CSS cascade for breakpoints), so
they are recorded as required checks outside the unit suite:

| Check | How | Owner |
|---|---|---|
| Nine rendered states vs the extracted design at desktop (palette, spacing, radii, badges, grid/table geometry) | Compare the running app against the nine reference screens with prototype-like seeded data; never production fixtures | D6/F |
| 360 px keyboard and overflow regression pass: no horizontal page scroll, dialogs inside the viewport, recovery controls reachable, tabs/toolbars scroll locally | Browser check at a 360×640 viewport (Playwright viewport override or devtools) against the same seeded data; the subset that is provable in jsdom is asserted in `src/test/cross-cutting/narrowViewport.test.tsx` | D6/F |
| Table scrolls inside its labelled region rather than the viewport | Browser check; the region, label and `tabindex=0` are asserted in `src/test/cross-cutting/narrowViewport.test.tsx` | D6/F |
| Menu/dialog keyboard and focus behavior in a real browser (shadow DOM-less focus traps, scrolling containers) | Browser check; keyboard contract asserted in `src/test/cross-cutting/focusMenus.test.tsx` and `src/test/cross-cutting/focusDialogs.test.tsx` | D6/F |
| Coverage gate numbers | `npm run test:coverage` after implementation is green | F |

## Phase G extension inventory

Approved post-freeze additions: 10 copy/keyboard
Vitest cases (G-T1) and 4 cross-page Vitest cases plus 2 Chromium cases (G-T2). Nothing above
this heading changes: the D1–D6 sections, frozen counts and frozen files stay as recorded. New
files reuse the existing zone fixtures read-only (`src/test/modules/moduleFixtures.tsx`,
`src/test/launches/launchFixtures.tsx`, `src/test/copy/copyFixtures.tsx`,
`src/test/cross-cutting/a11yFixtures.tsx`, `e2e/seed/`, `e2e/specs/support.ts`); neither browser
case intercepts the real backend.

Historical baseline for every row below is the reviewed app behaviour at `2e68d15` (identical
application code to `d0d346e`): `npm run test -- --run` = 50 files / 297 tests green, 0
skipped; `npx playwright test --list` = 12 tests in 7 files, 12/12 green against the
disposable Docker stack. The added cases are red on that baseline at the assertion named
below — an assertion failure about the described user-visible outcome, never an import,
fixture, seed or timekeeping error.

| Finding | File | Case | Observable assertion | Result at `2e68d15` |
|---|---|---|---|---|
| R01 | `src/test/auth/accountIsolationRegression.test.tsx` | shows only the new account data after logout and login while the previous account read is held | Real `AppRoutes` + store: account A's held `list_launches` count read survives the switch; B's profile, module collection, count and token are shown, A's cached identity/module never renders, and A's late success neither repopulates B's screens nor ends B's session | fails: A's cached profile email and module list render for B |
| R02 | `src/test/copy/copySafetyRegression.test.tsx` | refuses a post-dispatch candidate whose semester and dates differ from the submitted copy | Lost `POST` response: a same-source/title/year candidate with a different submitted payload gets no confirm/adopt control and no destination `DELETE` | fails: candidate offered for adoption |
| R02 | `src/test/copy/copySafetyRegression.test.tsx` | stops before deleting a matching unselected row that belongs to another launch | Destination read returns a matching unselected provenance with a foreign `launch_id`: zero `DELETE`s, no success, unsafe data reported | fails: foreign row pruned |
| R04 | `src/test/copy/copyReadinessRegression.test.tsx` | does not submit while the source materials read is pending and submits after it succeeds | Deferred `list_materials` read with nonempty source: click produces zero copy `POST`s; after the successful read the initialized selection can submit | fails: copy committed before the read |
| R04 | `src/test/copy/copyReadinessRegression.test.tsx` | does not submit after a failed source materials read and submits after a successful retry | Failed source read plus Enter produces zero copy `POST`s; the retry initializes choices and a valid explicit submission proceeds | fails: copy committed from an unread source |
| R05 | `src/test/copy/copyReadinessRegression.test.tsx` | fails closed with an inline error when the attempt journal cannot be persisted | Scoped `sessionStorage.setItem` failure for the attempt key: actionable inline error, zero copy `POST`s, fields and selection intact | fails: `POST` sent without a journal |
| R06 | `src/test/copy/copyCleanupRegression.test.tsx` | resumes a still-present unselected material after an interrupted DELETE without resending the copy POST | First material `DELETE` fails without removing its row; reload of the same scope re-reads the destination and retries only the stale eligible row with no second copy `POST` | fails: no resume control after reload |
| R07 | `src/test/copy/copyNavigationRegression.test.tsx` | restores the submitted subset after leaving with «Отмена» and finishes with one copy POST | Committed subset copy with a failed destination read, leave, same-account reentry: the immutable attempt selection is restored and recovery ends with one `POST` total | fails: selection discarded, recovery blocked |
| R07 | `src/test/copy/copyNavigationRegression.test.tsx` | asks before discarding a dirty draft and keeps the values when the confirmation is dismissed | Edited pre-submit draft, cancel confirmation dismissed: stay on the step with values intact and no writes | fails: draft discarded without confirmation |
| R08 | `src/test/copy/copyCleanupRegression.test.tsx` | keeps the same file retry after a `FILE_DELETION_CONFLICT` on copy cleanup | First `delete_stored_file` returns `409 FILE_DELETION_CONFLICT`, next succeeds: honest warning, no «используется» claim, the same file retryable, no extra material `DELETE` or copy `POST` | fails: 409 treated as an in-use file, retry lost |
| R08 | `src/test/modules/moduleCleanupConflictRegression.test.tsx` | keeps the same file retryable after a `FILE_DELETION_CONFLICT` and finishes the cleanup | Parent module `DELETE` commits with `503 FILE_CLEANUP_FAILED`; the first file cleanup conflicts, the warning and same-file retry survive, then the conflict resolves with no repeated module `DELETE` | fails: «файл используется» claim and no retry control |
| R09 | `src/test/launches/launchIntegrationRegression.test.tsx` | keeps the module count and launch collection consistent when a delete resolves after leaving | Deferred successful launch `DELETE`, navigate away, resolve, revisit: module count and launch collection match the committed deletion, the deleted row and actions are absent, one `DELETE` only | fails: deleted launch still shown as current |
| R11 | `src/test/cross-cutting/asyncRouteFocusRegression.test.tsx` | moves focus to the copy heading that appears after the delayed source read | Delayed source `GET`, keyboard activation of copy: the real screen 07 heading receives focus once it exists, not `body` | fails: focus stays on `body` |
| R12 | `src/test/launches/launchIntegrationRegression.test.tsx` | shows the module action with its visible label and keeps per-launch triggers contextual | Module-level trigger contains visible text «Действия» and keeps that accessible name; per-launch triggers keep «Меню {title}» and no «Действия» text | fails: icon-only trigger |
| R10 | `e2e/specs/launchTableViewport.spec.ts` | на 360 px страница помещается в экран, а таблица прокручивается внутри области | Seeded module with two launches at 360×640 in Chromium: `documentElement.scrollWidth` equals the viewport width, the labelled «Запуски: таблица» region overflows and scrolls on its own, and the row menu opens inside the viewport and stays operable (`Escape`, «Редактировать», «Отмена») | fails: page-level horizontal overflow |
| R03 | `e2e/specs/copyLoginRegression.spec.ts` | копирует выбранные материалы после обычного входа через форму | Visible login through `signInThroughUi`, no Profile visit/reload/token injection, wizard reached through the module and launch screens: exactly one real copy `POST`, verified success, one destination row with the selected provenance, source intact | fails: zero copy `POST`s, no success |

### Phase G commands

Run from `frontend/`; browser cases run against the disposable Compose stack from the repository
root as described in [`README.md`](README.md).

| Command | Purpose | Result at `2e68d15` |
|---|---|---|
| `npm run test -- --run src/test/copy/copySafetyRegression.test.tsx src/test/copy/copyReadinessRegression.test.tsx src/test/copy/copyCleanupRegression.test.tsx src/test/copy/copyNavigationRegression.test.tsx src/test/cross-cutting/asyncRouteFocusRegression.test.tsx` | G-T1 extension (10 cases) | 5 files, 10 tests, 10 red at the assertions above |
| `npm run test -- --run src/test/auth/accountIsolationRegression.test.tsx src/test/modules/moduleCleanupConflictRegression.test.tsx src/test/launches/launchIntegrationRegression.test.tsx` | G-T2 extension (4 cases) | 3 files, 4 tests, 4 red at the assertions above |
| `npm run test -- --run src/test/cross-cutting/testMatrixDoc.test.ts src/test/cross-cutting/testSuiteHygiene.test.ts` | matrix and hygiene guards over the added files | 12 tests; the matrix guard maps every added file above |
| `npm run typecheck` | strict TS incl. the new specs | clean |
| `npx playwright test --list` | browser discovery | 14 tests in 9 files |
| `npm run e2e -- e2e/specs/copyLoginRegression.spec.ts e2e/specs/launchTableViewport.spec.ts` | R03/R10 in real Chromium | 2 tests, both red on the product bugs above |

After the ordered G-F1…G-F7 fixes the extended gate expects **312 Vitest in 58 files and 14
Playwright in 9 specs**, zero skips or focused tests. The fixes must not edit these added files,
the frozen files or this inventory.
