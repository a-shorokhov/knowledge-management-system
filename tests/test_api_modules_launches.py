"""HTTP contract tests for the modules/launches/design/reflection zone.

Covers the documented module CRUD, module launch listing/creation, launch CRUD,
launch copy, previous-context, design template/form and manual reflection
operations of docs/openapi.yaml. Tests run against the real ASGI app
through the shared harness in tests/test_http_errors_cors.py (which reuses the
in-process SQLite fixture from tests/test_erd.py), so statuses, error envelopes
and response field sets are observed on the wire.

Existing suites already prove the deep behaviour of this zone and are not
repeated here: tests/test_launch_designs.py (design/copy content, template
schema, launch card round-trip, PATCH merged dates), tests/test_previous_context.py
(context contents and read-only semantics) and tests/test_notes_reflections.py
(reflection drop-in/rollback, notes). This file targets the documented gaps:
module/launch list and get success paths, module PATCH, module/launch 404 and
409 contracts, authentication per operation, launch-scoped listing order, the
copy 409 FILE_UNAVAILABLE_FOR_COPY path and the module -> launch -> copy flow.
"""

import unittest
from datetime import datetime
from unittest.mock import patch

import re

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError

import test_erd as runtime
import test_http_errors_cors as http_runtime
from models.ai_retrospectives import AIRetrospective
from models.document_chunks import DocumentChunk
from models.launch_designs import LaunchDesign
from models.launch_reflections import LaunchReflection
from models.launches import Launch
from models.modules import Module
from models.sections import RunSection
from models.stored_files import StoredFile
from repositories.launch_designs import LaunchDesignRepository


MODULE_FIELDS = {'id', 'owner_id', 'title', 'description', 'created_at', 'updated_at'}
LAUNCH_FIELDS = {
    'id', 'module_id', 'title', 'description', 'year', 'semester', 'status',
    'copied_from_launch_id', 'starts_on', 'ends_on', 'participant_count',
    'changes_summary', 'changes_reason', 'created_at', 'updated_at',
}
DESIGN_FIELDS = {'launch_id', 'template_version', 'data', 'created_at', 'updated_at'}
REFLECTION_FIELDS = {
    'launch_id', 'what_went_well', 'recurring_problems', 'materials_to_update',
    'decisions_to_keep', 'created_at', 'updated_at',
}
CONFLICT_MESSAGE = 'Связанные данные изменились, повторите запрос'
MODULE_NOT_FOUND_MESSAGE = 'Модуль не найден'
LAUNCH_NOT_FOUND_MESSAGE = 'Запуск не найден'
COPY_UNAVAILABLE_MESSAGE = 'Файл удаляется или уже недоступен для копирования'


def invalid_semester_cases():
    """Malformed/bounds/missing create-or-copy card fields -> 422 detail[] loc."""
    return [
        ({'year': 2026, 'semester': 'spring-2026'}, ['body', 'title']),
        ({'title': 'Missing year', 'semester': 'spring-2026'}, ['body', 'year']),
        ({'title': 'Missing semester', 'year': 2026}, ['body', 'semester']),
        ({'title': 'Bad', 'year': 2026, 'semester': 'Spring-2026'}, ['body', 'semester']),
        ({'title': 'Bad', 'year': 2026, 'semester': 'AUTUMN-2026'}, ['body', 'semester']),
        ({'title': 'Bad', 'year': 2026, 'semester': 'весна-2026'}, ['body', 'semester']),
        ({'title': 'Bad', 'year': 2026, 'semester': 'осень-2026'}, ['body', 'semester']),
        ({'title': 'Bad', 'year': 2026, 'semester': 'Весна'}, ['body', 'semester']),
        ({'title': 'Bad', 'year': 2026, 'semester': 'Осень'}, ['body', 'semester']),
        ({'title': 'Bad', 'year': 2026, 'semester': 'Fall'}, ['body', 'semester']),
        ({'title': 'Bad', 'year': 2026, 'semester': '2025/2026'}, ['body', 'semester']),
        ({'title': 'Bad', 'year': 2026, 'semester': '2025-2026'}, ['body', 'semester']),
        ({'title': 'Bad', 'year': 2026, 'semester': 'spring_2026'}, ['body', 'semester']),
        ({'title': 'Bad', 'year': 2026, 'semester': 'spring 2026'}, ['body', 'semester']),
        ({'title': 'Bad', 'year': 2026, 'semester': 'spring2026'}, ['body', 'semester']),
        ({'title': 'Bad', 'year': 2026, 'semester': ' spring-2026'}, ['body', 'semester']),
        ({'title': 'Bad', 'year': 2026, 'semester': 'spring-2026 '}, ['body', 'semester']),
        ({'title': 'Bad', 'year': 2026, 'semester': 'spring-26'}, ['body', 'semester']),
        ({'title': 'Bad', 'year': 2026, 'semester': 'spring-02026'}, ['body', 'semester']),
        ({'title': 'Bad', 'year': 999, 'semester': 'spring-0999'}, ['body', 'year']),
        ({'title': 'Bad', 'year': 10000, 'semester': 'autumn-9999'}, ['body', 'year']),
        ({'title': 'Bad', 'year': None, 'semester': 'spring-2026'}, ['body', 'year']),
        ({'title': 'Bad', 'year': 2026, 'semester': None}, ['body', 'semester']),
        ({'title': 'Bad', 'year': '2026', 'semester': 'spring-2026'}, ['body', 'year']),
        ({'title': 'Bad', 'year': True, 'semester': 'spring-2026'}, ['body', 'year']),
        ({'title': 'Bad', 'year': 2026.5, 'semester': 'spring-2026'}, ['body', 'year']),
    ]


def canonical_semester_cases():
    return [
        (1000, 'spring-1000', None, None),
        (9999, 'autumn-9999', None, None),
        (2026, 'autumn-2026', '2026-09-01', '2027-06-30'),
        (2026, 'spring-2026', '2026-02-01', '2026-06-30'),
    ]


class ZoneTestCase(http_runtime.HTTPTestCase):
    """HTTP client plus contract assertions shared by the zone tests."""

    def module(self, title='Zone module', description='Zone description'):
        status, _, body = self.request('POST', '/modules', body={'title': title, 'description': description})
        self.assertEqual(status, 201, body)
        return body

    def launch(self, module_id=None, **fields):
        payload = {'title': 'Zone launch', 'year': 2030, 'semester': 'autumn-2030', **fields}
        status, _, body = self.request(
            'POST', f"/modules/{module_id or self.fixture.module['id']}/launches", body=payload)
        self.assertEqual(status, 201, body)
        return body

    def module_path(self, module_id):
        return f'/modules/{module_id}'

    def launch_path(self, launch_id):
        return f'/launches/{launch_id}'

    def design_path(self, launch_id=None):
        return f"/launches/{launch_id or self.fixture.run['id']}/design"

    def reflection_path(self, launch_id=None):
        return f"/launches/{launch_id or self.fixture.run['id']}/reflection"

    def count(self, model):
        return self.fixture.db.scalar(select(func.count()).select_from(model))

    def upload_stored_file(self, filename='material.txt', data=b'Material text', mime='text/plain'):
        boundary = f'kms-modules-zone-{id(data)}'
        body = (
            f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="{filename}"\r\n'
            f'Content-Type: {mime}\r\n\r\n'
        ).encode() + data + f'\r\n--{boundary}--\r\n'.encode()
        status, _, stored = self.request(
            'POST', '/stored-files', raw=body,
            headers={'Content-Type': f'multipart/form-data; boundary={boundary}'})
        self.assertEqual(status, 201, stored)
        return stored

    def attach_material(self, launch_id, stored_file_id, title='Zone material', description=None,
                        section_id=None, kind=None, position=None):
        payload = {'stored_file_id': stored_file_id, 'title': title}
        for name, value in (('description', description), ('section_id', section_id),
                            ('kind', kind), ('position', position)):
            if value is not None:
                payload[name] = value
        status, _, material = self.request('POST', f'/launches/{launch_id}/materials', body=payload)
        self.assertEqual(status, 201, material)
        return material

    def upload_material(self, launch_id, title='Zone material', section_id=None, kind=None,
                        position=None, filename='material.txt', data=b'Material text'):
        stored = self.upload_stored_file(filename=filename, data=data)
        return self.attach_material(
            launch_id, stored['id'], title=title, section_id=section_id, kind=kind, position=position)

    def section(self, launch_id=None, title='Zone section', position=0, description=None):
        payload = {'title': title, 'position': position}
        if description is not None:
            payload['description'] = description
        status, _, section = self.request(
            'POST', f"/launches/{launch_id or self.fixture.run['id']}/sections", body=payload)
        self.assertEqual(status, 201, section)
        return section

    def note(self, launch_id=None, title='Zone note', content='Text', **links):
        payload = {'title': title, 'content': content, **links}
        status, _, note = self.request(
            'POST', f"/launches/{launch_id or self.fixture.run['id']}/notes", body=payload)
        self.assertEqual(status, 201, note)
        return note

    def assert_fields(self, body, expected):
        self.assertEqual(set(body), expected)

    def assert_timestamp(self, value):
        self.assertIsInstance(value, str)
        self.assertIsNotNone(datetime.fromisoformat(value))

    def assert_validation_error(self, response, loc, error_type=None):
        status, headers, body = response
        self.assertEqual(status, 422, body)
        self.assertEqual(headers['content-type'], 'application/json')
        self.assertEqual(set(body), {'detail'})
        self.assertIsInstance(body['detail'], list)
        item = next((entry for entry in body['detail'] if entry['loc'] == loc), None)
        self.assertIsNotNone(item, body['detail'])
        if error_type is not None:
            self.assertEqual(item['type'], error_type)
        return item

    def assert_typed_422(self, response, code, field=None):
        status, headers, body = response
        self.assertEqual(status, 422, body)
        self.assertEqual(headers['content-type'], 'application/json')
        self.assertEqual(set(body), {'error'})
        error = body['error']
        self.assertEqual(set(error), {'ErrorCode', 'ErrorMessage', 'ErrorField', 'ErrorContext'})
        self.assertEqual(error['ErrorCode'], code)
        self.assertEqual(error['ErrorField'], field)
        self.assertIsInstance(error['ErrorMessage'], str)
        self.assertTrue(error['ErrorMessage'])
        return error

    def assert_error_code(self, response, status, code):
        actual_status, headers, body = response
        self.assertEqual(actual_status, status, body)
        self.assertEqual(headers['content-type'], 'application/json')
        self.assertEqual(set(body), {'error'})
        error = body['error']
        self.assertEqual(set(error), {'ErrorCode', 'ErrorMessage', 'ErrorField', 'ErrorContext'})
        self.assertEqual(error['ErrorCode'], code)
        self.assertIsInstance(error['ErrorMessage'], str)
        self.assertTrue(error['ErrorMessage'])
        return error

    def assert_transport_400(self, response):
        status, headers, body = response
        self.assertEqual(status, 400, body)
        self.assertEqual(headers['content-type'], 'application/json')
        self.assertEqual(set(body), {'detail'})
        self.assertIsInstance(body['detail'], str)
        self.assertTrue(body['detail'])
        return body['detail']

    def assert_validation_at(self, response, loc_prefix, error_type=None):
        status, headers, body = response
        self.assertEqual(status, 422, body)
        self.assertEqual(headers['content-type'], 'application/json')
        self.assertEqual(set(body), {'detail'})
        self.assertIsInstance(body['detail'], list)
        item = next((entry for entry in body['detail']
                     if entry['loc'][:len(loc_prefix)] == loc_prefix), None)
        self.assertIsNotNone(item, body['detail'])
        if error_type is not None:
            self.assertEqual(item['type'], error_type)
        return item

    def assert_conflict(self, repository, method, request_args):
        with patch.object(repository, method, side_effect=IntegrityError('fake', {}, Exception('internal'))):
            response = self.request(*request_args)
        self.assert_error(response, 409, 'RELATED_DATA_CHANGED', CONFLICT_MESSAGE)
        return response

    def table_counts(self):
        tables = (Launch, LaunchDesign, RunSection, runtime.Material, runtime.Note,
                  LaunchReflection, StoredFile, DocumentChunk, AIRetrospective)
        return {table.__tablename__: self.fixture.db.scalar(select(func.count()).select_from(table))
                for table in tables}

    def drop_auth(self):
        del self.app.dependency_overrides[runtime.get_current_user]


