#!/usr/bin/env bash
#
# Regenerate app/contract_models/models.py from the canonical OpenAPI contract.
#
# Tool environment (dev-only, never in the API image):
#
#   python3.13 -m venv .venv-codegen
#   .venv-codegen/bin/pip install -r requirements-codegen.txt
#   PYTHON=.venv-codegen/bin/python scripts/gen-contract-models.sh
#
# Works from any working directory. The input is passed relative to the
# repository root on purpose: the generated header must not embed a checkout
# path. Output is deterministic (no timestamps, builtin formatter), so
# re-running on an unchanged contract must leave the tracked file byte
# identical. Never edit the generated module by hand.

set -euo pipefail

repo_root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
python_bin="${PYTHON:-python3}"

cd "$repo_root"

"$python_bin" -m datamodel_code_generator \
    --input docs/openapi.yaml --input-file-type openapi \
    --output app/contract_models/models.py \
    --output-model-type pydantic_v2.BaseModel --target-python-version 3.13 \
    --openapi-scopes schemas --use-annotated --field-constraints \
    --use-standard-collections --use-union-operator \
    --strict-nullable --disable-timestamp --formatters builtin

if [ ! -s app/contract_models/models.py ]; then
    echo "gen-contract-models: app/contract_models/models.py is empty" >&2
    exit 1
fi
