# Backend contract models

Generation and runtime validation both read the frozen contract
`docs/openapi.yaml` (strict OpenAPI 3.1.0 with the default JSON Schema 2020-12
dialect, 50 operations across 29 paths, contract version 3.0.0). The generated
package is never built from `app.openapi()` and never from `docs/api-contract.md`.
This note records which generated DTOs the FastAPI boundary actually uses, why
the others are retained, and how to reproduce the checks. It is not a second API
contract.

## Generated package

| Path | Role |
|---|---|
| `docs/openapi.yaml` | Only generation input; frozen, never edited by tooling. |
| `scripts/gen-contract-models.sh` | Root-relative, non-interactive, deterministic entry point. |
| `requirements-codegen.txt` | Dev-only pinned toolchain (`datamodel-code-generator==0.111.0`, formatters, and the runtime Pydantic pins). Never installed in the API image. |
| `app/contract_models/models.py` | Committed generator output. Never edit by hand. |
| `app/contract_models/__init__.py` | Intentionally re-exports nothing: the contract reuses generic schema names (`Status`, `Kind`) across resources. |

The generated module needs the runtime pins of `requirements.txt` to import
(`EmailStr` requires `email-validator`) and Python 3.11+ (`StrEnum`), so import
checks belong in the API image, not in the tool environment.

### Regenerate and prove no drift

```bash
# Dev tool environment (isolated; not the API image): Python 3.13
python3.13 -m venv .venv-codegen
.venv-codegen/bin/pip install -r requirements-codegen.txt
PYTHON=.venv-codegen/bin/python scripts/gen-contract-models.sh
git diff --exit-code -- app/contract_models/models.py
```

Without a host venv, use a scratch container against a copy of the tree:

```bash
rm -rf /tmp/kms-a2-gen && mkdir -p /tmp/kms-a2-gen
cp -r app docs scripts requirements-codegen.txt /tmp/kms-a2-gen/
docker run --rm -v /tmp/kms-a2-gen:/src -w /src python:3.13-slim bash -c \
  'python -m venv /tmp/venv && /tmp/venv/bin/pip install -q -r requirements-codegen.txt \
   && PYTHON=/tmp/venv/bin/python scripts/gen-contract-models.sh'
diff -u app/contract_models/models.py /tmp/kms-a2-gen/app/contract_models/models.py
```

The script targets Python 3.13 and writes no timestamp or checkout path, so
re-running it on an unchanged contract reproduces the checked-in file
byte-for-byte. `just gen-check` from the pinned shells does the same for both
generated artifacts and restores them afterwards.

## Adoption matrix

| Boundary | Generated DTO | Decision |
|---|---|---|
| `POST /modules` request body | `ModuleCreateRequest` | **Adopted** as the base of `schemas.modules.CreateModuleRequest`. |
| `ModuleResponse` (all module responses) | `ModuleResponse` | Retained: hand-written; see below. |
| `PATCH /modules/{id}` body | `ModuleUpdateRequest` | Retained: the generated model accepts explicit `null`, the contract forbids it. |
| `POST /auth/login` response `Token` | `Token` | Retained: generated `extra="forbid"` rejects the service's additional `success` field. |
| Every other DTO | — | Not migrated: generated v3 models are checked against the canonical contract, but live FastAPI schemas remain hand-written except `ModuleCreateRequest`. Adopting a generated DTO requires a separate boundary proof, not merely code generation. |

Hand-written domain validators stay exactly where they were: password policy,
launch date and canonical year/semester cross-field rules (including values
merged with persisted launch data), JSONB launch-design validation/serialization
and template generation, and authorization/ownership. Code generation alone does
not migrate HTTP DTOs: the only adopted generated boundary in this checkout
remains `ModuleCreateRequest`.

## Adopted: `ModuleCreateRequest` (`POST /modules`)

`app/schemas/modules.py` declares

```python
class CreateModuleRequest(GeneratedModuleCreateRequest):
    pass
```

so the class name, the FastAPI component name, the router annotation and the
`ModuleService.create_module(user_id, data)` signature are unchanged, while the
field constraints and `extra="forbid"` come only from the generated schema.
No field is redeclared and no validator is added: exactly one validation pass
exists, the generated one.