class ModuleCreateTests(ZoneTestCase):
    def test_create_returns_module_response_owned_by_caller(self):
        status, headers, body = self.request(
            'POST', '/modules', body={'title': 'Fresh module', 'description': ''})

        self.assertEqual(status, 201)
        self.assertEqual(headers['content-type'], 'application/json')
        self.assert_fields(body, MODULE_FIELDS)
        self.assertEqual(body['owner_id'], 1)
        self.assertEqual(body['title'], 'Fresh module')
        self.assertEqual(body['description'], '')
        self.assert_timestamp(body['created_at'])
        self.assert_timestamp(body['updated_at'])
        self.assertGreater(body['id'], self.fixture.other_module['id'])
        self.assertEqual(self.request('GET', self.module_path(body['id']))[2], body)

    def test_create_accepts_boundary_titles_and_empty_description(self):
        for title in ('a', 'b' * 255):
            with self.subTest(length=len(title)):
                status, _, body = self.request(
                    'POST', '/modules', body={'title': title, 'description': 'text'})
                self.assertEqual(status, 201, body)
                self.assertEqual(body['title'], title)

    def test_create_rejects_invalid_payloads(self):
        cases = [
            ({'title': 'Only title'}, ['body', 'description'], 'missing'),
            ({'description': ''}, ['body', 'title'], 'missing'),
            ({'title': '', 'description': ''}, ['body', 'title'], 'string_too_short'),
            ({'title': 'a' * 256, 'description': ''}, ['body', 'title'], 'string_too_long'),
            ({'title': None, 'description': ''}, ['body', 'title'], 'string_type'),
            ({'title': 'Text', 'description': 7}, ['body', 'description'], 'string_type'),
            ({'title': 'Text', 'description': '', 'owner_id': 2}, ['body', 'owner_id'], 'extra_forbidden'),
        ]
        for payload, loc, error_type in cases:
            with self.subTest(payload=payload):
                self.assert_validation_error(self.request('POST', '/modules', body=payload), loc, error_type)
        self.assertEqual(self.count(Module), 2)

    def test_create_related_data_conflict_is_typed_409(self):
        self.assert_conflict(runtime.ModuleRepository, 'create_module',
                             ('POST', '/modules', {'title': 'Conflict', 'description': ''}))
        self.assertEqual(self.count(Module), 2)

    def test_create_requires_authentication(self):
        self.drop_auth()
        response = self.request('POST', '/modules', body={'title': 'Anonymous', 'description': ''})
        self.assert_error(response, 401, 'AUTHENTICATION_REQUIRED', 'Требуется авторизация')
        self.assertEqual(response[1]['www-authenticate'], 'Bearer')
        self.assertEqual(self.count(Module), 2)


class ModuleListAndGetTests(ZoneTestCase):
    def test_list_returns_owned_modules_ordered_by_id(self):
        first = self.module('First')
        second = self.module('Second')

        status, headers, body = self.request('GET', '/modules')

        self.assertEqual(status, 200)
        self.assertEqual(headers['content-type'], 'application/json')
        expected = [self.fixture.module['id'], first['id'], second['id']]
        self.assertEqual(list(body), [str(module_id) for module_id in sorted(expected)])
        self.assertNotIn(str(self.fixture.other_module['id']), body)
        for value in body.values():
            self.assert_fields(value, MODULE_FIELDS)
        self.assertEqual(body[str(first['id'])]['title'], 'First')
        self.assertEqual(body[str(first['id'])]['owner_id'], 1)

    def test_get_returns_module_response(self):
        status, _, body = self.request('GET', self.module_path(self.fixture.module['id']))

        self.assertEqual(status, 200)
        self.assert_fields(body, MODULE_FIELDS)
        self.assertEqual(body['id'], self.fixture.module['id'])
        self.assertEqual(body['owner_id'], 1)
        self.assertEqual(body['title'], 'Module')
        self.assertEqual(body['description'], '')

    def test_get_and_list_hide_foreign_and_missing_modules(self):
        for module_id in (self.fixture.other_module['id'], 999999):
            with self.subTest(module_id=module_id):
                self.assert_error(self.request('GET', self.module_path(module_id)),
                                  404, 'MODULE_NOT_FOUND', MODULE_NOT_FOUND_MESSAGE)
        self.assertEqual(self.fixture.other_module['title'], 'Other')

    def test_list_and_get_require_authentication(self):
        self.drop_auth()
        for method, path in [('GET', '/modules'), ('GET', self.module_path(self.fixture.module['id']))]:
            with self.subTest(method=method, path=path):
                response = self.request(method, path)
                self.assert_error(response, 401, 'AUTHENTICATION_REQUIRED', 'Требуется авторизация')
                self.assertEqual(response[1]['www-authenticate'], 'Bearer')


class ModulePatchTests(ZoneTestCase):
    def test_patch_replaces_only_provided_fields(self):
        path = self.module_path(self.fixture.module['id'])

        status, _, renamed = self.request('PATCH', path, body={'title': 'Renamed'})
        self.assertEqual(status, 200, renamed)
        self.assert_fields(renamed, MODULE_FIELDS)
        self.assertEqual(renamed['title'], 'Renamed')
        self.assertEqual(renamed['description'], '')

        status, _, described = self.request('PATCH', path, body={'description': 'New description'})
        self.assertEqual(status, 200, described)
        self.assertEqual(described['title'], 'Renamed')
        self.assertEqual(described['description'], 'New description')
        self.assertEqual(described['id'], self.fixture.module['id'])
        self.assertEqual(described['owner_id'], 1)
        self.assertGreaterEqual(datetime.fromisoformat(described['updated_at']),
                                datetime.fromisoformat(described['created_at']))
        self.assertEqual(self.request('GET', path)[2], described)

    def test_patch_with_empty_body_changes_nothing(self):
        path = self.module_path(self.fixture.module['id'])
        before = self.request('GET', path)[2]

        status, _, body = self.request('PATCH', path, body={})

        self.assertEqual(status, 200, body)
        self.assertEqual(body, before)

    def test_patch_rejects_null_empty_and_unknown_fields(self):
        path = self.module_path(self.fixture.module['id'])
        cases = [
            ({'title': None}, ['body', 'title']),
            ({'description': None}, ['body', 'description']),
            ({'title': ''}, ['body', 'title']),
            ({'title': 'a' * 256}, ['body', 'title']),
            ({'owner_id': 2}, ['body', 'owner_id']),
        ]
        for payload, loc in cases:
            with self.subTest(payload=payload):
                self.assert_validation_error(self.request('PATCH', path, body=payload), loc)
        self.assertEqual(self.request('GET', path)[2]['title'], 'Module')

    def test_patch_foreign_or_missing_module_is_404(self):
        for module_id in (self.fixture.other_module['id'], 999999):
            with self.subTest(module_id=module_id):
                self.assert_error(self.request('PATCH', self.module_path(module_id), body={'title': 'Hijack'}),
                                  404, 'MODULE_NOT_FOUND', MODULE_NOT_FOUND_MESSAGE)
        self.fixture.db.expire_all()
        self.assertEqual(self.fixture.db.get(Module, self.fixture.other_module['id']).title, 'Other')

    def test_patch_related_data_conflict_keeps_stored_module(self):
        path = self.module_path(self.fixture.module['id'])
        self.assert_conflict(runtime.ModuleRepository, 'edit_module', ('PATCH', path, {'title': 'Conflict'}))
        self.assertEqual(self.request('GET', path)[2]['title'], 'Module')

    def test_patch_requires_authentication(self):
        self.drop_auth()
        response = self.request('PATCH', self.module_path(self.fixture.module['id']), body={'title': 'Anonymous'})
        self.assert_error(response, 401, 'AUTHENTICATION_REQUIRED', 'Требуется авторизация')
        self.assertEqual(self.fixture.db.get(Module, self.fixture.module['id']).title, 'Module')


