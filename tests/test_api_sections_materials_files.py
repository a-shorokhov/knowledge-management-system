"""HTTP contract tests for the sections/materials/stored-files zone.

Covers operations 20-32 and 38-42 of docs/openapi.yaml: section CRUD, material
CRUD, multipart upload/replacement validation, material copy, material and
stored-file downloads, stored-file listing/reindex/two-phase deletion, the
durable upload journal and the 503 cleanup-recovery paths.

The suite runs the real ASGI app through the shared client in
tests/test_http_errors_cors.py (which reuses the in-process SQLite fixture from
tests/test_erd.py), so statuses, error envelopes, field sets and ordering are
observed on the wire.

Existing suites already prove and are not repeated here: signature/office
validation rules (tests/test_file_validation.py), journal internals and CLI
(tests/test_file_cleanup_journal.py), the PostgreSQL cleanup-attempt protocol
(tests/test_stored_file_cleanup.py), copy-launch content transfer
(tests/test_launch_designs.py) and the service-level section/material/note
cascades (tests/test_erd.py). This file targets the documented gaps: section
GET/PATCH by id, launch-scoped 404s, list ordering, per-operation authentication,
material copy over HTTP, material PATCH 409, material/stored-file 503 recovery,
upload transport 400, stored-file listing and reindex, and the copy/cleanup
flows the frontend performs.
"""

import unittest
from datetime import datetime
from unittest.mock import patch
from uuid import uuid4

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError, SQLAlchemyError

import test_erd as runtime
import test_http_errors_cors as http_runtime
from adapters.file_cleanup_journal import JournalError
from models.enums import FileIndexStatus
from models.materials import Material
from models.sections import RunSection
from models.stored_files import StoredFile


SECTION_FIELDS = {'id', 'launch_id', 'title', 'description', 'position'}
MATERIAL_FIELDS = {
    'id', 'launch_id', 'section_id', 'stored_file_id', 'title', 'description',
    'kind', 'position', 'copied_from_material_id', 'created_at', 'updated_at',
}
STORED_FILE_FIELDS = {
    'id', 'original_filename', 'mime_type', 'size_bytes', 'uploaded_by_id',
    'deletion_pending', 'indexing_status', 'indexing_error_code', 'indexed_at',
    'created_at',
}
DOWNLOAD_FIELDS = {'url', 'expires_in'}
S3_BUCKET = runtime.config.settings.S3_BUCKET


class ZoneTestCase(http_runtime.HTTPTestCase):
    """HTTP client plus multipart/form and contract assertions for this zone."""

    def setUp(self):
        super().setUp()
        # The shared fixture's fake settings predate the indexing settings; the
        # reindex dependency only needs the timeout to build (and close) the AI
        # adapter, the network path is never reached by POST /stored-files/{id}/reindex.
        if not hasattr(runtime.config.settings, 'AI_REQUEST_TIMEOUT_SECONDS'):
            runtime.config.settings.AI_REQUEST_TIMEOUT_SECONDS = 5

    # --- request helpers ------------------------------------------------

    def multipart(self, fields=(), file=(b'Material text', 'material.txt', 'text/plain')):
        boundary = f'kms-sections-zone-{uuid4().hex}'
        parts = []
        for name, value in fields:
            parts.append(
                f'--{boundary}\r\nContent-Disposition: form-data; name="{name}"\r\n\r\n'.encode()
                + str(value).encode() + b'\r\n')
        if file is not None:
            data, filename, mime = file
            disposition = 'Content-Disposition: form-data; name="file"'
            if filename is not None:
                disposition += f'; filename="{filename}"'
            header = f'--{boundary}\r\n{disposition}\r\n'
            if mime is not None:
                header += f'Content-Type: {mime}\r\n'
            parts.append(header.encode() + b'\r\n' + data + b'\r\n')
        parts.append(f'--{boundary}--\r\n'.encode())
        return b''.join(parts), {'Content-Type': f'multipart/form-data; boundary={boundary}'}

    def upload_material(self, launch_id=None, title='Zone material', section_id=None, kind=None,
                        position=None, filename='material.txt', mime='text/plain',
                        data=b'Material text'):
        fields = [('title', title)]
        for name, value in (('section_id', section_id), ('kind', kind), ('position', position)):
            if value is not None:
                fields.append((name, value))
        raw, headers = self.multipart(fields, file=(data, filename, mime))
        status, _, body = self.request(
            'POST', f'/launches/{launch_id or self.fixture.run["id"]}/materials', raw=raw, headers=headers)
        self.assertEqual(status, 201, body)
        return body

    def replace_material_file(self, material_id, filename='replacement.txt', mime='text/plain',
                              data=b'Replacement text'):
        raw, headers = self.multipart(file=(data, filename, mime))
        return self.request('PUT', f'/materials/{material_id}/file', raw=raw, headers=headers)

    def section(self, launch_id=None, title='Zone section', description=None, position=0):
        status, _, body = self.request(
            'POST', f'/launches/{launch_id or self.fixture.run["id"]}/sections',
            body={'title': title, 'description': description, 'position': position})
        self.assertEqual(status, 201, body)
        return body

    def note(self, launch_id=None, material_id=None, section_id=None,
             title='Zone note', content='Text'):
        payload = {'title': title, 'content': content}
        if material_id is not None:
            payload['material_id'] = material_id
        if section_id is not None:
            payload['section_id'] = section_id
        status, _, body = self.request(
            'POST', f'/launches/{launch_id or self.fixture.run["id"]}/notes', body=payload)
        self.assertEqual(status, 201, body)
        return body

    def insert_stored_file(self, user_id=1, bucket=None, data=b'x'):
        key = f'materials/manual/{uuid4().hex}.txt'
        stored = StoredFile(
            bucket=bucket or S3_BUCKET, storage_key=key, original_filename='manual.txt',
            mime_type='text/plain', size_bytes=len(data), uploaded_by_id=user_id)
        self.fixture.db.add(stored)
        self.fixture.db.commit()
        self.fixture.storage.objects[key] = (data, 'text/plain')
        return stored.id

    def foreign_section(self):
        section = RunSection(launch_id=self.fixture.other_run['id'], title='Foreign section', position=0)
        self.fixture.db.add(section)
        self.fixture.db.commit()
        return section

    def foreign_material(self):
        stored = StoredFile(
            bucket=S3_BUCKET, storage_key=f'materials/foreign/{uuid4().hex}.txt',
            original_filename='foreign.txt', mime_type='text/plain', size_bytes=1, uploaded_by_id=2)
        self.fixture.db.add(stored)
        self.fixture.db.commit()
        material = Material(
            launch_id=self.fixture.other_run['id'], stored_file_id=stored.id,
            title='Foreign material', kind='other', position=0)
        self.fixture.db.add(material)
        self.fixture.db.commit()
        return material

    def count(self, model):
        return self.fixture.db.scalar(select(func.count()).select_from(model))

    def drop_auth(self):
        del self.app.dependency_overrides[runtime.get_current_user]

    def restore_auth(self):
        self.app.dependency_overrides[runtime.get_current_user] = lambda: {'id': 1}

    # --- contract assertions -------------------------------------------

    def assert_error(self, response, status, code, field=None, context=None):
        actual_status, headers, body = response
        self.assertEqual(actual_status, status, body)
        self.assertEqual(headers['content-type'], 'application/json')
        self.assertEqual(set(body), {'error'})
        error = body['error']
        self.assertEqual(set(error), {'ErrorCode', 'ErrorMessage', 'ErrorField', 'ErrorContext'})
        self.assertEqual(error['ErrorCode'], code)
        self.assertIsInstance(error['ErrorMessage'], str)
        self.assertTrue(error['ErrorMessage'])
        self.assertEqual(error['ErrorField'], field)
        self.assertEqual(error['ErrorContext'], context)
        return error

    def assert_delete_message(self, response):
        status, headers, body = response
        self.assertEqual(status, 200, body)
        self.assertEqual(headers['content-type'], 'application/json')
        self.assertEqual(set(body), {'success', 'message'})
        self.assertIs(body['success'], True)
        self.assertIsInstance(body['message'], str)
        self.assertTrue(body['message'])
        return body

    def assert_validation_error(self, response, loc, error_type=None):
        status, headers, body = response
        self.assertEqual(status, 422, body)
        self.assertEqual(headers['content-type'], 'application/json')
        self.assertEqual(set(body), {'detail'})
        self.assertIsInstance(body['detail'], list)
        item = next((entry for entry in body['detail'] if entry['loc'] == loc), None)
        self.assertIsNotNone(item, body['detail'])
        self.assertIn('msg', item)
        if error_type is not None:
            self.assertEqual(item['type'], error_type)
        return item

    def assert_fields(self, body, expected):
        self.assertEqual(set(body), expected)

    def assert_material(self, body, launch_id, title, kind='other', position=0, section_id=None,
                        copied_from_material_id=None):
        self.assert_fields(body, MATERIAL_FIELDS)
        self.assertEqual(body['launch_id'], launch_id)
        self.assertEqual(body['title'], title)
        self.assertEqual(body['kind'], kind)
        self.assertEqual(body['position'], position)
        self.assertEqual(body['section_id'], section_id)
        self.assertEqual(body['copied_from_material_id'], copied_from_material_id)
        self.assertGreater(body['id'], 0)
        self.assertGreater(body['stored_file_id'], 0)

    def assert_download(self, response, expected_url_prefix='https://fake.invalid/'):
        status, headers, body = response
        self.assertEqual(status, 200, body)
        self.assertEqual(headers['content-type'], 'application/json')
        self.assert_fields(body, DOWNLOAD_FIELDS)
        self.assertIsInstance(body['url'], str)
        self.assertTrue(body['url'].startswith(expected_url_prefix))
        self.assertEqual(body['expires_in'], 3600)
        return body


