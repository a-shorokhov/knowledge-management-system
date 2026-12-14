"""A2-4 evidence: opt-in observation of real JSON wire traffic.

The canonical input is ``docs/openapi.yaml`` (strict OpenAPI 3.1.0, 48
operations); the observed HTTP surface is the production FastAPI app built from
the real ``core.config.Settings``. Against the installed ``openapi-core`` this
module proves:

* enabled processes load the canonical YAML, disabled ones install no observer
  and do not even import the observer module;
* conforming request/response traffic at a non-canonical host produces no
  finding, while invalid JSON input/output produces a diagnostic that names the
  canonical operation and never changes the downstream outcome;
* capture boundaries and exclusions (body limit, incomplete capture, streamed
  chunk forwarding, multipart upload/replace, presigned downloads, login form
  request, non-JSON bodies, undocumented routes and preflights) hold in both
  directions;
* status, headers and body bytes are identical with validation off and on;
* the 3.1 schema dialect accepts the documented null forms and rejects the
  missing/wrong-typed ones, both in the canonical schema and through the
  observer on a required-but-nullable response member.

Two seams are deliberate and test-only: the fixture ASGI apps below manufacture
wire payloads (including invalid ones) without touching product code, and the
isolated-process driver overrides the ``get_db``/``get_rag_service`` dependencies
the way the Phase A fixtures do. The app, its middleware stack, its exception
handlers and its serialization are the production ones.
"""

import asyncio
import base64
import contextlib
import functools
import json
import logging
import os
import re
import shutil
import subprocess
import sys
import tempfile
import types
import unittest
from pathlib import Path

import yaml
from openapi_core.validation.request.validators import V31RequestValidator
from openapi_core.validation.response.validators import V31ResponseValidator
from openapi_schema_validator import OAS31Validator
from referencing import Registry, Resource
from referencing.jsonschema import DRAFT202012

ROOT = Path(__file__).resolve().parents[1]
APP_DIR = ROOT / 'app'
OPENAPI = ROOT / 'docs' / 'openapi.yaml'

if str(APP_DIR) not in sys.path:
    sys.path.insert(0, str(APP_DIR))

from core.openapi_contract_validation import (  # noqa: E402
    CONTRACT_PATH,
    EXCLUDED_OPERATION_IDS,
    MAX_OBSERVED_BODY_BYTES,
    ContractValidationMiddleware,
    load_contract,
)

LOGGER_NAME = 'core.openapi_contract_validation'
JSON_HEADERS = [(b'content-type', b'application/json')]
FORM_HEADERS = [(b'content-type', b'application/x-www-form-urlencoded')]
MULTIPART_HEADERS = [(b'content-type', b'multipart/form-data; boundary=kms-a2')]