class ModuleDeleteTests(ZoneTestCase):
    def test_delete_removes_content_and_unused_files(self):
        module = self.module('Deletable')
        launch = self.launch(module['id'])
        section = self.fixture.sections.create_section(launch['id'], {'title': 'Section', 'position': 0})
        material = self.upload_material(launch['id'], section_id=section['id'])
        note = self.note(launch['id'], title='Note', content='Content',
                         section_id=section['id'], material_id=material['id'])
        self.assertEqual(self.request('PUT', self.design_path(launch['id']),
                                      body={'data': {'passport': {'category': 'Kept'}}})[0], 200)
        self.assertEqual(self.request('PUT', self.reflection_path(launch['id']),
                                      body={'what_went_well': 'Good'})[0], 200)
        stored_file = self.request('GET', f"/stored-files/{material['stored_file_id']}")[2]
        self.assertEqual(stored_file['usage_count'], 1)
        self.assertEqual(len(self.fixture.storage.objects), 1)

        with patch.object(self.fixture.storage, 'delete_file',
                          side_effect=AssertionError('Parent delete cleans files')) as deletion:
            status, headers, body = self.request('DELETE', self.module_path(module['id']))
        deletion.assert_not_called()

        self.assertEqual(status, 200)
        self.assertEqual(headers['content-type'], 'application/json')
        self.assertEqual(set(body), {'success', 'message'})
        self.assertIs(body['success'], True)
        self.assertIsInstance(body['message'], str)
        self.assertTrue(body['message'])
        self.fixture.db.expire_all()
        self.assertIsNone(self.fixture.db.get(Module, module['id']))
        self.assertIsNone(self.fixture.db.get(Launch, launch['id']))
        self.assertIsNone(self.fixture.db.get(LaunchDesign, launch['id']))
        self.assertIsNone(self.fixture.db.get(LaunchReflection, launch['id']))
        self.assertIsNone(self.fixture.db.get(RunSection, section['id']))
        self.assertIsNone(self.fixture.db.get(runtime.Material, material['id']))
        self.assertIsNone(self.fixture.db.get(runtime.Note, note['id']))
        self.assert_error(self.request('GET', self.module_path(module['id'])),
                          404, 'MODULE_NOT_FOUND', MODULE_NOT_FOUND_MESSAGE)
        self.assert_error(self.request('GET', self.launch_path(launch['id'])),
                          404, 'LAUNCH_NOT_FOUND', LAUNCH_NOT_FOUND_MESSAGE)
        self.assert_error(self.request('GET', self.design_path(launch['id'])),
                          404, 'LAUNCH_NOT_FOUND', LAUNCH_NOT_FOUND_MESSAGE)
        self.assert_error(self.request('GET', self.reflection_path(launch['id'])),
                          404, 'LAUNCH_NOT_FOUND', LAUNCH_NOT_FOUND_MESSAGE)
        self.assert_error(self.request('GET', f"/sections/{section['id']}"),
                          404, 'SECTION_NOT_FOUND', 'Раздел не найден')
        self.assert_error(self.request('GET', f"/materials/{material['id']}"),
                          404, 'MATERIAL_NOT_FOUND', 'Материал не найден')
        self.assert_error(self.request('GET', f"/notes/{note['id']}"),
                          404, 'NOTE_NOT_FOUND', 'Заметка не найдена')
        self.assertIsNotNone(self.fixture.db.get(StoredFile, material['stored_file_id']))
        preserved = self.request('GET', f"/stored-files/{material['stored_file_id']}")[2]
        self.assertEqual(preserved['usage_count'], 0)
        self.assertFalse(preserved['deletion_pending'])
        self.assertEqual(self.request('GET', f"/stored-files/{material['stored_file_id']}/download")[0], 200)
        self.assertEqual(len(self.fixture.storage.objects), 1)
        self.assertEqual(self.request('GET', '/modules/1')[0], 200)
        self.assertEqual(self.request('GET', self.launch_path(self.fixture.run['id']))[0], 200)
        self.assertEqual(self.count(Module), 2)

    def test_delete_foreign_missing_or_repeated_module_is_404(self):
        for module_id in (self.fixture.other_module['id'], 999999):
            with self.subTest(module_id=module_id):
                self.assert_error(self.request('DELETE', self.module_path(module_id)),
                                  404, 'MODULE_NOT_FOUND', MODULE_NOT_FOUND_MESSAGE)
        status, _, _ = self.request('DELETE', self.module_path(self.fixture.module['id']))
        self.assertEqual(status, 200)
        self.assert_error(self.request('DELETE', self.module_path(self.fixture.module['id'])),
                          404, 'MODULE_NOT_FOUND', MODULE_NOT_FOUND_MESSAGE)
        self.assertEqual(self.fixture.db.get(Module, self.fixture.other_module['id']).title, 'Other')

    def test_delete_related_data_conflict_keeps_module(self):
        self.assert_conflict(runtime.ModuleRepository, 'delete_module',
                             ('DELETE', self.module_path(self.fixture.module['id'])))
        self.assertEqual(self.request('GET', self.module_path(self.fixture.module['id']))[0], 200)
        self.assertEqual(self.count(Module), 2)

    def test_delete_requires_authentication(self):
        self.drop_auth()
        response = self.request('DELETE', self.module_path(self.fixture.module['id']))
        self.assert_error(response, 401, 'AUTHENTICATION_REQUIRED', 'Требуется авторизация')
        self.assertIsNotNone(self.fixture.db.get(Module, self.fixture.module['id']))


class LaunchCreateTests(ZoneTestCase):
    def test_create_returns_card_with_defaults(self):
        status, headers, body = self.request(
            'POST', f"/modules/{self.fixture.module['id']}/launches",
            body={'title': 'Autumn 2030', 'year': 2030, 'semester': 'autumn-2030'})

        self.assertEqual(status, 201)
        self.assertEqual(headers['content-type'], 'application/json')
        self.assert_fields(body, LAUNCH_FIELDS)
        self.assertEqual(body['module_id'], self.fixture.module['id'])
        self.assertEqual(body['title'], 'Autumn 2030')
        self.assertEqual(body['description'], '')
        self.assertEqual(body['year'], 2030)
        self.assertEqual(body['semester'], 'autumn-2030')
        self.assertEqual(body['status'], 'draft')
        self.assertIsNone(body['copied_from_launch_id'])
        for optional in ('starts_on', 'ends_on', 'participant_count', 'changes_summary', 'changes_reason'):
            self.assertIsNone(body[optional])
        self.assert_timestamp(body['created_at'])
        self.assertEqual(self.request('GET', self.launch_path(body['id']))[2], body)
        self.assertEqual(self.count(Launch), 4)
        self.assertIsNotNone(self.fixture.db.get(LaunchDesign, body['id']))

    def test_create_accepts_full_card(self):
        payload = {
            'title': 'Full card', 'description': 'Description', 'year': 9999, 'semester': 'autumn-9999',
            'status': 'active', 'starts_on': '2030-02-01', 'ends_on': '2030-05-31',
            'participant_count': 0, 'changes_summary': 'Summary', 'changes_reason': 'Reason',
        }
        status, _, body = self.request(
            'POST', f"/modules/{self.fixture.module['id']}/launches", body=payload)

        self.assertEqual(status, 201, body)
        for name, value in payload.items():
            self.assertEqual(body[name], value)

    def test_create_rejects_invalid_cards(self):
        cases = [
            ({'year': 2030, 'semester': 'autumn-2030'}, ['body', 'title']),
            ({'title': 'L', 'semester': 'autumn-2030'}, ['body', 'year']),
            ({'title': 'L', 'year': 2030}, ['body', 'semester']),
            ({'title': '', 'year': 2030, 'semester': 'autumn-2030'}, ['body', 'title']),
            ({'title': 'L' * 256, 'year': 2030, 'semester': 'autumn-2030'}, ['body', 'title']),
            ({'title': 'L', 'year': 999, 'semester': 'autumn-2030'}, ['body', 'year']),
            ({'title': 'L', 'year': 10000, 'semester': 'autumn-2030'}, ['body', 'year']),
            ({'title': 'L', 'year': 2030, 'semester': ''}, ['body', 'semester']),
            ({'title': 'L', 'year': 2030, 'semester': 'autumn-26'}, ['body', 'semester']),
            ({'title': 'L', 'year': 2030, 'semester': 'autumn-2030', 'participant_count': -1},
             ['body', 'participant_count']),
            ({'title': 'L', 'year': 2030, 'semester': 'autumn-2030', 'participant_count': True},
             ['body', 'participant_count']),
            ({'title': 'L', 'year': 2030, 'semester': 'autumn-2030', 'participant_count': '5'},
             ['body', 'participant_count']),
            ({'title': 'L', 'year': 2030, 'semester': 'autumn-2030', 'participant_count': 2147483648},
             ['body', 'participant_count']),
            ({'title': 'L', 'year': 2030, 'semester': 'autumn-2030', 'starts_on': '2030-05-01',
              'ends_on': '2030-01-01'}, ['body']),
            ({'title': 'L', 'year': 2030, 'semester': 'autumn-2030', 'status': 'bogus'}, ['body', 'status']),
            ({'title': 'L', 'year': 2030, 'semester': 'autumn-2030', 'module_id': 1}, ['body', 'module_id']),
        ]
        for payload, loc in cases:
            with self.subTest(payload=payload):
                self.assert_validation_error(
                    self.request('POST', f"/modules/{self.fixture.module['id']}/launches", body=payload), loc)
        self.assertEqual(self.count(Launch), 3)

    def test_semester_year_are_canonical_calendar_fields(self):
        before_launch = self.count(Launch)
        before_design = self.count(LaunchDesign)
        created_ids = []
        for year, semester, starts_on, ends_on in canonical_semester_cases():
            payload = {'title': f'Canonical {semester}', 'year': year, 'semester': semester}
            if starts_on is not None:
                payload.update(starts_on=starts_on, ends_on=ends_on)
            with self.subTest(year=year, semester=semester):
                status, _, created = self.request(
                    'POST', f"/modules/{self.fixture.module['id']}/launches", body=payload)
                self.assertEqual(status, 201, created)
                self.assertEqual(created['year'], year)
                self.assertEqual(created['semester'], semester)
                if ends_on is not None:
                    self.assertEqual(created['starts_on'], starts_on)
                    self.assertEqual(created['ends_on'], ends_on)
                created_ids.append(created['id'])
                detail = self.request('GET', self.launch_path(created['id']))[2]
                self.assertEqual(detail['year'], year)
                self.assertEqual(detail['semester'], semester)
                listing = self.request('GET', f"/modules/{self.fixture.module['id']}/launches")[2]
                self.assertEqual(listing[str(created['id'])]['year'], year)
                self.assertEqual(listing[str(created['id'])]['semester'], semester)
        self.assertEqual(self.count(Launch), before_launch + len(created_ids))
        self.assertEqual(self.count(LaunchDesign), before_design + len(created_ids))

        before_fail = (self.table_counts(), dict(self.fixture.storage.objects))
        for payload, loc in invalid_semester_cases():
            with self.subTest(invalid=payload):
                self.assert_validation_error(
                    self.request('POST', f"/modules/{self.fixture.module['id']}/launches", body=payload), loc)
        mismatches = [
            {'title': 'Mismatch', 'year': 2026, 'semester': 'autumn-2025'},
            {'title': 'Mismatch', 'year': 2026, 'semester': 'spring-2027'},
            {'title': 'Dates do not pick year', 'year': 2026, 'semester': 'autumn-2027',
             'starts_on': '2026-09-01', 'ends_on': '2028-06-30'},
        ]
        for payload in mismatches:
            with self.subTest(mismatch=payload):
                self.assert_error_code(
                    self.request('POST', f"/modules/{self.fixture.module['id']}/launches", body=payload),
                    422, 'INVALID_LAUNCH_SEMESTER')
        self.assertEqual(self.table_counts(), before_fail[0])
        self.assertEqual(self.fixture.storage.objects, before_fail[1])

        transport = self.request(
            'POST', f"/modules/{self.fixture.module['id']}/launches", raw=b'{"title": "\xff\xfe"}',
            headers={'Content-Type': 'application/json'})
        detail = self.assert_transport_400(transport)
        self.assertIsInstance(detail, str)
        structural = self.request(
            'POST', f"/modules/{self.fixture.module['id']}/launches", raw=b'{"title": ',
            headers={'Content-Type': 'application/json'})
        item = self.assert_validation_at(structural, ['body'], 'json_invalid')
        self.assertEqual(item['loc'][0], 'body')
        self.assertEqual(self.table_counts(), before_fail[0])

    def test_create_foreign_or_missing_module_is_404(self):
        payload = {'title': 'L', 'year': 2030, 'semester': 'autumn-2030'}
        for module_id in (self.fixture.other_module['id'], 999999):
            with self.subTest(module_id=module_id):
                self.assert_error(self.request('POST', self.module_path(module_id) + '/launches', body=payload),
                                  404, 'MODULE_NOT_FOUND', MODULE_NOT_FOUND_MESSAGE)
        self.assertEqual(self.count(Launch), 3)

    def test_create_related_data_conflict_is_typed_409(self):
        self.assert_conflict(runtime.LaunchRepository, 'create_launch', (
            'POST', f"/modules/{self.fixture.module['id']}/launches",
            {'title': 'Conflict', 'year': 2030, 'semester': 'autumn-2030'}))
        self.assertEqual(self.count(Launch), 3)

    def test_create_requires_authentication(self):
        self.drop_auth()
        response = self.request('POST', f"/modules/{self.fixture.module['id']}/launches",
                                body={'title': 'L', 'year': 2030, 'semester': 'autumn-2030'})
        self.assert_error(response, 401, 'AUTHENTICATION_REQUIRED', 'Требуется авторизация')
        self.assertEqual(self.count(Launch), 3)