class SectionCreateTests(ZoneTestCase):
    def test_create_returns_section_response_with_defaults(self):
        status, headers, body = self.request(
            'POST', f"/launches/{self.fixture.run['id']}/sections", body={'title': 'Fresh section'})

        self.assertEqual(status, 201, body)
        self.assertEqual(headers['content-type'], 'application/json')
        self.assert_fields(body, SECTION_FIELDS)
        self.assertEqual(body['launch_id'], self.fixture.run['id'])
        self.assertEqual(body['title'], 'Fresh section')
        self.assertIsNone(body['description'])
        self.assertEqual(body['position'], 0)
        self.assertEqual(self.request('GET', f"/sections/{body['id']}")[2], body)

    def test_create_accepts_boundary_title_positions_and_description(self):
        for title, position in (('a', 0), ('b' * 255, 1000)):
            with self.subTest(length=len(title), position=position):
                status, _, body = self.request(
                    'POST', f"/launches/{self.fixture.run['id']}/sections",
                    body={'title': title, 'description': 'Описание', 'position': position})
                self.assertEqual(status, 201, body)
                self.assertEqual(body['title'], title)
                self.assertEqual(body['position'], position)
                self.assertEqual(body['description'], 'Описание')

    def test_create_rejects_invalid_payloads(self):
        cases = [
            ({}, ['body', 'title'], 'missing'),
            ({'title': ''}, ['body', 'title'], 'string_too_short'),
            ({'title': 'a' * 256}, ['body', 'title'], 'string_too_long'),
            ({'title': None}, ['body', 'title'], 'string_type'),
            ({'title': 5}, ['body', 'title'], 'string_type'),
            ({'title': 'Title', 'position': -1}, ['body', 'position'], 'greater_than_equal'),
            ({'title': 'Title', 'description': 7}, ['body', 'description'], 'string_type'),
            ({'title': 'Title', 'launch_id': self.fixture.target['id']}, ['body', 'launch_id'],
             'extra_forbidden'),
        ]
        for payload, loc, error_type in cases:
            with self.subTest(payload=payload):
                self.assert_validation_error(
                    self.request('POST', f"/launches/{self.fixture.run['id']}/sections", body=payload),
                    loc, error_type)
        self.assertEqual(self.count(RunSection), 0)

    def test_create_foreign_or_missing_launch_is_404(self):
        for launch_id in (self.fixture.other_run['id'], 999999):
            with self.subTest(launch_id=launch_id):
                self.assert_error(
                    self.request('POST', f'/launches/{launch_id}/sections', body={'title': 'Hidden'}),
                    404, 'LAUNCH_NOT_FOUND', context=None)
        self.assertEqual(self.count(RunSection), 0)

    def test_create_related_data_conflict_is_typed_409(self):
        with patch.object(runtime.SectionRepository, 'create_section',
                          side_effect=IntegrityError('fake', {}, Exception('internal'))):
            response = self.request(
                'POST', f"/launches/{self.fixture.run['id']}/sections", body={'title': 'Conflict'})

        self.assert_error(response, 409, 'RELATED_DATA_CHANGED', context=None)
        self.assertEqual(self.count(RunSection), 0)


class SectionListAndGetTests(ZoneTestCase):
    def test_list_returns_position_then_id_order(self):
        high = self.section(title='High', position=5)
        first = self.section(title='First', position=1)
        same = self.section(title='Same', position=5)

        status, headers, body = self.request('GET', f"/launches/{self.fixture.run['id']}/sections")

        self.assertEqual(status, 200)
        self.assertEqual(headers['content-type'], 'application/json')
        self.assertEqual(list(body), [str(first['id']), str(high['id']), str(same['id'])])
        for value in body.values():
            self.assert_fields(value, SECTION_FIELDS)
        self.assertEqual(body[str(first['id'])]['title'], 'First')

    def test_list_empty_and_foreign_or_missing_launch(self):
        empty = self.request('GET', f"/launches/{self.fixture.target['id']}/sections")
        self.assertEqual(empty[0], 200)
        self.assertEqual(empty[2], {})
        for launch_id in (self.fixture.other_run['id'], 999999):
            with self.subTest(launch_id=launch_id):
                self.assert_error(self.request('GET', f'/launches/{launch_id}/sections'),
                                  404, 'LAUNCH_NOT_FOUND', context=None)

    def test_get_returns_section_response(self):
        created = self.section(title='Readable', description='Text', position=3)

        status, _, body = self.request('GET', f"/sections/{created['id']}")

        self.assertEqual(status, 200)
        self.assertEqual(body, created)

    def test_get_foreign_or_missing_section_is_404(self):
        foreign = self.foreign_section()
        for section_id in (foreign.id, 999999):
            with self.subTest(section_id=section_id):
                self.assert_error(self.request('GET', f'/sections/{section_id}'),
                                  404, 'SECTION_NOT_FOUND', context=None)


class SectionPatchTests(ZoneTestCase):
    def test_patch_replaces_only_provided_fields(self):
        created = self.section(title='Original', description='Text', position=2)
        path = f"/sections/{created['id']}"

        status, _, renamed = self.request('PATCH', path, body={'title': 'Renamed'})
        self.assertEqual(status, 200, renamed)
        self.assert_fields(renamed, SECTION_FIELDS)
        self.assertEqual(renamed['title'], 'Renamed')
        self.assertEqual(renamed['description'], 'Text')
        self.assertEqual(renamed['position'], 2)

        status, _, moved = self.request('PATCH', path, body={'position': 0, 'description': None})
        self.assertEqual(status, 200, moved)
        self.assertEqual(moved['title'], 'Renamed')
        self.assertEqual(moved['position'], 0)
        self.assertIsNone(moved['description'])
        self.assertEqual(self.request('GET', path)[2], moved)

    def test_patch_with_empty_body_changes_nothing(self):
        created = self.section(title='Stable', description='Text')
        status, _, body = self.request('PATCH', f"/sections/{created['id']}", body={})
        self.assertEqual(status, 200, body)
        self.assertEqual(body, created)

    def test_patch_rejects_null_required_and_unknown_fields(self):
        created = self.section(title='Stable')
        path = f"/sections/{created['id']}"
        cases = [
            ({'title': None}, ['body', 'title'], 'value_error'),
            ({'position': None}, ['body', 'position'], 'value_error'),
            ({'title': ''}, ['body', 'title'], 'string_too_short'),
            ({'title': 'a' * 256}, ['body', 'title'], 'string_too_long'),
            ({'position': -1}, ['body', 'position'], 'greater_than_equal'),
            ({'launch_id': self.fixture.target['id']}, ['body', 'launch_id'], 'extra_forbidden'),
        ]
        for payload, loc, error_type in cases:
            with self.subTest(payload=payload):
                self.assert_validation_error(self.request('PATCH', path, body=payload), loc, error_type)
        self.assertEqual(self.request('GET', path)[2], created)

    def test_patch_foreign_or_missing_section_is_404(self):
        foreign = self.foreign_section()
        for section_id in (foreign.id, 999999):
            with self.subTest(section_id=section_id):
                self.assert_error(self.request('PATCH', f'/sections/{section_id}', body={'title': 'X'}),
                                  404, 'SECTION_NOT_FOUND', context=None)
        self.fixture.db.expire_all()
        self.assertEqual(self.fixture.db.get(RunSection, foreign.id).title, 'Foreign section')

    def test_patch_related_data_conflict_is_409(self):
        created = self.section(title='Stable')
        with patch.object(runtime.SectionRepository, 'edit_section',
                          side_effect=IntegrityError('fake', {}, Exception('internal'))):
            response = self.request('PATCH', f"/sections/{created['id']}", body={'title': 'Conflict'})

        self.assert_error(response, 409, 'RELATED_DATA_CHANGED', context=None)
        self.assertEqual(self.request('GET', f"/sections/{created['id']}")[2], created)


