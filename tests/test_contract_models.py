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

import functools
import types
import unittest
from pathlib import Path

import yaml
from fastapi import FastAPI
from openapi_schema_validator import OAS31Validator
from pydantic import BaseModel, ConfigDict, Field, ValidationError
from referencing import Registry, Resource
from referencing.jsonschema import DRAFT202012

import test_erd as runtime
import test_http_errors_cors as http_runtime
from contract_models.models import (
    LaunchResponse,
    ModuleCreateRequest,
    ModuleUpdateRequest,
    PreviousLaunchContextResponse,
)
from models.modules import Module
from schemas.modules import CreateModuleRequest, ModuleResponse, UpdateModuleRequest


MODULE_FIELDS = {'id', 'owner_id', 'title', 'description', 'created_at', 'updated_at'}
CANONICAL_DESCRIPTION = 'Может быть пустой строкой.'

#: Generated 3.1 response models whose members are required *and* nullable.
LAUNCH_RESPONSE = {
    'id': 7,
    'module_id': 3,
    'title': 'Запуск',
    'description': '',
    'year': 2026,
    'semester': 'autumn-2026',
    'status': 'draft',
    'copied_from_launch_id': None,
    'starts_on': None,
    'ends_on': None,
    'participant_count': None,
    'changes_summary': None,
    'changes_reason': None,
    'created_at': '2026-01-02T03:04:05Z',
    'updated_at': '2026-01-02T03:04:05+00:00',
}
NULLABLE_LAUNCH_MEMBERS = (
    'copied_from_launch_id', 'starts_on', 'ends_on',
    'participant_count', 'changes_summary', 'changes_reason',
)
LAUNCH_DESIGN_RESPONSE = {
    'launch_id': 7,
    'template_version': 1,
    'data': {},
    'created_at': None,
    'updated_at': None,
}
LAUNCH_REFLECTION_RESPONSE = {
    'launch_id': 7,
    'what_went_well': None,
    'recurring_problems': None,
    'materials_to_update': None,
    'decisions_to_keep': None,
    'created_at': None,
    'updated_at': None,
}
NOTE_RESPONSE = {
    'id': 5,
    'launch_id': 7,
    'material_id': None,
    'section_id': None,
    'author_id': 3,
    'title': 'Заметка',
    'content': 'Текст',
    'problem_or_practice': None,
    'proposed_solution': None,
    'priority': 'medium',
    'status': 'open',
    'created_at': '2026-01-02T03:04:05Z',
    'updated_at': '2026-01-02T03:04:05Z',
}
STORED_FILE_SUMMARY = {
    'id': 11,
    'original_filename': 'lecture.txt',
    'mime_type': 'text/plain',
    'size_bytes': 12,
}
STORED_FILE_RESPONSE = {
    'id': 11,
    'original_filename': 'lecture.txt',
    'mime_type': 'text/plain',
    'size_bytes': 12,
    'usage_count': 0,
    'uploaded_by_id': 3,
    'deletion_pending': False,
    'indexing_status': 'pending',
    'indexing_error_code': None,
    'indexed_at': None,
    'created_at': '2026-01-02T03:04:05Z',
}
MATERIAL_RESPONSE = {
    'id': 5,
    'launch_id': 7,
    'section_id': None,
    'stored_file_id': 11,
    'file': STORED_FILE_SUMMARY,
    'title': 'Лекция',
    'description': None,
    'kind': 'plan',
    'position': 0,
    'copied_from_material_id': None,
    'created_at': '2026-01-02T03:04:05Z',
    'updated_at': '2026-01-02T03:04:05Z',
}
STORED_FILE_REFERENCE = {
    'module_id': 3,
    'module_title': 'Модуль',
    'launch_id': 7,
    'launch_title': 'Запуск',
    'material_id': 5,
    'material_title': 'Лекция',
}


def without(mapping, key):
    """A copy of ``mapping`` with ``key`` omitted (distinct from explicit null)."""
    return {name: value for name, value in mapping.items() if name != key}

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

