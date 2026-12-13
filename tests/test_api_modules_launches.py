"""HTTP contract tests for the modules/launches/design/reflection zone.

Covers operations 8-19 and 43-47 of docs/openapi.yaml: module CRUD, module
launch listing/creation, launch CRUD, launch copy, previous-context, the design
template/form and the manual reflection. Tests run against the real ASGI app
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

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError

import test_erd as runtime
import test_http_errors_cors as http_runtime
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


class ZoneTestCase(http_runtime.HTTPTestCase):
    """HTTP client plus contract assertions shared by the zone tests."""

    def module(self, title='Zone module', description='Zone description'):
        status, _, body = self.request('POST', '/modules', body={'title': title, 'description': description})
        self.assertEqual(status, 201, body)
        return body

    def launch(self, module_id=None, **fields):
        payload = {'title': 'Zone launch', 'year': 2030, 'semester': 'Весна', **fields}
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

    def upload_material(self, launch_id, title='Zone material', section_id=None):
        boundary = 'kms-modules-zone-boundary'
        fields = {'title': title}
        if section_id is not None:
            fields['section_id'] = str(section_id)
        parts = [f'--{boundary}\r\nContent-Disposition: form-data; name="{name}"\r\n\r\n{value}\r\n'
                 for name, value in fields.items()]
        parts.append(f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="material.txt"\r\n'
                     f'Content-Type: text/plain\r\n\r\nMaterial text\r\n--{boundary}--\r\n')
        status, _, material = self.request(
            'POST', f'/launches/{launch_id}/materials', raw=''.join(parts).encode(),
            headers={'Content-Type': f'multipart/form-data; boundary={boundary}'})
        self.assertEqual(status, 201, material)
        return material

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

    def assert_conflict(self, repository, method, request_args):
        with patch.object(repository, method, side_effect=IntegrityError('fake', {}, Exception('internal'))):
            response = self.request(*request_args)
        self.assert_error(response, 409, 'RELATED_DATA_CHANGED', CONFLICT_MESSAGE)
        return response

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
        status, _, note = self.request('POST', f"/launches/{launch['id']}/notes", body={
            'title': 'Note', 'content': 'Content', 'section_id': section['id']})
        self.assertEqual(status, 201, note)
        self.assertEqual(self.request('PUT', self.design_path(launch['id']),
                                      body={'data': {'passport': {'category': 'Kept'}}})[0], 200)
        self.assertEqual(self.request('PUT', self.reflection_path(launch['id']),
                                      body={'what_went_well': 'Good'})[0], 200)
        self.assertEqual(len(self.fixture.storage.objects), 1)

        status, headers, body = self.request('DELETE', self.module_path(module['id']))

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
        self.assertIsNone(self.fixture.db.get(StoredFile, material['stored_file_id']))
        self.assertEqual(self.fixture.storage.objects, {})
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
            body={'title': 'Autumn 2030', 'year': 2030, 'semester': 'Осень'})

        self.assertEqual(status, 201)
        self.assertEqual(headers['content-type'], 'application/json')
        self.assert_fields(body, LAUNCH_FIELDS)
        self.assertEqual(body['module_id'], self.fixture.module['id'])
        self.assertEqual(body['title'], 'Autumn 2030')
        self.assertEqual(body['description'], '')
        self.assertEqual(body['year'], 2030)
        self.assertEqual(body['semester'], 'Осень')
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
            'title': 'Full card', 'description': 'Description', 'year': 9999, 'semester': 's' * 32,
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
            ({'year': 2030, 'semester': 'Осень'}, ['body', 'title']),
            ({'title': 'L', 'semester': 'Осень'}, ['body', 'year']),
            ({'title': 'L', 'year': 2030}, ['body', 'semester']),
            ({'title': '', 'year': 2030, 'semester': 'Осень'}, ['body', 'title']),
            ({'title': 'L' * 256, 'year': 2030, 'semester': 'Осень'}, ['body', 'title']),
            ({'title': 'L', 'year': 0, 'semester': 'Осень'}, ['body', 'year']),
            ({'title': 'L', 'year': 10000, 'semester': 'Осень'}, ['body', 'year']),
            ({'title': 'L', 'year': 2030, 'semester': ''}, ['body', 'semester']),
            ({'title': 'L', 'year': 2030, 'semester': 's' * 33}, ['body', 'semester']),
            ({'title': 'L', 'year': 2030, 'semester': 'Осень', 'participant_count': -1},
             ['body', 'participant_count']),
            ({'title': 'L', 'year': 2030, 'semester': 'Осень', 'participant_count': True},
             ['body', 'participant_count']),
            ({'title': 'L', 'year': 2030, 'semester': 'Осень', 'participant_count': '5'},
             ['body', 'participant_count']),
            ({'title': 'L', 'year': 2030, 'semester': 'Осень', 'participant_count': 2147483648},
             ['body', 'participant_count']),
            ({'title': 'L', 'year': 2030, 'semester': 'Осень', 'starts_on': '2030-05-01',
              'ends_on': '2030-01-01'}, ['body']),
            ({'title': 'L', 'year': 2030, 'semester': 'Осень', 'status': 'bogus'}, ['body', 'status']),
            ({'title': 'L', 'year': 2030, 'semester': 'Осень', 'module_id': 1}, ['body', 'module_id']),
        ]
        for payload, loc in cases:
            with self.subTest(payload=payload):
                self.assert_validation_error(
                    self.request('POST', f"/modules/{self.fixture.module['id']}/launches", body=payload), loc)
        self.assertEqual(self.count(Launch), 3)

    def test_create_foreign_or_missing_module_is_404(self):
        payload = {'title': 'L', 'year': 2030, 'semester': 'Осень'}
        for module_id in (self.fixture.other_module['id'], 999999):
            with self.subTest(module_id=module_id):
                self.assert_error(self.request('POST', self.module_path(module_id) + '/launches', body=payload),
                                  404, 'MODULE_NOT_FOUND', MODULE_NOT_FOUND_MESSAGE)
        self.assertEqual(self.count(Launch), 3)

    def test_create_related_data_conflict_is_typed_409(self):
        self.assert_conflict(runtime.LaunchRepository, 'create_launch', (
            'POST', f"/modules/{self.fixture.module['id']}/launches",
            {'title': 'Conflict', 'year': 2030, 'semester': 'Осень'}))
        self.assertEqual(self.count(Launch), 3)

    def test_create_requires_authentication(self):
        self.drop_auth()
        response = self.request('POST', f"/modules/{self.fixture.module['id']}/launches",
                                body={'title': 'L', 'year': 2030, 'semester': 'Осень'})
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
        self.assertEqual(body['semester'], 'Осень')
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
            ({'year': 0}, ['body', 'year']),
            ({'semester': 's' * 33}, ['body', 'semester']),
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
        status, _, note = self.request('POST', f'/launches/{launch_id}/notes', body={
            'title': 'Note', 'content': 'Content', 'section_id': section['id']})
        self.assertEqual(status, 201, note)
        self.assertEqual(self.request('PUT', self.design_path(), body={'data': {}})[0], 200)
        self.assertEqual(self.request('PUT', self.reflection_path(), body={'what_went_well': 'Good'})[0], 200)
        self.assertEqual(len(self.fixture.storage.objects), 1)

        status, _, body = self.request('DELETE', self.launch_path(launch_id))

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
        self.assertIsNone(self.fixture.db.get(StoredFile, material['stored_file_id']))
        self.assertEqual(self.fixture.storage.objects, {})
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
    def test_copy_creates_sibling_launch_in_same_module(self):
        source_id = self.fixture.run['id']
        payload = {'title': 'Copied launch', 'year': 2031, 'semester': 'Весна', 'participant_count': 12}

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
        for payload in ({'title': 'Copy', 'semester': 'Весна'},
                        {'title': 'Copy', 'year': 0, 'semester': 'Весна'},
                        {'title': 'Copy', 'year': 2031, 'semester': 'Весна', 'copied_from_launch_id': 1}):
            with self.subTest(payload=payload):
                self.assertEqual(self.request('POST', f'/launches/{source_id}/copy', body=payload)[0], 422)
        self.assertEqual(self.count(Launch), 3)

    def test_copy_foreign_or_missing_source_is_404(self):
        payload = {'title': 'Copy', 'year': 2031, 'semester': 'Весна'}
        for launch_id in (self.fixture.other_run['id'], 999999):
            with self.subTest(launch_id=launch_id):
                self.assert_error(self.request('POST', self.launch_path(launch_id) + '/copy', body=payload),
                                  404, 'LAUNCH_NOT_FOUND', LAUNCH_NOT_FOUND_MESSAGE)
        self.assertEqual(self.count(Launch), 3)

    def test_copy_with_pending_file_is_typed_409_and_creates_nothing(self):
        material = self.fixture.material()
        stored_file = self.fixture.db.get(StoredFile, material['stored_file_id'])
        stored_file.deletion_pending = True
        self.fixture.db.commit()

        response = self.request('POST', f"/launches/{self.fixture.run['id']}/copy",
                                body={'title': 'Copy', 'year': 2031, 'semester': 'Весна'})

        self.assert_error(response, 409, 'FILE_UNAVAILABLE_FOR_COPY',
                          'Файл удаляется или уже недоступен для копирования')
        self.assertEqual(response[2]['error']['ErrorField'], None)
        self.assertEqual(response[2]['error']['ErrorContext'], None)
        self.assertEqual(self.count(Launch), 3)
        self.assertEqual(self.request('GET', '/modules/1')[2]['title'], 'Module')

    def test_copy_related_data_conflict_is_409(self):
        self.assert_conflict(runtime.LaunchRepository, 'save_launch_copy', (
            'POST', f"/launches/{self.fixture.run['id']}/copy",
            {'title': 'Copy', 'year': 2031, 'semester': 'Весна'}))
        self.assertEqual(self.count(Launch), 3)

    def test_copy_requires_authentication(self):
        self.drop_auth()
        response = self.request('POST', f"/launches/{self.fixture.run['id']}/copy",
                                body={'title': 'Copy', 'year': 2031, 'semester': 'Весна'})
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
            'title': 'Flow 2031', 'year': 2031, 'semester': 'Осень'})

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