class SectionDeleteTests(ZoneTestCase):
    def test_delete_removes_section_with_materials_and_notes(self):
        section = self.section(title='Doomed')
        material = self.upload_material(title='Doomed material', section_id=section['id'])
        self.note(section_id=section['id'], title='Section note')
        self.note(material_id=material['id'], section_id=section['id'], title='Material note')
        kept_section = self.section(title='Kept', position=1)
        kept_material = self.upload_material(title='Kept material', section_id=kept_section['id'])

        self.assert_delete_message(self.request('DELETE', f"/sections/{section['id']}"))

        self.assertEqual(self.count(RunSection), 1)
        self.assertEqual(self.count(Material), 1)
        self.assert_error(self.request('GET', f"/sections/{section['id']}"), 404, 'SECTION_NOT_FOUND')
        self.assert_error(self.request('GET', f"/materials/{material['id']}"), 404, 'MATERIAL_NOT_FOUND')
        self.assert_error(self.request('GET', f"/stored-files/{material['stored_file_id']}"),
                          404, 'FILE_NOT_FOUND')
        self.assertEqual(self.request('GET', f"/materials/{kept_material['id']}")[2], kept_material)
        self.assertEqual(len(self.fixture.storage.objects), 1)

    def test_delete_foreign_or_missing_section_is_404(self):
        foreign = self.foreign_section()
        for section_id in (foreign.id, 999999):
            with self.subTest(section_id=section_id):
                self.assert_error(self.request('DELETE', f'/sections/{section_id}'),
                                  404, 'SECTION_NOT_FOUND', context=None)
        self.fixture.db.expire_all()
        self.assertIsNotNone(self.fixture.db.get(RunSection, foreign.id))
        self.assertEqual(self.fixture.storage.objects, {})

    def test_delete_related_data_and_database_failures_are_typed(self):
        created = self.section(title='Doomed')
        with patch.object(runtime.SectionRepository, 'delete_section',
                          side_effect=IntegrityError('fake', {}, Exception('internal'))):
            self.assert_error(self.request('DELETE', f"/sections/{created['id']}"),
                              409, 'RELATED_DATA_CHANGED', context=None)
        with patch.object(runtime.SectionRepository, 'delete_section',
                          side_effect=SQLAlchemyError('fake deletion failure')):
            self.assert_error(self.request('DELETE', f"/sections/{created['id']}"),
                              503, 'CONTENT_DELETION_FAILED', context=None)
        self.assertEqual(self.request('GET', f"/sections/{created['id']}")[2], created)

    def test_partial_cleanup_returns_prefixed_503_and_only_file_delete_is_retried(self):
        section = self.section(title='Doomed')
        first = self.upload_material(title='First', section_id=section['id'])
        second = self.upload_material(title='Second', section_id=section['id'])
        failing_key = self.fixture.db.get(StoredFile, first['stored_file_id']).storage_key
        delete = self.fixture.storage.delete_file

        def fail_first(key):
            if key == failing_key:
                raise runtime.FileStorageError('fake object failure')
            return delete(key)

        with patch.object(self.fixture.storage, 'delete_file', side_effect=fail_first):
            response = self.request('DELETE', f"/sections/{section['id']}")

        error = self.assert_error(
            response, 503, 'FILE_CLEANUP_FAILED', context={'file_ids': [first['stored_file_id']]})
        self.assertTrue(error['ErrorMessage'].startswith('Раздел и его содержимое удалены. '))
        self.assertIn(f"DELETE /stored-files/{first['stored_file_id']}", error['ErrorMessage'])
        # The section and its content are already gone; only the file remains.
        self.assert_error(self.request('GET', f"/sections/{section['id']}"), 404, 'SECTION_NOT_FOUND')
        self.assert_error(self.request('GET', f"/materials/{second['id']}"), 404, 'MATERIAL_NOT_FOUND')
        self.assert_error(self.request('GET', f"/stored-files/{second['stored_file_id']}"),
                          404, 'FILE_NOT_FOUND')
        pending = self.request('GET', f"/stored-files/{first['stored_file_id']}")
        self.assertEqual(pending[0], 200)
        self.assertIs(pending[2]['deletion_pending'], True)
        # Recovery is the documented single retry of DELETE /stored-files/{id}.
        self.assert_delete_message(
            self.request('DELETE', f"/stored-files/{first['stored_file_id']}"))
        self.assertEqual(self.fixture.storage.objects, {})
        self.assert_error(self.request('DELETE', f"/stored-files/{first['stored_file_id']}"),
                          404, 'FILE_NOT_FOUND')


