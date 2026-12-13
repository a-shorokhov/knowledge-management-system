# Phase A2 backend contract tooling

**Baseline:** `41f7d76` on `feature/kms-frontend`. Phase A: 466 tests passed with no skips on PostgreSQL 18 / pgvector. Input: `docs/openapi.yaml` (OpenAPI 3.0.3); `docs/api-contract.md` describes intentional wire differences. Do not generate from the FastAPI projection or edit either contract file. Tasks run in order, one writer at a time; each handoff identifies changed files, commands/results and blockers. Do not stage or commit until the separate commit step.

## A2-1 — Pin generation and check in models

**Owns:** `requirements-codegen.txt`, `scripts/gen-contract-models.sh`, `app/contract_models/__init__.py`, `app/contract_models/models.py`. No runtime dependency or app wiring changes.

Use an isolated Python environment. Pin `datamodel-code-generator==0.111.0` and the generation dependencies needed to reproduce the output. The root-relative script must work from any CWD, fail on generation errors, and produce the same file without timestamps, absolute paths or manual patches. Use the recon-proven invocation from the repository root:

```bash
python -m datamodel_code_generator \
  --input docs/openapi.yaml --input-file-type openapi \
  --output app/contract_models/models.py \
  --output-model-type pydantic_v2.BaseModel --target-python-version 3.12 \
  --openapi-scopes schemas --use-annotated --field-constraints \
  --use-standard-collections --use-union-operator \
  --strict-nullable --disable-timestamp --formatters builtin
```

**Gate:** run `scripts/gen-contract-models.sh` twice in the pinned tooling environment and compare bytes; also generate under Python 3.12 and 3.13 and compare outputs. Check that the generated package imports against the pinned runtime Pydantic. Use a uniquely named package, never a scratch `models.py` ahead of `app/` on `sys.path`.

## A2-2 — Adopt the generated module-create request

**Depends on:** A2-1. **Owns:** `app/schemas/modules.py`, `tests/test_contract_models.py`, `tests/BACKEND_CONTRACT_MODELS.md` (DTO selection and reproduction commands, not a second API contract).

Use the generated `ModuleCreateRequest` as the base of the existing `CreateModuleRequest`, with no locally re-declared fields or second validation pass. This keeps the FastAPI component name and the service import/type stable; `/modules` create exercises the generated schema. Keep the existing response model. One proven request is sufficient: direct adoption of the generated `Token` would reject the service's extra `success` field, and generated `NullValue` in previous context does not model `None`. Do not migrate other candidates or domain validators in this phase. Keep response serialization and authorization unchanged. The live schema may gain the canonical field description, but not a renamed component or changed validation rules.

**Gate:** prove the router actually uses the model; compare representative HTTP acceptance and rejection with the pre-A2 model, including required fields, title limits, empty description, null, wrong types, extra fields, and exact 201 response shape / 422 validation details. Use the existing HTTP fixture and a small pre-A2 reference seam if needed; keep existing tests unchanged.

```bash
source /tmp/kms-backend-test-env.sh
run python -m unittest discover -s tests -p test_contract_models.py -v
run python -m unittest discover -s tests -p test_api_modules_launches.py -v
```

## A2-3 — Wire opt-in JSON observation

**Depends on:** A2-2. **Owns:** `app/core/openapi_contract_validation.py`, `app/core/config.py`, `app/main.py`, `requirements.txt`, `Dockerfile`, `.dockerignore`, `compose.yaml`, `.env.example`, `README.md` (short operator instructions and exclusions only).

Pin `openapi-core==0.23.1` and its necessary resolved dependencies, matching `requirements.txt` conventions. Use **core only**: the Starlette/FastAPI extras conflict with current versions. Keep the existing pins unchanged. Resolve/install and check the dependency set in Python 3.12 and 3.13. Pass the default-off `OPENAPI_CONTRACT_VALIDATION` setting into the Compose API service. Include just the canonical YAML in the runtime image, resolve it relative to the middleware module/package rather than the CWD, and load/validate the OAS 3.0.3 spec once in an enabled process. Disabled mode must neither load the YAML nor run validation. Initialize with safe, explicit diagnostics if validation cannot initialize; unavailable validation is not a successful enabled-mode smoke.

