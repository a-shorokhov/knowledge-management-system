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
import functools
import json
import os
import re
import unittest
from pathlib import Path
from urllib.parse import urlencode
from uuid import uuid4

import sqlalchemy as sa
import yaml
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
HTTP_METHODS = frozenset({'get', 'post', 'put', 'patch', 'delete'})
DOCUMENTED_OPERATIONS = 50
DOCUMENTED_PATHS = 29
MAX_FILE_BYTES = 26_214_400
EXPECTED_TAGS = [
    'users', 'modules', 'launches', 'sections', 'materials', 'notes',
    'stored-files', 'launch-designs', 'launch-reflections', 'ai', 'ai-retrospectives',
]
EXPECTED_OPERATION_IDS = {
    'register_user', 'login_user', 'get_me', 'update_user', 'delete_user',
    'create_module', 'list_modules', 'get_module', 'update_module', 'delete_module',
    'create_launch', 'list_launches', 'get_launch', 'update_launch', 'delete_launch',
    'copy_launch', 'get_previous_context',
    'create_section', 'list_sections', 'get_section', 'update_section', 'delete_section',
    'create_material', 'list_materials', 'get_material', 'update_material',
    'delete_material', 'copy_material', 'download_material',
    'create_note', 'list_notes', 'get_note', 'update_note', 'delete_note',
    'reindex_file', 'create_stored_file', 'list_stored_files', 'get_stored_file',
    'delete_stored_file', 'list_stored_file_references', 'create_stored_file_deletion',
    'download_stored_file', 'get_design_template', 'get_launch_design',
    'replace_launch_design', 'get_launch_reflection', 'replace_launch_reflection',
    'ask_ai', 'generate_ai_retrospective', 'list_ai_retrospectives',
}
LEGACY_CLEANUP_CODES = {
    'DELETED_MATERIAL_CLEANUP_FAILED', 'FILE_CLEANUP_FAILED',
    'MATERIAL_FILE_REPLACEMENT_FAILED', 'REPLACED_FILE_CLEANUP_FAILED',
    'UNUSED_FILE_DELETION_FAILED',
}
NON_ERROR_CODE_TOKENS = {'AI_ENABLED', 'API_PORT'}


@functools.lru_cache(maxsize=1)
def canonical_document():
    """docs/openapi.yaml parsed with the already-pinned runtime PyYAML."""
    return yaml.safe_load(OPENAPI.read_text(encoding='utf-8'))


def documented_operations():
    """Return {(method, path): operation} parsed from docs/openapi.yaml."""
    return {
        (method, path): operation
        for path, item in canonical_document()['paths'].items()
        for method, operation in item.items()
        if method in HTTP_METHODS
    }


def documented_tag_names():
    """Return the top-level tag names declared by docs/openapi.yaml."""
    return [tag['name'] for tag in canonical_document()['tags']]


