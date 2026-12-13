"""HTTP contract tests for the cross-cutting rules of docs/api-contract.md.

Covers the rules that are not owned by a single endpoint zone:

* section 4.1 - the three error shapes (``error`` envelope, ``detail`` list,
  transport ``detail`` string), their mutual exclusivity, the ``input``
  stripping rule and ``WWW-Authenticate``;
* section 2 - strict vs lenient request models, null-vs-omitted rules and
  collection ordering/pagination;
* section 6 - the ``RELATED_DATA_CHANGED``/``FILE_DELETION_CONFLICT``
  optimistic-concurrency contract and the non-idempotent copy operations;
* section 8 - the frozen operation set, security scheme, tags and error codes
  of ``docs/openapi.yaml`` compared with the live FastAPI projection;
* the migration smoke flow: a schema built only by ``alembic upgrade head``
  must serve the documented create/upload/delete sequence.

The suite uses the shared in-process ASGI client from
tests/test_http_errors_cors.py (backed by the SQLite fixture in
tests/test_erd.py). Existing suites already prove per-zone envelopes, CORS on
success and on 401/404, per-operation authentication, per-collection ordering
of modules/launches/sections/materials/files, and the service-level upload and
cleanup codepaths; this file does not repeat those. Envelope-shape checks below
deliberately re-cross the status families (400/401/403/404/409/413/422/503)
instead of re-testing a single endpoint's error code.
"""

import asyncio
import json
import os
import re
import unittest
from pathlib import Path
from urllib.parse import urlencode
from uuid import uuid4

import sqlalchemy as sa
from alembic import command
from alembic.config import Config
from sqlalchemy import text
from sqlalchemy.orm import Session
from unittest.mock import patch

import test_erd as runtime
import test_http_errors_cors as http_runtime
from core.depends import get_rag_service
from core.exceptions import ErrorCode
from repositories.stored_files import StoredFileRepository


ROOT = Path(__file__).resolve().parents[1]
OPENAPI = ROOT / 'docs' / 'openapi.yaml'
API_CONTRACT = ROOT / 'docs' / 'api-contract.md'
APP_DIR = ROOT / 'app'
ENVELOPE_KEYS = {'ErrorCode', 'ErrorMessage', 'ErrorField', 'ErrorContext'}
PUBLIC_OPERATIONS = {('post', '/auth/register'), ('post', '/auth/login')}


def documented_operations():
    """Return {(method, path): operation} parsed from docs/openapi.yaml.

    No YAML package is installed in the runtime image and the contract file must
    not be modified, so the small, stable block structure of the frozen document
    is read line by line. Every operation is asserted to be found by the caller.
    """
    operations = {}
    path_key = None
    block = None
    field = None
    inside_paths = False
    for line in OPENAPI.read_text(encoding='utf-8').splitlines():
        if line.startswith('paths:'):
            inside_paths = True
            continue
        if inside_paths and line and not line.startswith(' '):
            break
        if not inside_paths:
            continue
        match = re.match(r'^  (/\S*):$', line)
        if match:
            path_key = match.group(1)
            block = None
            continue
        match = re.match(r'^    (get|post|put|patch|delete):$', line)
        if match:
            block = {'tags': [], 'text': '', 'security': False,
                     'responses': set(), 'summary': None, 'operationId': None}
            operations[(match.group(1), path_key)] = block
            continue
        if block is None:
            continue
        block['text'] += line + '\n'
        match = re.match(r'^      summary: (\S.*)$', line)
        if match:
            block['summary'] = match.group(1)
            continue
        match = re.match(r'^      operationId: (\S+)$', line)
        if match:
            block['operationId'] = match.group(1)
            continue
        match = re.match(r'^      (\w+):', line)
        if match:
            field = match.group(1)
            if field == 'security':
                block['security'] = True
            continue
        if field == 'tags':
            match = re.match(r'^        - (\S+)$', line)
            if match:
                block['tags'].append(match.group(1))
        match = re.match(r'^        "(\d{3})":$', line)
        if match:
            block['responses'].add(match.group(1))
    return operations