class LaunchListAndGetTests(ZoneTestCase):
    def test_list_returns_module_launches_ordered_by_id(self):
        third = self.launch(title='Third')

        status, headers, body = self.request('GET', f"/modules/{self.fixture.module['id']}/launches")

        self.assertEqual(status, 200)
        self.assertEqual(headers['content-type'], 'application/json')
        expected = [self.fixture.run['id'], self.fixture.target['id'], third['id']]
        self.assertEqual(list(body), [str(launch_id) for launch_id in sorted(expected)])
        for value in body.values():
            self.assert_fields(value, LAUNCH_FIELDS)
            self.assertEqual(value['module_id'], self.fixture.module['id'])
        self.assertEqual(body[str(self.fixture.run['id'])]['title'], '2026')
        self.assertEqual(body[str(self.fixture.target['id'])]['title'], '2027')

    def test_list_foreign_or_missing_module_is_404(self):
        for module_id in (self.fixture.other_module['id'], 999999):
            with self.subTest(module_id=module_id):
                self.assert_error(self.request('GET', f'/modules/{module_id}/launches'),
                                  404, 'MODULE_NOT_FOUND', MODULE_NOT_FOUND_MESSAGE)

    def test_get_returns_launch_response(self):
        status, _, body = self.request('GET', self.launch_path(self.fixture.run['id']))

        self.assertEqual(status, 200)
        self.assert_fields(body, LAUNCH_FIELDS)
        self.assertEqual(body['id'], self.fixture.run['id'])
        self.assertEqual(body['module_id'], self.fixture.module['id'])
        self.assertEqual(body['title'], '2026')
        self.assertEqual(body['year'], 2026)
        self.assertEqual(body['semester'], 'autumn-2026')
        self.assertEqual(body['status'], 'draft')
        self.assertIsNone(body['copied_from_launch_id'])
        self.assert_timestamp(body['created_at'])

    def test_get_foreign_or_missing_launch_is_404(self):
        for launch_id in (self.fixture.other_run['id'], 999999):
            with self.subTest(launch_id=launch_id):
                self.assert_error(self.request('GET', self.launch_path(launch_id)),
                                  404, 'LAUNCH_NOT_FOUND', LAUNCH_NOT_FOUND_MESSAGE)

    def test_list_and_get_require_authentication(self):
        self.drop_auth()
        for path in (f"/modules/{self.fixture.module['id']}/launches",
                     self.launch_path(self.fixture.run['id'])):
            with self.subTest(path=path):
                response = self.request('GET', path)
                self.assert_error(response, 401, 'AUTHENTICATION_REQUIRED', 'Требуется авторизация')
                self.assertEqual(response[1]['www-authenticate'], 'Bearer')


class LaunchPatchTests(ZoneTestCase):
    def test_patch_replaces_only_provided_fields(self):
        path = self.launch_path(self.fixture.run['id'])
        before = self.request('GET', path)[2]

        status, _, body = self.request('PATCH', path, body={'title': 'Renamed', 'status': 'completed'})

        self.assertEqual(status, 200, body)
        self.assert_fields(body, LAUNCH_FIELDS)
        self.assertEqual(body['title'], 'Renamed')
        self.assertEqual(body['status'], 'completed')
        for name in ('description', 'year', 'semester', 'copied_from_launch_id', 'created_at'):
            self.assertEqual(body[name], before[name])
        self.assertEqual(self.request('GET', path)[2], body)

    def test_patch_clears_optional_fields_with_null(self):
        path = self.launch_path(self.fixture.run['id'])
        fields = {'starts_on': '2030-02-01', 'ends_on': '2030-05-01', 'participant_count': 25,
                  'changes_summary': 'Summary', 'changes_reason': 'Reason'}
        status, _, saved = self.request('PATCH', path, body=fields)
        self.assertEqual(status, 200, saved)
        for name, value in fields.items():
            self.assertEqual(saved[name], value)

        status, _, cleared = self.request('PATCH', path, body={name: None for name in fields})

        self.assertEqual(status, 200, cleared)
        for name in fields:
            self.assertIsNone(cleared[name])
        self.assertEqual(cleared['title'], '2026')

    def test_patch_rejects_null_required_and_out_of_bounds_fields(self):
        path = self.launch_path(self.fixture.run['id'])
        cases = [
            ({'title': None}, ['body', 'title']),
            ({'description': None}, ['body', 'description']),
            ({'year': None}, ['body', 'year']),
            ({'semester': None}, ['body', 'semester']),
            ({'status': None}, ['body', 'status']),
            ({'year': 999}, ['body', 'year']),
            ({'semester': 'autumn-26'}, ['body', 'semester']),
            ({'participant_count': -1}, ['body', 'participant_count']),
            ({'participant_count': True}, ['body', 'participant_count']),
            ({'participant_count': 2147483648}, ['body', 'participant_count']),
            ({'starts_on': 'not-a-date'}, ['body', 'starts_on']),
            ({'module_id': 2}, ['body', 'module_id']),
        ]
        for payload, loc in cases:
            with self.subTest(payload=payload):
                self.assert_validation_error(self.request('PATCH', path, body=payload), loc)
        self.assertEqual(self.request('GET', path)[2]['title'], '2026')

    def test_semester_validation_merges_with_persisted_card(self):
        path = self.launch_path(self.fixture.run['id'])
        initial = self.request('GET', path)[2]
        stored_year = initial['year']
        stored_semester = initial['semester']
        self.assertRegex(stored_semester, r'^(spring|autumn)-\d{4}$')
        self.assertEqual(int(stored_semester.rsplit('-', 1)[1]), stored_year)
        other_season = 'spring' if stored_semester.startswith('autumn') else 'autumn'
        same_year_other = f'{other_season}-{stored_year}'
        next_year = stored_year + 1
        mismatch_semester = f'{other_season}-{next_year}'
        changed_semester = f'autumn-{next_year}'

        invalid_patches = [
            ({'year': None}, ['body', 'year']),
            ({'semester': None}, ['body', 'semester']),
            ({'year': 999}, ['body', 'year']),
            ({'year': 10000}, ['body', 'year']),
            ({'year': '2030'}, ['body', 'year']),
            ({'year': True}, ['body', 'year']),
            ({'year': 2026.5}, ['body', 'year']),
            ({'semester': 'Autumn-2026'}, ['body', 'semester']),
            ({'semester': 'autumn-26'}, ['body', 'semester']),
            ({'semester': ' autumn-2026'}, ['body', 'semester']),
            ({'title': 'Should not apply', 'semester': 'Autumn-2026'}, ['body', 'semester']),
        ]
        for payload, loc in invalid_patches:
            with self.subTest(malformed=payload):
                item = self.assert_validation_at(self.request('PATCH', path, body=payload), loc)
                self.assertIn('loc', item)
                self.assertEqual(self.request('GET', path)[2], initial)

        conflicts = [
            {'title': 'Should not apply', 'year': next_year},
            {'title': 'Should not apply', 'semester': mismatch_semester},
            {'year': next_year, 'semester': stored_semester},
        ]
        for payload in conflicts:
            with self.subTest(conflict=payload):
                self.assert_error_code(self.request('PATCH', path, body=payload),
                                       422, 'INVALID_LAUNCH_SEMESTER')
                self.assertEqual(self.request('GET', path)[2], initial)

        status, _, season_only = self.request('PATCH', path, body={'semester': same_year_other})
        self.assertEqual(status, 200, season_only)
        self.assertEqual(season_only['year'], stored_year)
        self.assertEqual(season_only['semester'], same_year_other)
        self.assertEqual(self.request('GET', path)[2]['semester'], same_year_other)

        status, _, moved = self.request(
            'PATCH', path, body={'year': next_year, 'semester': changed_semester})
        self.assertEqual(status, 200, moved)
        self.assertEqual(moved['year'], next_year)
        self.assertEqual(moved['semester'], changed_semester)
        self.assertEqual(self.request('GET', path)[2]['year'], next_year)
        self.assertEqual(self.request('GET', path)[2]['semester'], changed_semester)

        before_metadata = self.request('GET', path)[2]
        status, _, titled = self.request('PATCH', path, body={'title': 'Canonical stays'})
        self.assertEqual(status, 200, titled)
        self.assertEqual(titled['year'], next_year)
        self.assertEqual(titled['semester'], changed_semester)
        status, _, empty = self.request('PATCH', path, body={})
        self.assertEqual(status, 200, empty)
        self.assertEqual(empty['year'], before_metadata['year'])
        self.assertEqual(empty['semester'], before_metadata['semester'])
        self.assertEqual(self.request('GET', path)[2]['year'], next_year)
        self.assertEqual(self.request('GET', path)[2]['semester'], changed_semester)

    def test_patch_date_conflict_is_typed_422_not_validation_envelope(self):
        path = self.launch_path(self.fixture.run['id'])
        self.assertEqual(self.request('PATCH', path, body={
            'starts_on': '2030-02-01', 'ends_on': '2030-05-01'})[0], 200)

        error = self.assert_typed_422(self.request('PATCH', path, body={'ends_on': '2030-01-01'}),
                                      'INVALID_LAUNCH_DATES', field='ends_on')

        self.assertEqual(error['ErrorContext'], None)
        self.assertEqual(self.request('GET', path)[2]['ends_on'], '2030-05-01')
        # The other documented 422 shape carries only a detail[] list.
        validation = self.request('PATCH', path, body={'starts_on': 'not-a-date'})
        self.assertEqual(validation[0], 422)
        self.assertEqual(set(validation[2]), {'detail'})
        self.assertEqual(self.request('PATCH', path, body={'ends_on': '2030-02-01'})[0], 200)

    def test_patch_foreign_or_missing_launch_is_404(self):
        for launch_id in (self.fixture.other_run['id'], 999999):
            with self.subTest(launch_id=launch_id):
                self.assert_error(self.request('PATCH', self.launch_path(launch_id), body={'title': 'Hijack'}),
                                  404, 'LAUNCH_NOT_FOUND', LAUNCH_NOT_FOUND_MESSAGE)
        self.fixture.db.expire_all()
        self.assertEqual(self.fixture.db.get(Launch, self.fixture.other_run['id']).title, 'Other')

    def test_patch_related_data_conflict_keeps_stored_launch(self):
        path = self.launch_path(self.fixture.run['id'])
        self.assert_conflict(runtime.LaunchRepository, 'edit_launch', ('PATCH', path, {'title': 'Conflict'}))
        self.assertEqual(self.request('GET', path)[2]['title'], '2026')

    def test_patch_requires_authentication(self):
        self.drop_auth()
        response = self.request('PATCH', self.launch_path(self.fixture.run['id']), body={'title': 'Anonymous'})
        self.assert_error(response, 401, 'AUTHENTICATION_REQUIRED', 'Требуется авторизация')
        self.assertEqual(self.fixture.db.get(Launch, self.fixture.run['id']).title, '2026')