Equivalence evidence (`tests/test_contract_models.py`):

- generated JSON schema equals the canonical `ModuleCreateRequest` component:
  `title` (`string`, `minLength: 1`, `maxLength: 255`), required `description`
  (`string`, may be empty), `additionalProperties: false`;
- `CreateModuleRequest` subclasses it with no local `__annotations__` and no
  Pydantic decorators, and its field annotations/metadata/requiredness are the
  generated ones;
- instance-level accept/reject and error lists are identical for the generated
  base and the live subclass over the fixture set;
- the live `/modules` POST route's body parameter is that class, and the live
  component is still named `CreateModuleRequest` (the base class is not
  exported as a second component);
- HTTP acceptance, 201 response shape, persistence/read-back and every 422
  `detail` item (`type`, `loc`, `msg`, `ctx`, `input`) match a pre-A2 reference
  built from the commit-`6feab59` schema in a real FastAPI app, for required
  fields, title limits, empty description, nulls, wrong types, unknown fields
  and a non-object body;
- accepted strings are not trimmed or normalized (`"  spaced  "` round-trips).

Intentional live-schema delta: the FastAPI projection now carries the canonical
field description `Может быть пустой строкой.` for `description`. The component
name, requiredness, constraints and `additionalProperties` are unchanged, and no
class docstring is allowed on `CreateModuleRequest` because it would become a
public schema description.

## Retained DTOs and known non-equivalences

- `ModuleResponse` (hand-written): response serialization is proven by the
  Phase A wire tests; the generated model uses `AwareDatetime`, `extra="forbid"`
  and field constraints, which would be a separate response-side proof.
- `ModuleUpdateRequest` (hand-written): generated `title`/`description` are
  `str | None = None`, so `{"title": null}` would be accepted. The hand-written
  validator is the single failing path for explicit null. The generated variant
  is asserted to accept `null` while the hand-written one rejects it, so the
  difference stays documented rather than accidental.
- `Token`: generated `extra="forbid"` rejects the `success` field the auth
  service adds to the response payload.
- Generated response DTOs (`PreviousLaunchContextResponse`, `LaunchResponse`) are
  asserted but not adopted: under the 3.1 dialect their required members keep a
  `type: [..., 'null']` arm, so explicit `null`, omission and wrong types stay
  distinguishable (`GeneratedNullableResponseTests`). The hand-written response
  models remain the serialization boundary until a separate response-side proof
  exists; adopting them now would add `extra="forbid"` and `AwareDatetime`
  constraints to every response.
- Generated v3 models — including `LaunchCopyRequest`, `MaterialCreateRequest`,
  `MaterialUpdateRequest`, `MaterialResponse` with its required `file` summary,
  `StoredFileResponse.usage_count`, `StoredFileReferenceList`,
  `StoredFileDeletionRequest`, and note DTOs without `cause` — are regenerated
  from the canonical YAML and checked by `GeneratedV3ModelTests` and
  `CanonicalV3SchemaFixtureTests`. Those checks are contract evidence, not proof
  that the live HTTP boundary adopts the generated classes. The same suite also
  pins OAS 3.1 constraints that Pydantic generation cannot fully preserve
  (PATCH omitted vs null, array uniqueness/order, multipart binary and
  cross-field rules) directly against the canonical schema.

## Commands

```bash
nix develop .#backend --no-update-lock-file --command just be-install be-test-contract
nix develop .#backend --no-update-lock-file --command just be-install be-test
```

`be-test-contract` discovers 18 tests in `test_contract_models.py`; `be-test`
runs the whole suite on the disposable PostgreSQL container (no skips). The API
image must be rebuilt after `app/contract_models/` changes so the package is
present in `/app/app`:

```bash
docker build -t kms-api-test .
docker run --rm -w /tmp kms-api-test python -c 'import sys; sys.path.insert(0, "/app/app"); from contract_models.models import ModuleCreateRequest; from schemas.modules import CreateModuleRequest; assert issubclass(CreateModuleRequest, ModuleCreateRequest); print("ok")'
```

`docs/openapi.yaml` is part of the image (`COPY docs/openapi.yaml`), so the same
build also serves the opt-in runtime validation without the checkout.
