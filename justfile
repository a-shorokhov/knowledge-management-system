# KMS task runner.
#
# Recipes are meant to run inside the Nix dev shells (see flake.nix):
#
#   nix develop .#frontend --command just fe-test
#   nix develop .#backend  --command just be-test
#   nix develop            --command just gen        # frontend + backend toolchains
#
# The shells only provide interpreters and tools. Dependencies (node_modules,
# .venv, .venv-codegen, disposable containers) are created by the recipes below.

set shell := ["bash", "-euo", "pipefail", "-c"]

root := justfile_directory()

# Paths
docs_contract := root / "docs" / "openapi.yaml"
generated_api := root / "frontend" / "src" / "redux" / "api" / "kmsApi.generated.ts"
generated_models := root / "app" / "contract_models" / "models.py"
frontend_dir := root / "frontend"
backend_venv := root / ".venv"
backend_python := backend_venv / "bin" / "python"
codegen_venv := root / ".venv-codegen"
codegen_python := codegen_venv / "bin" / "python"

# Disposable PostgreSQL 18 + pgvector harness for backend tests. Image, database
# and credentials mirror .github/workflows/tests.yml; host port differs from the
# Compose API database so both can run at the same time.
test_db_container := "kms-test-db"
test_db_image := "pgvector/pgvector:0.8.7-pg18-bookworm"
test_db_host := "127.0.0.1"
test_db_port := "55432"
test_db_user := "kms_test"
test_db_password := "kms_test_password"
test_db_name := "kms_ci"
test_db_url := "postgresql+psycopg2://" + test_db_user + ":" + test_db_password + "@" + test_db_host + ":" + test_db_port + "/" + test_db_name

# Disposable Playwright E2E stack (root compose.yaml + frontend/e2e overlay).
e2e_env_file := frontend_dir / "e2e" / "e2e.env"
e2e_project := "kms-frontend-e2e"
e2e_compose := "docker compose --env-file " + e2e_env_file + " -p " + e2e_project + " -f " + (root / "compose.yaml") + " -f " + (frontend_dir / "e2e" / "compose.yaml")

# ----------------------------------------------------------------- wrapper ----

# List available recipes.
help:
    @just --list

# Non-mutating checks: typecheck, lint, unit tests, DB-free backend tests.
check: fe-typecheck fe-lint fe-test be-test-contract

# ---------------------------------------------------------------- helpers ----

# Fail early instead of letting pip write into a venv another interpreter owns.
# .venv/.venv-codegen are git-ignored, so recreating one is a local decision; the
# guard only reports the commands to do it.
[private]
_venv-python-guard venv python recipe:
    #!/usr/bin/env bash
    set -euo pipefail
    if [ ! -x "{{python}}" ]; then
        exit 0
    fi
    if ! "{{python}}" -c 'import sys; raise SystemExit(0 if sys.version_info[:2] == (3, 13) else 1)'; then
        echo "error: {{venv}} was created by $("{{python}}" -V 2>&1); this shell provides Python 3.13" >&2
        echo "       Recreate only that venv, then rerun the recipe:" >&2
        echo "           rm -rf {{venv}} && just {{recipe}}" >&2
        exit 1
    fi

# ---------------------------------------------------------------- codegen ----

# Regenerate the frontend RTK Query client from docs/openapi.yaml.
[group('codegen')]
gen-api:
    cd {{frontend_dir}} && npm run gen:api

# Create/refresh the isolated codegen venv pinned by requirements-codegen.txt.
[group('codegen')]
gen-setup: (_venv-python-guard codegen_venv codegen_python "gen-setup")
    #!/usr/bin/env bash
    set -euo pipefail
    if [ ! -x "{{codegen_python}}" ]; then
        python3 -m venv "{{codegen_venv}}"
    fi
    "{{codegen_python}}" -m pip install --requirement "{{root}}/requirements-codegen.txt"
    "{{codegen_python}}" --version