def documented_tag_names():
    names = []
    inside_tags = False
    for line in OPENAPI.read_text(encoding='utf-8').splitlines():
        if line.startswith('tags:'):
            inside_tags = True
            continue
        if inside_tags and line and not line.startswith(' '):
            break
        if inside_tags:
            match = re.match(r'^  - name: (\S+)$', line)
            if match:
                names.append(match.group(1))
    return names


def documented_error_codes():
    text_body = API_CONTRACT.read_text(encoding='utf-8')
    return set(re.findall(r'^\| `([A-Z][A-Z0-9_]+)` \| ', text_body, re.M))


class ZoneTestCase(http_runtime.HTTPTestCase):
    """Shared HTTP client plus the cross-cutting contract assertions."""

    # --- request helpers ------------------------------------------------

    def request(self, method, path, body=None, headers=None, raw=None, query=None):
        """Shared client plus query-string support, which the base client lacks."""
        if query is None:
            return super().request(method, path, body=body, headers=headers, raw=raw)

        encoded_query = urlencode(query).encode()

        async def invoke():
            data = raw if raw is not None else json.dumps(body).encode() if body is not None else b''
            request_headers = [(b'content-type', b'application/json')] if raw is None else []
            request_headers += [(key.lower().encode(), value.encode()) for key, value in (headers or {}).items()]
            messages = []
            sent = False

            async def receive():
                nonlocal sent
                if sent:
                    return {'type': 'http.disconnect'}
                sent = True
                return {'type': 'http.request', 'body': data, 'more_body': False}

            async def send(message):
                messages.append(message)

            await self.app({
                'type': 'http', 'asgi': {'version': '3.0'}, 'http_version': '1.1',
                'method': method, 'scheme': 'http', 'path': path, 'raw_path': path.encode(),
                'query_string': encoded_query, 'root_path': '', 'headers': request_headers,
                'server': ('test', 80), 'client': ('test', 1),
            }, receive, send)
            start = next(message for message in messages if message['type'] == 'http.response.start')
            response_headers = {key.decode(): value.decode() for key, value in start['headers']}
            payload = b''.join(
                message.get('body', b'') for message in messages if message['type'] == 'http.response.body')
            try:
                response = json.loads(payload) if payload else None
            except ValueError:
                response = payload.decode()
            return start['status'], response_headers, response

        return asyncio.run(invoke())

    def multipart(self, fields=(), file=(b'Material text', 'material.txt', 'text/plain')):
        boundary = f'kms-cross-cutting-{uuid4().hex}'
        parts = []
        for name, value in fields:
            parts.append(
                f'--{boundary}\r\nContent-Disposition: form-data; name="{name}"\r\n\r\n'.encode()
                + str(value).encode() + b'\r\n')
        if file is not None:
            data, filename, mime = file
            parts.append(
                f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="{filename}"\r\n'
                f'Content-Type: {mime}\r\n\r\n'.encode() + data + b'\r\n')
        parts.append(f'--{boundary}--\r\n'.encode())
        return b''.join(parts), {'Content-Type': f'multipart/form-data; boundary={boundary}'}

    def upload_material(self, title='Zone material'):
        raw, headers = self.multipart([('title', title)])
        status, _, body = self.request(
            'POST', f"/launches/{self.fixture.run['id']}/materials", raw=raw, headers=headers)
        self.assertEqual(status, 201, body)
        return body

    def section(self, title='Zone section'):
        status, _, body = self.request(
            'POST', f"/launches/{self.fixture.run['id']}/sections", body={'title': title})
        self.assertEqual(status, 201, body)
        return body

    def note(self, title='Zone note'):
        status, _, body = self.request(
            'POST', f"/launches/{self.fixture.run['id']}/notes",
            body={'title': title, 'content': 'Text'})
        self.assertEqual(status, 201, body)
        return body

    def drop_auth(self):
        del self.app.dependency_overrides[runtime.get_current_user]

    def restore_auth(self):
        self.app.dependency_overrides[runtime.get_current_user] = lambda: {'id': 1}

    # --- contract assertions -------------------------------------------

    def assert_typed_error(self, response, status, code, field=None, context=None):
        actual_status, headers, body = response
        self.assertEqual(actual_status, status, body)
        self.assertEqual(headers['content-type'], 'application/json')
        self.assertEqual(set(body), {'error'})
        error = body['error']
        self.assertEqual(set(error), ENVELOPE_KEYS)
        self.assertEqual(error['ErrorCode'], code)
        self.assertIsInstance(error['ErrorMessage'], str)
        self.assertTrue(error['ErrorMessage'])
        self.assertEqual(error['ErrorField'], field)
        self.assertEqual(error['ErrorContext'], context)
        return error

    def assert_validation_error(self, response, loc, error_type=None):
        status, headers, body = response
        self.assertEqual(status, 422, body)
        self.assertEqual(headers['content-type'], 'application/json')
        self.assertEqual(set(body), {'detail'})
        self.assertIsInstance(body['detail'], list)
        for item in body['detail']:
            self.assertIn('type', item)
            self.assertIn('loc', item)
            self.assertIn('msg', item)
        item = next((entry for entry in body['detail'] if entry['loc'] == loc), None)
        self.assertIsNotNone(item, body['detail'])
        if error_type is not None:
            self.assertEqual(item['type'], error_type)
        return item

    def assert_transport_400(self, response):
        status, headers, body = response
        self.assertEqual(status, 400, body)
        self.assertEqual(headers['content-type'], 'application/json')
        self.assertEqual(set(body), {'detail'})
        self.assertIsInstance(body['detail'], str)
        self.assertTrue(body['detail'])
        return body['detail']