def documented_error_codes():
    strings = []

    def collect(value):
        if isinstance(value, str):
            strings.append(value)
        elif isinstance(value, dict):
            for item in value.values():
                collect(item)
        elif isinstance(value, list):
            for item in value:
                collect(item)

    collect(canonical_document())
    codes = set()
    for value in strings:
        codes.update(re.findall(r'\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\b', value))
    return codes - NON_ERROR_CODE_TOKENS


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

    def upload_stored_file(self, filename='material.txt', mime='text/plain', data=b'Material text'):
        raw, headers = self.multipart(file=(data, filename, mime))
        status, _, body = self.request('POST', '/stored-files', raw=raw, headers=headers)
        self.assertEqual(status, 201, body)
        return body

    def attach_material(self, stored_file_id, title='Zone material', launch_id=None, **fields):
        payload = {'stored_file_id': stored_file_id, 'title': title, **fields}
        status, _, body = self.request(
            'POST', f"/launches/{launch_id or self.fixture.run['id']}/materials", body=payload)
        self.assertEqual(status, 201, body)
        return body

    def upload_material(self, title='Zone material', section_id=None, kind=None, launch_id=None):
        stored = self.upload_stored_file()
        fields = {}
        if section_id is not None:
            fields['section_id'] = section_id
        if kind is not None:
            fields['kind'] = kind
        return self.attach_material(stored['id'], title=title, launch_id=launch_id, **fields)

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
        error = self.assert_error_code(response, status, code)
        self.assertEqual(error['ErrorField'], field)
        self.assertEqual(error['ErrorContext'], context)
        return error

    def assert_error_code(self, response, status, code):
        actual_status, headers, body = response
        self.assertEqual(actual_status, status, body)
        self.assertEqual(headers['content-type'], 'application/json')
        self.assertEqual(set(body), {'error'})
        error = body['error']
        self.assertEqual(set(error), ENVELOPE_KEYS)
        self.assertEqual(error['ErrorCode'], code)
        self.assertIsInstance(error['ErrorMessage'], str)
        self.assertTrue(error['ErrorMessage'])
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
            file=(b'data', 'material.sql', 'application/sql'))
        self.drop_auth()
        try:
            missing_token = self.request('GET', '/modules')
        finally:
            self.restore_auth()
        cases = [
            ('unsupported file', 400, 'UNSUPPORTED_FILE_TYPE', 'file', self.request(
                'POST', '/stored-files', raw=raw, headers=multipart_headers)),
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
        raw, headers = self.multipart(file=(b'a' * (MAX_FILE_BYTES + 1), 'big.txt', 'text/plain'))
        response = self.request('POST', '/stored-files', raw=raw, headers=headers)
        self.assert_typed_error(response, 413, 'FILE_TOO_LARGE', field='file')
        self.assertEqual(self.fixture.storage.objects, {})

    def test_storage_failure_is_503_typed_envelope(self):
        self.fixture.storage.upload_error = True
        raw, headers = self.multipart(file=(b'data', 'upload.txt', 'text/plain'))
        response = self.request('POST', '/stored-files', raw=raw, headers=headers)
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
        cases = [
            ('non-UTF-8 JSON', self.request(
                'POST', '/modules', raw=b'{"title": "\xff\xfe"}',
                headers={'Content-Type': 'application/json'})),
            ('multipart without boundary', self.request(
                'POST', '/stored-files', raw=b'x',
                headers={'Content-Type': 'multipart/form-data'})),
            ('copy non-UTF-8 JSON', self.request(
                'POST', f'/launches/{run_id}/copy', raw=b'{"title": "\xff\xfe"}',
                headers={'Content-Type': 'application/json'})),
        ]
        for label, response in cases:
            with self.subTest(case=label):
                detail = self.assert_transport_400(response)
                self.assertNotIn('error', response[2])
                self.assertIsInstance(detail, str)

    def test_error_shapes_are_mutually_exclusive(self):
        responses = [
            self.request('GET', '/modules/999999'),
            self.request('POST', '/modules', body={}),
            self.request('POST', '/modules', raw=b'{"title": ', headers={'Content-Type': 'application/json'}),
            self.request('POST', '/stored-files', raw=b'x',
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

    def test_v3_business_and_validation_error_arms_are_distinct(self):
        stored = self.upload_stored_file()
        feedback = self.attach_material(stored['id'], title='Feedback', kind='feedback')
        source_id = self.fixture.run['id']
        copy_body = {'title': 'Copy', 'year': 2031, 'semester': 'autumn-2031'}

        not_copyable = self.request(
            'POST', f'/launches/{source_id}/copy',
            body={**copy_body, 'material_ids': [feedback['id']]})
        self.assert_error_code(not_copyable, 400, 'MATERIAL_NOT_COPYABLE')
        self.assertEqual(set(not_copyable[2]), {'error'})

        mismatch = self.request('POST', f'/launches/{source_id}/copy', body={**copy_body, 'year': 2026})
        self.assert_error_code(mismatch, 422, 'INVALID_LAUNCH_SEMESTER')
        self.assertEqual(set(mismatch[2]), {'error'})

        malformed = self.request('POST', f'/launches/{source_id}/copy',
                                 body={**copy_body, 'semester': 'Autumn-2031'})
        self.assertEqual(malformed[0], 422)
        self.assertEqual(set(malformed[2]), {'detail'})
        self.assertIsInstance(malformed[2]['detail'], list)

        raw, headers = self.multipart(file=(b'data', 'material.sql', 'application/sql'))
        unsupported = self.request('POST', '/stored-files', raw=raw, headers=headers)
        self.assert_error_code(unsupported, 400, 'UNSUPPORTED_FILE_TYPE')
        self.assertEqual(set(unsupported[2]), {'error'})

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
        launch_id = self.fixture.run['id']
        unused = self.upload_stored_file(filename='unused.txt', data=b'Unused')
        cases = [
            ('section create', self.request(
                'POST', f'/launches/{launch_id}/sections',
                body={'title': 'Strict', 'unknown': 1}), ['body', 'unknown']),
            ('section patch', self.request(
                'PATCH', f"/sections/{section['id']}", body={'unknown': 1}), ['body', 'unknown']),
            ('launch create', self.request(
                'POST', f"/modules/{self.fixture.module['id']}/launches",
                body={'title': 'Strict', 'year': 2030, 'semester': 'autumn-2030', 'unknown': 1}),
             ['body', 'unknown']),
            ('launch patch', self.request(
                'PATCH', f'/launches/{launch_id}', body={'unknown': 1}), ['body', 'unknown']),
            ('launch copy', self.request(
                'POST', f'/launches/{launch_id}/copy',
                body={'title': 'Strict', 'year': 2031, 'semester': 'autumn-2031',
                      'material_ids': [], 'unknown': 1}), ['body', 'unknown']),
            ('material create', self.request(
                'POST', f'/launches/{launch_id}/materials',
                body={'stored_file_id': unused['id'], 'title': 'Strict', 'unknown': 1}),
             ['body', 'unknown']),
            ('material create old file field', self.request(
                'POST', f'/launches/{launch_id}/materials',
                body={'stored_file_id': unused['id'], 'title': 'Strict', 'file': 'legacy'}),
             ['body', 'file']),
            ('material patch', self.request(
                'PATCH', f"/materials/{material['id']}", body={'unknown': 1}), ['body', 'unknown']),
            ('material copy', self.request(
                'POST', f"/materials/{material['id']}/copy",
                body={'launch_id': self.fixture.target['id'], 'unknown': 1}), ['body', 'unknown']),
            ('stored-file deletion', self.request(
                'POST', f"/stored-files/{unused['id']}/deletions",
                body={'include_referencing_materials': True, 'unknown': 1}), ['body', 'unknown']),
        ]
        for label, response, loc in cases:
            with self.subTest(case=label):
                self.assert_validation_error(response, loc, 'extra_forbidden')
        status, _, metadata = self.request('GET', f"/stored-files/{unused['id']}")
        self.assertEqual(status, 200, metadata)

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
            'POST', '/stored-files', raw=b'x',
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
        stored = self.upload_stored_file(filename='m.txt', data=b'data')
        self.fixture.storage.delete_error = True
        response = self.assert_allowed(
            self.request('DELETE', f"/stored-files/{stored['id']}", headers={'Origin': self.origin}))
        self.assertEqual(response[0], 503)
        self.assertEqual(response[2]['error']['ErrorCode'], 'STORAGE_DELETION_PENDING')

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
        collections = [
            '/modules', '/stored-files',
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

        self.assertGreaterEqual(state['calls'], 1)
        self.assert_typed_error(response, 409, 'FILE_DELETION_CONFLICT')
        self.assertIsNotNone(self.fixture.db.get(runtime.StoredFile, file_id))
        status, _, metadata = self.request('GET', f'/stored-files/{file_id}')
        self.assertEqual(status, 200)
        self.assertTrue(metadata['deletion_pending'])
        self.assert_typed_error(
            self.request('GET', f'/stored-files/{file_id}/download'), 409, 'FILE_DELETION_PENDING')
        # The retry documented for FILE_DELETION_CONFLICT stops at the still-used file.
        self.assert_typed_error(self.request('DELETE', f'/stored-files/{file_id}'), 409, 'FILE_IN_USE')

    def test_copy_operations_are_not_idempotent(self):
        run_id = self.fixture.run['id']
        body = {'title': 'Repeated copy', 'description': '', 'year': 2031, 'semester': 'autumn-2031'}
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
    """The canonical YAML and the live projection document the same surface."""

    @classmethod
    def setUpClass(cls):
        cls.document = canonical_document()
        cls.schema = runtime.app.openapi()
        cls.documented = documented_operations()
        cls.live = {
            (method, path): operation
            for path, item in cls.schema['paths'].items()
            for method, operation in item.items()
            if method in HTTP_METHODS
        }

    def test_v3_inventory_and_removed_surface(self):
        self.assertEqual(self.document['openapi'], '3.1.0')
        self.assertEqual(self.document['info']['version'], '3.0.0')
        self.assertIn('OpenAI-compatible', self.document['info']['description'])
        self.assertIn('OpenAI-совместимый', self.document['info']['description'])
        self.assertEqual(self.schema['openapi'], '3.1.0')
        self.assertEqual(self.schema['info']['version'], '3.0.0')
        self.assertIn('OpenAI-compatible', self.schema['info'].get('description', ''))
        self.assertEqual(len(self.document['paths']), DOCUMENTED_PATHS)
        self.assertEqual(len(self.schema['paths']), DOCUMENTED_PATHS)
        self.assertEqual(len(self.documented), DOCUMENTED_OPERATIONS)
        self.assertEqual(set(self.documented), set(self.live))
        canonical_ids = [block['operationId'] for block in self.documented.values()]
        self.assertEqual(len(canonical_ids), len(set(canonical_ids)))
        self.assertEqual(set(canonical_ids), EXPECTED_OPERATION_IDS)
        self.assertEqual(documented_tag_names(), EXPECTED_TAGS)
        self.assertEqual({tag for operation in self.live.values() for tag in operation['tags']},
                         set(EXPECTED_TAGS))
        # Additions are pinned by canonical operationId and exact method/path.
        additions = {
            ('create_stored_file', 'post', '/stored-files'),
            ('list_stored_file_references', 'get', '/stored-files/{file_id}/references'),
            ('create_stored_file_deletion', 'post', '/stored-files/{file_id}/deletions'),
        }
        for operation_id, method, path in additions:
            with self.subTest(addition=operation_id):
                self.assertEqual(self.documented[(method, path)]['operationId'], operation_id)
                self.assertIn((method, path), self.live)
        # Retired write/read surface is absent from both canonical and live documents.
        removed = [
            ('put', '/materials/{material_id}/file'),
            ('get', '/users'),
            ('get', '/users/{user_id}'),
        ]
        for operation in removed:
            with self.subTest(removed=operation):
                self.assertNotIn(operation, self.documented)
                self.assertNotIn(operation, self.live)
        self.assertEqual(set(self.document['paths']['/users/{user_id}']), {'patch', 'delete'})
        self.assertEqual(set(self.schema['paths']['/users/{user_id}']), {'patch', 'delete'})
        self.assertNotIn('replace_material_file', canonical_ids)
        self.assertEqual([operation['operationId'] for operation in self.live.values()].count(None), 0)
        # The projection is FastAPI-native 3.1 for the same method/path set; it
        # is never a byte-identical copy of the canonical document.
        self.assertNotEqual(self.document['components'], self.schema['components'])

    def test_v3_changed_endpoints_media_types_and_statuses(self):
        expected_statuses = {
            ('post', '/stored-files'): {'201', '400', '401', '413', '422', '503'},
            ('get', '/stored-files/{file_id}/references'): {'200', '401', '404', '422'},
            ('post', '/stored-files/{file_id}/deletions'): {'200', '401', '404', '409', '422', '503'},
            ('delete', '/stored-files/{file_id}'): {'200', '401', '404', '409', '422', '503'},
            ('post', '/launches/{launch_id}/materials'): {'201', '400', '401', '404', '409', '422', '503'},
            ('patch', '/materials/{material_id}'): {'200', '400', '401', '404', '409', '422'},
            ('post', '/launches/{launch_id}/copy'): {'201', '400', '401', '404', '409', '422'},
            ('post', '/modules/{module_id}/launches'): {'201', '400', '401', '404', '409', '422'},
            ('patch', '/launches/{launch_id}'): {'200', '400', '401', '404', '409', '422'},
        }
        canonical_request_media = {
            ('post', '/stored-files'): 'multipart/form-data',
            ('post', '/launches/{launch_id}/materials'): 'application/json',
            ('patch', '/materials/{material_id}'): 'application/json',
            ('post', '/launches/{launch_id}/copy'): 'application/json',
            ('post', '/stored-files/{file_id}/deletions'): 'application/json',
        }
        for key, statuses in expected_statuses.items():
            with self.subTest(endpoint=key):
                canonical = self.documented[key]
                self.assertIn(key, self.live)
                live = self.live[key]
                self.assertTrue(statuses.issubset(set(canonical['responses'])), canonical['responses'])
                self.assertTrue(statuses.issubset(set(live['responses'])), live['responses'])
                success = '201' if '201' in statuses else '200'
                self.assertIn('application/json', canonical['responses'][success]['content'])
                self.assertIn('application/json', live['responses'][success]['content'])
        for key, media in canonical_request_media.items():
            with self.subTest(request_media=key):
                self.assertIn(media, self.documented[key]['requestBody']['content'])
                self.assertIn(key, self.live)
                self.assertIn('requestBody', self.live[key])
                self.assertIn(media, self.live[key]['requestBody']['content'])
        # 400 upload/copy arms and the new 422 semester arm carry the union schemas.
        upload_400 = self.documented[('post', '/stored-files')]['responses']['400']['content']['application/json']['schema']
        self.assertEqual({entry['$ref'] for entry in upload_400['oneOf']},
                         {'#/components/schemas/ErrorEnvelope',
                          '#/components/schemas/TransportErrorDetail'})
        copy_400 = self.documented[('post', '/launches/{launch_id}/copy')]['responses']['400']['content']['application/json']['schema']
        self.assertEqual({entry['$ref'] for entry in copy_400['oneOf']},
                         {'#/components/schemas/ErrorEnvelope',
                          '#/components/schemas/TransportErrorDetail'})
        for key in (('post', '/modules/{module_id}/launches'),
                    ('patch', '/launches/{launch_id}'),
                    ('post', '/launches/{launch_id}/copy')):
            schema = self.documented[key]['responses']['422']['content']['application/json']['schema']
            self.assertEqual({entry['$ref'] for entry in schema['oneOf']},
                             {'#/components/schemas/ErrorEnvelope',
                              '#/components/schemas/ValidationErrorDetail'})

    def test_no_legacy_cleanup_errors_on_parent_or_material_changes(self):
        operations = [
            ('delete', '/modules/{module_id}'),
            ('delete', '/launches/{launch_id}'),
            ('delete', '/sections/{section_id}'),
            ('delete', '/materials/{material_id}'),
            ('patch', '/materials/{material_id}'),
            ('delete', '/stored-files/{file_id}'),
            ('post', '/stored-files/{file_id}/deletions'),
        ]
        for name, operations_map in (('canonical', self.documented), ('live', self.live)):
            for key in operations:
                with self.subTest(document=name, endpoint=key):
                    self.assertIn(key, operations_map)
                    serialized = json.dumps(operations_map[key], ensure_ascii=False)
                    for legacy in LEGACY_CLEANUP_CODES:
                        self.assertNotIn(legacy, serialized)

    def test_ai_paths_and_referenced_schemas_keep_baseline_semantics(self):
        expected = {
            ('post', '/ai/ask'): ('ask_ai', 'ai', 'AskRequest', 'AskResponse'),
            ('post', '/launches/{launch_id}/ai-retrospectives'): (
                'generate_ai_retrospective', 'ai-retrospectives',
                'RetrospectiveGenerateRequest', 'RetrospectiveResponse'),
            ('get', '/launches/{launch_id}/ai-retrospectives'): (
                'list_ai_retrospectives', 'ai-retrospectives', None, 'RetrospectiveResponseList'),
        }
        schemas = self.document['components']['schemas']
        for key, (operation_id, tag, request_schema, response_schema) in expected.items():
            with self.subTest(endpoint=key):
                canonical = self.documented[key]
                self.assertEqual(canonical['operationId'], operation_id)
                self.assertIn(tag, canonical['tags'])
                self.assertIn(key, self.live)
                self.assertIn(tag, self.live[key]['tags'])
                success = '201' if operation_id == 'generate_ai_retrospective' else '200'
                response_ref = canonical['responses'][success]['content']['application/json']['schema']['$ref']
                self.assertEqual(response_ref, f'#/components/schemas/{response_schema}')
                if request_schema is not None:
                    request_schema_entry = canonical['requestBody']['content']['application/json']['schema']
                    if 'oneOf' in request_schema_entry:
                        self.assertEqual(
                            {entry.get('$ref') for entry in request_schema_entry['oneOf']},
                            {f'#/components/schemas/{request_schema}', None})
                        self.assertIn({'type': 'null'}, request_schema_entry['oneOf'])
                    else:
                        self.assertEqual(request_schema_entry['$ref'],
                                         f'#/components/schemas/{request_schema}')
                self.assertIn(response_schema, schemas)
        ask = schemas['AskRequest']
        self.assertEqual(set(ask['required']), {'module_id', 'question'})
        self.assertEqual(ask['properties']['question']['minLength'], 1)
        self.assertEqual(ask['properties']['question']['maxLength'], 2000)
        self.assertEqual(ask['properties']['question']['x-wire-normalization'], 'strip_whitespace')
        ask_response = schemas['AskResponse']
        self.assertEqual(set(ask_response['required']), {'status', 'answer', 'sources'})
        self.assertEqual(ask_response['properties']['status']['enum'], ['ok', 'no_sources'])
        source = schemas['SourceResponse']
        self.assertEqual(set(source['required']), {
            'source_id', 'material_id', 'launch_id', 'title', 'page_number',
            'slide_number', 'sheet_name', 'cell_range', 'chunk_index',
            'download_path', 'excerpt',
        })
        retrospective = schemas['RetrospectiveResponse']
        self.assertEqual(set(retrospective['required']), {
            'id', 'launch_id', 'compared_to_launch_id', 'generated_by_id', 'content', 'created_at',
        })
        self.assertEqual(schemas['RetrospectiveResponseList']['type'], 'array')
        self.assertEqual(schemas['RetrospectiveResponseList']['items']['$ref'],
                         '#/components/schemas/RetrospectiveResponse')
        comparison = schemas['RetrospectiveGenerateRequest']['properties']['compared_to_launch_id']
        self.assertEqual(comparison['type'], ['integer', 'null'])
        self.assertEqual(comparison['minimum'], 1)

    def test_error_validation_and_transport_schemas_are_distinct(self):
        schemas = self.document['components']['schemas']

        def resolve(schema):
            if '$ref' in schema:
                name = schema['$ref'].rsplit('/', 1)[-1]
                self.assertIn(name, schemas)
                return schemas[name]
            return schema

        envelope = schemas['ErrorEnvelope']
        self.assertEqual(envelope['required'], ['error'])
        error = resolve(envelope['properties']['error'])
        self.assertEqual(set(error['properties']), ENVELOPE_KEYS)
        self.assertEqual(set(error['required']), ENVELOPE_KEYS)
        self.assertIn('null', error['properties']['ErrorField']['type'])
        context_types = {entry.get('type') for entry in error['properties']['ErrorContext']['oneOf']}
        self.assertEqual(context_types, {'object', 'null'})

        validation = schemas['ValidationErrorDetail']
        transport = schemas['TransportErrorDetail']
        self.assertEqual(validation['required'], ['detail'])
        self.assertEqual(transport['required'], ['detail'])
        self.assertEqual(validation['properties']['detail']['type'], 'array')
        self.assertEqual(validation['properties']['detail']['items']['$ref'],
                         '#/components/schemas/ValidationErrorItem')
        self.assertEqual(transport['properties']['detail']['type'], 'string')
        self.assertFalse(validation.get('additionalProperties', True))
        self.assertFalse(transport.get('additionalProperties', True))
        self.assertNotEqual(validation['properties']['detail'], transport['properties']['detail'])

        live_schemas = self.schema['components']['schemas']
        live_envelope = live_schemas['ErrorEnvelope']
        self.assertEqual(live_envelope['required'], ['error'])
        live_error = live_envelope['properties']['error']
        if '$ref' in live_error:
            live_error = live_schemas[live_error['$ref'].rsplit('/', 1)[-1]]
        self.assertEqual(set(live_error['properties']), ENVELOPE_KEYS)

    def test_every_operation_has_summary_operation_id_and_documented_tag(self):
        documented_tags = set(documented_tag_names())
        self.assertEqual(len(documented_tags), 11)
        self.assertEqual(documented_tags, set(EXPECTED_TAGS))
        self.assertFalse([op for op, block in self.documented.items() if not block.get('tags')])
        self.assertEqual({tag for block in self.documented.values() for tag in block['tags']},
                         documented_tags)
        self.assertFalse([op for op, block in self.documented.items() if not block.get('summary')])
        operation_ids = [block.get('operationId') for block in self.documented.values()]
        self.assertFalse([value for value in operation_ids if not value])
        self.assertEqual(len(operation_ids), len(set(operation_ids)))
        self.assertEqual({tag for operation in self.live.values() for tag in operation['tags']},
                         documented_tags)
        self.assertEqual([operation['operationId'] for operation in self.live.values()].count(None), 0)

    def test_security_marks_exactly_the_public_operations_as_open(self):
        documented_public = {op for op, block in self.documented.items() if not block.get('security')}
        live_public = {op for op, operation in self.live.items() if not operation.get('security')}
        self.assertEqual(documented_public, PUBLIC_OPERATIONS)
        self.assertEqual(live_public, PUBLIC_OPERATIONS)
        self.assertEqual(len(self.documented), DOCUMENTED_OPERATIONS)

    def test_protected_operations_document_401_with_bearer_challenge(self):
        for operation, block in self.documented.items():
            if operation in PUBLIC_OPERATIONS:
                continue
            with self.subTest(operation=operation):
                self.assertIn('401', block['responses'])
                self.assertIn('WWW-Authenticate', block['responses']['401'].get('headers', {}))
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
        self.assertEqual(runtime.app.openapi_version, self.document['openapi'])
        schemes = self.schema['components']['securitySchemes']
        self.assertEqual(list(schemes), ['OAuth2PasswordBearer'])
        scheme = schemes['OAuth2PasswordBearer']
        self.assertEqual(scheme['type'], 'oauth2')
        self.assertEqual(list(scheme['flows']), ['password'])
        self.assertEqual(scheme['flows']['password']['tokenUrl'], 'auth/login')
        self.assertEqual(scheme['flows']['password']['scopes'], {})

    def test_documented_error_codes_are_implemented(self):
        documented = documented_error_codes()
        self.assertEqual(len(documented), 67)
        self.assertEqual(documented & LEGACY_CLEANUP_CODES, set())
        self.assertTrue({'INVALID_LAUNCH_SEMESTER', 'MATERIAL_NOT_COPYABLE'} <= documented)
        implemented = {code.value for code in ErrorCode}
        self.assertEqual(documented - implemented, set())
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
            body={'title': 'Smoke launch', 'description': '', 'year': 2026, 'semester': 'autumn-2026'})
        self.assertEqual(status, 201, launch)
        status, _, section = self.request(
            'POST', f"/launches/{launch['id']}/sections", body={'title': 'Smoke section'})
        self.assertEqual(status, 201, section)
        raw, headers = self.multipart(file=(b'Smoke material', 'smoke.txt', 'text/plain'))
        status, _, stored = self.request('POST', '/stored-files', raw=raw, headers=headers)
        self.assertEqual(status, 201, stored)
        status, _, material = self.request(
            'POST', f"/launches/{launch['id']}/materials",
            body={'stored_file_id': stored['id'], 'title': 'Smoke material',
                  'section_id': section['id']})
        self.assertEqual(status, 201, material)
        self.assertEqual(material['stored_file_id'], stored['id'])
        self.assertEqual(material['file']['original_filename'], 'smoke.txt')
        status, _, listing = self.request('GET', f"/launches/{launch['id']}/materials")
        self.assertEqual(status, 200)
        self.assertEqual(list(listing), [str(material['id'])])
        self.assertEqual(listing[str(material['id'])]['file'], material['file'])
        self.assertEqual(self.request(
            'POST', f"/launches/{launch['id']}/notes",
            body={'title': 'Smoke note', 'content': 'Text'})[0], 201)
        self.assertEqual(self.count('notes'), 1)
        self.assertEqual(self.count('modules'), 1)

        status, _, deleted = self.request('DELETE', f"/modules/{module['id']}")
        self.assertEqual(status, 200, deleted)
        self.assertEqual(set(deleted), {'success', 'message'})
        for table in ('modules', 'launches', 'run_sections', 'materials', 'notes'):
            with self.subTest(table=table):
                self.assertEqual(self.count(table), 0)
        self.assertEqual(self.count('stored_files'), 1)
        self.assertEqual(len(self.fixture.storage.objects), 1)

        status, _, preserved = self.request('GET', f"/stored-files/{stored['id']}")
        self.assertEqual(status, 200, preserved)
        self.assertEqual(preserved['usage_count'], 0)
        self.assertFalse(preserved['deletion_pending'])
        self.assertEqual(self.request('GET', f"/stored-files/{stored['id']}/download")[0], 200)
        status, _, file_deleted = self.request('DELETE', f"/stored-files/{stored['id']}")
        self.assertEqual(status, 200, file_deleted)
        self.assertEqual(self.count('stored_files'), 0)
        self.assertEqual(self.fixture.storage.objects, {})


if __name__ == '__main__':
    unittest.main()