class MaterialUploadTests(ZoneTestCase):
    def test_upload_returns_material_and_stored_file_metadata(self):
        section = self.section(title='Section')
        raw, headers = self.multipart(
            [('title', 'Lecture'), ('description', 'Описание'), ('section_id', section['id']),
             ('kind', 'reading'), ('position', 4)],
            file=(b'Material text', 'lecture.txt', 'text/plain'))

        status, _, body = self.request(
            'POST', f"/launches/{self.fixture.run['id']}/materials", raw=raw, headers=headers)

        self.assertEqual(status, 201, body)
        self.assert_material(body, self.fixture.run['id'], 'Lecture', kind='reading',
                             position=4, section_id=section['id'])
        self.assertEqual(body['description'], 'Описание')
        self.assertEqual(self.count(StoredFile), 1)
        status, _, stored = self.request('GET', f"/stored-files/{body['stored_file_id']}")
        self.assertEqual(status, 200)
        self.assert_fields(stored, STORED_FILE_FIELDS)
        self.assertEqual(stored['original_filename'], 'lecture.txt')
        self.assertEqual(stored['mime_type'], 'text/plain')
        self.assertEqual(stored['size_bytes'], len(b'Material text'))
        self.assertEqual(stored['uploaded_by_id'], 1)
        self.assertIs(stored['deletion_pending'], False)
        self.assertEqual(stored['indexing_status'], 'pending')
        self.assertIsNone(stored['indexing_error_code'])
        self.assertIsNone(stored['indexed_at'])
        self.assertEqual(list(self.fixture.storage.objects.values()), [(b'Material text', 'text/plain')])

    def test_upload_defaults_and_boundary_title(self):
        for title in ('a', 'b' * 255):
            with self.subTest(length=len(title)):
                body = self.upload_material(title=title)
                self.assert_material(body, self.fixture.run['id'], title)
                self.assertIsNone(body['description'])
                self.assertIsNone(body['section_id'])

    def test_upload_rejects_invalid_files_with_typed_400(self):
        cases = [
            (('application/sql', 'material.sql', b'select 1'), 'UNSUPPORTED_FILE_TYPE'),
            (('text/plain', '../..', b'text'), 'INVALID_FILENAME'),
            (('text/plain', 'material.exe', b'text'), 'FILE_EXTENSION_MISMATCH'),
            (('text/plain', 'material.txt', b''), 'EMPTY_FILE'),
            (('image/png', 'material.png', b'not-a-png'), 'INVALID_FILE_CONTENT'),
        ]
        for (mime, filename, data), code in cases:
            with self.subTest(code=code):
                raw, headers = self.multipart([('title', 'Invalid')], file=(data, filename, mime))
                response = self.request(
                    'POST', f"/launches/{self.fixture.run['id']}/materials", raw=raw, headers=headers)
                self.assert_error(response, 400, code, field='file', context=None)
        self.assertEqual(self.count(StoredFile), 0)
        self.assertEqual(self.count(Material), 0)
        self.assertEqual(self.fixture.storage.objects, {})

    def test_upload_oversized_file_returns_413(self):
        raw, headers = self.multipart(
            [('title', 'Huge')], file=(b'a' * (5 * 1024 * 1024 + 1), 'huge.txt', 'text/plain'))

        response = self.request(
            'POST', f"/launches/{self.fixture.run['id']}/materials", raw=raw, headers=headers)

        self.assert_error(response, 413, 'FILE_TOO_LARGE', field='file', context=None)
        self.assertEqual(self.count(StoredFile), 0)
        self.assertEqual(self.fixture.storage.objects, {})

    def test_upload_rejects_malformed_multipart_with_transport_400(self):
        response = self.request(
            'POST', f"/launches/{self.fixture.run['id']}/materials", raw=b'garbage',
            headers={'Content-Type': 'multipart/form-data'})

        status, headers, body = response
        self.assertEqual(status, 400, body)
        self.assertEqual(headers['content-type'], 'application/json')
        self.assertEqual(set(body), {'detail'})
        self.assertIsInstance(body['detail'], str)
        self.assertEqual(self.count(StoredFile), 0)
        self.assertEqual(self.fixture.storage.objects, {})

    def test_upload_without_file_part_is_validation_422(self):
        raw, headers = self.multipart([('title', 'No file')], file=None)
        response = self.request(
            'POST', f"/launches/{self.fixture.run['id']}/materials", raw=raw, headers=headers)
        self.assert_validation_error(response, ['body', 'file'], 'missing')
        self.assertEqual(self.count(StoredFile), 0)

    def test_upload_section_must_belong_to_launch(self):
        other_launch_section = self.section(self.fixture.target['id'], title='Other launch')
        cases = [(other_launch_section['id'], 'SECTION_NOT_FOUND_IN_LAUNCH'),
                 (999999, 'SECTION_NOT_FOUND_IN_LAUNCH')]
        for section_id, code in cases:
            with self.subTest(section_id=section_id):
                raw, headers = self.multipart(
                    [('title', 'Wrong section'), ('section_id', section_id)])
                response = self.request(
                    'POST', f"/launches/{self.fixture.run['id']}/materials", raw=raw, headers=headers)
                self.assert_error(response, 404, code, field='section_id', context=None)
        raw, headers = self.multipart([('title', 'Foreign launch')])
        self.assert_error(
            self.request('POST', f"/launches/{self.fixture.other_run['id']}/materials",
                         raw=raw, headers=headers),
            404, 'LAUNCH_NOT_FOUND', context=None)
        self.assertEqual(self.count(StoredFile), 0)
        self.assertEqual(self.fixture.storage.objects, {})

    def test_upload_rejects_invalid_form_metadata(self):
        cases = [
            ([], ['body', 'title'], 'missing'),
            # FastAPI treats an empty form value for a required field as missing.
            ([('title', '')], ['body', 'title'], 'missing'),
            ([('title', 'a' * 256)], ['body', 'title'], 'string_too_long'),
            ([('title', 'T'), ('section_id', 0)], ['body', 'section_id'], 'greater_than_equal'),
            ([('title', 'T'), ('position', -1)], ['body', 'position'], 'greater_than_equal'),
            ([('title', 'T'), ('kind', 'invalid')], ['body', 'kind'], 'enum'),
        ]
        for fields, loc, error_type in cases:
            with self.subTest(loc=loc):
                raw, headers = self.multipart(fields)
                response = self.request(
                    'POST', f"/launches/{self.fixture.run['id']}/materials", raw=raw, headers=headers)
                self.assert_validation_error(response, loc, error_type)
        self.assertEqual(self.count(StoredFile), 0)
        self.assertEqual(self.fixture.storage.objects, {})

    def test_upload_storage_database_and_journal_failures_are_typed(self):
        self.fixture.storage.upload_error = True
        raw, headers = self.multipart([('title', 'Storage down')])
        self.assert_error(
            self.request('POST', f"/launches/{self.fixture.run['id']}/materials",
                         raw=raw, headers=headers),
            503, 'FILE_UPLOAD_FAILED', context=None)
        self.assertEqual(self.count(StoredFile), 0)
        self.assertEqual(self.fixture.storage.objects, {})

        self.fixture.storage.upload_error = False
        with patch.object(runtime.MaterialRepository, 'create_material',
                          side_effect=SQLAlchemyError('fake save failure')):
            raw, headers = self.multipart([('title', 'Database down')])
            self.assert_error(
                self.request('POST', f"/launches/{self.fixture.run['id']}/materials",
                             raw=raw, headers=headers),
                503, 'MATERIAL_SAVE_FAILED', context=None)
        self.assertEqual(self.count(StoredFile), 0)
        self.assertEqual(self.fixture.storage.objects, {})

        with patch.object(self.fixture.journal, 'create', side_effect=JournalError('fake journal failure')):
            raw, headers = self.multipart([('title', 'Journal down')])
            self.assert_error(
                self.request('POST', f"/launches/{self.fixture.run['id']}/materials",
                             raw=raw, headers=headers),
                503, 'FILE_JOURNAL_UNAVAILABLE', context=None)
        self.assertEqual(self.count(StoredFile), 0)
        self.assertEqual(self.fixture.storage.objects, {})

    def test_upload_journal_is_empty_after_successful_lifecycle(self):
        material = self.upload_material(title='Lifecycle')
        self.assertEqual(self.fixture.journal.pending(), [])
        self.assertEqual(self.replace_material_file(material['id'])[0], 200)
        self.assertEqual(self.fixture.journal.pending(), [])
        self.assert_delete_message(self.request('DELETE', f"/materials/{material['id']}"))
        self.assertEqual(self.fixture.journal.pending(), [])
        self.assertEqual(self.fixture.storage.objects, {})


class MaterialListAndGetTests(ZoneTestCase):
    def test_list_returns_position_then_id_order(self):
        last = self.upload_material(title='Last', position=2)
        first = self.upload_material(title='First', position=0)
        same = self.upload_material(title='Same', position=2)

        status, headers, body = self.request(
            'GET', f"/launches/{self.fixture.run['id']}/materials")

        self.assertEqual(status, 200)
        self.assertEqual(headers['content-type'], 'application/json')
        self.assertEqual(list(body), [str(first['id']), str(last['id']), str(same['id'])])
        for value in body.values():
            self.assert_fields(value, MATERIAL_FIELDS)
        self.assertEqual(body[str(first['id'])]['title'], 'First')

    def test_list_empty_and_foreign_or_missing_launch(self):
        empty = self.request('GET', f"/launches/{self.fixture.target['id']}/materials")
        self.assertEqual(empty[0], 200)
        self.assertEqual(empty[2], {})
        for launch_id in (self.fixture.other_run['id'], 999999):
            with self.subTest(launch_id=launch_id):
                self.assert_error(self.request('GET', f'/launches/{launch_id}/materials'),
                                  404, 'LAUNCH_NOT_FOUND', context=None)

    def test_get_returns_material_response(self):
        created = self.upload_material(title='Readable', position=7, kind='assignment')

        status, _, body = self.request('GET', f"/materials/{created['id']}")

        self.assertEqual(status, 200)
        self.assertEqual(body, created)

    def test_get_foreign_or_missing_material_is_404(self):
        foreign = self.foreign_material()
        for material_id in (foreign.id, 999999):
            with self.subTest(material_id=material_id):
                self.assert_error(self.request('GET', f'/materials/{material_id}'),
                                  404, 'MATERIAL_NOT_FOUND', context=None)