# Regenerate backend Pydantic models (needs .venv-codegen, see gen-setup).
[group('codegen')]
gen-models:
    #!/usr/bin/env bash
    set -euo pipefail
    if [ ! -x "{{codegen_python}}" ]; then
        echo "error: {{codegen_python}} is missing; run 'just gen-setup' first" >&2
        exit 1
    fi
    PYTHON="{{codegen_python}}" "{{root}}/scripts/gen-contract-models.sh"

# Regenerate both generated artifacts from the canonical contract.
[group('codegen')]
gen: gen-api gen-models

# Verify generated files match the contract; restores them after regenerating.
[group('codegen')]
gen-check:
    #!/usr/bin/env bash
    set -euo pipefail

    generated=("{{generated_api}}" "{{generated_models}}")
    backup_dir="$(mktemp -d)"

    restore() {
        for file in "${generated[@]}"; do
            cp -p "${backup_dir}${file}" "${file}"
        done
        rm -rf "${backup_dir}"
    }
    # Always leave the worktree generated files as they were found.
    trap restore EXIT

    for file in "${generated[@]}"; do
        mkdir -p "${backup_dir}$(dirname "${file}")"
        cp -p "${file}" "${backup_dir}${file}"
    done

    just gen

    if git diff --exit-code -- "${generated[@]}"; then
        echo "OK: {{docs_contract}} and the generated artifacts agree"
    else
        status=$?
        echo "error: generated artifacts are stale or non-deterministic; run 'just gen' and review the diff" >&2
        exit "${status}"
    fi

# --------------------------------------------------------------- frontend ----

# Install frontend dependencies from the lockfile.
[group('frontend')]
fe-install:
    cd {{frontend_dir}} && npm ci

# Vite dev server on 127.0.0.1:15173.
[group('frontend')]
fe-dev:
    cd {{frontend_dir}} && npm run dev

# tsc for src and for node/e2e tooling.
[group('frontend')]
fe-typecheck:
    cd {{frontend_dir}} && npm run typecheck

# Typecheck + production bundle in frontend/dist.
[group('frontend')]
fe-build:
    cd {{frontend_dir}} && npm run build

# eslint over the frontend.
[group('frontend')]
fe-lint:
    cd {{frontend_dir}} && npm run lint

# Vitest in single-run mode (interactive watch is `npm run test` in frontend/).
[group('frontend')]
fe-test:
    cd {{frontend_dir}} && npm run test -- --run

# Vitest with V8 coverage.
[group('frontend')]
fe-test-coverage:
    cd {{frontend_dir}} && npm run test:coverage

# Playwright specs; uses the FHS browser sandbox from $KMS_PLAYWRIGHT_FHS.
[group('frontend')]
fe-e2e:
    #!/usr/bin/env bash
    # Needs a seeded stack (just e2e-up, just fe-e2e-seed). Inside the Nix shells
    # KMS_PLAYWRIGHT_FHS runs the command in the FHS sandbox built by
    # `nix build .#playwright-fhs`; outside them this is a plain npm run e2e.
    set -euo pipefail
    if [ -n "${KMS_PLAYWRIGHT_FHS:-}" ] && [ -x "${KMS_PLAYWRIGHT_FHS}" ]; then
        "${KMS_PLAYWRIGHT_FHS}" -c 'cd "{{frontend_dir}}" && npm run e2e'
    else
        cd "{{frontend_dir}}" && npm run e2e
    fi

# Seed the disposable E2E stack with the user, module, launches and materials.
[group('frontend')]
fe-e2e-seed:
    cd {{frontend_dir}} && npm run e2e:seed

# Start the disposable E2E stack (PostgreSQL 18 + pgvector, Garage, API, worker).
[group('frontend')]
e2e-up:
    {{e2e_compose}} up -d --build api garage garage-init worker

# Tear down the disposable E2E stack, including its volumes.
[group('frontend')]
e2e-down:
    {{e2e_compose}} down -v --remove-orphans

# ---------------------------------------------------------------- backend ----

# Create .venv with the shell's python3 (3.13, the API image interpreter).
[group('backend')]
be-venv: (_venv-python-guard backend_venv backend_python "be-install")
    #!/usr/bin/env bash
    set -euo pipefail
    if [ ! -x "{{backend_python}}" ]; then
        python3 -m venv "{{backend_venv}}"
    fi
    "{{backend_python}}" --version