ROOT = Path(__file__).resolve().parents[1]
OPENAPI = ROOT / 'docs' / 'openapi.yaml'
CONTRACT_URI = 'urn:kms:test-contract'


@functools.lru_cache(maxsize=1)
def contract_document():
    return yaml.safe_load(OPENAPI.read_text(encoding='utf-8'))


@functools.lru_cache(maxsize=1)
def contract_registry():
    return Registry().with_resource(
        CONTRACT_URI,
        Resource.from_contents(
            contract_document(), default_specification=DRAFT202012,
        ),
    )


def schema_validator(*pointer):
    reference = '/'.join(
        str(part).replace('~', '~0').replace('/', '~1') for part in pointer
    )
    return OAS31Validator(
        {'$ref': f'{CONTRACT_URI}#/{reference}'},
        registry=contract_registry(),
        format_checker=OAS31Validator.FORMAT_CHECKER,
    )


def schema_errors(*pointer, instance):
    return [error.message for error in schema_validator(*pointer).iter_errors(instance)]


def schema_branch(node, *keys):
    """Find a schema node carrying every requested key, including union arms."""
    if isinstance(node, dict) and all(key in node for key in keys):
        return node
    if isinstance(node, dict):
        for union in ('anyOf', 'oneOf', 'allOf'):
            for branch in node.get(union, []):
                found = schema_branch(branch, *keys)
                if found is not None:
                    return found
        if isinstance(node.get('$ref'), str) and node['$ref'].startswith('#/'):
            target = contract_document()
            for part in node['$ref'][2:].split('/'):
                target = target[part]
            return schema_branch(target, *keys)
    return None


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


class GeneratedNullableResponseTests(unittest.TestCase):
    """The generated 3.1 DTOs keep required-but-nullable response members."""

    def test_launch_response_requires_nullable_members(self):
        model = LaunchResponse
        parsed = model.model_validate(LAUNCH_RESPONSE)
        for member in NULLABLE_LAUNCH_MEMBERS:
            with self.subTest(member=member):
                self.assertIn(member, model.model_fields)
                self.assertTrue(model.model_fields[member].is_required())
                self.assertIsNone(getattr(parsed, member))
                with self.assertRaises(ValidationError) as omitted:
                    model.model_validate(without(LAUNCH_RESPONSE, member))
                self.assertEqual(
                    [(error['type'], error['loc']) for error in omitted.exception.errors()],
                    [('missing', (member,))],
                )
        wrong_types = {
            'copied_from_launch_id': 'not-an-integer',
            'starts_on': 5,
            'ends_on': {'date': '2026-09-30'},
            'participant_count': 'many',
            'changes_summary': 5,
            'changes_reason': ['Причина'],
        }
        for member, value in wrong_types.items():
            with self.subTest(member=member, value=value):
                with self.assertRaises(ValidationError) as wrong:
                    model.model_validate(dict(LAUNCH_RESPONSE, **{member: value}))
                self.assertEqual(wrong.exception.errors()[0]['loc'], (member,))

        filled = model.model_validate(dict(
            LAUNCH_RESPONSE,
            copied_from_launch_id=4,
            starts_on='2026-09-01',
            ends_on='2026-09-30',
            participant_count=0,
            changes_summary='Изменения',
            changes_reason='Причина',
        ))
        self.assertEqual(filled.copied_from_launch_id, 4)
        self.assertEqual(filled.starts_on.isoformat(), '2026-09-01')
        self.assertEqual(filled.ends_on.isoformat(), '2026-09-30')
        self.assertEqual(filled.participant_count, 0)
        self.assertEqual(filled.changes_summary, 'Изменения')
        self.assertEqual(filled.changes_reason, 'Причина')

    def test_previous_launch_context_requires_nullable_references(self):
        model = PreviousLaunchContextResponse
        nulls = {'source_launch': None, 'design': None, 'notes': {}, 'reflection': None}
        parsed = model.model_validate(nulls)
        for member in ('source_launch', 'design', 'notes', 'reflection'):
            with self.subTest(member=member):
                self.assertTrue(model.model_fields[member].is_required())
                with self.assertRaises(ValidationError) as omitted:
                    model.model_validate(without(nulls, member))
                self.assertEqual(
                    [(error['type'], error['loc']) for error in omitted.exception.errors()],
                    [('missing', (member,))],
                )
        for member in ('source_launch', 'design', 'reflection'):
            self.assertIsNone(getattr(parsed, member))
        # The notes map is required and non-null; the three references accept
        # their own object or null and reject any other type.
        self.assertEqual(parsed.notes, {})
        with self.assertRaises(ValidationError):
            model.model_validate(dict(nulls, notes=None))
        for member in ('source_launch', 'design', 'reflection'):
            with self.subTest(member=member):
                with self.assertRaises(ValidationError) as wrong:
                    model.model_validate(dict(nulls, **{member: 5}))
                self.assertEqual(wrong.exception.errors()[0]['loc'], (member,))

        filled = model.model_validate({
            'source_launch': LAUNCH_RESPONSE,
            'design': LAUNCH_DESIGN_RESPONSE,
            'notes': {'5': NOTE_RESPONSE},
            'reflection': LAUNCH_REFLECTION_RESPONSE,
        })
        self.assertEqual(filled.source_launch.id, 7)
        self.assertEqual(filled.source_launch.starts_on, None)
        self.assertEqual(filled.design.template_version, 1)
        self.assertEqual(filled.design.data.model_dump(exclude_none=True), {})
        self.assertEqual(list(filled.notes), ['5'])
        self.assertEqual(filled.notes['5'].title, 'Заметка')
        self.assertIsNone(filled.reflection.what_went_well)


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