class MaterialPatchTests(ZoneTestCase):
    def test_patch_replaces_fields_and_detaches_section(self):
        section = self.section(title='Section')
        created = self.upload_material(title='Original', section_id=section['id'], kind='other',
                                       position=1)
        path = f"/materials/{created['id']}"

        status, _, edited = self.request(
            'PATCH', path, body={'title': 'Edited', 'kind': 'plan', 'position': 5,
                                 'description': 'Описание'})
        self.assertEqual(status, 200, edited)
        self.assert_material(edited, self.fixture.run['id'], 'Edited', kind='plan', position=5,
                             section_id=section['id'])
        self.assertEqual(edited['description'], 'Описание')

        status, _, detached = self.request('PATCH', path, body={'section_id': None, 'description': None})
        self.assertEqual(status, 200, detached)
        self.assertIsNone(detached['section_id'])
        self.assertIsNone(detached['description'])
        self.assertEqual(self.request('GET', path)[2], detached)

    def test_patch_with_empty_body_changes_nothing(self):
        created = self.upload_material(title='Stable')
        status, _, body = self.request('PATCH', f"/materials/{created['id']}", body={})
        self.assertEqual(status, 200, body)
        self.assertEqual(body, created)

    def test_patch_rejects_null_required_and_unknown_fields(self):
        created = self.upload_material(title='Stable')
        path = f"/materials/{created['id']}"
        cases = [
            ({'title': None}, ['body', 'title'], 'value_error'),
            ({'kind': None}, ['body', 'kind'], 'value_error'),
            ({'position': None}, ['body', 'position'], 'value_error'),
            ({'title': ''}, ['body', 'title'], 'string_too_short'),
            ({'kind': 'unknown'}, ['body', 'kind'], 'enum'),
            ({'position': -1}, ['body', 'position'], 'greater_than_equal'),
            ({'section_id': 0}, ['body', 'section_id'], 'greater_than_equal'),
            ({'stored_file_id': 1}, ['body', 'stored_file_id'], 'extra_forbidden'),
        ]
        for payload, loc, error_type in cases:
            with self.subTest(payload=payload):
                self.assert_validation_error(self.request('PATCH', path, body=payload), loc, error_type)
        self.assertEqual(self.request('GET', path)[2], created)

    def test_patch_missing_foreign_or_other_launch_section_is_404(self):
        created = self.upload_material(title='Stable')
        self.assert_error(self.request('PATCH', '/materials/999999', body={'title': 'X'}),
                          404, 'MATERIAL_NOT_FOUND', context=None)
        foreign = self.foreign_material()
        self.assert_error(self.request('PATCH', f'/materials/{foreign.id}', body={'title': 'X'}),
                          404, 'MATERIAL_NOT_FOUND', context=None)
        other_launch_section = self.section(self.fixture.target['id'], title='Other launch')
        response = self.request('PATCH', f"/materials/{created['id']}",
                                body={'section_id': other_launch_section['id']})
        self.assert_error(response, 404, 'SECTION_NOT_FOUND_IN_LAUNCH', field='section_id', context=None)
        self.assertEqual(self.request('GET', f"/materials/{created['id']}")[2], created)

    def test_patch_material_with_linked_notes_cannot_move_section(self):
        section = self.section(title='First')
        other = self.section(title='Second', position=1)
        created = self.upload_material(title='Linked', section_id=section['id'])
        self.note(material_id=created['id'], section_id=section['id'], title='Linked note')

        for payload in ({'section_id': other['id']}, {'section_id': None}):
            with self.subTest(payload=payload):
                response = self.request('PATCH', f"/materials/{created['id']}", body=payload)
                self.assert_error(response, 409, 'MATERIAL_SECTION_HAS_NOTES',
                                  field='section_id', context=None)
        self.assertEqual(self.request('GET', f"/materials/{created['id']}")[2], created)

    def test_patch_related_data_conflict_is_409(self):
        created = self.upload_material(title='Stable')
        with patch.object(runtime.MaterialRepository, 'edit_material',
                          side_effect=IntegrityError('fake', {}, Exception('internal'))):
            response = self.request('PATCH', f"/materials/{created['id']}", body={'title': 'Conflict'})

        self.assert_error(response, 409, 'RELATED_DATA_CHANGED', context=None)
        self.assertEqual(self.request('GET', f"/materials/{created['id']}")[2], created)


class MaterialCopyTests(ZoneTestCase):
    def test_copy_creates_material_in_same_module_target_launch(self):
        created = self.upload_material(title='Source', kind='reading', position=2)
        target_section = self.section(self.fixture.target['id'], title='Target section')

        status, _, copied = self.request(
            'POST', f"/materials/{created['id']}/copy", body={'launch_id': self.fixture.target['id']})

        self.assertEqual(status, 201, copied)
        self.assert_material(copied, self.fixture.target['id'], 'Source', kind='reading',
                             position=0, copied_from_material_id=created['id'])
        self.assertEqual(copied['stored_file_id'], created['stored_file_id'])
        self.assertEqual(len(self.fixture.storage.objects), 1)

        status, _, placed = self.request(
            'POST', f"/materials/{created['id']}/copy",
            body={'launch_id': self.fixture.target['id'], 'section_id': target_section['id'],
                  'position': 3})
        self.assertEqual(status, 201, placed)
        self.assertEqual(placed['section_id'], target_section['id'])
        self.assertEqual(placed['position'], 3)
        self.assertEqual(placed['copied_from_material_id'], created['id'])

    def test_copy_rejects_same_launch_and_cross_module(self):
        created = self.upload_material(title='Source')
        same = self.request('POST', f"/materials/{created['id']}/copy",
                            body={'launch_id': self.fixture.run['id']})
        self.assert_error(same, 400, 'SAME_LAUNCH_COPY', field='launch_id', context=None)

        status, _, other_module = self.request(
            'POST', '/modules', body={'title': 'Other module', 'description': ''})
        self.assertEqual(status, 201, other_module)
        status, _, other_launch = self.request(
            'POST', f"/modules/{other_module['id']}/launches",
            body={'title': 'Other launch', 'year': 2030, 'semester': 'Осень'})
        self.assertEqual(status, 201, other_launch)
        cross = self.request('POST', f"/materials/{created['id']}/copy",
                             body={'launch_id': other_launch['id']})
        self.assert_error(cross, 400, 'CROSS_MODULE_COPY', field='launch_id', context=None)
        self.assertEqual(self.count(Material), 1)

    def test_copy_missing_foreign_targets_and_wrong_section_are_404(self):
        created = self.upload_material(title='Source')
        foreign = self.foreign_material()
        source_launch_section = self.section(title='Source section')
        cases = [
            ('/materials/999999/copy', {'launch_id': self.fixture.target['id']},
             'MATERIAL_NOT_FOUND', None),
            (f'/materials/{foreign.id}/copy', {'launch_id': self.fixture.target['id']},
             'MATERIAL_NOT_FOUND', None),
            (f"/materials/{created['id']}/copy", {'launch_id': 999999},
             'LAUNCH_NOT_FOUND', None),
            (f"/materials/{created['id']}/copy", {'launch_id': self.fixture.other_run['id']},
             'LAUNCH_NOT_FOUND', None),
            (f"/materials/{created['id']}/copy",
             {'launch_id': self.fixture.target['id'], 'section_id': source_launch_section['id']},
             'SECTION_NOT_FOUND_IN_TARGET_LAUNCH', 'section_id'),
        ]
        for path, payload, code, field in cases:
            with self.subTest(code=code, payload=payload):
                self.assert_error(self.request('POST', path, body=payload),
                                  404, code, field=field, context=None)
        self.assertEqual(self.count(Material), 2)

    def test_copy_of_file_pending_deletion_is_409(self):
        created = self.upload_material(title='Source')
        stored = self.fixture.db.get(StoredFile, created['stored_file_id'])
        stored.deletion_pending = True
        self.fixture.db.commit()

        response = self.request('POST', f"/materials/{created['id']}/copy",
                                body={'launch_id': self.fixture.target['id']})

        self.assert_error(response, 409, 'FILE_UNAVAILABLE_FOR_COPY', context=None)
        self.assertEqual(self.count(Material), 1)

    def test_copy_validates_body_and_reports_related_data_conflict(self):
        created = self.upload_material(title='Source')
        path = f"/materials/{created['id']}/copy"
        for payload, loc, error_type in [
            ({}, ['body', 'launch_id'], 'missing'),
            ({'launch_id': 0}, ['body', 'launch_id'], 'greater_than_equal'),
            ({'launch_id': self.fixture.target['id'], 'title': 'Copy'}, ['body', 'title'],
             'extra_forbidden'),
        ]:
            with self.subTest(payload=payload):
                self.assert_validation_error(self.request('POST', path, body=payload),
                                             loc, error_type)
        with patch.object(runtime.MaterialRepository, 'copy_material',
                          side_effect=IntegrityError('fake', {}, Exception('internal'))):
            self.assert_error(
                self.request('POST', path, body={'launch_id': self.fixture.target['id']}),
                409, 'RELATED_DATA_CHANGED', context=None)
        self.assertEqual(self.count(Material), 1)


