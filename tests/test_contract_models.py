"""A2-2 evidence: the generated module-create DTO is the live POST /modules boundary.

DTO selection, retained schemas and the exact reproduction commands are
documented in tests/BACKEND_CONTRACT_MODELS.md. This module proves:

* the generated ``ModuleCreateRequest`` matches the canonical component in
  docs/openapi.yaml;
* ``schemas.modules.CreateModuleRequest`` subclasses it verbatim - no
  redeclared fields, no additional validators - and the FastAPI router body
  parameter is that class, under the unchanged component name;
* HTTP acceptance, 422 validation details and 201 serialization match a
  pre-A2 reference built from the old hand-written schema in a real FastAPI
  app, and the create still persists and reads back unchanged.

The reference seam ``PreA2CreateModuleRequest`` is a verbatim copy of
``app/schemas/modules.py::CreateModuleRequest`` at Phase A commit 6feab59. It
runs in a throwaway FastAPI app so expected rejection details come from the
framework's real body-validation path for the old schema, not from the current
app under test.
"""

import types
import unittest

from fastapi import FastAPI
from pydantic import BaseModel, ConfigDict, Field, ValidationError

import test_erd as runtime
import test_http_errors_cors as http_runtime
from contract_models.models import ModuleCreateRequest, ModuleUpdateRequest
from models.modules import Module
from schemas.modules import CreateModuleRequest, ModuleResponse, UpdateModuleRequest


MODULE_FIELDS = {'id', 'owner_id', 'title', 'description', 'created_at', 'updated_at'}
CANONICAL_DESCRIPTION = 'Может быть пустой строкой.'

VALID_PAYLOADS = [
    {'title': 'Модуль', 'description': ''},
    {'title': 'Модуль', 'description': 'Описание модуля'},
    {'title': 't' * 255, 'description': 'd' * 5000},
    # The generated schema must not trim or normalize accepted strings.
    {'title': '  spaced  ', 'description': '  '},
]

INVALID_OBJECT_PAYLOADS = [
    {},
    {'title': 'Модуль'},
    {'description': 'Описание модуля'},
    {'title': '', 'description': ''},
    {'title': 't' * 256, 'description': ''},
    {'title': None, 'description': ''},
    {'title': 'Модуль', 'description': None},
    {'title': 5, 'description': ''},
    {'title': 'Модуль', 'description': 5},
    {'title': 'Модуль', 'description': '', 'owner_id': 2},
    {'title': 'Модуль', 'description': '', 'success': True},
]

NON_OBJECT_BODY = [{'title': 'Модуль'}]


class PreA2CreateModuleRequest(BaseModel):
    """POST /modules body schema before A2 (app/schemas/modules.py at 6feab59)."""

    model_config = ConfigDict(extra='forbid')

    title: str = Field(min_length=1, max_length=255)
    description: str


REFERENCE_APP = FastAPI()


@REFERENCE_APP.post('/modules', status_code=201)
def pre_a2_create_module(data: PreA2CreateModuleRequest):
    """Pre-A2 validation boundary; the response body echoes the accepted payload."""
    return data.model_dump()


def request_reference(method, path, body=None):
    """Drive the reference app through the same ASGI plumbing as the live harness."""
    harness = types.SimpleNamespace(app=REFERENCE_APP)
    return http_runtime.HTTPTestCase.request(harness, method, path, body=body)


def iter_routes(router):
    """Yield leaf routes; FastAPI 0.141 wraps included routers in _IncludedRouter."""
    for route in router.routes:
        original = getattr(route, 'original_router', None)
        if original is not None:
            yield from iter_routes(original)
            continue
        if getattr(route, 'routes', None):
            yield from iter_routes(route)
            continue
        yield route