class ErrorEnvelopeTests(ZoneTestCase):
    def test_typed_error_envelope_covers_all_status_families(self):
        path = f"/launches/{self.fixture.run['id']}"
        self.assertEqual(self.request('PATCH', path, body={'starts_on': '2030-02-01'})[0], 200)
        raw, multipart_headers = self.multipart(
            [('title', 'Unsupported')], file=(b'data', 'material.sql', 'application/sql'))
        self.drop_auth()
        try:
            missing_token = self.request('GET', '/modules')
        finally:
            self.restore_auth()
        cases = [
            ('unsupported file', 400, 'UNSUPPORTED_FILE_TYPE', 'file', self.request(
                'POST', f'{path}/materials', raw=raw, headers=multipart_headers)),
            ('missing token', 401, 'AUTHENTICATION_REQUIRED', None, missing_token),
            ('foreign account', 403, 'ACCOUNT_ACCESS_DENIED', None, self.request(
                'PATCH', '/users/2', body={'email': 'new@example.com'})),
            ('missing module', 404, 'MODULE_NOT_FOUND', None,
             self.request('GET', '/modules/999999')),
            ('user with content', 409, 'USER_HAS_CONTENT', None,
             self.request('DELETE', '/users/1')),
            ('typed 422', 422, 'INVALID_LAUNCH_DATES', 'ends_on',
             self.request('PATCH', path, body={'ends_on': '2030-01-01'})),
        ]
        for label, status, code, error_field, response in cases:
            with self.subTest(case=label):
                self.assert_typed_error(response, status, code, field=error_field)

    def test_large_upload_is_413_typed_envelope(self):
        raw, headers = self.multipart(
            [('title', 'Too big')], file=(b'a' * (5 * 1024 * 1024 + 1), 'big.txt', 'text/plain'))
        response = self.request(
            'POST', f"/launches/{self.fixture.run['id']}/materials", raw=raw, headers=headers)
        self.assert_typed_error(response, 413, 'FILE_TOO_LARGE', field='file')
        self.assertEqual(self.fixture.storage.objects, {})

    def test_storage_failure_is_503_typed_envelope(self):
        self.fixture.storage.upload_error = True
        raw, headers = self.multipart([('title', 'Upload')])
        response = self.request(
            'POST', f"/launches/{self.fixture.run['id']}/materials", raw=raw, headers=headers)
        self.assert_typed_error(response, 503, 'FILE_UPLOAD_FAILED')
        self.assertEqual(self.fixture.storage.objects, {})

    def test_validation_errors_use_only_the_detail_list(self):
        cases = [
            ('POST /modules {}', self.request('POST', '/modules', body={}), ['body', 'title']),
            ('out-of-range year', self.request(
                'PATCH', f"/launches/{self.fixture.run['id']}", body={'year': 0}), ['body', 'year']),
            ('query bound', self.request(
                'GET', f"/launches/{self.fixture.run['id']}/ai-retrospectives", query={'limit': 0}),
             ['query', 'limit']),
        ]
        for label, response, loc in cases:
            with self.subTest(case=label):
                self.assert_validation_error(response, loc)

    def test_transport_parsing_errors_use_a_string_detail(self):
        run_id = self.fixture.run['id']
        material = self.upload_material()
        cases = [
            ('non-UTF-8 JSON', self.request(
                'POST', '/modules', raw=b'{"title": "\xff\xfe"}',
                headers={'Content-Type': 'application/json'})),
            ('multipart without boundary', self.request(
                'POST', f'/launches/{run_id}/materials', raw=b'x',
                headers={'Content-Type': 'multipart/form-data'})),
            ('file replacement without boundary', self.request(
                'PUT', f"/materials/{material['id']}/file", raw=b'x',
                headers={'Content-Type': 'multipart/form-data'})),
        ]
        for label, response in cases:
            with self.subTest(case=label):
                detail = self.assert_transport_400(response)
                self.assertNotIn('error', response[2])
                self.assertIsInstance(detail, str)

    def test_error_shapes_are_mutually_exclusive(self):
        run_id = self.fixture.run['id']
        responses = [
            self.request('GET', '/modules/999999'),
            self.request('POST', '/modules', body={}),
            self.request('POST', '/modules', raw=b'{"title": ', headers={'Content-Type': 'application/json'}),
            self.request('POST', f'/launches/{run_id}/materials', raw=b'x',
                         headers={'Content-Type': 'multipart/form-data'}),
        ]
        shapes = []
        for response in responses:
            self.assertEqual(response[1]['content-type'], 'application/json')
            shapes.append(set(response[2]))
        self.assertEqual(shapes, [{'error'}, {'detail'}, {'detail'}, {'detail'}])
        # A JSON decode failure is request validation, not a transport error.
        decode_failure = responses[2]
        self.assertEqual(decode_failure[0], 422)
        item = decode_failure[2]['detail'][0]
        self.assertEqual(item['type'], 'json_invalid')
        self.assertEqual(item['loc'][0], 'body')

    def test_body_level_validation_errors_drop_input_but_field_errors_keep_it(self):
        table_body = self.request(
            'POST', '/modules', raw=b'[]', headers={'Content-Type': 'application/json'})
        item = self.assert_validation_error(table_body, ['body'], 'model_attributes_type')
        self.assertNotIn('input', item)

        no_body = self.request('POST', '/modules', raw=b'', headers={'Content-Type': 'application/json'})
        missing = self.assert_validation_error(no_body, ['body'], 'missing')
        self.assertNotIn('input', missing)

        field_error = self.request(
            'PATCH', f"/launches/{self.fixture.run['id']}", body={'year': 0})
        item = self.assert_validation_error(field_error, ['body', 'year'], 'greater_than_equal')
        self.assertEqual(item['input'], 0)

    def test_only_authentication_errors_carry_www_authenticate(self):
        self.drop_auth()
        try:
            response = self.request('GET', '/modules')
            self.assert_typed_error(response, 401, 'AUTHENTICATION_REQUIRED')
            self.assertEqual(response[1]['www-authenticate'], 'Bearer')
        finally:
            self.restore_auth()
        for response in (
            self.request('PATCH', '/users/2', body={'email': 'new@example.com'}),
            self.request('GET', '/modules/999999'),
            self.request('DELETE', '/users/1'),
        ):
            self.assertEqual(response[1]['content-type'], 'application/json')
            self.assertNotIn('www-authenticate', response[1])