class MaterialFileReplacementTests(ZoneTestCase):
    def test_replace_switches_file_and_removes_unshared_old_file(self):
        created = self.upload_material(title='Replaceable')
        old_file_id = created['stored_file_id']
        old_key = self.fixture.db.get(StoredFile, old_file_id).storage_key

        status, _, replaced = self.replace_material_file(created['id'])

        self.assertEqual(status, 200, replaced)
        self.assert_fields(replaced, MATERIAL_FIELDS)
        self.assertEqual(replaced['id'], created['id'])
        self.assertNotEqual(replaced['stored_file_id'], old_file_id)
        self.assertNotIn(old_key, self.fixture.storage.objects)
        self.assert_error(self.request('GET', f'/stored-files/{old_file_id}'), 404, 'FILE_NOT_FOUND')
        self.assertEqual(self.request('GET', f"/stored-files/{replaced['stored_file_id']}")[0], 200)
        self.assertEqual(len(self.fixture.storage.objects), 1)
        self.assert_download(self.request('GET', f"/materials/{created['id']}/download"))

    def test_replace_keeps_old_file_used_by_another_material(self):
        created = self.upload_material(title='Shared')
        old_file_id = created['stored_file_id']
        status, _, copied = self.request(
            'POST', f"/materials/{created['id']}/copy", body={'launch_id': self.fixture.target['id']})
        self.assertEqual(status, 201, copied)

        status, _, replaced = self.replace_material_file(created['id'], filename='new.txt', data=b'new')

        self.assertEqual(status, 200, replaced)
        self.assertNotEqual(replaced['stored_file_id'], old_file_id)
        self.assertEqual(self.request('GET', f'/stored-files/{old_file_id}')[0], 200)
        self.assertEqual(
            self.request('GET', f"/materials/{copied['id']}")[2]['stored_file_id'], old_file_id)
        self.assertEqual(len(self.fixture.storage.objects), 2)

    def test_replace_rejects_invalid_files_and_keeps_original(self):
        created = self.upload_material(title='Replaceable')
        before = dict(self.fixture.storage.objects)

        invalid = self.replace_material_file(
            created['id'], filename='invalid.sql', mime='application/sql', data=b'select 1')
        self.assert_error(invalid, 400, 'UNSUPPORTED_FILE_TYPE', field='file', context=None)

        raw, headers = self.multipart(file=(b'a' * (5 * 1024 * 1024 + 1), 'huge.txt', 'text/plain'))
        response = self.request('PUT', f"/materials/{created['id']}/file", raw=raw, headers=headers)
        self.assert_error(response, 413, 'FILE_TOO_LARGE', field='file', context=None)

        self.assertEqual(self.fixture.storage.objects, before)
        self.assertEqual(self.request('GET', f"/materials/{created['id']}")[2], created)

    def test_replace_cleanup_failure_is_typed_503_with_retry(self):
        created = self.upload_material(title='Replaceable')
        old_file_id = created['stored_file_id']
        self.fixture.storage.delete_error = True

        response = self.replace_material_file(created['id'], filename='new.txt', data=b'new')

        self.assert_error(response, 503, 'REPLACED_FILE_CLEANUP_FAILED',
                          context={'file_id': old_file_id})
        current = self.request('GET', f"/materials/{created['id']}")[2]
        self.assertNotEqual(current['stored_file_id'], old_file_id)
        pending = self.request('GET', f'/stored-files/{old_file_id}')
        self.assertEqual(pending[0], 200)
        self.assertIs(pending[2]['deletion_pending'], True)
        self.fixture.storage.delete_error = False
        self.assert_delete_message(self.request('DELETE', f'/stored-files/{old_file_id}'))
        self.assertEqual(len(self.fixture.storage.objects), 1)

    def test_replace_missing_or_foreign_material_is_404(self):
        foreign = self.foreign_material()
        for material_id in (foreign.id, 999999):
            with self.subTest(material_id=material_id):
                response = self.replace_material_file(material_id)
                self.assert_error(response, 404, 'MATERIAL_NOT_FOUND', context=None)
        self.assertEqual(self.fixture.storage.objects, {})

    def test_replace_missing_file_part_is_validation_422(self):
        created = self.upload_material(title='Replaceable')
        raw, headers = self.multipart([('title', 'No file')], file=None)
        response = self.request('PUT', f"/materials/{created['id']}/file", raw=raw, headers=headers)
        self.assert_validation_error(response, ['body', 'file'], 'missing')
        self.assertEqual(self.request('GET', f"/materials/{created['id']}")[2], created)


class MaterialDownloadTests(ZoneTestCase):
    def test_download_returns_presigned_link_for_owner(self):
        created = self.upload_material(title='Downloadable')
        self.assert_download(self.request('GET', f"/materials/{created['id']}/download"))

    def test_download_missing_or_foreign_material_is_404(self):
        foreign = self.foreign_material()
        for material_id in (foreign.id, 999999):
            with self.subTest(material_id=material_id):
                self.assert_error(self.request('GET', f'/materials/{material_id}/download'),
                                  404, 'MATERIAL_NOT_FOUND', context=None)

    def test_download_errors_cover_pending_object_and_storage_failures(self):
        created = self.upload_material(title='Downloadable')
        path = f"/materials/{created['id']}/download"
        stored = self.fixture.db.get(StoredFile, created['stored_file_id'])
        stored.deletion_pending = True
        self.fixture.db.commit()
        with patch.object(self.fixture.storage, 'get_download_url',
                          wraps=self.fixture.storage.get_download_url) as downloading:
            self.assert_error(self.request('GET', path), 409, 'FILE_DELETION_PENDING', context=None)
            downloading.assert_not_called()

        stored.deletion_pending = False
        self.fixture.db.commit()
        self.fixture.storage.objects.pop(stored.storage_key)
        self.assert_error(self.request('GET', path), 404, 'STORED_OBJECT_NOT_FOUND', context=None)

        self.fixture.storage.objects[stored.storage_key] = (b'Material text', 'text/plain')
        self.fixture.storage.download_error = True
        self.assert_error(self.request('GET', path), 503, 'DOWNLOAD_URL_FAILED', context=None)
        self.fixture.storage.download_error = False

        key = f'materials/misconfigured/{uuid4().hex}.txt'
        wrong_bucket = StoredFile(
            bucket='other-bucket', storage_key=key, original_filename='wrong.txt',
            mime_type='text/plain', size_bytes=1, uploaded_by_id=1)
        self.fixture.db.add(wrong_bucket)
        self.fixture.db.commit()
        material = Material(launch_id=self.fixture.run['id'], stored_file_id=wrong_bucket.id,
                            title='Wrong bucket', kind='other', position=0)
        self.fixture.db.add(material)
        self.fixture.db.commit()
        self.assert_error(self.request('GET', f'/materials/{material.id}/download'),
                          503, 'FILE_STORAGE_NOT_CONFIGURED', context=None)


