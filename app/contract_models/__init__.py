"""Pydantic v2 models generated from docs/openapi.yaml.

Import the generated DTOs from ``contract_models.models``; this package
deliberately re-exports nothing, because the contract reuses generic schema
names (Status, Kind) across resources.

Regenerate with scripts/gen-contract-models.sh; models.py is generated output
and must not be edited by hand.

The module needs Python 3.11+ (StrEnum) and the runtime pins of
requirements.txt to import: it imports EmailStr and AwareDatetime, and
EmailStr requires email-validator.
"""