class RequestValidationContractTests(ZoneTestCase):
    def test_strict_request_models_reject_unknown_fields(self):
        section = self.section()
        material = self.upload_material()
        cases = [
            ('section create', self.request(
                'POST', f"/launches/{self.fixture.run['id']}/sections",
                body={'title': 'Strict', 'unknown': 1})),
            ('section patch', self.request(
                'PATCH', f"/sections/{section['id']}", body={'unknown': 1})),
            ('material patch', self.request(
                'PATCH', f"/materials/{material['id']}", body={'unknown': 1})),
            ('material copy', self.request(
                'POST', f"/materials/{material['id']}/copy",
                body={'launch_id': self.fixture.target['id'], 'unknown': 1})),
        ]
        for label, response in cases:
            with self.subTest(case=label):
                self.assert_validation_error(response, ['body', 'unknown'], 'extra_forbidden')

    def test_documented_lenient_model_ignores_unknown_fields(self):
        calls = []

        class StubRagService:
            def ask(self, *args):
                calls.append(args)
                return {'status': 'no_sources', 'answer': 'Нет источников', 'sources': []}

        self.app.dependency_overrides[get_rag_service] = StubRagService
        try:
            status, headers, body = self.request(
                'POST', '/ai/ask',
                body={'module_id': 1, 'launch_id': None, 'question': '  Вопрос  ', 'unknown': 1})
        finally:
            del self.app.dependency_overrides[get_rag_service]
        self.assertEqual(status, 200, body)
        self.assertEqual(headers['content-type'], 'application/json')
        self.assertEqual(body, {'status': 'no_sources', 'answer': 'Нет источников', 'sources': []})
        self.assertEqual(calls, [(1, 1, None, 'Вопрос')])