class MaterialDeleteTests(ZoneTestCase):
    def test_delete_removes_material_and_unshared_file(self):
        created = self.upload_material(title='Doomed')

        self.assert_delete_message(self.request('DELETE', f"/materials/{created['id']}"))

        self.assert_error(self.request('GET', f"/materials/{created['id']}"),
                          404, 'MATERIAL_NOT_FOUND')
        self.assert_error(self.request('GET', f"/stored-files/{created['stored_file_id']}"),
                          404, 'FILE_NOT_FOUND')
        self.assertEqual(self.request('GET', f"/launches/{self.fixture.run['id']}/materials")[2], {})
        self.assertEqual(self.fixture.storage.objects, {})

    def test_delete_keeps_file_shared_with_another_material(self):
        created = self.upload_material(title='Shared')
        status, _, copied = self.request(
            'POST', f"/materials/{created['id']}/copy", body={'launch_id': self.fixture.target['id']})
        self.assertEqual(status, 201, copied)

        self.assert_delete_message(self.request('DELETE', f"/materials/{created['id']}"))

        status, _, stored = self.request('GET', f"/stored-files/{created['stored_file_id']}")
        self.assertEqual(status, 200)
        self.assertIs(stored['deletion_pending'], False)
        self.assert_download(self.request('GET', f"/materials/{copied['id']}/download"))
        self.assertEqual(len(self.fixture.storage.objects), 1)
        self.assert_delete_message(self.request('DELETE', f"/materials/{copied['id']}"))
        self.assertEqual(self.fixture.storage.objects, {})

    def test_delete_cleanup_failure_is_typed_503_and_retry_finishes(self):
        created = self.upload_material(title='Doomed')
        self.fixture.storage.delete_error = True

        response = self.request('DELETE', f"/materials/{created['id']}")

        self.assert_error(response, 503, 'DELETED_MATERIAL_CLEANUP_FAILED',
                          context={'file_id': created['stored_file_id']})
        self.assert_error(self.request('GET', f"/materials/{created['id']}"),
                          404, 'MATERIAL_NOT_FOUND')
        pending = self.request('GET', f"/stored-files/{created['stored_file_id']}")
        self.assertEqual(pending[0], 200)
        self.assertIs(pending[2]['deletion_pending'], True)
        self.assert_error(self.request('GET', f"/stored-files/{created['stored_file_id']}/download"),
                          409, 'FILE_DELETION_PENDING', context=None)
        self.fixture.storage.delete_error = False
        self.assert_delete_message(
            self.request('DELETE', f"/stored-files/{created['stored_file_id']}"))
        self.assertEqual(self.fixture.storage.objects, {})

    def test_delete_foreign_or_missing_material_is_404(self):
        foreign = self.foreign_material()
        for material_id in (foreign.id, 999999):
            with self.subTest(material_id=material_id):
                self.assert_error(self.request('DELETE', f'/materials/{material_id}'),
                                  404, 'MATERIAL_NOT_FOUND', context=None)
        self.fixture.db.expire_all()
        self.assertIsNotNone(self.fixture.db.get(Material, foreign.id))

    def test_delete_related_data_conflict_is_409(self):
        created = self.upload_material(title='Doomed')
        with patch.object(runtime.MaterialRepository, 'delete_material',
                          side_effect=IntegrityError('fake', {}, Exception('internal'))):
            response = self.request('DELETE', f"/materials/{created['id']}")

        self.assert_error(response, 409, 'RELATED_DATA_CHANGED', context=None)
        self.assertEqual(self.request('GET', f"/materials/{created['id']}")[2], created)


class StoredFileListAndGetTests(ZoneTestCase):
    def test_list_returns_only_own_files_ordered_by_id(self):
        first = self.upload_material(title='First')
        second = self.upload_material(title='Second')
        foreign_file_id = self.insert_stored_file(user_id=2)

        status, headers, body = self.request('GET', '/stored-files')

        self.assertEqual(status, 200)
        self.assertEqual(headers['content-type'], 'application/json')
        expected = sorted((first['stored_file_id'], second['stored_file_id']))
        self.assertEqual(list(body), [str(file_id) for file_id in expected])
        self.assertNotIn(str(foreign_file_id), body)
        for value in body.values():
            self.assert_fields(value, STORED_FILE_FIELDS)
            self.assertEqual(value['uploaded_by_id'], 1)

    def test_get_returns_metadata_without_storage_columns(self):
        created = self.upload_material(title='Metadata')

        status, headers, body = self.request('GET', f"/stored-files/{created['stored_file_id']}")

        self.assertEqual(status, 200)
        self.assertEqual(headers['content-type'], 'application/json')
        self.assert_fields(body, STORED_FILE_FIELDS)
        self.assertNotIn('storage_key', body)
        self.assertNotIn('bucket', body)
        self.assertEqual(body['original_filename'], 'material.txt')
        self.assertEqual(body['mime_type'], 'text/plain')

    def test_get_missing_or_foreign_file_is_404(self):
        foreign_file_id = self.insert_stored_file(user_id=2)
        for file_id in (foreign_file_id, 999999):
            with self.subTest(file_id=file_id):
                self.assert_error(self.request('GET', f'/stored-files/{file_id}'),
                                  404, 'FILE_NOT_FOUND', context=None)


class StoredFileReindexTests(ZoneTestCase):
    def test_reindex_resets_failed_file_to_pending(self):
        created = self.upload_material(title='Reindexable')
        stored = self.fixture.db.get(StoredFile, created['stored_file_id'])
        stored.indexing_status = FileIndexStatus.failed
        stored.indexing_error_code = 'INDEX_INVALID_FILE'
        stored.indexed_at = datetime(2026, 1, 1, 12, 0, 0)
        self.fixture.db.commit()

        status, headers, body = self.request(
            'POST', f"/stored-files/{created['stored_file_id']}/reindex")

        self.assertEqual(status, 202, body)
        self.assertEqual(headers['content-type'], 'application/json')
        self.assert_fields(body, STORED_FILE_FIELDS)
        self.assertEqual(body['indexing_status'], 'pending')
        self.assertIsNone(body['indexing_error_code'])
        self.assertIsNone(body['indexed_at'])
        self.assertEqual(self.request('GET', f"/stored-files/{created['stored_file_id']}")[2], body)

    def test_reindex_missing_or_foreign_file_is_404(self):
        foreign_file_id = self.insert_stored_file(user_id=2)
        for file_id in (foreign_file_id, 999999):
            with self.subTest(file_id=file_id):
                self.assert_error(self.request('POST', f'/stored-files/{file_id}/reindex'),
                                  404, 'FILE_NOT_FOUND', context=None)

    def test_reindex_rejects_deletion_pending_and_processing_files(self):
        created = self.upload_material(title='Reindexable')
        path = f"/stored-files/{created['stored_file_id']}/reindex"
        stored = self.fixture.db.get(StoredFile, created['stored_file_id'])

        stored.deletion_pending = True
        self.fixture.db.commit()
        self.assert_error(self.request('POST', path), 409, 'FILE_DELETION_PENDING', context=None)

        stored.deletion_pending = False
        stored.indexing_status = FileIndexStatus.processing
        self.fixture.db.commit()
        self.assert_error(self.request('POST', path), 409, 'INDEX_ALREADY_PROCESSING', context=None)
        self.fixture.db.expire_all()
        self.assertEqual(self.fixture.db.get(StoredFile, created['stored_file_id']).indexing_status,
                         FileIndexStatus.processing)


class StoredFileDownloadTests(ZoneTestCase):
    def test_download_returns_presigned_link(self):
        created = self.upload_material(title='Downloadable')
        self.assert_download(self.request('GET', f"/stored-files/{created['stored_file_id']}/download"))

    def test_download_missing_object_and_misconfigured_bucket(self):
        created = self.upload_material(title='Downloadable')
        stored = self.fixture.db.get(StoredFile, created['stored_file_id'])
        self.fixture.storage.objects.pop(stored.storage_key)
        self.assert_error(self.request('GET', f"/stored-files/{stored.id}/download"),
                          404, 'STORED_OBJECT_NOT_FOUND', context=None)

        wrong_bucket_file_id = self.insert_stored_file(bucket='other-bucket')
        self.assert_error(self.request('GET', f'/stored-files/{wrong_bucket_file_id}/download'),
                          503, 'FILE_STORAGE_NOT_CONFIGURED', context=None)

    def test_download_missing_or_foreign_file_is_404(self):
        foreign_file_id = self.insert_stored_file(user_id=2)
        for file_id in (foreign_file_id, 999999):
            with self.subTest(file_id=file_id):
                self.assert_error(self.request('GET', f'/stored-files/{file_id}/download'),
                                  404, 'FILE_NOT_FOUND', context=None)