class CanonicalV3SchemaFixtureTests(unittest.TestCase):
    """Direct OAS 3.1 fixtures for constraints Pydantic generation may lose."""

    def assert_valid(self, pointer, instance):
        self.assertEqual(schema_errors(*pointer, instance=instance), [])

    def assert_invalid(self, pointer, instance):
        self.assertNotEqual(schema_errors(*pointer, instance=instance), [])

    def test_launch_canonical_fields_and_patch_null_rules(self):
        create = ('components', 'schemas', 'LaunchCreateRequest')
        for accepted in (
            {'title': 'Запуск', 'year': 1000, 'semester': 'spring-1000'},
            {'title': 'Запуск', 'year': 9999, 'semester': 'autumn-9999'},
        ):
            self.assert_valid(create, accepted)
        for rejected in (
            {'title': 'Запуск', 'year': 999, 'semester': 'spring-0999'},
            {'title': 'Запуск', 'year': 10000, 'semester': 'autumn-9999'},
            {'title': 'Запуск', 'year': 2026, 'semester': 'Осень'},
            {'title': 'Запуск', 'year': 2026, 'semester': 'summer-2026'},
            {'title': 'Запуск', 'year': 2026, 'semester': 'Spring-2026'},
            {'title': 'Запуск', 'year': 2026, 'semester': 'spring-26'},
            {'title': 'Запуск', 'year': 2026, 'semester': 'spring-2026 '},
            {'title': 'Запуск', 'year': 2026, 'semester': 'spring-2026', 'extra': 1},
        ):
            self.assert_invalid(create, rejected)

        update = ('components', 'schemas', 'LaunchUpdateRequest')
        for accepted in (
            {},
            {'title': 'Запуск'},
            {'year': 9999},
            {'semester': 'autumn-9999'},
            {'starts_on': None, 'ends_on': None},
            {'participant_count': None, 'changes_summary': None, 'changes_reason': None},
        ):
            self.assert_valid(update, accepted)
        for rejected in (
            {'title': None}, {'description': None}, {'year': None},
            {'semester': None}, {'status': None},
            {'year': 999}, {'semester': 'Spring-2026'}, {'unknown': True},
        ):
            self.assert_invalid(update, rejected)

        copy = ('components', 'schemas', 'LaunchCopyRequest')
        base = {'title': 'Копия', 'year': 2028, 'semester': 'spring-2028'}
        for accepted in (
            base,
            {**base, 'material_ids': []},
            {**base, 'material_ids': [1, 2]},
            {**base, 'material_ids': [2, 1]},
            {**base, 'description': 'Описание', 'status': 'active'},
        ):
            self.assert_valid(copy, accepted)
        for rejected in (
            {'year': 2028, 'semester': 'spring-2028'},
            {**base, 'material_ids': None},
            {**base, 'material_ids': {}},
            {**base, 'material_ids': [0]},
            {**base, 'material_ids': [-1]},
            {**base, 'material_ids': [1, 1]},
            {**base, 'material_ids': ['1']},
            {**base, 'material_ids': 1},
            {**base, 'unknown': True},
            {**base, 'year': 999},
        ):
            self.assert_invalid(copy, rejected)

        response = ('components', 'schemas', 'LaunchResponse')
        self.assert_valid(response, LAUNCH_RESPONSE)
        self.assert_invalid(response, dict(LAUNCH_RESPONSE, year=999, semester='spring-0999'))
        self.assert_invalid(response, dict(LAUNCH_RESPONSE, semester='Осень'))
        self.assert_invalid(response, without(LAUNCH_RESPONSE, 'semester'))

    def test_material_and_stored_file_contract_fixtures(self):
        create = ('components', 'schemas', 'MaterialCreateRequest')
        for accepted in (
            {'stored_file_id': 11, 'title': 'Лекция'},
            {'stored_file_id': 11, 'title': 'Лекция', 'section_id': None,
             'description': None, 'kind': 'plan', 'position': 0},
            {'stored_file_id': 1, 'title': 'Т', 'kind': 'feedback'},
        ):
            self.assert_valid(create, accepted)
        for rejected in (
            {},
            {'title': 'Лекция'},
            {'stored_file_id': 11},
            {'stored_file_id': 11, 'title': 'Лекция', 'file': 'binary'},
            {'stored_file_id': 0, 'title': 'Лекция'},
            {'stored_file_id': None, 'title': 'Лекция'},
            {'stored_file_id': 11, 'title': 'Лекция', 'section_id': 0},
            {'stored_file_id': 11, 'title': 'Лекция', 'kind': 'video'},
            {'stored_file_id': 11, 'title': 'Лекция', 'extra': 1},
        ):
            self.assert_invalid(create, rejected)

        update = ('components', 'schemas', 'MaterialUpdateRequest')
        for accepted in (
            {},
            {'stored_file_id': 11},
            {'title': 'Лекция', 'kind': 'reading', 'position': 0, 'stored_file_id': 11},
            {'description': None, 'section_id': None},
        ):
            self.assert_valid(update, accepted)
        for rejected in (
            {'stored_file_id': None},
            {'stored_file_id': 0},
            {'title': None},
            {'kind': None},
            {'position': None},
            {'section_id': 0},
            {'unknown': True},
        ):
            self.assert_invalid(update, rejected)

        material = ('components', 'schemas', 'MaterialResponse')
        self.assert_valid(material, MATERIAL_RESPONSE)
        self.assert_invalid(material, without(MATERIAL_RESPONSE, 'file'))
        self.assert_invalid(material, dict(MATERIAL_RESPONSE, file=None))
        self.assert_invalid(material, dict(
            MATERIAL_RESPONSE, file=without(STORED_FILE_SUMMARY, 'id')))
        self.assert_invalid(material, dict(
            MATERIAL_RESPONSE, file=dict(STORED_FILE_SUMMARY, usage_count=0)))
        self.assert_invalid(material, without(MATERIAL_RESPONSE, 'stored_file_id'))

        stored_file = ('components', 'schemas', 'StoredFileResponse')
        self.assert_valid(stored_file, STORED_FILE_RESPONSE)
        self.assert_invalid(stored_file, without(STORED_FILE_RESPONSE, 'usage_count'))
        self.assert_invalid(stored_file, dict(STORED_FILE_RESPONSE, usage_count=-1))
        self.assert_invalid(stored_file, dict(STORED_FILE_RESPONSE, usage_count=None))

        references = ('components', 'schemas', 'StoredFileReferenceList')
        self.assert_valid(references, [])
        self.assert_valid(references, [STORED_FILE_REFERENCE, dict(STORED_FILE_REFERENCE, material_id=6)])
        self.assert_invalid(references, {})
        self.assert_invalid(references, {'5': STORED_FILE_REFERENCE})
        self.assert_invalid(references, [without(STORED_FILE_REFERENCE, 'module_id')])
        self.assert_invalid(references, [dict(STORED_FILE_REFERENCE, extra=1)])

        deletion = ('components', 'schemas', 'StoredFileDeletionRequest')
        self.assert_valid(deletion, {'include_referencing_materials': True})
        for rejected in (
            {},
            {'include_referencing_materials': False},
            {'include_referencing_materials': None},
            {'include_referencing_materials': 1},
            {'include_referencing_materials': 'true'},
            {'include_referencing_materials': True, 'extra': True},
        ):
            self.assert_invalid(deletion, rejected)

        upload = ('components', 'schemas', 'StoredFileUploadForm')
        self.assert_valid(upload, {'file': 'binary-content'})
        self.assert_invalid(upload, {})
        self.assert_invalid(upload, {'file': 'binary-content', 'extra': 'x'})

    def test_note_schemas_drop_cause_and_launch_422_accepts_both_arms(self):
        document = contract_document()['components']['schemas']
        for name in ('NoteCreateRequest', 'NoteUpdateRequest', 'NoteResponse'):
            with self.subTest(schema=name):
                self.assertNotIn('cause', document[name]['properties'])
                self.assertIs(document[name]['additionalProperties'], False)
        create = ('components', 'schemas', 'NoteCreateRequest')
        update = ('components', 'schemas', 'NoteUpdateRequest')
        response = ('components', 'schemas', 'NoteResponse')
        self.assert_valid(create, {'title': 'Заметка', 'content': 'Текст'})
        self.assert_valid(update, {})
        self.assert_valid(response, NOTE_RESPONSE)
        for pointer, base in ((create, {'title': 'Заметка', 'content': 'Текст'}),
                              (update, {}), (response, NOTE_RESPONSE)):
            with self.subTest(pointer=pointer):
                self.assert_invalid(pointer, dict(base, cause='Причина'))
                self.assert_invalid(pointer, dict(base, cause=None))

        validation = {'detail': [{
            'type': 'string_pattern_mismatch',
            'loc': ['body', 'semester'],
            'msg': 'String should match pattern',
        }]}
        business = {'error': {
            'ErrorCode': 'INVALID_LAUNCH_SEMESTER',
            'ErrorMessage': 'Семестр не соответствует году запуска',
            'ErrorField': 'semester',
            'ErrorContext': None,
        }}
        for path, method in (
            ('/modules/{module_id}/launches', 'post'),
            ('/launches/{launch_id}', 'patch'),
        ):
            unprocessable = (
                'paths', path, method, 'responses', '422', 'content',
                'application/json', 'schema',
            )
            for accepted in (business, validation):
                self.assert_valid(unprocessable, accepted)
            self.assert_invalid(unprocessable, {'detail': 'Missing boundary in multipart.'})