CONFORMING_MODULE = {
    'id': 7,
    'owner_id': 3,
    'title': 'Module',
    'description': '',
    'created_at': '2026-01-02T03:04:05Z',
    'updated_at': '2026-01-02T03:04:05+00:00',
}
CONFORMING_DESIGN = {
    'launch_id': 7,
    'template_version': 1,
    'data': {},
    'created_at': None,
    'updated_at': None,
}
CONFORMING_TOKEN = {'access_token': 'header.payload.signature', 'token_type': 'bearer'}
CONFORMING_LAUNCH = {
    'id': 7,
    'module_id': 3,
    'title': 'Запуск',
    'description': '',
    'year': 2026,
    'semester': 'Осень',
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
CONFORMING_REFLECTION = {
    'launch_id': 7,
    'what_went_well': None,
    'recurring_problems': None,
    'materials_to_update': None,
    'decisions_to_keep': None,
    'created_at': None,
    'updated_at': None,
}
CONFORMING_NOTE = {
    'id': 5,
    'launch_id': 7,
    'material_id': None,
    'section_id': None,
    'author_id': 3,
    'title': 'Заметка',
    'content': 'Текст',
    'problem_or_practice': None,
    'cause': None,
    'proposed_solution': None,
    'priority': 'medium',
    'status': 'open',
    'created_at': '2026-01-02T03:04:05Z',
    'updated_at': '2026-01-02T03:04:05Z',
}
ERROR_ENVELOPE = {'error': {
    'ErrorCode': 'MODULE_NOT_FOUND',
    'ErrorMessage': 'Модуль не найден',
    'ErrorField': None,
    'ErrorContext': None,
}}

#: Values that must never reach a diagnostic: payload values, credentials,
#: bearer tokens, query values and path ids.
SECRET_PASSWORD = 'Super-secret-123'
SECRET_TOKEN = 'bearer-secret-token-value'
SECRET_QUERY = 'secret-query-value'

TIMESTAMP = re.compile(
    rb'\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})'
)
JWT = re.compile(rb'eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+')


@functools.lru_cache(maxsize=1)
def canonical_contract():
    """The real openapi-core contract loaded from the canonical YAML once."""
    return load_contract()


@functools.lru_cache(maxsize=1)
def canonical_document():
    """The canonical YAML as plain data, parsed with the pinned PyYAML."""
    return yaml.safe_load(OPENAPI.read_text(encoding='utf-8'))


CONTRACT_URI = 'urn:kms:openapi'


@functools.lru_cache(maxsize=1)
def v31_registry():
    """The canonical document as the only 2020-12 resource for ``$ref`` lookups."""
    return Registry().with_resource(
        CONTRACT_URI,
        Resource.from_contents(
            canonical_document(), default_specification=DRAFT202012,
        ),
    )


def schema_validator(*pointer):
    """A pinned V31 schema validator for one schema inside the canonical document."""
    reference = '/'.join(
        str(part).replace('~', '~0').replace('/', '~1') for part in pointer
    )
    return OAS31Validator(
        {'$ref': f'{CONTRACT_URI}#/{reference}'},
        registry=v31_registry(),
        format_checker=OAS31Validator.FORMAT_CHECKER,
    )


def schema_errors(validator, instance):
    """Every V31 schema violation message for one instance."""
    return [error.message for error in validator.iter_errors(instance)]


def without(mapping, key):
    """A copy of ``mapping`` with ``key`` omitted (distinct from explicit null)."""
    return {name: value for name, value in mapping.items() if name != key}


def setUpModule():
    """Load the contract before any test starts collecting diagnostics."""
    canonical_contract()


@contextlib.contextmanager
def diagnostics():
    """Collect observer diagnostics with logging enabled for this block."""
    logger = logging.getLogger(LOGGER_NAME)
    messages = []

    class Collector(logging.Handler):
        def emit(self, record):
            messages.append(record.getMessage())

    handler = Collector(logging.DEBUG)
    previous_level = logger.level
    previous_propagate = logger.propagate
    previous_disable = logging.root.manager.disable
    logger.addHandler(handler)
    logger.setLevel(logging.DEBUG)
    logger.propagate = False
    logging.disable(logging.NOTSET)
    try:
        yield messages
    finally:
        logging.disable(previous_disable)
        logger.removeHandler(handler)
        logger.setLevel(previous_level)
        logger.propagate = previous_propagate


def parse_diagnostics(messages):
    """Return ``[(direction, operation, category, status)]`` for each record."""
    parsed = []
    for message in messages:
        tokens = message.split()
        parsed.append((
            tokens[1] if len(tokens) > 1 else None,
            next((t.split('=', 1)[1] for t in tokens if t.startswith('operation=')), None),
            next((t.split('=', 1)[1] for t in tokens if t.startswith('category=')), None),
            next((t.split('=', 1)[1] for t in tokens if t.startswith('status=')), None),
        ))
    return parsed


def findings(messages):
    """Diagnostics without the status, as a set."""
    return {observation[:3] for observation in parse_diagnostics(messages)}


def json_payload(value):
    return json.dumps(value, ensure_ascii=False).encode()


def asgi_scope(method, path, headers, *, query_string=b'',
               host='api.kms.test', port=8443):
    return {
        'type': 'http',
        'asgi': {'version': '3.0', 'spec_version': '2.3'},
        'http_version': '1.1',
        'method': method,
        'scheme': 'https',
        'path': path,
        'raw_path': path.encode(),
        'query_string': query_string,
        'root_path': '',
        'headers': [(b'host', f'{host}:{port}'.encode()), *headers],
        'server': (host, port),
        'client': ('127.0.0.1', 12345),
    }


class Exchange:
    """Captured ASGI result of one request/response pair."""

    def __init__(self, messages):
        start = next(m for m in messages if m['type'] == 'http.response.start')
        self.status = start['status']
        self.raw_headers = [tuple(header) for header in start['headers']]
        self.body = b''.join(
            m.get('body', b'') for m in messages if m['type'] == 'http.response.body'
        )


async def discard(message):
    """Terminal ASGI send target when the response is not inspected."""


def call(app, method, path, *, body=b'', headers=(), query_string=b'',
         host='api.kms.test', port=8443):
    """Send one request through an ASGI app and capture every response message."""
    scope = asgi_scope(method, path, list(headers),
                       query_string=query_string, host=host, port=port)
    pending = [{'type': 'http.request', 'body': body, 'more_body': False}]
    sent = []

    async def receive():
        if pending:
            return pending.pop(0)
        return {'type': 'http.disconnect'}

    async def send(message):
        sent.append(message)

    asyncio.run(app(scope, receive, send))
    return Exchange(sent)


def json_app(payload, status=200, content_type='application/json'):
    """Deterministic ASGI app returning one serialized payload."""
    body = payload if isinstance(payload, bytes) else json_payload(payload)

    async def app(scope, receive, send):
        await send({'type': 'http.response.start', 'status': status, 'headers': [
            (b'content-type', content_type.encode()),
        ]})
        await send({'type': 'http.response.body', 'body': body, 'more_body': False})

    return app


def observing(app):
    """Wrap a fixture app exactly as the enabled production app is wrapped."""
    contract, server_url = canonical_contract()
    return ContractValidationMiddleware(app, contract=contract, server_url=server_url)


class ContractLoadingTests(unittest.TestCase):
    """Enabled processes load the canonical 3.1.0 document, not a projection."""

    def test_contract_path_is_the_canonical_yaml(self):
        self.assertEqual(CONTRACT_PATH, OPENAPI)
        self.assertTrue(OPENAPI.is_file())
        self.assertEqual(OPENAPI.read_text(encoding='utf-8').splitlines()[0],
                         'openapi: 3.1.0')

    def test_loaded_contract_covers_all_canonical_operations(self):
        contract, server_url = canonical_contract()
        document = contract.spec.read_value()
        operation_ids = {
            operation['operationId']
            for path_item in document['paths'].values()
            for operation in path_item.values()
            if isinstance(operation, dict) and 'operationId' in operation
        }
        self.assertEqual(document['openapi'], '3.1.0')
        self.assertEqual(len(operation_ids), 48)
        self.assertEqual(str(contract.version), 'OpenAPIV3.1')
        # The dialect is selected from the document version, so assert the real
        # participant classes instead of only the version label.
        self.assertIsInstance(contract.request_validator, V31RequestValidator)
        self.assertIsInstance(contract.response_validator, V31ResponseValidator)
        self.assertEqual(server_url, document['servers'][0]['url'].rstrip('/'))

    def test_excluded_operations_are_documented(self):
        contract, _ = canonical_contract()
        operation_ids = {
            operation['operationId']
            for path_item in contract.spec.read_value()['paths'].values()
            for operation in path_item.values()
            if isinstance(operation, dict) and 'operationId' in operation
        }
        self.assertEqual(EXCLUDED_OPERATION_IDS - operation_ids, set())


class CanonicalSchemaInstanceTests(unittest.TestCase):
    """The 2020-12 schema dialect behind OpenAPI 3.1, checked on real instances."""

    def test_v31_instances_follow_the_documented_null_rules(self):
        launch = schema_validator('components', 'schemas', 'LaunchResponse')
        self.assertEqual(schema_errors(launch, CONFORMING_LAUNCH), [])
        for member in ('copied_from_launch_id', 'starts_on', 'ends_on',
                       'participant_count', 'changes_summary', 'changes_reason'):
            with self.subTest(member=member):
                self.assertIn(
                    f"'{member}' is a required property",
                    schema_errors(launch, without(CONFORMING_LAUNCH, member)),
                )
        self.assertTrue(schema_errors(
            launch, dict(CONFORMING_LAUNCH, participant_count='many')))
        self.assertTrue(schema_errors(
            launch, dict(CONFORMING_LAUNCH, participant_count=-1)))
        self.assertTrue(schema_errors(launch, dict(CONFORMING_LAUNCH, starts_on=5)))
        for broken_date in ('2026-09-31', '01.09.2026', '2026-09-01T00:00:00Z'):
            with self.subTest(date=broken_date):
                self.assertTrue(schema_errors(
                    launch, dict(CONFORMING_LAUNCH, starts_on=broken_date)))
        self.assertEqual(
            schema_errors(launch, dict(CONFORMING_LAUNCH, starts_on='2026-09-01')), [])
        self.assertTrue(schema_errors(launch, dict(CONFORMING_LAUNCH, owner_id=1)))

        emails = schema_validator('components', 'schemas', 'UserCreateRequest')
        self.assertEqual(schema_errors(emails, {
            'username': 'owner', 'email': 'owner@example.com',
            'password': 'Owner-password-123'}), [])
        self.assertTrue(schema_errors(emails, {
            'username': 'owner', 'email': 'not-an-email',
            'password': 'Owner-password-123'}))

        # Nullable referenced objects are a union outside the reference; the
        # notes map stays a non-null ID-keyed map of NoteResponse.
        context = schema_validator(
            'components', 'schemas', 'PreviousLaunchContextResponse')
        self.assertEqual(schema_errors(context, {
            'source_launch': None, 'design': None, 'notes': {}, 'reflection': None}), [])
        self.assertEqual(schema_errors(context, {
            'source_launch': CONFORMING_LAUNCH, 'design': CONFORMING_DESIGN,
            'notes': {'5': CONFORMING_NOTE}, 'reflection': CONFORMING_REFLECTION}), [])
        for member in ('source_launch', 'design', 'notes', 'reflection'):
            with self.subTest(member=member):
                self.assertIn(
                    f"'{member}' is a required property",
                    schema_errors(context, without({
                        'source_launch': None, 'design': None,
                        'notes': {}, 'reflection': None}, member)),
                )
        self.assertTrue(schema_errors(context, {
            'source_launch': 5, 'design': None, 'notes': {}, 'reflection': None}))
        self.assertTrue(schema_errors(context, {
            'source_launch': None, 'design': None, 'notes': None,
            'reflection': None}))

        # The retrospective body is optional: omission, {} and explicit null are
        # distinct accepted cases, other types and unknown fields are not.
        retrospective = canonical_document()['paths'][
            '/launches/{launch_id}/ai-retrospectives']['post']
        self.assertIs(retrospective['requestBody']['required'], False)
        body = schema_validator(
            'paths', '/launches/{launch_id}/ai-retrospectives', 'post', 'requestBody',
            'content', 'application/json', 'schema')
        for accepted in ({}, None, {'compared_to_launch_id': None},
                         {'compared_to_launch_id': 9}):
            with self.subTest(accepted=accepted):
                self.assertEqual(schema_errors(body, accepted), [])
        for rejected in ({'compared_to_launch_id': '9'}, {'unknown': True}, [], 'null'):
            with self.subTest(rejected=rejected):
                self.assertTrue(schema_errors(body, rejected))

        # allOf is an intersection with a default, never a nullable union.
        design = schema_validator('components', 'schemas', 'LaunchDesignReplaceRequest')
        for accepted in ({}, {'data': {}}, {'data': {'passport': {}}},
                         {'template_version': 1, 'data': {'project': {'partner': None}}}):
            with self.subTest(accepted=accepted):
                self.assertEqual(schema_errors(design, accepted), [])
        for rejected in ({'data': None}, {'data': {'unknown': 1}},
                         {'template_version': 2}):
            with self.subTest(rejected=rejected):
                self.assertTrue(schema_errors(design, rejected))

        # Business, transport and validation shapes stay disjoint: the exactly
        # one matching branch rule of oneOf rejects every sibling payload.
        validation = {'detail': [{'type': 'missing', 'loc': ['body', 'title'],
                                  'msg': 'Field required'}]}
        transport = {'detail': 'Missing boundary in multipart.'}
        # 400 of a JSON-body operation: business envelope or transport string.
        bad_request = schema_validator(
            'paths', '/auth/register', 'post', 'responses', '400',
            'content', 'application/json', 'schema')
        for accepted in (ERROR_ENVELOPE, transport):
            with self.subTest(status=400, accepted=accepted):
                self.assertEqual(schema_errors(bad_request, accepted), [])
        for rejected in (validation, {'error': {'ErrorCode': 'MODULE_NOT_FOUND'}}):
            with self.subTest(status=400, rejected=rejected):
                self.assertTrue(schema_errors(bad_request, rejected))
        # 422 of the retrospective generator: business envelope or validation.
        unprocessable = schema_validator(
            'paths', '/launches/{launch_id}/ai-retrospectives', 'post',
            'responses', '422', 'content', 'application/json', 'schema')
        for accepted in (ERROR_ENVELOPE, validation):
            with self.subTest(status=422, accepted=accepted):
                self.assertEqual(schema_errors(unprocessable, accepted), [])
        for rejected in (transport, {'error': {'ErrorCode': 'LAUNCH_NOT_FOUND'}}):
            with self.subTest(status=422, rejected=rejected):
                self.assertTrue(schema_errors(unprocessable, rejected))


class RequiredNullableTrafficTests(unittest.TestCase):
    """A required-but-null response member survives real observation."""

    def test_required_nullable_members_pass_real_observation(self):
        valid = json_app(CONFORMING_LAUNCH)
        with diagnostics() as messages:
            exchange = call(valid, 'GET', '/launches/7')
        self.assertEqual(exchange.status, 200)
        self.assertEqual(json.loads(exchange.body), CONFORMING_LAUNCH)
        self.assertEqual(messages, [])

        broken = {
            'missing_member': json_payload(without(CONFORMING_LAUNCH, 'starts_on')),
            'wrong_type': json_payload(dict(CONFORMING_LAUNCH, participant_count='many')),
        }
        for label, body in broken.items():
            with self.subTest(payload=label), diagnostics() as messages:
                exchange = call(observing(json_app(body)), 'GET', '/launches/7')
                self.assertEqual(exchange.status, 200)
                self.assertEqual(exchange.body, body)
                self.assertEqual(parse_diagnostics(messages), [
                    ('response', 'get_launch', 'InvalidData', '200'),
                ])


class ConformingTrafficTests(unittest.TestCase):
    """Real validation accepts conforming traffic at any host."""

    def test_conforming_response_is_not_reported(self):
        with diagnostics() as messages:
            exchange = call(observing(json_app(CONFORMING_MODULE)), 'GET', '/modules/7')
        self.assertEqual(exchange.status, 200)
        self.assertEqual(json.loads(exchange.body), CONFORMING_MODULE)
        self.assertEqual(messages, [])

    def test_conforming_request_and_response_are_not_reported(self):
        received = {}
        payload = json_payload({'title': 'Модуль', 'description': ''})

        async def app(scope, receive, send):
            received['body'] = (await receive())['body']
            await json_app(CONFORMING_MODULE, status=201)(scope, receive, send)

        with diagnostics() as messages:
            exchange = call(observing(app), 'POST', '/modules', body=payload,
                            headers=JSON_HEADERS)
        self.assertEqual(exchange.status, 201)
        self.assertEqual(received['body'], payload)
        self.assertEqual(messages, [])

    def test_non_canonical_host_does_not_affect_resolution(self):
        app = observing(json_app(CONFORMING_MODULE))
        for host, port in (('api.kms.test', 8443), ('localhost', 8000),
                           ('10.0.0.5', 12345)):
            with self.subTest(host=host), diagnostics() as messages:
                self.assertEqual(
                    call(app, 'GET', '/modules/7', host=host, port=port).status, 200)
                self.assertEqual(messages, [])

    def test_templated_path_and_query_parameters_are_validated(self):
        with diagnostics() as messages:
            call(observing(json_app(CONFORMING_MODULE)),
                 'GET', '/modules/not-an-integer')
        self.assertEqual(findings(messages), {
            ('request', 'get_module', 'ParameterValidationError'),
        })

        retrospectives = observing(json_app([]))
        with diagnostics() as messages:
            call(retrospectives, 'GET', '/launches/1/ai-retrospectives',
                 query_string=b'limit=0')
        self.assertEqual(findings(messages), {
            ('request', 'list_ai_retrospectives', 'InvalidParameter'),
        })

        with diagnostics() as messages:
            call(retrospectives, 'GET', '/launches/1/ai-retrospectives',
                 query_string=b'limit=5&offset=0')
        self.assertEqual(messages, [])

    def test_nullable_and_id_keyed_payloads_conform(self):
        with diagnostics() as messages:
            exchange = call(observing(json_app(CONFORMING_DESIGN)),
                            'GET', '/launches/7/design')
        self.assertEqual(exchange.status, 200)
        self.assertEqual(messages, [])

        keyed = {'7': CONFORMING_MODULE, '9': dict(CONFORMING_MODULE, id=9)}
        with diagnostics() as messages:
            exchange = call(observing(json_app(keyed)), 'GET', '/modules')
        self.assertEqual(json.loads(exchange.body), keyed)
        self.assertEqual(messages, [])


class InvalidTrafficTests(unittest.TestCase):
    """Findings name the canonical operation and never alter the outcome."""

    def test_invalid_request_body_is_reported_without_rejecting(self):
        payload = json_payload({'title': ''})

        async def app(scope, receive, send):
            self.assertEqual((await receive())['body'], payload)
            await json_app(CONFORMING_MODULE, status=201)(scope, receive, send)

        with diagnostics() as messages:
            exchange = call(observing(app), 'POST', '/modules', body=payload,
                            headers=JSON_HEADERS)
        self.assertEqual(exchange.status, 201)
        self.assertEqual(json.loads(exchange.body), CONFORMING_MODULE)
        self.assertEqual(findings(messages), {
            ('request', 'create_module', 'InvalidRequestBody'),
        })

    def test_invalid_response_is_reported_without_changing_wire_bytes(self):
        status = 200
        headers = [(b'content-type', b'application/json')]
        body = b'{"bogus": true}'

        async def app(scope, receive, send):
            await send({'type': 'http.response.start', 'status': status,
                        'headers': headers})
            await send({'type': 'http.response.body', 'body': body,
                        'more_body': False})

        with diagnostics() as messages:
            exchange = call(observing(app), 'GET', '/modules/7')
        self.assertEqual((exchange.status, exchange.raw_headers, exchange.body),
                         (status, headers, body))
        self.assertEqual(parse_diagnostics(messages), [
            ('response', 'get_module', 'InvalidData', '200'),
        ])

    def test_documented_error_statuses_are_still_observed(self):
        invalid_envelope = {'error': {'ErrorCode': 'MODULE_NOT_FOUND'}}
        with diagnostics() as messages:
            exchange = call(observing(json_app(invalid_envelope, status=404)),
                            'GET', '/modules/7')
        self.assertEqual(exchange.status, 404)
        self.assertEqual(parse_diagnostics(messages), [
            ('response', 'get_module', 'InvalidData', '404'),
        ])

        with diagnostics() as messages:
            exchange = call(observing(json_app(ERROR_ENVELOPE, status=404)),
                            'GET', '/modules/7')
        self.assertEqual(exchange.status, 404)
        self.assertEqual(messages, [])

    def test_undocumented_status_is_not_classified_as_drift(self):
        with diagnostics() as messages:
            exchange = call(observing(json_app({'teapot': True}, status=418)),
                            'GET', '/modules/7')
        self.assertEqual(exchange.status, 418)
        self.assertEqual(messages, [])

    def test_diagnostics_do_not_leak_sensitive_values(self):
        payload = json_payload({
            'username': 'hunter2',
            'email': 'secret@example.com',
            'password': SECRET_PASSWORD,
            'token': SECRET_TOKEN,
        })
        headers = JSON_HEADERS + [(b'authorization', f'Bearer {SECRET_TOKEN}'.encode())]
        with diagnostics() as messages:
            call(observing(json_app(CONFORMING_MODULE, status=201)),
                 'POST', '/auth/register', body=payload, headers=headers)
        with diagnostics() as query_messages:
            call(observing(json_app([])),
                 'GET', '/launches/123456/ai-retrospectives',
                 query_string=f'limit={SECRET_QUERY}'.encode())
        self.assertEqual(len(messages), 1)
        self.assertEqual(len(query_messages), 1)
        for message in messages + query_messages:
            for secret in (SECRET_PASSWORD, SECRET_TOKEN, 'hunter2',
                           'secret@example.com', SECRET_QUERY, '123456'):
                self.assertNotIn(secret, message)


class CaptureBoundaryTests(unittest.TestCase):
    """Bounded, transparent capture of ASGI bodies."""

    def oversized(self):
        return b'x' * (MAX_OBSERVED_BODY_BYTES + 1)

    def test_oversized_bodies_are_forwarded_but_not_validated(self):
        received = {}
        request_body = b'{"title": "' + self.oversized() + b'"}'
        response_body = b'{"title": "' + self.oversized() + b'"}'

        async def app(scope, receive, send):
            received['body'] = (await receive())['body']
            await json_app(response_body)(scope, receive, send)

        with diagnostics() as messages:
            exchange = call(observing(app), 'POST', '/modules', body=request_body,
                            headers=JSON_HEADERS)
        self.assertEqual(received['body'], request_body)
        self.assertEqual(exchange.body, response_body)
        self.assertEqual(messages, [])

    def test_incomplete_response_capture_is_not_validated(self):
        body = b'{"bogus"'

        async def app(scope, receive, send):
            await send({'type': 'http.response.start', 'status': 200, 'headers': [
                (b'content-type', b'application/json'),
            ]})
            # The peer goes away before the final body event: not observable.
            await send({'type': 'http.response.body', 'body': body,
                        'more_body': True})

        with diagnostics() as messages:
            exchange = call(observing(app), 'GET', '/modules/7')
        self.assertEqual(exchange.body, body)
        self.assertEqual(messages, [])

    def test_unconsumed_request_body_is_not_read_ahead(self):
        reads = []

        async def receive():
            reads.append('read')
            return {'type': 'http.request', 'body': b'{"title": ""}',
                    'more_body': False}

        async def app(scope, receive, send):
            await json_app(CONFORMING_MODULE, status=201)(scope, receive, send)

        scope = asgi_scope('POST', '/modules', JSON_HEADERS)
        with diagnostics() as messages:
            asyncio.run(observing(app)(scope, receive, discard))
        self.assertEqual(reads, [])
        self.assertEqual(messages, [])

    def test_streamed_chunks_are_forwarded_in_order(self):
        order = []
        body = json_payload(CONFORMING_MODULE)
        width = len(body) // 4 + 1
        chunks = [body[index:index + width] for index in range(0, len(body), width)]
        forwarded = []

        async def app(scope, receive, send):
            await send({'type': 'http.response.start', 'status': 200, 'headers': [
                (b'content-type', b'application/json'),
            ]})
            for index, chunk in enumerate(chunks):
                order.append(('app', index))
                await send({
                    'type': 'http.response.body', 'body': chunk,
                    'more_body': index < len(chunks) - 1,
                })

        bodies = 0

        async def send(message):
            nonlocal bodies
            if message['type'] == 'http.response.body':
                order.append(('wire', bodies))
                bodies += 1
            forwarded.append(message)

        scope = asgi_scope('GET', '/modules/7', [])
        with diagnostics() as messages:
            asyncio.run(observing(app)(scope, receive_that_never_ends(), send))
        self.assertEqual([message.get('body') for message in forwarded[1:]], chunks)
        self.assertEqual(order, [
            ('app', 0), ('wire', 0), ('app', 1), ('wire', 1),
            ('app', 2), ('wire', 2), ('app', 3), ('wire', 3),
        ])
        self.assertEqual(messages, [])

    def test_multipart_upload_and_download_operations_are_excluded(self):
        cases = [
            ('POST', '/launches/5/materials', MULTIPART_HEADERS),
            ('PUT', '/materials/5/file', MULTIPART_HEADERS),
            ('GET', '/materials/5/download', []),
            ('GET', '/stored-files/5/download', []),
        ]
        for method, path, headers in cases:
            with self.subTest(method=method, path=path), diagnostics() as messages:
                exchange = call(observing(json_app({'bogus': True})), method, path,
                                headers=headers)
                self.assertEqual(exchange.status, 200)
                self.assertEqual(messages, [])

    def test_login_form_request_is_not_inspected_but_json_response_is(self):
        form_body = b'username=owner&password='
        with diagnostics() as messages:
            exchange = call(observing(json_app({'access_token': 5})),
                            'POST', '/auth/login', body=form_body,
                            headers=FORM_HEADERS)
        self.assertEqual(exchange.status, 200)
        self.assertEqual(parse_diagnostics(messages), [
            ('response', 'login_user', 'InvalidData', '200'),
        ])

        with diagnostics() as messages:
            exchange = call(observing(json_app(CONFORMING_TOKEN)),
                            'POST', '/auth/login', body=form_body,
                            headers=FORM_HEADERS)
        self.assertEqual(json.loads(exchange.body), CONFORMING_TOKEN)
        self.assertEqual(messages, [])

    def test_non_json_bodies_are_forwarded_untouched(self):
        body = b'not json at all'
        seen = []

        async def app(scope, receive, send):
            seen.append(await receive())
            await json_app(CONFORMING_MODULE, status=201)(scope, receive, send)

        scope = asgi_scope('POST', '/modules', [(b'content-type', b'text/plain')])
        pending = [{'type': 'http.request', 'body': body, 'more_body': False}]

        async def receive():
            return pending.pop(0)

        with diagnostics() as messages:
            asyncio.run(observing(app)(scope, receive, discard))
        self.assertIs(seen[0]['body'], body)
        self.assertEqual(messages, [])

    def test_undocumented_route_and_preflight_are_skipped(self):
        payload = {'bogus': True}
        with diagnostics() as messages:
            exchange = call(observing(json_app(payload)), 'GET', '/no-such-route')
        self.assertEqual(json.loads(exchange.body), payload)
        self.assertEqual(messages, [])

        preflight = [(b'origin', b'https://app.kms.test'),
                     (b'access-control-request-method', b'POST')]
        with diagnostics() as messages:
            call(observing(json_app(payload)), 'OPTIONS', '/modules',
                 headers=preflight)
        self.assertEqual(messages, [])


def receive_that_never_ends():
    async def receive():
        return {'type': 'http.disconnect'}

    return receive


class FailOpenTests(unittest.TestCase):
    """A broken validator must never change the application's outcome."""

    def test_validator_internal_failure_keeps_the_outcome(self):
        contract, server_url = canonical_contract()

        def boom(*args, **kwargs):
            raise RuntimeError('validator exploded with a secret payload')

        broken = types.SimpleNamespace(
            request_validator=contract.request_validator,
            iter_request_errors=boom,
            iter_response_errors=boom,
        )
        app = ContractValidationMiddleware(
            json_app(CONFORMING_MODULE), contract=broken, server_url=server_url,
        )
        with diagnostics() as messages:
            exchange = call(app, 'GET', '/modules/7', body=b'{}', headers=JSON_HEADERS)
        self.assertEqual(exchange.status, 200)
        self.assertEqual(json.loads(exchange.body), CONFORMING_MODULE)
        self.assertEqual(parse_diagnostics(messages), [
            ('request', 'get_module', 'RuntimeError', None),
            ('response', 'get_module', 'RuntimeError', '200'),
        ])
        for message in messages:
            self.assertNotIn('secret payload', message)


DRIVER_SOURCE = '''
"""Isolated-process probe: the real production app, real settings, scripted traffic.

Started as a subprocess by tests/test_openapi_contract_validation.py with
OPENAPI_CONTRACT_VALIDATION set explicitly, so the observer wiring is proven on
the production module-level app instead of the legacy fixtures that stub
core.config. argv[1] is the JSON report path; KMS_A2_REPO_ROOT points at the
checkout and KMS_TEST_DATABASE_URL at the disposable PostgreSQL. Every exchange
uses a non-canonical Host/server so path resolution can only come from the
contract servers.
"""

import asyncio
import base64
import json
import logging
import os
import sys
import uuid
from pathlib import Path

REPO = Path(os.environ['KMS_A2_REPO_ROOT'])
sys.path.insert(0, str(REPO / 'app'))
REPORT_PATH = Path(sys.argv[1])

import sqlalchemy as sa
from sqlalchemy.orm import Session

import main
import models  # noqa: F401  (registers every table on core.database.Base.metadata)
from core.config import settings
from core.database import Base, get_db
from core.depends import get_rag_service

LOGGER_NAME = 'core.openapi_contract_validation'
JSON_HEADERS = [(b'content-type', b'application/json')]
FORM_HEADERS = [(b'content-type', b'application/x-www-form-urlencoded')]


class Collector(logging.Handler):
    def __init__(self):
        super().__init__(logging.DEBUG)
        self.messages = []

    def emit(self, record):
        self.messages.append(record.getMessage())


collector = Collector()
logger = logging.getLogger(LOGGER_NAME)
logger.addHandler(collector)
logger.setLevel(logging.DEBUG)
logger.propagate = False
logging.disable(logging.NOTSET)


class FakeRagService:
    def __init__(self):
        self.question = None

    def ask(self, user_id, module_id, launch_id, question):
        self.question = question
        return {'status': 'no_sources', 'answer': '', 'sources': []}


fake_rag = FakeRagService()

#: The app opens its own connections from this engine, so the schema must be
#: selected at connection time instead of once on a single connection.
schema = 'kms_a2_observer_' + uuid.uuid4().hex[:12]
engine = sa.create_engine(
    os.environ['KMS_TEST_DATABASE_URL'],
    connect_args={'options': f'-c search_path={schema},public'},
    hide_parameters=True,
)
with engine.begin() as setup:
    setup.execute(sa.schema.CreateSchema(schema))
Base.metadata.create_all(engine)
session = Session(engine)
main.app.dependency_overrides[get_db] = lambda: session
main.app.dependency_overrides[get_rag_service] = lambda: fake_rag


async def _invoke(scope, messages, sent):
    async def receive():
        if messages:
            return messages.pop(0)
        return {'type': 'http.disconnect'}

    async def send(message):
        sent.append(message)

    await main.app(scope, receive, send)


def exchange(method, path, *, query=b'', body=b'', headers=None,
             host='api.kms.test', port=8443):
    scope = {
        'type': 'http', 'asgi': {'version': '3.0', 'spec_version': '2.3'},
        'http_version': '1.1', 'method': method, 'scheme': 'https',
        'path': path, 'raw_path': path.encode(), 'query_string': query,
        'root_path': '',
        'headers': [(b'host', f'{host}:{port}'.encode())] + (headers or []),
        'server': (host, port), 'client': ('127.0.0.1', 12345),
    }
    sent = []
    collector.messages.clear()
    asyncio.run(_invoke(
        scope, [{'type': 'http.request', 'body': body, 'more_body': False}], sent,
    ))
    start = next(m for m in sent if m['type'] == 'http.response.start')
    payload = b''.join(
        m.get('body', b'') for m in sent if m['type'] == 'http.response.body'
    )
    return {
        'status': start['status'],
        'headers': [[k.decode('latin1'), v.decode('latin1')] for k, v in start['headers']],
        'body': base64.b64encode(payload).decode(),
        'diagnostics': list(collector.messages),
    }


def json_body(value):
    return json.dumps(value, ensure_ascii=False).encode()


def bearer(token):
    return [(b'authorization', f'Bearer {token}'.encode())]


report = {}


def record(name, **kwargs):
    report[name] = exchange(**kwargs)


def probe():
    record('register', method='POST', path='/auth/register', headers=JSON_HEADERS,
           body=json_body({'username': 'owner', 'email': 'owner@example.com',
                           'password': 'Owner-password-123'}))
    record('register_duplicate', method='POST', path='/auth/register',
           headers=JSON_HEADERS,
           body=json_body({'username': 'owner', 'email': 'other@example.com',
                           'password': 'Owner-password-123'}))
    record('login_form', method='POST', path='/auth/login', headers=FORM_HEADERS,
           body=b'username=owner&password=Owner-password-123')
    token = json.loads(base64.b64decode(report['login_form']['body']))['access_token']
    record('login_wrong', method='POST', path='/auth/login', headers=FORM_HEADERS,
           body=b'username=owner&password=Wrong-password-123')

    auth = bearer(token)
    record('invalid_module_body', method='POST', path='/modules', body=b'{}',
           headers=JSON_HEADERS + auth)
    record('malformed_json', method='POST', path='/modules', body=b'{',
           headers=JSON_HEADERS + auth)
    record('non_utf8_json', method='POST', path='/modules',
           body=b'{"title": "\\xff", "description": ""}', headers=JSON_HEADERS + auth)
    record('create_module', method='POST', path='/modules',
           body=json_body({'title': 'Module', 'description': ''}),
           headers=JSON_HEADERS + auth)
    module_id = json.loads(base64.b64decode(report['create_module']['body']))['id']
    record('list_modules', method='GET', path='/modules', headers=auth)
    record('get_module', method='GET', path=f'/modules/{module_id}', headers=auth)
    record('module_not_found', method='GET', path='/modules/999999', headers=auth)

    launches = f'/modules/{module_id}/launches'
    record('create_launch', method='POST', path=launches, headers=JSON_HEADERS + auth,
           body=json_body({'title': 'Launch', 'description': '', 'year': 2026,
                           'semester': 'Осень'}))
    launch_id = json.loads(base64.b64decode(report['create_launch']['body']))['id']
    record('create_dated_launch', method='POST', path=launches,
           headers=JSON_HEADERS + auth,
           body=json_body({'title': 'Dated', 'description': '', 'year': 2026,
                           'semester': 'Осень', 'starts_on': '2026-09-01',
                           'ends_on': '2026-09-30'}))
    dated_id = json.loads(
        base64.b64decode(report['create_dated_launch']['body']))['id']
    record('launch_invalid_dates', method='PATCH', path=f'/launches/{dated_id}',
           headers=JSON_HEADERS + auth,
           body=json_body({'starts_on': '2026-10-01'}))
    record('launch_validation_error', method='POST', path=launches,
           headers=JSON_HEADERS + auth,
           body=json_body({'title': 'Bad', 'description': '', 'year': 2026,
                           'semester': 'Осень', 'starts_on': '2026-09-10',
                           'ends_on': '2026-09-01'}))
    record('design_empty', method='GET', path=f'/launches/{launch_id}/design',
           headers=auth)
    record('retrospectives_page', method='GET',
           path=f'/launches/{launch_id}/ai-retrospectives',
           query=b'limit=5&offset=0', headers=auth)

    record('unauthorized', method='GET', path='/auth/me')
    record('invalid_token', method='GET', path='/auth/me',
           headers=[(b'authorization', b'Bearer not-a-token')])
    record('ask_untrimmed', method='POST', path='/ai/ask', headers=JSON_HEADERS + auth,
           body=json_body({'module_id': module_id, 'question': '  что такое?  '}))
    record('multipart_without_boundary', method='POST',
           path=f'/launches/{launch_id}/materials', body=b'broken',
           headers=[(b'content-type', b'multipart/form-data')] + auth)
    record('undocumented_route', method='GET', path='/no-such-route')
    record('openapi_projection', method='GET', path='/openapi.json')
    record('cors_preflight', method='OPTIONS', path='/modules',
           headers=[(b'origin', b'https://app.kms.test'),
                    (b'access-control-request-method', b'POST')])

    observers = [
        middleware for middleware in main.app.user_middleware
        if getattr(middleware.cls, '__name__', '') == 'ContractValidationMiddleware'
    ]
    meta = {
        'settings_flag': settings.OPENAPI_CONTRACT_VALIDATION,
        'observer_count': len(observers),
        'module_imported': LOGGER_NAME in sys.modules,
        'ask_question': fake_rag.question,
    }
    if observers:
        from core.openapi_contract_validation import (
            CONTRACT_PATH, MAX_OBSERVED_BODY_BYTES,
        )
        contract = observers[0].kwargs['contract']
        operation_ids = {
            operation['operationId']
            for path_item in contract.spec.read_value()['paths'].values()
            for operation in path_item.values()
            if isinstance(operation, dict) and 'operationId' in operation
        }
        meta.update({
            'server_url': observers[0].kwargs['server_url'],
            'contract_version': str(contract.version),
            'contract_path': str(CONTRACT_PATH),
            'operation_count': len(operation_ids),
            'max_body_bytes': MAX_OBSERVED_BODY_BYTES,
            'request_validator': type(contract.request_validator).__name__,
            'response_validator': type(contract.response_validator).__name__,
        })
    return meta


try:
    meta = probe()
finally:
    session.close()
    with engine.begin() as cleanup:
        cleanup.execute(sa.schema.DropSchema(schema, cascade=True))
    engine.dispose()

REPORT_PATH.write_text(
    json.dumps({'meta': meta, 'exchanges': report}, ensure_ascii=False),
    encoding='utf-8',
)
'''


def mask_dynamic(body):
    """Mask timestamps and JWTs: the only values that legitimately vary per run."""
    return JWT.sub(b'<jwt>', TIMESTAMP.sub(b'<timestamp>', body))


_ISOLATED_REPORTS = {}


def run_isolated_application(mode):
    """Run the production app in a fresh process and return its JSON report."""
    directory = Path(tempfile.mkdtemp(prefix='kms-a2-observer-'))
    try:
        script = directory / 'driver.py'
        script.write_text(DRIVER_SOURCE, encoding='utf-8')
        report_path = directory / 'report.json'
        env = dict(os.environ)
        env['OPENAPI_CONTRACT_VALIDATION'] = mode
        env['KMS_A2_REPO_ROOT'] = str(ROOT)
        env['CORS_ORIGINS'] = '["https://app.kms.test"]'
        env['PYTHONPATH'] = os.pathsep.join(
            filter(None, [str(APP_DIR), env.get('PYTHONPATH', '')]))
        completed = subprocess.run(
            [sys.executable, str(script), str(report_path)],
            cwd=str(directory), env=env, capture_output=True, text=True, timeout=600,
        )
        if completed.returncode != 0 or not report_path.exists():
            raise AssertionError(
                f'isolated application run ({mode=}) failed: rc={completed.returncode}\n'
                f'stdout:\n{completed.stdout}\nstderr:\n{completed.stderr}'
            )
        return json.loads(report_path.read_text(encoding='utf-8'))
    finally:
        shutil.rmtree(directory, ignore_errors=True)


class IsolatedApplicationTests(unittest.TestCase):
    """The production app in its own processes, one per validation mode."""

    @classmethod
    def setUpClass(cls):
        if not os.environ.get('KMS_TEST_DATABASE_URL'):
            raise AssertionError(
                'KMS_TEST_DATABASE_URL is required: the isolated production-app '
                'runs use a disposable PostgreSQL schema.'
            )

    def report(self, mode):
        if mode not in _ISOLATED_REPORTS:
            _ISOLATED_REPORTS[mode] = run_isolated_application(mode)
        return _ISOLATED_REPORTS[mode]

    def test_enabled_process_loads_the_canonical_contract(self):
        meta = self.report('true')['meta']
        self.assertIs(meta['settings_flag'], True)
        self.assertEqual(meta['observer_count'], 1)
        self.assertIs(meta['module_imported'], True)
        self.assertEqual(meta['server_url'], 'http://127.0.0.1:8000')
        self.assertEqual(meta['contract_version'], 'OpenAPIV3.1')
        self.assertEqual(meta['request_validator'], 'V31RequestValidator')
        self.assertEqual(meta['response_validator'], 'V31ResponseValidator')
        self.assertEqual(meta['operation_count'], 48)
        self.assertEqual(Path(meta['contract_path']), OPENAPI)
        self.assertEqual(meta['max_body_bytes'], MAX_OBSERVED_BODY_BYTES)

    def test_disabled_process_is_inert(self):
        meta = self.report('false')['meta']
        self.assertIs(meta['settings_flag'], False)
        self.assertEqual(meta['observer_count'], 0)
        self.assertIs(meta['module_imported'], False)
        self.assertNotIn('contract_path', meta)
        for name, response in self.report('false')['exchanges'].items():
            with self.subTest(exchange=name):
                self.assertEqual(response['diagnostics'], [])

    def test_wire_output_is_identical_with_validation_off_and_on(self):
        off = self.report('false')['exchanges']
        on = self.report('true')['exchanges']
        self.assertEqual(set(on), set(off))
        for name in off:
            with self.subTest(exchange=name):
                self.assertEqual(on[name]['status'], off[name]['status'])
                self.assertEqual(on[name]['headers'], off[name]['headers'])
                off_body = base64.b64decode(off[name]['body'])
                on_body = base64.b64decode(on[name]['body'])
                self.assertEqual(mask_dynamic(on_body), mask_dynamic(off_body))
                if mask_dynamic(off_body) == off_body:
                    self.assertEqual(on_body, off_body)
        self.assertEqual(self.report('true')['meta']['ask_question'],
                         self.report('false')['meta']['ask_question'])

    def test_enabled_findings_come_from_real_validation(self):
        on = self.report('true')['exchanges']
        expected = {
            'invalid_module_body': {('request', 'create_module', 'InvalidRequestBody')},
            'malformed_json': {('request', 'create_module', 'RequestBodyValidationError')},
            'non_utf8_json': {('request', 'create_module', 'RequestBodyValidationError')},
            'ask_untrimmed': {('request', 'ask_ai', 'InvalidRequestBody')},
        }
        for name, response in on.items():
            with self.subTest(exchange=name):
                self.assertEqual(findings(response['diagnostics']),
                                 expected.get(name, set()))
        for name in ('register', 'login_form', 'login_wrong', 'create_module',
                     'list_modules', 'get_module', 'module_not_found',
                     'create_launch', 'create_dated_launch', 'launch_invalid_dates',
                     'launch_validation_error', 'design_empty',
                     'retrospectives_page', 'unauthorized', 'invalid_token',
                     'multipart_without_boundary', 'undocumented_route',
                     'openapi_projection', 'cors_preflight'):
            with self.subTest(silent=name):
                self.assertEqual(on[name]['diagnostics'], [])

    def test_error_shapes_and_outcomes_match_the_contract(self):
        for mode in ('false', 'true'):
            responses = self.report(mode)['exchanges']
            with self.subTest(mode=mode):
                self.assertEqual(responses['invalid_module_body']['status'], 422)
                detail = json.loads(base64.b64decode(
                    responses['invalid_module_body']['body']))
                self.assertEqual(set(detail), {'detail'})
                self.assertEqual(detail['detail'][0]['loc'][:1], ['body'])

                self.assertEqual(responses['non_utf8_json']['status'], 400)
                transport = json.loads(base64.b64decode(
                    responses['non_utf8_json']['body']))
                self.assertIsInstance(transport['detail'], str)

                self.assertEqual(responses['launch_invalid_dates']['status'], 422)
                business = json.loads(base64.b64decode(
                    responses['launch_invalid_dates']['body']))
                self.assertEqual(business['error']['ErrorCode'], 'INVALID_LAUNCH_DATES')
                self.assertEqual(business['error']['ErrorField'], 'ends_on')

                self.assertEqual(responses['login_wrong']['status'], 401)
                self.assertIn(['www-authenticate', 'Bearer'],
                              responses['login_wrong']['headers'])

                self.assertEqual(responses['invalid_token']['status'], 401)
                token_error = json.loads(base64.b64decode(
                    responses['invalid_token']['body']))
                self.assertEqual(token_error['error']['ErrorCode'], 'INVALID_TOKEN')

                self.assertEqual(responses['design_empty']['status'], 200)
                design = json.loads(base64.b64decode(
                    responses['design_empty']['body']))
                self.assertEqual(design['data'], {})

                self.assertEqual(
                    responses['multipart_without_boundary']['status'], 400)
                self.assertEqual(
                    json.loads(base64.b64decode(
                        responses['multipart_without_boundary']['body'])),
                    {'detail': 'Missing boundary in multipart.'},
                )
                self.assertEqual(responses['cors_preflight']['status'], 200)

    def test_diagnostics_never_contain_request_or_response_values(self):
        for name, response in self.report('true')['exchanges'].items():
            for message in response['diagnostics']:
                with self.subTest(exchange=name):
                    for secret in ('owner@example.com', 'Owner-password-123',
                                   'Wrong-password-123', 'not-a-token',
                                   'что такое?', '999999', 'не найден'):
                        self.assertNotIn(secret, message)


if __name__ == '__main__':
    unittest.main()