Implement a small pure ASGI observer using documented core request/response adapters and `iter_request_errors` / `iter_response_errors`. Discover canonical operations using method/path; use the canonical server context independent of request host, preserve path/query/header semantics and let the path finder extract template parameters (do not set `path_pattern`). Leave authentication to FastAPI; the observer's security provider must not authenticate, reject, or modify requests. Use final serialized JSON/status/headers, including documented error envelopes. For an eligible JSON request, observe the existing receive events; do not read ahead or drain a body the downstream app did not consume. Forward the original ASGI events and do not hold outgoing bytes to inspect them. Observe complete bounded bodies only (choose, document and test the byte limit); do not validate truncated samples, partial streams or responses interrupted by disconnects. Skip undocumented routes and preflights, multipart upload/replacement and presigned-download operations in both directions, streamed/non-JSON bodies, and oversized or incomplete bodies. Login form request is not inspected; its JSON response is. Keep exclusions operation-based or based on observed media/ASGI state, not blanket skips for documented 4xx responses.

Use safe diagnostic metadata only: direction, canonical operation ID, exception category and response status if appropriate. Do not log request/response values, paths with IDs, queries, full exception text, URLs, credentials or authorization headers. Validation must fail open: never change downstream status/headers/body, side effects, normal exception propagation, or authentication decisions. Document intentional `/ai/ask` normalization divergence; record unexpected diagnostics rather than hiding them by loosening or skipping validation. Legacy test modules replace `core.config.settings` with a partial stub; keep that harness working without editing it. The next task must prove both settings against the real production app in isolation; a run against that stub alone is not evidence that the observer was on.

**Gate:** build the image, confirm `pip check`, and instantiate the actual enabled API from a different CWD with no source bind mount, disposable settings, and the in-image YAML. Assert the enabled observer has loaded a usable spec and the disabled app has no observer. Verify the YAML is equal to the canonical contract, not a generated projection. Use the existing disposable DB/network if starting the API.

```bash
docker build -t kms-api-test .
docker run --rm kms-api-test python -m pip check
docker run --rm -w /tmp kms-api-test python -c 'from pathlib import Path; assert Path("/app/docs/openapi.yaml").read_text().splitlines()[0] == "openapi: 3.0.3"'
```

## A2-4 — Verify observation and preserve the wire baseline

**Depends on:** A2-3. **Owns:** `tests/test_openapi_contract_validation.py` only.

Use real openapi-core against the frozen YAML. Exercise actual production app construction in isolated processes with real settings and validation off/on to avoid the legacy tests' module and logging stubs. Also test the observer with deterministic ASGI fixtures as necessary to create intentional invalid output without corrupting application code. Compare status, headers and body bytes across modes and prove the on-mode diagnostics came from real validation. Cover conforming requests/responses at an alternate host (including templated path/query, ID-keyed maps and nullable schema), malformed or invalid JSON input and all three existing error shapes (`400` transport, `422 detail[]`, typed business errors including `422`), normal auth failure, invalid serialized JSON response, and `/ai/ask` wire normalization. Prove capture does not leak sensitive data, consume non-JSON bodies, buffer streaming output, or alter chunk forwarding. Cover the body limit, incomplete capture and exclusions for form-request/JSON-response login, multipart, downloads, streaming and undocumented routes. Test an observer failure without changing the app's outcome.

```bash
source /tmp/kms-backend-test-env.sh
run env OPENAPI_CONTRACT_VALIDATION=true python -m unittest discover -s tests -p test_openapi_contract_validation.py -v
```

## Final acceptance and stop conditions

- Rebuild from the final Dockerfile and repeat the in-image enabled/disabled smoke without a bind mount. Run focused A2 tests, then full discovery using the existing disposable PostgreSQL 18 / pgvector harness. Record both counts and exit codes; **zero failures, errors or skips** in both modes. Keep intended diagnostics separate from unexpected drift. The two full runs are not substitutes for the production-wiring proof, because legacy fixtures stub settings.
- Regenerate and compare bytes with the candidate generated file. Run the existing OpenAPI 3.0.3 validator and `git diff --exit-code 944fa58 -- docs/openapi.yaml docs/api-contract.md`. Verify Phase A tests are unchanged and `git diff --check` passes, respecting existing README CRLF if modified.

```bash
source /tmp/kms-backend-test-env.sh
run env OPENAPI_CONTRACT_VALIDATION=false python /tmp/kms-run-full.py # /tmp/kms-a2-full-off.log
run env OPENAPI_CONTRACT_VALIDATION=true python /tmp/kms-run-full.py  # /tmp/kms-a2-full-on.log
nix shell nixpkgs#python3Packages.openapi-spec-validator -c openapi-spec-validator docs/openapi.yaml
```

Stop and report if pins are incompatible, deterministic generation fails, boundary parity cannot be demonstrated, actual enabled validation is bypassed, or unexplained contract drift cannot be resolved in the observer adapter without wire changes. Do not edit the contract, suppress mismatches, weaken tests, change framework, or substitute unused generated models. Stage only owned files in the separate commit step; never stage `modul-html-css.zip` or `IMPLEMENTATION_PLAN.md`.