class LaunchDeleteTests(ZoneTestCase):
    def test_delete_removes_content_and_unused_files(self):
        launch_id = self.fixture.run['id']
        section = self.fixture.sections.create_section(launch_id, {'title': 'Section', 'position': 0})
        material = self.upload_material(launch_id, section_id=section['id'])
        note = self.note(launch_id, title='Note', content='Content',
                         section_id=section['id'], material_id=material['id'])
        self.assertEqual(self.request('PUT', self.design_path(), body={'data': {}})[0], 200)
        self.assertEqual(self.request('PUT', self.reflection_path(), body={'what_went_well': 'Good'})[0], 200)
        self.assertEqual(len(self.fixture.storage.objects), 1)

        with patch.object(self.fixture.storage, 'delete_file',
                          side_effect=AssertionError('Launch delete cleans files')) as deletion:
            status, _, body = self.request('DELETE', self.launch_path(launch_id))
        deletion.assert_not_called()

        self.assertEqual(status, 200)
        self.assertEqual(set(body), {'success', 'message'})
        self.assertIs(body['success'], True)
        self.assertTrue(body['message'])
        self.fixture.db.expire_all()
        self.assertIsNone(self.fixture.db.get(Launch, launch_id))
        self.assertIsNone(self.fixture.db.get(LaunchDesign, launch_id))
        self.assertIsNone(self.fixture.db.get(LaunchReflection, launch_id))
        self.assertIsNone(self.fixture.db.get(RunSection, section['id']))
        self.assertIsNone(self.fixture.db.get(runtime.Material, material['id']))
        self.assertIsNone(self.fixture.db.get(runtime.Note, note['id']))
        self.assert_error(self.request('GET', self.launch_path(launch_id)),
                          404, 'LAUNCH_NOT_FOUND', LAUNCH_NOT_FOUND_MESSAGE)
        self.assert_error(self.request('GET', self.design_path(launch_id)),
                          404, 'LAUNCH_NOT_FOUND', LAUNCH_NOT_FOUND_MESSAGE)
        self.assert_error(self.request('GET', self.reflection_path(launch_id)),
                          404, 'LAUNCH_NOT_FOUND', LAUNCH_NOT_FOUND_MESSAGE)
        self.assert_error(self.request('GET', f"/sections/{section['id']}"),
                          404, 'SECTION_NOT_FOUND', 'Раздел не найден')
        self.assert_error(self.request('GET', f"/materials/{material['id']}"),
                          404, 'MATERIAL_NOT_FOUND', 'Материал не найден')
        self.assert_error(self.request('GET', f"/notes/{note['id']}"),
                          404, 'NOTE_NOT_FOUND', 'Заметка не найдена')
        self.assertIsNotNone(self.fixture.db.get(StoredFile, material['stored_file_id']))
        preserved = self.request('GET', f"/stored-files/{material['stored_file_id']}")[2]
        self.assertEqual(preserved['usage_count'], 0)
        self.assertFalse(preserved['deletion_pending'])
        self.assertEqual(self.request('GET', f"/stored-files/{material['stored_file_id']}/download")[0], 200)
        self.assertEqual(len(self.fixture.storage.objects), 1)
        # The module and its other launch survive.
        self.assertEqual(self.request('GET', self.module_path(self.fixture.module['id']))[0], 200)
        self.assertEqual(self.request('GET', self.launch_path(self.fixture.target['id']))[0], 200)

    def test_delete_foreign_missing_or_repeated_launch_is_404(self):
        for launch_id in (self.fixture.other_run['id'], 999999):
            with self.subTest(launch_id=launch_id):
                self.assert_error(self.request('DELETE', self.launch_path(launch_id)),
                                  404, 'LAUNCH_NOT_FOUND', LAUNCH_NOT_FOUND_MESSAGE)
        self.assertEqual(self.request('DELETE', self.launch_path(self.fixture.run['id']))[0], 200)
        self.assert_error(self.request('DELETE', self.launch_path(self.fixture.run['id'])),
                          404, 'LAUNCH_NOT_FOUND', LAUNCH_NOT_FOUND_MESSAGE)
        self.assertIsNotNone(self.fixture.db.get(Launch, self.fixture.other_run['id']))

    def test_delete_related_data_conflict_keeps_launch(self):
        launch_id = self.fixture.run['id']
        self.assert_conflict(runtime.LaunchRepository, 'delete_launch', ('DELETE', self.launch_path(launch_id)))
        self.assertEqual(self.request('GET', self.launch_path(launch_id))[0], 200)

    def test_delete_requires_authentication(self):
        self.drop_auth()
        response = self.request('DELETE', self.launch_path(self.fixture.run['id']))
        self.assert_error(response, 401, 'AUTHENTICATION_REQUIRED', 'Требуется авторизация')
        self.assertIsNotNone(self.fixture.db.get(Launch, self.fixture.run['id']))