class CORSShapeTests(ZoneTestCase):
    """Error-shape CORS assertions on an app built with a real allowed origin."""

    origin = 'http://localhost:3000'
    foreign_origin = 'http://untrusted.invalid'

    def setUp(self):
        super().setUp()
        import importlib.util

        # Build the application with test settings instead of mutating the
        # shared app's middleware (same seam as tests/test_http_errors_cors.py).
        spec = importlib.util.spec_from_file_location('kms_cross_cutting_cors_app', runtime.APP / 'main.py')
        module = importlib.util.module_from_spec(spec)
        with patch.object(runtime.config.settings, 'CORS_ORIGINS', [self.origin]):
            spec.loader.exec_module(module)
        self.app = module.app
        self.app.dependency_overrides.update(runtime.app.dependency_overrides)
        self.addCleanup(self.app.dependency_overrides.clear)
        if not hasattr(runtime.config.settings, 'AI_REQUEST_TIMEOUT_SECONDS'):
            runtime.config.settings.AI_REQUEST_TIMEOUT_SECONDS = 5

    def assert_allowed(self, response):
        self.assertEqual(response[1].get('access-control-allow-origin'), self.origin)
        return response

    def test_validation_422_carries_cors_permission(self):
        response = self.assert_allowed(
            self.request('POST', '/modules', body={}, headers={'Origin': self.origin}))
        self.assertEqual(response[0], 422)
        self.assertEqual(set(response[2]), {'detail'})

    def test_transport_400_carries_cors_permission(self):
        response = self.assert_allowed(self.request(
            'POST', f"/launches/{self.fixture.run['id']}/materials", raw=b'x',
            headers={'Content-Type': 'multipart/form-data', 'Origin': self.origin}))
        self.assertEqual(response[0], 400)
        self.assertIsInstance(response[2]['detail'], str)

    def test_typed_422_carries_cors_permission(self):
        path = f"/launches/{self.fixture.run['id']}"
        self.assertEqual(self.request('PATCH', path, body={'starts_on': '2030-02-01'})[0], 200)
        response = self.assert_allowed(
            self.request('PATCH', path, body={'ends_on': '2030-01-01'}, headers={'Origin': self.origin}))
        self.assertEqual(response[0], 422)
        self.assertEqual(response[2]['error']['ErrorCode'], 'INVALID_LAUNCH_DATES')

    def test_typed_503_carries_cors_permission(self):
        boundary = 'kms-cross-cutting-503'
        body = (f'--{boundary}\r\nContent-Disposition: form-data; name="title"\r\n\r\nMat\r\n'
                f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="m.txt"\r\n'
                f'Content-Type: text/plain\r\n\r\ndata\r\n--{boundary}--\r\n').encode()
        status, _, _ = self.request(
            'POST', f"/launches/{self.fixture.run['id']}/materials", raw=body,
            headers={'Content-Type': f'multipart/form-data; boundary={boundary}'})
        self.assertEqual(status, 201)
        self.fixture.storage.delete_error = True
        response = self.assert_allowed(
            self.request('DELETE', f"/launches/{self.fixture.run['id']}", headers={'Origin': self.origin}))
        self.assertEqual(response[0], 503)
        self.assertEqual(response[2]['error']['ErrorCode'], 'FILE_CLEANUP_FAILED')
        self.assertEqual(response[2]['error']['ErrorContext'], {'file_ids': [1]})

    def test_foreign_origin_gets_no_permission_on_errors(self):
        for response in (
            self.request('GET', '/modules/999999', headers={'Origin': self.foreign_origin}),
            self.request('POST', '/modules', body={}, headers={'Origin': self.foreign_origin}),
        ):
            self.assertIn(response[0], (404, 422))
            self.assertNotIn('access-control-allow-origin', response[1])