# Install runtime requirements into .venv.
[group('backend')]
be-install: be-venv
    "{{backend_python}}" -m pip install --requirement "{{root}}/requirements.txt"

# Start the disposable PostgreSQL 18 + pgvector container for backend tests.
[group('backend')]
be-db-start:
    #!/usr/bin/env bash
    set -euo pipefail
    if docker inspect "{{test_db_container}}" >/dev/null 2>&1; then
        echo "test database container '{{test_db_container}}' already exists"
    else
        docker run --detach --name "{{test_db_container}}" \
            --publish "{{test_db_host}}:{{test_db_port}}:5432" \
            --env POSTGRES_USER="{{test_db_user}}" \
            --env POSTGRES_PASSWORD="{{test_db_password}}" \
            --env POSTGRES_DB="{{test_db_name}}" \
            "{{test_db_image}}" >/dev/null
    fi
    for _ in $(seq 1 60); do
        if PGPASSWORD="{{test_db_password}}" pg_isready \
            --host "{{test_db_host}}" --port "{{test_db_port}}" \
            --username "{{test_db_user}}" --dbname "{{test_db_name}}" >/dev/null 2>&1; then
            echo "test database ready at {{test_db_host}}:{{test_db_port}}"
            exit 0
        fi
        sleep 1
    done
    echo "error: test database did not become ready" >&2
    docker logs "{{test_db_container}}" >&2 || true
    exit 1

# Remove the disposable test database container and its data.
[group('backend')]
be-db-stop:
    #!/usr/bin/env bash
    set -euo pipefail
    docker rm --force --volumes "{{test_db_container}}" >/dev/null 2>&1 || true

# Run the backend suite on the disposable PostgreSQL harness (CI settings).
[group('backend')]
be-test:
    #!/usr/bin/env bash
    set -euo pipefail
    if [ ! -x "{{backend_python}}" ]; then
        echo "error: {{backend_python}} is missing; run 'just be-install' first" >&2
        exit 1
    fi
    trap 'just be-db-stop' EXIT
    just be-db-start

    export PYTHONPATH="{{root}}/app"
    export DB_HOST="{{test_db_host}}"
    export DB_PORT="{{test_db_port}}"
    export DB_USER="{{test_db_user}}"
    export DB_PASSWORD="{{test_db_password}}"
    export DB_NAME="{{test_db_name}}"
    export KMS_TEST_DATABASE_URL="{{test_db_url}}"
    export SECRET_KEY="ci-only-test-secret-key-0123456789abcdef"
    export TOKEN_LIFETIME_MINUTES="30"
    export TOKEN_ALGORITHM="HS256"
    export S3_ENDPOINT="https://storage.yandexcloud.net"
    export S3_ACCESS_KEY="dummy-ci-access-key"
    export S3_SECRET_KEY="dummy-ci-secret-key"
    export S3_BUCKET="dummy-ci-bucket"
    export S3_REGION="ru-central1"

    "{{backend_python}}" - <<'PY'
    import sys
    import unittest

    suite = unittest.defaultTestLoader.discover("tests", pattern="test_*.py")
    count = suite.countTestCases()
    if count == 0:
        sys.exit("ERROR: no tests discovered")

    result = unittest.TextTestRunner(verbosity=2).run(suite)
    print(f"Discovered: {count}; failures: {len(result.failures)}; "
          f"errors: {len(result.errors)}; skipped: {len(result.skipped)}")
    if not result.wasSuccessful() or result.skipped:
        sys.exit(1)
    PY

# Contract and model tests that need no database.
[group('backend')]
be-test-contract:
    #!/usr/bin/env bash
    set -euo pipefail
    if [ ! -x "{{backend_python}}" ]; then
        echo "error: {{backend_python}} is missing; run 'just be-install' first" >&2
        exit 1
    fi
    export PYTHONPATH="{{root}}/app"
    "{{backend_python}}" -m unittest discover -s tests -p 'test_contract_models.py' -v