def assert_canonical_module_create_schema(case, schema):
    """Assert the canonical docs/openapi.yaml ModuleCreateRequest constraints."""
    case.assertEqual(schema['type'], 'object')
    case.assertIs(schema['additionalProperties'], False)
    case.assertEqual(sorted(schema['required']), ['description', 'title'])
    case.assertEqual(set(schema['properties']), {'title', 'description'})
    title = schema['properties']['title']
    case.assertEqual((title['type'], title['minLength'], title['maxLength']), ('string', 1, 255))
    description = schema['properties']['description']
    case.assertEqual(description['type'], 'string')
    case.assertEqual(description.get('description'), CANONICAL_DESCRIPTION)


class GeneratedModuleCreateSchemaTests(unittest.TestCase):
    """The generated DTO and the live subclass against the canonical component."""

    def test_generated_schema_matches_canonical_contract(self):
        assert_canonical_module_create_schema(self, ModuleCreateRequest.model_json_schema())

    def test_create_module_request_inherits_generated_schema_verbatim(self):
        self.assertTrue(issubclass(CreateModuleRequest, ModuleCreateRequest))
        self.assertIsNot(CreateModuleRequest, ModuleCreateRequest)
        # A ``pass`` subclass redeclares nothing: a re-declared field would add
        # an ``__annotations__`` entry and a validator would show up below.
        self.assertNotIn('__annotations__', vars(CreateModuleRequest))
        decorators = CreateModuleRequest.__pydantic_decorators__
        self.assertEqual(dict(decorators.field_validators), {})
        self.assertEqual(dict(decorators.model_validators), {})
        self.assertEqual(dict(decorators.validators), {})
        self.assertEqual(CreateModuleRequest.model_config.get('extra'), 'forbid')
        self.assertEqual(
            tuple(CreateModuleRequest.model_fields),
            tuple(ModuleCreateRequest.model_fields),
        )
        for name, generated_field in ModuleCreateRequest.model_fields.items():
            live_field = CreateModuleRequest.model_fields[name]
            self.assertIs(live_field.annotation, generated_field.annotation)
            self.assertEqual(live_field.metadata, generated_field.metadata)
            self.assertEqual(live_field.is_required(), generated_field.is_required())

    def test_live_component_keeps_its_name_and_canonical_constraints(self):
        spec = runtime.app.openapi()
        components = spec['components']['schemas']
        # The generated base class is not exported as a second component and the
        # subclass did not rename the documented one.
        self.assertNotIn('ModuleCreateRequest', components)
        component = components['CreateModuleRequest']
        assert_canonical_module_create_schema(self, component)
        # Implementation docstrings must not leak into the public schema.
        self.assertNotIn('description', component)
        self.assertEqual(
            spec['paths']['/modules']['post']['requestBody']['content']['application/json']['schema'],
            {'$ref': '#/components/schemas/CreateModuleRequest'},
        )

    def test_router_body_parameter_is_the_generated_subclass(self):
        routes = [
            route for route in iter_routes(runtime.app)
            if getattr(route, 'path', None) == '/modules'
            and 'POST' in getattr(route, 'methods', ())
        ]
        self.assertEqual(len(routes), 1)
        route = routes[0]
        self.assertIs(route.endpoint.__annotations__['data'], CreateModuleRequest)
        body_params = route.dependant.body_params
        self.assertEqual([param.name for param in body_params], ['data'])
        annotation = body_params[0].field_info.annotation
        self.assertIs(annotation, CreateModuleRequest)
        self.assertTrue(issubclass(annotation, ModuleCreateRequest))

    def test_live_model_matches_generated_model_on_every_fixture(self):
        for payload in VALID_PAYLOADS:
            with self.subTest(payload=payload):
                self.assertEqual(
                    CreateModuleRequest.model_validate(payload).model_dump(),
                    ModuleCreateRequest.model_validate(payload).model_dump(),
                )
        for payload in INVALID_OBJECT_PAYLOADS:
            with self.subTest(payload=payload):
                with self.assertRaises(ValidationError) as generated:
                    ModuleCreateRequest.model_validate(payload)
                with self.assertRaises(ValidationError) as live:
                    CreateModuleRequest.model_validate(payload)
                self.assertEqual(
                    live.exception.errors(include_url=False),
                    generated.exception.errors(include_url=False),
                )