class CollectionListingContractTests(ZoneTestCase):
    def test_notes_are_listed_by_ascending_id(self):
        created = [self.note(title=f'Note {number}') for number in range(3)]
        status, headers, body = self.request(
            'GET', f"/launches/{self.fixture.run['id']}/notes")
        self.assertEqual(status, 200)
        self.assertEqual(headers['content-type'], 'application/json')
        self.assertEqual(list(body), [str(note['id']) for note in created])

    def test_collection_maps_are_keyed_by_their_id_field(self):
        self.section()
        self.upload_material()
        self.note()
        self.fixture.db.add(runtime.User(id=3, username='user3', email='user3@example.com',
                                         hashed_password='unused'))
        self.fixture.db.commit()
        collections = [
            '/modules', '/users', '/stored-files',
            f"/launches/{self.fixture.run['id']}/sections",
            f"/launches/{self.fixture.run['id']}/materials",
            f"/launches/{self.fixture.run['id']}/notes",
        ]
        for path in collections:
            with self.subTest(path=path):
                status, headers, body = self.request('GET', path)
                self.assertEqual(status, 200, body)
                self.assertEqual(headers['content-type'], 'application/json')
                self.assertIsInstance(body, dict)
                self.assertTrue(body)
                self.assertEqual(list(body), [str(value['id']) for value in body.values()])

    def test_collections_reject_pagination_parameters(self):
        self.request('POST', '/modules', body={'title': 'Second', 'description': ''})
        for number in range(2):
            self.note(title=f'Paged {number}')
        for path in ('/modules', f"/launches/{self.fixture.run['id']}/notes"):
            with self.subTest(path=path):
                full = self.request('GET', path)
                paged = self.request('GET', path, query={'limit': 1, 'offset': 5})
                self.assertEqual(full[0], 200)
                self.assertEqual(paged[0], 200)
                self.assertEqual(paged[2], full[2])
                self.assertGreater(len(full[2]), 1)


class ConcurrencyContractTests(ZoneTestCase):
    def counting_in_use(self):
        """Model a material appearing between the two phases of file deletion."""
        state = {'calls': 0}

        def is_file_used(repository, file_id):
            state['calls'] += 1
            return state['calls'] > 1

        return is_file_used, state

    def test_file_used_between_deletion_phases_is_409_and_keeps_pending_marker(self):
        material = self.upload_material()
        file_id = material['stored_file_id']
        self.assertEqual(len(self.fixture.storage.objects), 1)

        patched, state = self.counting_in_use()
        with patch.object(StoredFileRepository, 'is_file_used', patched):
            response = self.request('DELETE', f'/stored-files/{file_id}')

        self.assertEqual(state['calls'], 2)
        self.assert_typed_error(response, 409, 'FILE_DELETION_CONFLICT')
        self.assertIsNotNone(self.fixture.db.get(runtime.StoredFile, file_id))
        self.assertEqual(self.fixture.storage.objects, {})
        status, _, metadata = self.request('GET', f'/stored-files/{file_id}')
        self.assertEqual(status, 200)
        self.assertTrue(metadata['deletion_pending'])
        self.assert_typed_error(
            self.request('GET', f'/stored-files/{file_id}/download'), 409, 'FILE_DELETION_PENDING')
        # The retry documented for FILE_DELETION_CONFLICT stops at the still-used file.
        self.assert_typed_error(self.request('DELETE', f'/stored-files/{file_id}'), 409, 'FILE_IN_USE')

    def test_copy_operations_are_not_idempotent(self):
        run_id = self.fixture.run['id']
        body = {'title': 'Repeated copy', 'description': '', 'year': 2026, 'semester': 'Осень'}
        first = self.request('POST', f'/launches/{run_id}/copy', body=body)
        second = self.request('POST', f'/launches/{run_id}/copy', body=body)
        self.assertEqual(first[0], 201, first[2])
        self.assertEqual(second[0], 201, second[2])
        self.assertNotEqual(first[2]['id'], second[2]['id'])
        self.assertEqual(first[2]['copied_from_launch_id'], run_id)
        self.assertEqual(second[2]['copied_from_launch_id'], run_id)
        self.assertEqual(
            list(self.request('GET', f"/modules/{self.fixture.module['id']}/launches")[2]),
            [str(launch_id) for launch_id in sorted(
                [self.fixture.run['id'], self.fixture.target['id'], first[2]['id'], second[2]['id']])])


class OpenAPIContractTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.schema = runtime.app.openapi()
        cls.documented = documented_operations()
        cls.live = {
            (method, path): operation
            for path, item in cls.schema['paths'].items()
            for method, operation in item.items()
            if method in {'get', 'post', 'put', 'patch', 'delete'}
        }

    def test_documented_operations_match_the_live_projection(self):
        self.assertEqual(len(self.documented), 50)
        self.assertEqual(set(self.documented), set(self.live))

    def test_every_operation_has_summary_operation_id_and_documented_tag(self):
        documented_tags = set(documented_tag_names())
        self.assertEqual(len(documented_tags), 11)
        self.assertFalse([op for op, block in self.documented.items() if not block['tags']])
        self.assertEqual({tag for block in self.documented.values() for tag in block['tags']},
                         documented_tags)
        self.assertFalse([op for op, block in self.documented.items() if not block['summary']])
        operation_ids = [block['operationId'] for block in self.documented.values()]
        self.assertFalse([value for value in operation_ids if not value])
        self.assertEqual(len(operation_ids), len(set(operation_ids)))
        self.assertEqual({tag for operation in self.live.values() for tag in operation['tags']},
                         documented_tags)
        self.assertEqual([operation['operationId'] for operation in self.live.values()].count(None), 0)

    def test_security_marks_exactly_the_public_operations_as_open(self):
        documented_public = {op for op, block in self.documented.items() if not block['security']}
        live_public = {op for op, operation in self.live.items() if not operation.get('security')}
        self.assertEqual(documented_public, PUBLIC_OPERATIONS)
        self.assertEqual(live_public, PUBLIC_OPERATIONS)
        self.assertEqual(len(self.documented), 50)

    def test_protected_operations_document_401_with_bearer_challenge(self):
        for operation, block in self.documented.items():
            if operation in PUBLIC_OPERATIONS:
                continue
            with self.subTest(operation=operation):
                self.assertIn('401', block['responses'])
                self.assertIn('WWW-Authenticate', block['text'])
        for operation, live in self.live.items():
            if operation in PUBLIC_OPERATIONS:
                continue
            with self.subTest(operation=operation):
                response = live['responses']['401']
                self.assertIn('WWW-Authenticate', response['headers'])
                self.assertEqual(
                    response['content']['application/json']['schema']['$ref'],
                    '#/components/schemas/ErrorEnvelope')

    def test_live_projection_declares_the_documented_security_scheme(self):
        self.assertEqual(runtime.app.openapi_version, '3.0.3')
        schemes = self.schema['components']['securitySchemes']
        self.assertEqual(list(schemes), ['OAuth2PasswordBearer'])
        scheme = schemes['OAuth2PasswordBearer']
        self.assertEqual(scheme['type'], 'oauth2')
        self.assertEqual(list(scheme['flows']), ['password'])
        self.assertEqual(scheme['flows']['password']['tokenUrl'], 'auth/login')
        self.assertEqual(scheme['flows']['password']['scopes'], {})

    def test_documented_error_codes_are_implemented(self):
        documented = documented_error_codes()
        self.assertEqual(len(documented), 70)
        implemented = {code.value for code in ErrorCode}
        self.assertEqual(implemented - documented, set())

        literals = set()
        for source in APP_DIR.rglob('*.py'):
            body = source.read_text(encoding='utf-8')
            literals.update(re.findall(r"'([A-Z][A-Z0-9_]{4,})'", body))
            literals.update(re.findall(r'"([A-Z][A-Z0-9_]{4,})"', body))
        self.assertEqual(documented - literals, set())