class StoredFileDeleteTests(ZoneTestCase):
    def test_delete_unused_file_two_phase_and_repeat_is_404(self):
        file_id = self.insert_stored_file()

        self.assert_delete_message(self.request('DELETE', f'/stored-files/{file_id}'))

        self.assertIsNone(self.fixture.db.get(StoredFile, file_id))
        self.assertEqual(self.fixture.storage.objects, {})
        self.assert_error(self.request('DELETE', f'/stored-files/{file_id}'),
                          404, 'FILE_NOT_FOUND')

    def test_delete_in_use_file_is_409(self):
        created = self.upload_material(title='In use')

        response = self.request('DELETE', f"/stored-files/{created['stored_file_id']}")

        self.assert_error(response, 409, 'FILE_IN_USE', context=None)
        self.assertIsNotNone(self.fixture.db.get(StoredFile, created['stored_file_id']))
        self.assertEqual(len(self.fixture.storage.objects), 1)
        self.assertEqual(self.request('GET', f"/materials/{created['id']}")[2], created)

    def test_delete_storage_failure_leaves_pending_record_and_retry_finishes(self):
        file_id = self.insert_stored_file()
        self.fixture.storage.delete_error = True

        response = self.request('DELETE', f'/stored-files/{file_id}')

        self.assert_error(response, 503, 'STORAGE_DELETION_PENDING', context=None)
        pending = self.request('GET', f'/stored-files/{file_id}')
        self.assertEqual(pending[0], 200)
        self.assertIs(pending[2]['deletion_pending'], True)
        self.assertEqual(len(self.fixture.storage.objects), 1)
        self.assert_error(self.request('GET', f'/stored-files/{file_id}/download'),
                          409, 'FILE_DELETION_PENDING', context=None)
        self.fixture.storage.delete_error = False
        self.assert_delete_message(self.request('DELETE', f'/stored-files/{file_id}'))
        self.assertIsNone(self.fixture.db.get(StoredFile, file_id))
        self.assertEqual(self.fixture.storage.objects, {})

    def test_delete_foreign_or_missing_file_is_404(self):
        foreign_file_id = self.insert_stored_file(user_id=2)
        for file_id in (foreign_file_id, 999999):
            with self.subTest(file_id=file_id):
                self.assert_error(self.request('DELETE', f'/stored-files/{file_id}'),
                                  404, 'FILE_NOT_FOUND', context=None)
        self.assertIsNotNone(self.fixture.db.get(StoredFile, foreign_file_id))


class AuthenticationContractTests(ZoneTestCase):
    def test_section_operations_require_authentication(self):
        created = self.section(title='Protected')
        self.drop_auth()
        requests = [
            ('POST', f"/launches/{self.fixture.run['id']}/sections", {'title': 'Anonymous'}),
            ('GET', f"/launches/{self.fixture.run['id']}/sections", None),
            ('GET', f"/sections/{created['id']}", None),
            ('PATCH', f"/sections/{created['id']}", {'title': 'Anonymous'}),
            ('DELETE', f"/sections/{created['id']}", None),
        ]
        for method, path, body in requests:
            with self.subTest(method=method, path=path):
                response = self.request(method, path, body=body)
                self.assert_error(response, 401, 'AUTHENTICATION_REQUIRED', context=None)
                self.assertEqual(response[1]['www-authenticate'], 'Bearer')
        self.restore_auth()
        self.assertEqual(self.request('GET', f"/sections/{created['id']}")[0], 200)

    def test_material_operations_require_authentication(self):
        created = self.upload_material(title='Protected')
        self.drop_auth()
        raw, multipart_headers = self.multipart([('title', 'Anonymous')])
        requests = [
            ('POST', f"/launches/{self.fixture.run['id']}/materials", None, multipart_headers),
            ('GET', f"/launches/{self.fixture.run['id']}/materials", None, None),
            ('GET', f"/materials/{created['id']}", None, None),
            ('PATCH', f"/materials/{created['id']}", {'title': 'Anonymous'}, None),
            ('POST', f"/materials/{created['id']}/copy",
             {'launch_id': self.fixture.target['id']}, None),
            ('PUT', f"/materials/{created['id']}/file", None, multipart_headers),
            ('GET', f"/materials/{created['id']}/download", None, None),
            ('DELETE', f"/materials/{created['id']}", None, None),
        ]
        for method, path, body, headers in requests:
            with self.subTest(method=method, path=path):
                response = self.request(
                    method, path, body=body, raw=raw if headers is not None else None,
                    headers=headers)
                self.assert_error(response, 401, 'AUTHENTICATION_REQUIRED', context=None)
                self.assertEqual(response[1]['www-authenticate'], 'Bearer')
        self.restore_auth()
        self.assertEqual(self.request('GET', f"/materials/{created['id']}")[2], created)

    def test_stored_file_operations_require_authentication(self):
        created = self.upload_material(title='Protected')
        self.drop_auth()
        requests = [
            ('POST', f"/stored-files/{created['stored_file_id']}/reindex", None),
            ('GET', '/stored-files', None),
            ('GET', f"/stored-files/{created['stored_file_id']}", None),
            ('GET', f"/stored-files/{created['stored_file_id']}/download", None),
            ('DELETE', f"/stored-files/{created['stored_file_id']}", None),
        ]
        for method, path, body in requests:
            with self.subTest(method=method, path=path):
                response = self.request(method, path, body=body)
                self.assert_error(response, 401, 'AUTHENTICATION_REQUIRED', context=None)
                self.assertEqual(response[1]['www-authenticate'], 'Bearer')
        self.restore_auth()
        self.assertIsNotNone(self.fixture.db.get(StoredFile, created['stored_file_id']))
        self.assertEqual(len(self.fixture.storage.objects), 1)


class MaterialCopyReconciliationFlowTests(ZoneTestCase):
    def test_copy_launch_then_remove_unselected_copies_flow(self):
        run_id = self.fixture.run['id']
        section = self.section(title='Section', position=1)
        plan = self.upload_material(title='Plan', section_id=section['id'], kind='plan', position=1)
        slides = self.upload_material(title='Slides', section_id=section['id'],
                                      kind='presentation', position=2)
        self.upload_material(title='Feedback', section_id=section['id'], kind='feedback', position=3)
        objects_before = dict(self.fixture.storage.objects)

        status, _, copy = self.request(
            'POST', f'/launches/{run_id}/copy',
            body={'title': 'Copied launch', 'year': 2031, 'semester': 'Весна'})
        self.assertEqual(status, 201, copy)
        self.assertEqual(copy['copied_from_launch_id'], run_id)
        self.assertEqual(self.fixture.storage.objects, objects_before)
        self.assertEqual(self.count(StoredFile), 3)

        status, _, materials = self.request('GET', f"/launches/{copy['id']}/materials")
        self.assertEqual(status, 200)
        copies = {value['copied_from_material_id']: value for value in materials.values()}
        self.assertEqual(set(copies), {plan['id'], slides['id']})
        self.assertEqual(copies[plan['id']]['stored_file_id'], plan['stored_file_id'])
        self.assertEqual(copies[slides['id']]['stored_file_id'], slides['stored_file_id'])
        remapped = {value['section_id'] for value in materials.values()}
        self.assertEqual(len(remapped), 1)
        self.assertNotEqual(remapped.pop(), section['id'])
        self.assertEqual(list(materials), [str(copies[plan['id']]['id']), str(copies[slides['id']]['id'])])

        unselected = copies[slides['id']]
        self.assert_delete_message(self.request('DELETE', f"/materials/{unselected['id']}"))
        self.assert_error(self.request('DELETE', f"/materials/{unselected['id']}"),
                          404, 'MATERIAL_NOT_FOUND')
        status, _, remaining = self.request('GET', f"/launches/{copy['id']}/materials")
        self.assertEqual(status, 200)
        self.assertEqual([value['copied_from_material_id'] for value in remaining.values()],
                         [plan['id']])

        status, _, source_materials = self.request('GET', f'/launches/{run_id}/materials')
        self.assertEqual(status, 200)
        self.assertEqual(len(source_materials), 3)
        self.assert_download(self.request('GET', f"/materials/{plan['id']}/download"))
        self.assert_download(self.request('GET', f"/materials/{slides['id']}/download"))
        self.assertEqual(self.fixture.storage.objects, objects_before)


if __name__ == '__main__':
    unittest.main()