class LaunchCopyTests(ZoneTestCase):
    def copy_launch_frozen(self, source_id, payload):
        with patch.object(self.fixture.storage, 'upload_file',
                          side_effect=AssertionError('Copy uploads')) as uploading, \
             patch.object(self.fixture.storage, 'delete_file',
                          side_effect=AssertionError('Copy deletes')) as deleting:
            response = self.request('POST', f'/launches/{source_id}/copy', body=payload)
        uploading.assert_not_called()
        deleting.assert_not_called()
        return response

    def snapshot_source(self, source_id, sections, material_ids):
        return {
            'launch': self.request('GET', self.launch_path(source_id))[2],
            'design': self.request('GET', self.design_path(source_id))[2],
            'sections': self.request('GET', f'/launches/{source_id}/sections')[2],
            'materials': self.request('GET', f'/launches/{source_id}/materials')[2],
            'notes': self.request('GET', f'/launches/{source_id}/notes')[2],
            'reflection': self.request('GET', self.reflection_path(source_id))[2],
            'section_ids': [section['id'] for section in sections],
            'material_ids': list(material_ids),
        }

    def seed_selection_source(self):
        source_id = self.fixture.run['id']
        section_used = self.section(source_id, title='Sectioned', position=0, description='Used')
        section_empty = self.section(source_id, title='Empty', position=5)
        shared = self.upload_stored_file(filename='shared.txt', data=b'Shared content')
        sectioned = self.attach_material(
            source_id, shared['id'], title='Sectioned material', description='Second',
            section_id=section_used['id'], kind='plan', position=2)
        unsectioned = self.attach_material(
            source_id, shared['id'], title='Unsectioned material', description='First',
            section_id=None, kind='presentation', position=1)
        feedback_file = self.upload_stored_file(filename='feedback.txt', data=b'Feedback content')
        feedback = self.attach_material(
            source_id, feedback_file['id'], title='Feedback material', description='Feedback',
            section_id=section_used['id'], kind='feedback', position=0)
        design = {
            'passport': {'category': 'Copyable'},
            'educational_concept': {'learning_outcomes': ['Second', 'First']},
            'project': {'stages': [
                {'position': 1, 'student_activity': 'Second'},
                {'position': 0, 'student_activity': 'First'},
            ]},
        }
        self.assertEqual(self.request('PUT', self.design_path(source_id), body={'data': design})[0], 200)
        note = self.note(source_id, title='Source note', content='Not for copy',
                         material_id=sectioned['id'], section_id=section_used['id'])
        self.assertEqual(self.request('PUT', self.reflection_path(source_id), body={
            'what_went_well': 'Keep in source', 'decisions_to_keep': 'Stay'})[0], 200)
        self.fixture.db.add(DocumentChunk(
            stored_file_id=shared['id'], chunk_index=0, content='Baseline chunk'))
        self.fixture.db.add(AIRetrospective(
            launch_id=source_id, generated_by_id=1, content='Baseline retrospective'))
        self.fixture.db.commit()
        return {
            'source_id': source_id,
            'section_used': section_used,
            'section_empty': section_empty,
            'sections': [section_used, section_empty],
            'shared': shared,
            'feedback_file': feedback_file,
            'sectioned': sectioned,
            'unsectioned': unsectioned,
            'feedback': feedback,
            'design': design,
            'note': note,
        }

    def assert_target_sections(self, target_id, source_sections):
        target_sections = self.request('GET', f'/launches/{target_id}/sections')[2]
        self.assertEqual(len(target_sections), len(source_sections))
        by_title = {}
        for source in source_sections:
            matches = [section for section in target_sections.values()
                       if section['title'] == source['title']]
            self.assertEqual(len(matches), 1, target_sections)
            copied = matches[0]
            self.assertNotEqual(copied['id'], source['id'])
            self.assertEqual(copied['launch_id'], target_id)
            self.assertEqual(copied['position'], source['position'])
            self.assertEqual(copied['description'], source['description'])
            by_title[source['title']] = copied
        return by_title, target_sections

    def assert_copied_material(self, source, copied, target_id, source_sections, target_by_title):
        self.assertNotEqual(copied['id'], source['id'])
        self.assertEqual(copied['launch_id'], target_id)
        self.assertEqual(copied['copied_from_material_id'], source['id'])
        self.assertEqual(copied['stored_file_id'], source['stored_file_id'])
        self.assertEqual(copied['file'], source['file'])
        self.assertEqual(copied['title'], source['title'])
        self.assertEqual(copied['description'], source['description'])
        self.assertEqual(copied['kind'], source['kind'])
        self.assertEqual(copied['position'], source['position'])
        if source['section_id'] is None:
            self.assertIsNone(copied['section_id'])
        else:
            source_section = next(section for section in source_sections
                                  if section['id'] == source['section_id'])
            self.assertEqual(copied['section_id'], target_by_title[source_section['title']]['id'])

    def test_copy_creates_sibling_launch_in_same_module(self):
        source_id = self.fixture.run['id']
        payload = {'title': 'Copied launch', 'year': 2031, 'semester': 'spring-2031', 'participant_count': 12}

        status, _, copied = self.request('POST', f'/launches/{source_id}/copy', body=payload)

        self.assertEqual(status, 201, copied)
        self.assert_fields(copied, LAUNCH_FIELDS)
        self.assertNotEqual(copied['id'], source_id)
        self.assertEqual(copied['module_id'], self.fixture.module['id'])
        self.assertEqual(copied['copied_from_launch_id'], source_id)
        for name, value in payload.items():
            self.assertEqual(copied[name], value)
        self.assertEqual(copied['status'], 'draft')
        listing = self.request('GET', f"/modules/{self.fixture.module['id']}/launches")[2]
        self.assertEqual(list(listing), [str(launch_id) for launch_id in
                                         sorted([self.fixture.run['id'], self.fixture.target['id'], copied['id']])])
        self.assertEqual(self.request('GET', self.launch_path(source_id))[2]['copied_from_launch_id'], None)

    def test_copy_rejects_invalid_card(self):
        source_id = self.fixture.run['id']
        for payload in ({'title': 'Copy', 'semester': 'spring-2031'},
                        {'title': 'Copy', 'year': 999, 'semester': 'spring-2031'},
                        {'title': 'Copy', 'year': 2031, 'semester': 'spring-2031', 'copied_from_launch_id': 1}):
            with self.subTest(payload=payload):
                self.assertEqual(self.request('POST', f'/launches/{source_id}/copy', body=payload)[0], 422)
        self.assertEqual(self.count(Launch), 3)

    def test_copy_applies_create_semester_validation(self):
        source_id = self.fixture.run['id']
        section = self.section(source_id, title='Source section', position=0)
        stored = self.upload_stored_file(filename='source.txt', data=b'Source text')
        material = self.attach_material(
            source_id, stored['id'], title='Source material', section_id=section['id'])
        design = {'passport': {'category': 'Source'}}
        self.assertEqual(self.request('PUT', self.design_path(source_id), body={'data': design})[0], 200)
        note = self.note(source_id, title='Source note', content='Source text')
        reflection = self.request('PUT', self.reflection_path(source_id),
                                  body={'what_went_well': 'Good'})[2]
        source_before = self.snapshot_source(source_id, [section], [material['id']])
        created_ids = []
        for year, semester, starts_on, ends_on in canonical_semester_cases():
            payload = {'title': f'Copy {semester}', 'year': year, 'semester': semester}
            if starts_on is not None:
                payload.update(starts_on=starts_on, ends_on=ends_on)
            with self.subTest(year=year, semester=semester):
                status, _, copied = self.copy_launch_frozen(source_id, payload)
                self.assertEqual(status, 201, copied)
                self.assertEqual(copied['copied_from_launch_id'], source_id)
                self.assertEqual(copied['year'], year)
                self.assertEqual(copied['semester'], semester)
                if ends_on is not None:
                    self.assertEqual(copied['starts_on'], starts_on)
                    self.assertEqual(copied['ends_on'], ends_on)
                created_ids.append(copied['id'])
                detail = self.request('GET', self.launch_path(copied['id']))[2]
                self.assertEqual(detail['year'], year)
                self.assertEqual(detail['semester'], semester)
                listing = self.request('GET', f"/modules/{self.fixture.module['id']}/launches")[2]
                self.assertEqual(listing[str(copied['id'])]['year'], year)
                self.assertEqual(listing[str(copied['id'])]['semester'], semester)
        self.assertEqual(self.count(Launch), 3 + len(created_ids))

        before_fail = (self.table_counts(), dict(self.fixture.storage.objects), source_before)
        for payload, loc in invalid_semester_cases():
            with self.subTest(invalid=payload):
                self.assert_validation_error(
                    self.request('POST', f'/launches/{source_id}/copy', body=payload), loc)
        mismatches = [
            {'title': 'Mismatch', 'year': 2026, 'semester': 'autumn-2025'},
            {'title': 'Mismatch', 'year': 2026, 'semester': 'spring-2027'},
            {'title': 'Mismatch dates', 'year': 2026, 'semester': 'autumn-2027',
             'starts_on': '2026-09-01', 'ends_on': '2028-06-30'},
        ]
        for payload in mismatches:
            with self.subTest(mismatch=payload):
                self.assert_error_code(
                    self.request('POST', f'/launches/{source_id}/copy', body=payload),
                    422, 'INVALID_LAUNCH_SEMESTER')
        self.assertEqual(self.table_counts(), before_fail[0])
        self.assertEqual(self.fixture.storage.objects, before_fail[1])
        self.assertEqual(self.snapshot_source(source_id, [section], [material['id']]), before_fail[2])

        transport = self.request(
            'POST', f'/launches/{source_id}/copy', raw=b'{"title": "\xff\xfe"}',
            headers={'Content-Type': 'application/json'})
        self.assert_transport_400(transport)
        structural = self.request(
            'POST', f'/launches/{source_id}/copy', raw=b'{"title": ',
            headers={'Content-Type': 'application/json'})
        item = self.assert_validation_at(structural, ['body'], 'json_invalid')
        self.assertEqual(item['loc'][0], 'body')
        self.assertEqual(self.table_counts(), before_fail[0])

    def test_copy_selection_omitted_exact_and_empty(self):
        seed = self.seed_selection_source()
        source_id = seed['source_id']
        design = seed['design']
        shared_id = seed['shared']['id']
        storage_before = dict(self.fixture.storage.objects)
        stored_count = self.count(StoredFile)
        chunk_count = self.count(DocumentChunk)
        retro_count = self.count(AIRetrospective)
        source_before = self.snapshot_source(
            source_id, seed['sections'], [seed['feedback']['id'], seed['unsectioned']['id'], seed['sectioned']['id']])

        def assert_design_and_context(target_id):
            self.assertEqual(self.request('GET', self.design_path(target_id))[2]['data'], design)
            self.assertEqual(self.request('GET', f'/launches/{target_id}/notes')[2], {})
            reflection = self.request('GET', self.reflection_path(target_id))[2]
            for field in ('what_went_well', 'recurring_problems', 'materials_to_update', 'decisions_to_keep'):
                self.assertIsNone(reflection[field])
            context = self.request('GET', f'/launches/{target_id}/previous-context')[2]
            self.assertEqual(context['source_launch'], source_before['launch'])
            self.assertEqual(context['design']['data'], design)
            self.assertEqual(context['notes'], source_before['notes'])
            self.assertEqual(context['reflection'], source_before['reflection'])
            self.assertEqual(self.request('GET', f'/launches/{target_id}/ai-retrospectives')[2], [])
            self.assertEqual(self.fixture.db.scalar(
                select(func.count()).select_from(AIRetrospective).where(
                    AIRetrospective.launch_id == target_id)), 0)

        # Omitted field: all eligible materials except feedback.
        status, _, omitted = self.copy_launch_frozen(
            source_id, {'title': 'Omitted', 'year': 2031, 'semester': 'autumn-2031'})
        self.assertEqual(status, 201, omitted)
        target_by_title, _ = self.assert_target_sections(omitted['id'], seed['sections'])
        materials = self.request('GET', f"/launches/{omitted['id']}/materials")[2]
        values = list(materials.values())
        self.assertEqual([item['title'] for item in values],
                         ['Unsectioned material', 'Sectioned material'])
        by_title = {item['title']: item for item in values}
        self.assertEqual(set(by_title), {'Unsectioned material', 'Sectioned material'})
        self.assert_copied_material(seed['unsectioned'], by_title['Unsectioned material'],
                                    omitted['id'], seed['sections'], target_by_title)
        self.assert_copied_material(seed['sectioned'], by_title['Sectioned material'],
                                    omitted['id'], seed['sections'], target_by_title)
        assert_design_and_context(omitted['id'])
        self.assertEqual(self.request('GET', f'/stored-files/{shared_id}')[2]['usage_count'], 2)

        # One chosen: exactly one material, remapped section, no feedback.
        status, _, chosen = self.copy_launch_frozen(source_id, {
            'title': 'Chosen', 'year': 2031, 'semester': 'autumn-2031',
            'material_ids': [seed['sectioned']['id']],
        })
        self.assertEqual(status, 201, chosen)
        chosen_by_title, _ = self.assert_target_sections(chosen['id'], seed['sections'])
        chosen_materials = self.request('GET', f"/launches/{chosen['id']}/materials")[2]
        self.assertEqual([item['title'] for item in chosen_materials.values()], ['Sectioned material'])
        self.assert_copied_material(seed['sectioned'], next(iter(chosen_materials.values())),
                                    chosen['id'], seed['sections'], chosen_by_title)
        assert_design_and_context(chosen['id'])
        self.assertEqual(self.request('GET', f'/stored-files/{shared_id}')[2]['usage_count'], 3)

        # Exact selection in reverse ID order: membership, not request order, drives copy.
        status, _, both = self.copy_launch_frozen(source_id, {
            'title': 'Both', 'year': 2031, 'semester': 'autumn-2031',
            'material_ids': [seed['unsectioned']['id'], seed['sectioned']['id']],
        })
        self.assertEqual(status, 201, both)
        both_by_title, _ = self.assert_target_sections(both['id'], seed['sections'])
        both_materials = self.request('GET', f"/launches/{both['id']}/materials")[2]
        both_values = list(both_materials.values())
        self.assertEqual([item['title'] for item in both_values],
                         ['Unsectioned material', 'Sectioned material'])
        self.assertEqual([item['position'] for item in both_values], [1, 2])
        both_lookup = {item['title']: item for item in both_values}
        self.assert_copied_material(seed['unsectioned'], both_lookup['Unsectioned material'],
                                    both['id'], seed['sections'], both_by_title)
        self.assert_copied_material(seed['sectioned'], both_lookup['Sectioned material'],
                                    both['id'], seed['sections'], both_by_title)
        assert_design_and_context(both['id'])
        self.assertEqual(self.request('GET', f'/stored-files/{shared_id}')[2]['usage_count'], 4)

        # Explicit empty selection: no materials, sections and design still copied.
        status, _, empty = self.copy_launch_frozen(source_id, {
            'title': 'None', 'year': 2031, 'semester': 'autumn-2031', 'material_ids': [],
        })
        self.assertEqual(status, 201, empty)
        self.assert_target_sections(empty['id'], seed['sections'])
        self.assertEqual(self.request('GET', f"/launches/{empty['id']}/materials")[2], {})
        assert_design_and_context(empty['id'])
        self.assertEqual(self.request('GET', f'/stored-files/{shared_id}')[2]['usage_count'], 4)

        # Target design edits stay independent; previous-context still reads source.
        new_design = {'passport': {'category': 'Target edited'}}
        self.assertEqual(self.request('PUT', self.design_path(empty['id']),
                                      body={'data': new_design})[0], 200)
        self.assertEqual(self.request('GET', self.design_path(source_id))[2]['data'], design)
        self.assertEqual(self.request('GET', self.design_path(empty['id']))[2]['data'], new_design)
        context = self.request('GET', f"/launches/{empty['id']}/previous-context")[2]
        self.assertEqual(context['design']['data'], design)

        self.assertEqual(self.fixture.storage.objects, storage_before)
        self.assertEqual(self.count(StoredFile), stored_count)
        self.assertEqual(self.count(DocumentChunk), chunk_count)
        self.assertEqual(self.count(AIRetrospective), retro_count)
        self.assertEqual(self.snapshot_source(
            source_id, seed['sections'],
            [seed['feedback']['id'], seed['unsectioned']['id'], seed['sectioned']['id']]), source_before)

    def test_copy_selection_rejects_feedback_foreign_and_unknown_atomically(self):
        seed = self.seed_selection_source()
        source_id = seed['source_id']
        target_stored = self.upload_stored_file(filename='other-launch.txt', data=b'Other launch')
        other_launch_material = self.attach_material(
            self.fixture.target['id'], target_stored['id'], title='Other launch material')
        foreign_stored = StoredFile(
            bucket=runtime.config.settings.S3_BUCKET,
            storage_key='materials/foreign-copy/foreign.txt',
            original_filename='foreign.txt', mime_type='text/plain', size_bytes=1, uploaded_by_id=2)
        self.fixture.db.add(foreign_stored)
        self.fixture.db.flush()
        foreign_material = runtime.Material(
            launch_id=self.fixture.other_run['id'], stored_file_id=foreign_stored.id,
            title='Foreign material', kind='other', position=0)
        self.fixture.db.add(foreign_material)
        self.fixture.db.commit()

        source_state = self.snapshot_source(
            source_id, seed['sections'],
            [seed['feedback']['id'], seed['unsectioned']['id'], seed['sectioned']['id']])
        usage_before = {
            file_id: self.request('GET', f'/stored-files/{file_id}')[2]['usage_count']
            for file_id in (seed['shared']['id'], seed['feedback_file']['id'],
                            target_stored['id'])
        }
        before = (self.table_counts(), dict(self.fixture.storage.objects), source_state, usage_before)
        base = {'title': 'Rejected copy', 'year': 2031, 'semester': 'autumn-2031'}

        typed_cases = [
            ('mixed valid and feedback', f'/launches/{source_id}/copy',
             {**base, 'material_ids': [seed['sectioned']['id'], seed['feedback']['id']]},
             400, 'MATERIAL_NOT_COPYABLE'),
            ('feedback alone', f'/launches/{source_id}/copy',
             {**base, 'material_ids': [seed['feedback']['id']]},
             400, 'MATERIAL_NOT_COPYABLE'),
            ('unknown material id', f'/launches/{source_id}/copy',
             {**base, 'material_ids': [seed['sectioned']['id'], 999999]},
             404, 'MATERIAL_NOT_FOUND_IN_LAUNCH'),
            ('material of another launch', f'/launches/{source_id}/copy',
             {**base, 'material_ids': [seed['sectioned']['id'], other_launch_material['id']]},
             404, 'MATERIAL_NOT_FOUND_IN_LAUNCH'),
            ('material of another owner', f'/launches/{source_id}/copy',
             {**base, 'material_ids': [seed['sectioned']['id'], foreign_material.id]},
             404, 'MATERIAL_NOT_FOUND_IN_LAUNCH'),
            ('foreign source launch', f"/launches/{self.fixture.other_run['id']}/copy",
             base, 404, 'LAUNCH_NOT_FOUND'),
        ]
        for label, path, payload, status, code in typed_cases:
            with self.subTest(case=label):
                self.assert_error_code(self.request('POST', path, body=payload), status, code)
                self.assertEqual(self.table_counts(), before[0])
                self.assertEqual(self.fixture.storage.objects, before[1])
                self.assertEqual(self.snapshot_source(
                    source_id, seed['sections'],
                    [seed['feedback']['id'], seed['unsectioned']['id'], seed['sectioned']['id']]), before[2])
                self.assertEqual({
                    file_id: self.request('GET', f'/stored-files/{file_id}')[2]['usage_count']
                    for file_id in (seed['shared']['id'], seed['feedback_file']['id'],
                                    target_stored['id'])
                }, before[3])

        validation_cases = [
            ('duplicate ids', {**base, 'material_ids': [seed['sectioned']['id'], seed['sectioned']['id']]}),
            ('zero id', {**base, 'material_ids': [0]}),
            ('negative id', {**base, 'material_ids': [-1]}),
            ('noninteger item', {**base, 'material_ids': ['abc']}),
            ('float item', {**base, 'material_ids': [1.5]}),
            ('invalid string shape', {**base, 'material_ids': 'all'}),
            ('invalid object shape', {**base, 'material_ids': {}}),
            ('explicit null', {**base, 'material_ids': None}),
            ('unknown request key', {**base, 'material_ids': [seed['sectioned']['id']], 'unknown': 1}),
            ('unknown selection key', {**base, 'material_ids': [seed['sectioned']['id']], 'selection': {'unknown': 1}}),
        ]
        for label, payload in validation_cases:
            with self.subTest(case=label):
                self.assert_validation_at(
                    self.request('POST', f'/launches/{source_id}/copy', body=payload), ['body'])
                self.assertEqual(self.table_counts(), before[0])
                self.assertEqual(self.fixture.storage.objects, before[1])
                self.assertEqual(self.snapshot_source(
                    source_id, seed['sections'],
                    [seed['feedback']['id'], seed['unsectioned']['id'], seed['sectioned']['id']]), before[2])
                self.assertEqual({
                    file_id: self.request('GET', f'/stored-files/{file_id}')[2]['usage_count']
                    for file_id in (seed['shared']['id'], seed['feedback_file']['id'],
                                    target_stored['id'])
                }, before[3])

    def test_copy_only_checks_pending_files_in_chosen_set(self):
        source_id = self.fixture.run['id']
        healthy_file = self.upload_stored_file(filename='healthy.txt', data=b'Healthy')
        healthy = self.attach_material(source_id, healthy_file['id'], title='Healthy', kind='plan')
        pending_file = self.upload_stored_file(filename='pending.txt', data=b'Pending')
        pending = self.attach_material(source_id, pending_file['id'],
                                       title='Pending eligible', kind='presentation')
        pending_feedback_file = self.upload_stored_file(filename='pending-feedback.txt', data=b'Pending feedback')
        pending_feedback = self.attach_material(
            source_id, pending_feedback_file['id'], title='Pending feedback', kind='feedback')
        for file_id in (pending_file['id'], pending_feedback_file['id']):
            self.fixture.db.get(StoredFile, file_id).deletion_pending = True
        self.fixture.db.commit()

        storage_before = dict(self.fixture.storage.objects)
        before = self.table_counts()
        source_before = (
            self.request('GET', self.launch_path(source_id))[2],
            self.request('GET', self.design_path(source_id))[2],
            self.request('GET', f'/launches/{source_id}/sections')[2],
            self.request('GET', f'/launches/{source_id}/materials')[2],
        )
        base = {'title': 'Pending copy', 'year': 2031, 'semester': 'autumn-2031'}

        for label, selection in (
            ('selected pending eligible', [pending['id']]),
            ('selected pending with healthy', [healthy['id'], pending['id']]),
            ('omitted includes pending eligible', None),
        ):
            payload = dict(base)
            if selection is not None:
                payload['material_ids'] = selection
            with self.subTest(case=label):
                self.assert_error_code(self.copy_launch_frozen(source_id, payload),
                                       409, 'FILE_UNAVAILABLE_FOR_COPY')
                self.assertEqual(self.table_counts(), before)
                self.assertEqual(self.fixture.storage.objects, storage_before)
                self.assertEqual((
                    self.request('GET', self.launch_path(source_id))[2],
                    self.request('GET', self.design_path(source_id))[2],
                    self.request('GET', f'/launches/{source_id}/sections')[2],
                    self.request('GET', f'/launches/{source_id}/materials')[2],
                ), source_before)

        status, _, healthy_copy = self.copy_launch_frozen(
            source_id, {**base, 'title': 'Healthy subset', 'material_ids': [healthy['id']]})
        self.assertEqual(status, 201, healthy_copy)
        copied_materials = self.request('GET', f"/launches/{healthy_copy['id']}/materials")[2]
        self.assertEqual([item['title'] for item in copied_materials.values()], ['Healthy'])
        copied = next(iter(copied_materials.values()))
        self.assertEqual(copied['stored_file_id'], healthy_file['id'])
        self.assertEqual(copied['file'], healthy['file'])
        self.assertEqual(copied['copied_from_material_id'], healthy['id'])
        self.assertEqual(self.request('GET', f'/stored-files/{healthy_file["id"]}')[2]['usage_count'], 2)
        self.assertEqual(self.request('GET', f'/stored-files/{pending_file["id"]}')[2]['deletion_pending'], True)

        status, _, empty_copy = self.copy_launch_frozen(
            source_id, {**base, 'title': 'Empty selection', 'material_ids': []})
        self.assertEqual(status, 201, empty_copy)
        self.assertEqual(self.request('GET', f"/launches/{empty_copy['id']}/materials")[2], {})
        self.assertEqual(self.request('GET', f'/stored-files/{healthy_file["id"]}')[2]['usage_count'], 2)
        self.assertEqual(self.request('GET', f'/stored-files/{pending_file["id"]}')[2]['deletion_pending'], True)
        self.assertEqual(self.request('GET', f'/stored-files/{pending_feedback_file["id"]}')[2]['deletion_pending'], True)

        # Omitted selection never checks pending feedback, which is excluded anyway.
        feedback_source = self.launch(title='Feedback pending source')
        healthy2_file = self.upload_stored_file(filename='healthy2.txt', data=b'Healthy two')
        healthy2 = self.attach_material(
            feedback_source['id'], healthy2_file['id'], title='Healthy two', kind='plan')
        pending_feedback2_file = self.upload_stored_file(
            filename='pending-feedback2.txt', data=b'Pending feedback two')
        pending_feedback2 = self.attach_material(
            feedback_source['id'], pending_feedback2_file['id'],
            title='Pending feedback two', kind='feedback')
        self.fixture.db.get(StoredFile, pending_feedback2_file['id']).deletion_pending = True
        self.fixture.db.commit()
        storage_before_feedback_copy = dict(self.fixture.storage.objects)
        status, _, feedback_copy = self.copy_launch_frozen(
            feedback_source['id'], {'title': 'Feedback source copy', 'year': 2031, 'semester': 'spring-2031'})
        self.assertEqual(status, 201, feedback_copy)
        copied2 = self.request('GET', f"/launches/{feedback_copy['id']}/materials")[2]
        self.assertEqual([item['title'] for item in copied2.values()], ['Healthy two'])
        self.assertEqual(next(iter(copied2.values()))['copied_from_material_id'], healthy2['id'])
        self.assertEqual(self.request('GET', f'/stored-files/{pending_feedback2_file["id"]}')[2]['deletion_pending'], True)
        self.assertEqual(self.fixture.storage.objects, storage_before_feedback_copy)

    def test_copy_foreign_or_missing_source_is_404(self):
        payload = {'title': 'Copy', 'year': 2031, 'semester': 'spring-2031'}
        for launch_id in (self.fixture.other_run['id'], 999999):
            with self.subTest(launch_id=launch_id):
                self.assert_error(self.request('POST', self.launch_path(launch_id) + '/copy', body=payload),
                                  404, 'LAUNCH_NOT_FOUND', LAUNCH_NOT_FOUND_MESSAGE)
        self.assertEqual(self.count(Launch), 3)

    def test_copy_with_pending_file_is_typed_409_and_creates_nothing(self):
        material = self.upload_material(self.fixture.run['id'], title='Pending material')
        stored_file = self.fixture.db.get(StoredFile, material['stored_file_id'])
        stored_file.deletion_pending = True
        self.fixture.db.commit()

        response = self.request('POST', f"/launches/{self.fixture.run['id']}/copy",
                                body={'title': 'Copy', 'year': 2031, 'semester': 'spring-2031'})

        self.assert_error(response, 409, 'FILE_UNAVAILABLE_FOR_COPY',
                          'Файл удаляется или уже недоступен для копирования')
        self.assertEqual(response[2]['error']['ErrorField'], None)
        self.assertEqual(response[2]['error']['ErrorContext'], None)
        self.assertEqual(self.count(Launch), 3)
        self.assertEqual(self.request('GET', '/modules/1')[2]['title'], 'Module')

    def test_copy_related_data_conflict_is_409(self):
        self.assert_conflict(runtime.LaunchRepository, 'save_launch_copy', (
            'POST', f"/launches/{self.fixture.run['id']}/copy",
            {'title': 'Copy', 'year': 2031, 'semester': 'spring-2031'}))
        self.assertEqual(self.count(Launch), 3)

    def test_copy_requires_authentication(self):
        self.drop_auth()
        response = self.request('POST', f"/launches/{self.fixture.run['id']}/copy",
                                body={'title': 'Copy', 'year': 2031, 'semester': 'spring-2031'})
        self.assert_error(response, 401, 'AUTHENTICATION_REQUIRED', 'Требуется авторизация')
        self.assertEqual(self.count(Launch), 3)