@unittest.skipUnless(os.environ.get('KMS_TEST_DATABASE_URL'),
                     'Требуется PostgreSQL миграций: KMS_TEST_DATABASE_URL')
class MigrationSmokeTests(ZoneTestCase):
    """The schema built only by `alembic upgrade head` must serve the API flow."""

    def setUp(self):
        super().setUp()
        self.engine = sa.create_engine(os.environ['KMS_TEST_DATABASE_URL'], hide_parameters=True)
        self.schema = 'kms_api_smoke_' + uuid4().hex[:12]
        with self.engine.begin() as connection:
            connection.execute(sa.schema.CreateSchema(self.schema))
        self.connection = self.engine.connect()
        self.connection.execute(text(f'SET search_path TO "{self.schema}", public'))
        self.connection.commit()
        self.session = Session(self.connection)
        self.addCleanup(self.close_schema)
        config = Config(str(ROOT / 'alembic.ini'))
        config.attributes['connection'] = self.connection
        command.upgrade(config, 'head')
        self.app.dependency_overrides[runtime.database.get_db] = lambda: self.session
        self.session.add(runtime.User(id=1, username='smoke', email='smoke@example.com',
                                      hashed_password='unused'))
        self.session.commit()

    def close_schema(self):
        self.session.close()
        self.connection.close()
        with self.engine.begin() as connection:
            connection.execute(sa.schema.DropSchema(self.schema, cascade=True))
        self.engine.dispose()

    def count(self, table):
        return self.session.execute(text(f'SELECT count(*) FROM {table}')).scalar_one()

    def test_migrated_schema_serves_the_flow(self):
        migrated = set(sa.inspect(self.engine).get_table_names(schema=self.schema))
        self.assertEqual(migrated, set(runtime.database.Base.metadata.tables) | {'alembic_version'})

        status, _, module = self.request('POST', '/modules', body={'title': 'Smoke', 'description': ''})
        self.assertEqual(status, 201, module)
        status, _, launch = self.request(
            'POST', f"/modules/{module['id']}/launches",
            body={'title': 'Smoke launch', 'description': '', 'year': 2026, 'semester': 'Осень'})
        self.assertEqual(status, 201, launch)
        status, _, section = self.request(
            'POST', f"/launches/{launch['id']}/sections", body={'title': 'Smoke section'})
        self.assertEqual(status, 201, section)
        raw, headers = self.multipart([('title', 'Smoke material'),
                                       ('section_id', section['id'])])
        status, _, material = self.request(
            'POST', f"/launches/{launch['id']}/materials", raw=raw, headers=headers)
        self.assertEqual(status, 201, material)
        status, _, listing = self.request('GET', f"/launches/{launch['id']}/materials")
        self.assertEqual(status, 200)
        self.assertEqual(list(listing), [str(material['id'])])
        self.assertEqual(self.request(
            'POST', f"/launches/{launch['id']}/notes",
            body={'title': 'Smoke note', 'content': 'Text'})[0], 201)
        self.assertEqual(self.count('notes'), 1)
        self.assertEqual(self.count('modules'), 1)

        status, _, deleted = self.request('DELETE', f"/modules/{module['id']}")
        self.assertEqual(status, 200, deleted)
        self.assertEqual(set(deleted), {'success', 'message'})
        for table in ('modules', 'launches', 'run_sections', 'materials', 'notes', 'stored_files'):
            with self.subTest(table=table):
                self.assertEqual(self.count(table), 0)
        self.assertEqual(self.fixture.storage.objects, {})


if __name__ == '__main__':
    unittest.main()