class GeneratedV3ModelTests(unittest.TestCase):
    """The regenerated v3 Pydantic contract models, checked from YAML."""

    def model(self, name):
        import contract_models.models as generated
        model = getattr(generated, name, None)
        self.assertIsNotNone(model, f'generated v3 model {name} is missing')
        return model

    def test_requiredness_and_properties_match_canonical_components(self):
        document = contract_document()['components']['schemas']
        names = (
            'LaunchCreateRequest', 'LaunchUpdateRequest', 'LaunchCopyRequest',
            'LaunchResponse', 'MaterialCreateRequest', 'MaterialUpdateRequest',
            'MaterialResponse', 'StoredFileSummary', 'StoredFileResponse',
            'StoredFileReference', 'StoredFileDeletionRequest',
            'StoredFileUploadForm', 'NoteCreateRequest', 'NoteUpdateRequest',
            'NoteResponse',
        )
        for name in names:
            with self.subTest(model=name):
                model = self.model(name)
                canonical = document[name]
                generated = model.model_json_schema()
                if canonical.get('type') == 'array':
                    self.assertEqual(generated.get('type'), 'array')
                    continue
                self.assertEqual(set(generated.get('properties', {})), set(canonical['properties']))
                self.assertEqual(set(generated.get('required', [])), set(canonical.get('required', [])))
                self.assertIs(generated.get('additionalProperties'), False)

    def test_launch_models_enforce_patterns_bounds_and_copy_selection(self):
        create = self.model('LaunchCreateRequest')
        self.assertEqual(set(create.model_fields), {
            'title', 'description', 'year', 'semester', 'status',
            'starts_on', 'ends_on', 'participant_count', 'changes_summary',
            'changes_reason',
        })
        for model in (create, self.model('LaunchUpdateRequest'),
                      self.model('LaunchCopyRequest'), self.model('LaunchResponse')):
            with self.subTest(model=model.__name__):
                schema = model.model_json_schema()
                self.assertIsNotNone(schema_branch(
                    schema['properties']['year'], 'minimum', 'maximum'))
                self.assertIsNotNone(schema_branch(
                    schema['properties']['semester'], 'pattern'))

        parsed = create.model_validate({
            'title': 'Запуск', 'year': 2026, 'semester': 'autumn-2026'})
        self.assertEqual(parsed.description, '')
        self.assertEqual(parsed.status, 'draft')
        for invalid in (
            {'title': 'Запуск', 'year': 999, 'semester': 'spring-0999'},
            {'title': 'Запуск', 'year': 10000, 'semester': 'autumn-9999'},
            {'title': 'Запуск', 'year': 2026, 'semester': 'Осень'},
            {'title': 'Запуск', 'year': 2026, 'semester': 'summer-2026'},
            {'title': 'Запуск', 'year': 2026, 'semester': 'Spring-2026'},
            {'title': 'Запуск', 'year': 2026, 'semester': 'spring-26'},
        ):
            with self.subTest(invalid=invalid), self.assertRaises(ValidationError):
                create.model_validate(invalid)

        update = self.model('LaunchUpdateRequest')
        update.model_validate({})
        update.model_validate({'year': 1000, 'semester': 'spring-1000'})
        for invalid in ({'year': 999}, {'year': 10000}, {'semester': 'summer-2026'}):
            with self.subTest(update=invalid), self.assertRaises(ValidationError):
                update.model_validate(invalid)

        copy = self.model('LaunchCopyRequest')
        self.assertFalse(copy.model_fields['material_ids'].is_required())
        self.assertEqual(
            set(copy.model_fields) - set(create.model_fields), {'material_ids'})
        for selection in ([], [1, 2], [2, 1]):
            copy.model_validate({
                'title': 'Копия', 'year': 2028, 'semester': 'spring-2028',
                'material_ids': selection,
            })
        for selection in ([0], [-1], ['not-an-int'], {}):
            with self.subTest(selection=selection), self.assertRaises(ValidationError):
                copy.model_validate({
                    'title': 'Копия', 'year': 2028, 'semester': 'spring-2028',
                    'material_ids': selection,
                })

    def test_material_file_copy_and_library_models(self):
        material_create = self.model('MaterialCreateRequest')
        for name in ('stored_file_id', 'title'):
            self.assertTrue(material_create.model_fields[name].is_required())
        material_create.model_validate({'stored_file_id': 11, 'title': 'Лекция'})
        for invalid in (
            {'title': 'Лекция'},
            {'stored_file_id': 0, 'title': 'Лекция'},
            {'stored_file_id': 11, 'title': 'Лекция', 'file': 'binary'},
        ):
            with self.subTest(create=invalid), self.assertRaises(ValidationError):
                material_create.model_validate(invalid)

        material_update = self.model('MaterialUpdateRequest')
        self.assertFalse(material_update.model_fields['stored_file_id'].is_required())
        material_update.model_validate({})
        material_update.model_validate({'stored_file_id': 11})
        with self.assertRaises(ValidationError):
            material_update.model_validate({'stored_file_id': 0})

        summary = self.model('StoredFileSummary')
        parsed_summary = summary.model_validate(STORED_FILE_SUMMARY)
        self.assertEqual(parsed_summary.id, 11)
        for invalid in (
            without(STORED_FILE_SUMMARY, 'id'),
            dict(STORED_FILE_SUMMARY, extra=1),
        ):
            with self.subTest(summary=invalid), self.assertRaises(ValidationError):
                summary.model_validate(invalid)

        material = self.model('MaterialResponse')
        parsed_material = material.model_validate(MATERIAL_RESPONSE)
        self.assertEqual(parsed_material.file.original_filename, 'lecture.txt')
        self.assertEqual(parsed_material.file.size_bytes, 12)
        for invalid in (
            without(MATERIAL_RESPONSE, 'file'),
            dict(MATERIAL_RESPONSE, file=None),
            dict(MATERIAL_RESPONSE, file=without(STORED_FILE_SUMMARY, 'id')),
            dict(MATERIAL_RESPONSE, file=dict(STORED_FILE_SUMMARY, usage_count=0)),
        ):
            with self.subTest(material=invalid), self.assertRaises(ValidationError):
                material.model_validate(invalid)

        stored_file = self.model('StoredFileResponse')
        self.assertTrue(stored_file.model_fields['usage_count'].is_required())
        stored_file.model_validate(STORED_FILE_RESPONSE)
        for invalid in (
            without(STORED_FILE_RESPONSE, 'usage_count'),
            dict(STORED_FILE_RESPONSE, usage_count=-1),
        ):
            with self.subTest(file=invalid), self.assertRaises(ValidationError):
                stored_file.model_validate(invalid)

        reference = self.model('StoredFileReference')
        reference.model_validate(STORED_FILE_REFERENCE)
        with self.assertRaises(ValidationError):
            reference.model_validate(without(STORED_FILE_REFERENCE, 'module_id'))

        references = self.model('StoredFileReferenceList')
        self.assertEqual(references.model_validate([]).root, [])
        self.assertEqual(
            references.model_validate([STORED_FILE_REFERENCE]).root[0].material_id, 5)
        with self.assertRaises(ValidationError):
            references.model_validate({})
        with self.assertRaises(ValidationError):
            references.model_validate([without(STORED_FILE_REFERENCE, 'material_title')])

        deletion = self.model('StoredFileDeletionRequest')
        self.assertTrue(deletion.model_fields['include_referencing_materials'].is_required())
        self.assertIs(deletion.model_validate(
            {'include_referencing_materials': True}).include_referencing_materials, True)
        for invalid in (
            {},
            {'include_referencing_materials': False},
            {'include_referencing_materials': None},
            {'include_referencing_materials': 'true'},
        ):
            with self.subTest(deletion=invalid), self.assertRaises(ValidationError):
                deletion.model_validate(invalid)

        upload = self.model('StoredFileUploadForm')
        self.assertTrue(upload.model_fields['file'].is_required())
        upload.model_validate({'file': 'binary-content'})

    def test_note_dtos_drop_cause_and_old_multipart_models_are_absent(self):
        import contract_models.models as generated
        self.assertFalse(hasattr(generated, 'MaterialCreateForm'))
        self.assertFalse(hasattr(generated, 'MaterialReplaceFileForm'))

        create = self.model('NoteCreateRequest')
        update = self.model('NoteUpdateRequest')
        response = self.model('NoteResponse')
        for model in (create, update, response):
            with self.subTest(model=model.__name__):
                self.assertNotIn('cause', model.model_fields)
                self.assertNotIn('cause', model.model_json_schema()['properties'])
        create.model_validate({'title': 'Заметка', 'content': 'Текст'})
        update.model_validate({})
        response.model_validate(NOTE_RESPONSE)
        for model, payload in (
            (create, {'title': 'Заметка', 'content': 'Текст'}),
            (update, {}),
            (response, NOTE_RESPONSE),
        ):
            for cause in ('Причина', None):
                with self.subTest(model=model.__name__, cause=cause), self.assertRaises(ValidationError):
                    model.model_validate(dict(payload, cause=cause))


if __name__ == '__main__':
    unittest.main()