class LaunchDesignAndReflectionContractTests(ZoneTestCase):
    def test_design_put_accepts_documented_maximums_and_roundtrips(self):
        data = {
            'passport': {'category': 'Max', 'module_type': 'mixed', 'duration_weeks': 2147483647,
                         'duration_academic_hours': 2147483647, 'delivery_format': 'online',
                         'planned_capacity': 2147483647},
            'educational_concept': {'goal': 'Goal', 'learning_outcomes': ['First', 'Second']},
            'project': {'partner': None, 'work_format': 'team',
                        'stages': [{'position': 2147483647, 'student_activity': 'Final'}]},
        }
        status, _, design = self.request('PUT', self.design_path(),
                                         body={'template_version': 1, 'data': data})

        self.assertEqual(status, 200, design)
        self.assert_fields(design, DESIGN_FIELDS)
        self.assertEqual(design['launch_id'], self.fixture.run['id'])
        self.assertEqual(design['template_version'], 1)
        self.assertEqual(design['data'], data)
        self.assert_timestamp(design['created_at'])
        self.assert_timestamp(design['updated_at'])
        self.assertEqual(self.request('GET', self.design_path())[2], design)

        for out_of_bounds in ({'passport': {'duration_weeks': 2147483648}},
                              {'passport': {'planned_capacity': 2147483648}},
                              {'project': {'stages': [{'position': 2147483648}]}}):
            with self.subTest(data=out_of_bounds):
                self.assertEqual(self.request('PUT', self.design_path(),
                                              body={'data': out_of_bounds})[0], 422)
        self.assertEqual(self.request('GET', self.design_path())[2]['data'], data)

    def test_design_write_related_data_conflict_keeps_stored_document(self):
        original = {'passport': {'category': 'Keep'}}
        self.assertEqual(self.request('PUT', self.design_path(), body={'data': original})[0], 200)

        self.assert_conflict(LaunchDesignRepository, 'replace_design',
                             ('PUT', self.design_path(), {'data': {'passport': {'category': 'Conflict'}}}))

        self.assertEqual(self.request('GET', self.design_path())[2]['data'], original)

    def test_reflection_put_replaces_all_fields_and_is_read_back(self):
        status, _, created = self.request('PUT', self.reflection_path(), body={
            'what_went_well': 'Good', 'recurring_problems': 'Late',
            'materials_to_update': 'Slides', 'decisions_to_keep': 'Keep'})

        self.assertEqual(status, 200, created)
        self.assert_fields(created, REFLECTION_FIELDS)
        self.assertEqual(created['launch_id'], self.fixture.run['id'])
        self.assertEqual(created['what_went_well'], 'Good')
        self.assertEqual(created['decisions_to_keep'], 'Keep')
        self.assert_timestamp(created['created_at'])
        self.assertEqual(self.request('GET', self.reflection_path())[2], created)

        status, _, partial = self.request('PUT', self.reflection_path(),
                                          body={'what_went_well': 'Still good'})
        self.assertEqual(status, 200, partial)
        self.assertEqual(partial['what_went_well'], 'Still good')
        for name in ('recurring_problems', 'materials_to_update', 'decisions_to_keep'):
            self.assertIsNone(partial[name])
        self.assertEqual(partial['created_at'], created['created_at'])

        status, _, cleared = self.request('PUT', self.reflection_path(), body={})
        self.assertEqual(status, 200, cleared)
        for name in ('what_went_well', 'recurring_problems', 'materials_to_update', 'decisions_to_keep'):
            self.assertIsNone(cleared[name])
        self.assertEqual(self.request('GET', self.reflection_path())[2], cleared)
        # The design document and the launch card are untouched by reflection writes.
        self.assertEqual(self.request('GET', self.design_path())[2]['data'], {})

    def test_design_and_reflection_require_authentication(self):
        self.drop_auth()
        for method, path, body in (('GET', self.design_path(), None),
                                   ('PUT', self.design_path(), {'data': {}}),
                                   ('GET', self.reflection_path(), None),
                                   ('PUT', self.reflection_path(), {})):
            with self.subTest(method=method, path=path):
                response = self.request(method, path, body=body)
                self.assert_error(response, 401, 'AUTHENTICATION_REQUIRED', 'Требуется авторизация')
                self.assertEqual(response[1]['www-authenticate'], 'Bearer')