class ModuleCreateHTTPParityTests(http_runtime.HTTPTestCase):
    """HTTP parity of the generated-backed request against the pre-A2 boundary."""

    def test_accepted_payloads_match_pre_a2_acceptance_and_serialization(self):
        for payload in VALID_PAYLOADS:
            with self.subTest(payload=payload):
                expected = PreA2CreateModuleRequest.model_validate(payload).model_dump()

                reference_status, _, reference_body = request_reference('POST', '/modules', body=payload)
                self.assertEqual(reference_status, 201, reference_body)
                self.assertEqual(reference_body, expected)

                status, headers, body = self.request('POST', '/modules', body=payload)
                self.assertEqual(status, 201, body)
                self.assertEqual(headers['content-type'], 'application/json')
                self.assertEqual(set(body), MODULE_FIELDS)
                self.assertEqual(
                    {'title': body['title'], 'description': body['description']},
                    expected,
                )
                self.assertEqual(body['owner_id'], 1)

                row = self.fixture.db.get(Module, body['id'])
                self.assertEqual((row.title, row.description), (expected['title'], expected['description']))
                read_status, _, read_body = self.request('GET', f"/modules/{body['id']}")
                self.assertEqual(read_status, 200, read_body)
                self.assertEqual(
                    {'title': read_body['title'], 'description': read_body['description']},
                    expected,
                )

    def test_rejected_payloads_match_pre_a2_validation_details(self):
        for payload in INVALID_OBJECT_PAYLOADS + [NON_OBJECT_BODY]:
            with self.subTest(payload=payload):
                reference_status, _, reference_body = request_reference('POST', '/modules', body=payload)
                self.assertEqual(reference_status, 422)
                self.assertEqual(set(reference_body), {'detail'})

                status, headers, body = self.request('POST', '/modules', body=payload)
                self.assertEqual(status, 422, body)
                self.assertEqual(headers['content-type'], 'application/json')
                self.assertEqual(set(body), {'detail'})

                expected = reference_body['detail']
                actual = body['detail']
                self.assertEqual(len(actual), len(expected), (actual, expected))
                for expected_item, actual_item in zip(expected, actual):
                    for key in ('type', 'loc', 'msg'):
                        self.assertEqual(actual_item[key], expected_item[key])
                    self.assertEqual(actual_item.get('ctx'), expected_item.get('ctx'))
                    self.assertEqual(set(actual_item) - {'input'}, set(expected_item) - {'input'})
                    if actual_item['loc'] == ['body']:
                        # app/main.py redacts `input` for body-level errors; the
                        # reference app uses FastAPI's default handler.
                        self.assertNotIn('input', actual_item)
                    else:
                        self.assertEqual(actual_item['input'], expected_item['input'])


class RetainedBoundarySchemaTests(unittest.TestCase):
    """Schemas deliberately kept hand-written in this phase."""

    def test_update_request_keeps_the_domain_null_rule(self):
        # The generated schema has no null branch for PATCH fields, so adopting
        # it would accept explicit nulls the contract forbids; the hand-written
        # validator stays the single failing path.
        self.assertIsNone(ModuleUpdateRequest(title=None).title)
        with self.assertRaises(ValidationError):
            UpdateModuleRequest(title=None)
        with self.assertRaises(ValidationError):
            UpdateModuleRequest(description=None)
        self.assertEqual(
            UpdateModuleRequest(description='Описание').model_dump(exclude_unset=True),
            {'description': 'Описание'},
        )

    def test_response_schema_is_unchanged(self):
        self.assertEqual(set(ModuleResponse.model_fields), MODULE_FIELDS)
        self.assertEqual(ModuleResponse.model_config.get('extra'), None)


if __name__ == '__main__':
    unittest.main()