class ModuleLaunchCopyFlowTests(ZoneTestCase):
    def test_module_launch_copy_flow_keeps_ordering_design_and_context(self):
        module = self.module('Flow module')
        launch = self.launch(module['id'], title='Flow 2030', year=2030)
        design = {'passport': {'category': 'Flow'}, 'project': {'stages': [
            {'position': 1, 'student_activity': 'Interview'},
            {'position': 0, 'student_activity': 'Brief'},
        ]}}
        self.assertEqual(self.request('PUT', self.design_path(launch['id']), body={'data': design})[0], 200)
        self.assertEqual(self.request('PUT', self.reflection_path(launch['id']),
                                      body={'what_went_well': 'Flow went well'})[0], 200)

        status, _, copied = self.request('POST', f"/launches/{launch['id']}/copy", body={
            'title': 'Flow 2031', 'year': 2031, 'semester': 'autumn-2031'})

        self.assertEqual(status, 201, copied)
        self.assertEqual(copied['module_id'], module['id'])
        self.assertEqual(copied['copied_from_launch_id'], launch['id'])
        listing = self.request('GET', f"/modules/{module['id']}/launches")[2]
        self.assertEqual(list(listing), [str(launch['id']), str(copied['id'])])

        context = self.request('GET', f"/launches/{copied['id']}/previous-context")[2]
        self.assertEqual(context['source_launch']['id'], launch['id'])
        self.assertEqual(context['design']['data'], design)
        self.assertEqual([stage['position'] for stage in context['design']['data']['project']['stages']], [1, 0])
        self.assertEqual(context['reflection']['what_went_well'], 'Flow went well')
        self.assertEqual(context['notes'], {})

        # The copy owns an independently editable design.
        self.assertEqual(self.request('PUT', self.design_path(copied['id']),
                                      body={'data': {'passport': {'category': 'Copy only'}}})[0], 200)
        self.assertEqual(self.request('GET', self.design_path(launch['id']))[2]['data'], design)
        self.assertEqual(self.request('GET', self.design_path(copied['id']))[2]['data'],
                         {'passport': {'category': 'Copy only'}})

        # Deleting the source keeps the copy and drops it from the module listing alone.
        self.assertEqual(self.request('DELETE', self.launch_path(launch['id']))[0], 200)
        self.assertEqual(self.request('GET', self.launch_path(launch['id']))[0], 404)
        self.assertEqual(list(self.request('GET', f"/modules/{module['id']}/launches")[2]),
                         [str(copied['id'])])
        self.assertIsNone(self.request('GET', self.launch_path(copied['id']))[2]['copied_from_launch_id'])

        # Deleting the module cascades the remaining launch.
        self.assertEqual(self.request('DELETE', self.module_path(module['id']))[0], 200)
        self.assert_error(self.request('GET', self.launch_path(copied['id'])),
                          404, 'LAUNCH_NOT_FOUND', LAUNCH_NOT_FOUND_MESSAGE)


if __name__ == '__main__':
    unittest.main()
