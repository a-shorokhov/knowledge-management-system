"""HTTP contract tests for the sections/materials/stored-files zone.

Covers the documented section CRUD, library upload validation, JSON material
attachment/replacement, material copy, material and stored-file downloads,
stored-file listing/references/reindex/explicit deletion, and the current
preservation rules for notes and files on material/section deletion.

The suite runs the real ASGI app through the shared client in
tests/test_http_errors_cors.py (which reuses the in-process SQLite fixture from
tests/test_erd.py), so statuses, error envelopes, field sets and ordering are
observed on the wire.
"""

import re
import unittest
from datetime import datetime
from unittest.mock import patch
from uuid import uuid4

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError, SQLAlchemyError

import test_erd as runtime
import test_http_errors_cors as http_runtime
from adapters.file_cleanup_journal import JournalError
from file_samples import SAMPLES
from models.enums import FileIndexStatus
from models.materials import Material
from models.sections import RunSection
from models.stored_files import StoredFile


SECTION_FIELDS = {'id', 'launch_id', 'title', 'description', 'position'}
MATERIAL_FIELDS = {
    'id', 'launch_id', 'section_id', 'stored_file_id', 'file', 'title',
    'description', 'kind', 'position', 'copied_from_material_id',
    'created_at', 'updated_at',
}
SUMMARY_FIELDS = {'id', 'original_filename', 'mime_type', 'size_bytes'}
REFERENCE_FIELDS = {
    'module_id', 'module_title', 'launch_id', 'launch_title', 'material_id',
    'material_title',
}
STORED_FILE_FIELDS = {
    'id', 'original_filename', 'mime_type', 'size_bytes', 'usage_count',
    'uploaded_by_id', 'deletion_pending', 'indexing_status',
    'indexing_error_code', 'indexed_at', 'created_at',
}
DOWNLOAD_FIELDS = {'url', 'expires_in'}
MAX_UPLOAD_SIZE = 26_214_400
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

    def upload_file_response(self, filename='material.txt', mime='text/plain',
                             data=b'Material text', fields=()):
        raw, headers = self.multipart(fields, file=(data, filename, mime))
        return self.request('POST', '/stored-files', raw=raw, headers=headers)

    def upload_file(self, filename='material.txt', mime='text/plain',
                    data=b'Material text'):
        response = self.upload_file_response(filename=filename, mime=mime, data=data)
        status, headers, body = response
        self.assertEqual(status, 201, body)
        self.assertEqual(headers['content-type'], 'application/json')
        return body

    def create_material(self, stored_file_id, launch_id=None, title='Zone material',
                        description=None, section_id=None, kind=None, position=None):
        payload = {'stored_file_id': stored_file_id, 'title': title}
        for name, value in (('description', description), ('section_id', section_id),
                            ('kind', kind), ('position', position)):
            if value is not None:
                payload[name] = value
        status, _, body = self.request(
            'POST', f'/launches/{launch_id or self.fixture.run["id"]}/materials', body=payload)
        self.assertEqual(status, 201, body)
        return body

    def upload_material(self, launch_id=None, title='Zone material', section_id=None, kind=None,
                        description=None, position=None, filename='material.txt',
                        mime='text/plain', data=b'Material text'):
        uploaded = self.upload_file(filename, mime, data)
        return self.create_material(
            uploaded['id'], launch_id=launch_id, title=title, description=description,
            section_id=section_id, kind=kind, position=position)

    def patch_material(self, material_id, payload):
        return self.request('PATCH', f'/materials/{material_id}', body=payload)

    def create_owned_module(self, title='Second module'):
        status, _, body = self.request(
            'POST', '/modules', body={'title': title, 'description': ''})
        self.assertEqual(status, 201, body)
        return body

    def create_launch(self, module_id, title='Launch', year=2030, semester=None, **extra):
        semester = semester or f'spring-{year}'
        status, _, body = self.request(
            'POST', f'/modules/{module_id}/launches',
            body={'title': title, 'year': year, 'semester': semester, **extra})
        self.assertEqual(status, 201, body)
        return body

    def request_as(self, user_id, method, path, body=None, headers=None, raw=None):
        previous = self.app.dependency_overrides.get(runtime.get_current_user)
        self.app.dependency_overrides[runtime.get_current_user] = lambda: {'id': user_id}
        try:
            return self.request(method, path, body=body, headers=headers, raw=raw)
        finally:
            if previous is None:
                self.app.dependency_overrides.pop(runtime.get_current_user, None)
            else:
                self.app.dependency_overrides[runtime.get_current_user] = previous

    def section(self, launch_id=None, title='Zone section', description=None, position=0):
        status, _, body = self.request(
            'POST', f'/launches/{launch_id or self.fixture.run["id"]}/sections',
            body={'title': title, 'description': description, 'position': position})
        self.assertEqual(status, 201, body)
        return body

    def note(self, launch_id=None, material_id=None, section_id=None,
             title='Zone note', content='Text', **extra):
        payload = {'title': title, 'content': content, **extra}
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

    def assert_summary(self, summary, file_id=None, filename=None, mime=None, size=None):
        self.assert_fields(summary, SUMMARY_FIELDS)
        if file_id is not None:
            self.assertEqual(summary['id'], file_id)
        if filename is not None:
            self.assertEqual(summary['original_filename'], filename)
        if mime is not None:
            self.assertEqual(summary['mime_type'], mime)
        if size is not None:
            self.assertEqual(summary['size_bytes'], size)

    def assert_stored_file(self, body, usage_count=0, uploaded_by_id=1, filename=None,
                           mime=None, size=None, deletion_pending=False,
                           indexing_status='pending'):
        self.assert_fields(body, STORED_FILE_FIELDS)
        self.assertEqual(body['usage_count'], usage_count)
        self.assertEqual(body['uploaded_by_id'], uploaded_by_id)
        self.assertIs(body['deletion_pending'], deletion_pending)
        self.assertEqual(body['indexing_status'], indexing_status)
        if filename is not None:
            self.assertEqual(body['original_filename'], filename)
        if mime is not None:
            self.assertEqual(body['mime_type'], mime)
        if size is not None:
            self.assertEqual(body['size_bytes'], size)

    def assert_references(self, body, expected):
        self.assertIsInstance(body, list)
        self.assertEqual(len(body), len(expected), body)
        for actual, wanted in zip(body, expected):
            self.assert_fields(actual, REFERENCE_FIELDS)
            self.assertEqual(actual, wanted)

    def assert_material(self, body, launch_id, title, kind='other', position=0, section_id=None,
                        copied_from_material_id=None, stored_file_id=None):
        self.assert_fields(body, MATERIAL_FIELDS)
        self.assertEqual(body['launch_id'], launch_id)
        self.assertEqual(body['title'], title)
        self.assertEqual(body['kind'], kind)
        self.assertEqual(body['position'], position)
        self.assertEqual(body['section_id'], section_id)
        self.assertEqual(body['copied_from_material_id'], copied_from_material_id)
        self.assertGreater(body['id'], 0)
        self.assertGreater(body['stored_file_id'], 0)
        if stored_file_id is not None:
            self.assertEqual(body['stored_file_id'], stored_file_id)
        self.assert_summary(body['file'], file_id=body['stored_file_id'])
        self.fixture.db.expire_all()
        stored = self.fixture.db.get(StoredFile, body['stored_file_id'])
        if stored is not None:
            self.assert_summary(body['file'], file_id=stored.id,
                                filename=stored.original_filename, mime=stored.mime_type,
                                size=stored.size_bytes)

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
    def test_delete_section_detaches_notes_and_preserves_files(self):
        doomed = self.section(title='Doomed section', description='Desc', position=2)
        kept = self.section(title='Kept section', position=3)
        shared_file = self.upload_file('shared.txt', 'text/plain', b'shared')
        unshared_file = self.upload_file('unshared.txt', 'text/plain', b'unshared')
        kept_file = self.upload_file('kept.txt', 'text/plain', b'kept')
        shared_material = self.create_material(
            shared_file['id'], title='Shared material', section_id=doomed['id'], kind='reading')
        unshared_material = self.create_material(
            unshared_file['id'], title='Unshared material', section_id=doomed['id'], kind='plan')
        kept_material = self.create_material(
            kept_file['id'], title='Kept material', section_id=kept['id'])
        target_material = self.create_material(
            shared_file['id'], launch_id=self.fixture.target['id'], title='Target shared')
        note_fields = {'problem_or_practice': 'Practice', 'proposed_solution': 'Solution',
                       'priority': 'high', 'status': 'in_progress'}
        section_only = self.note(section_id=doomed['id'], title='Section only', content='Keep',
                                 **note_fields)
        section_material = self.note(
            section_id=doomed['id'], material_id=shared_material['id'],
            title='Section and material', content='Keep', **note_fields)
        material_only = self.note(
            material_id=unshared_material['id'], title='Material only', content='Keep',
            **note_fields)
        kept_note = self.note(
            section_id=kept['id'], material_id=kept_material['id'], title='Kept note',
            content='Keep', **note_fields)
        unrelated_note = self.note(title='Unrelated', content='Keep')
        objects_before = dict(self.fixture.storage.objects)
        stored_before = self.count(StoredFile)
        self.fixture.storage.delete_error = True
        with patch.object(self.fixture.storage, 'delete_file',
                          wraps=self.fixture.storage.delete_file) as deletion, \
             patch.object(self.fixture.storage, 'upload_file',
                          wraps=self.fixture.storage.upload_file) as uploading:
            self.assert_delete_message(self.request('DELETE', f"/sections/{doomed['id']}"))
        deletion.assert_not_called()
        uploading.assert_not_called()
        self.assert_error(self.request('GET', f"/sections/{doomed['id']}"),
                          404, 'SECTION_NOT_FOUND')
        for material in (shared_material, unshared_material):
            self.assert_error(self.request('GET', f"/materials/{material['id']}"),
                              404, 'MATERIAL_NOT_FOUND')
        self.assertEqual(self.request('GET', f"/sections/{kept['id']}")[2], kept)
        self.assertEqual(self.request('GET', f"/materials/{kept_material['id']}")[2],
                         kept_material)
        self.assertEqual(self.request('GET', f"/materials/{target_material['id']}")[2],
                         target_material)
        self.assertEqual(self.count(RunSection), 1)
        self.assertEqual(self.count(Material), 2)
        self.assertEqual(self.count(StoredFile), stored_before)
        self.assertEqual(self.fixture.storage.objects, objects_before)
        for stored, expected_usage in ((shared_file, 1), (unshared_file, 0), (kept_file, 1)):
            status, _, metadata = self.request('GET', f"/stored-files/{stored['id']}")
            self.assertEqual(status, 200, metadata)
            self.assert_stored_file(metadata, usage_count=expected_usage,
                                    filename=stored['original_filename'], deletion_pending=False)
            self.assert_download(self.request('GET', f"/stored-files/{stored['id']}/download"))
        self.assert_download(self.request('GET', f"/materials/{kept_material['id']}/download"))
        self.assert_download(self.request('GET', f"/materials/{target_material['id']}/download"))
        self.assert_error(
            self.request('GET', f"/materials/{shared_material['id']}/download"),
            404, 'MATERIAL_NOT_FOUND')
        self.assertEqual(self.fixture.journal.pending(), [])
        for original, expected_section, expected_material in (
            (section_only, None, None),
            (section_material, None, None),
            (material_only, None, None),
            (kept_note, kept['id'], kept_material['id']),
            (unrelated_note, None, None),
        ):
            status, _, saved = self.request('GET', f"/notes/{original['id']}")
            self.assertEqual(status, 200, saved)
            for name in ('launch_id', 'author_id', 'title', 'content',
                         'problem_or_practice', 'proposed_solution', 'priority', 'status'):
                self.assertEqual(saved[name], original[name])
            self.assertEqual(saved['section_id'], expected_section)
            self.assertEqual(saved['material_id'], expected_material)
            self.assertEqual(saved['created_at'], original['created_at'])
        listed = self.request('GET', f"/launches/{self.fixture.run['id']}/notes")[2]
        for original in (section_only, section_material, material_only, kept_note,
                         unrelated_note):
            self.assertIn(str(original['id']), listed)
            self.assertEqual(listed[str(original['id'])],
                             self.request('GET', f"/notes/{original['id']}")[2])
        target_section = self.section(self.fixture.target['id'], title='Target section')
        self.assert_error(
            self.request('PATCH', f"/notes/{section_material['id']}",
                         body={'section_id': target_section['id']}),
            404, 'SECTION_NOT_FOUND_IN_LAUNCH', field='section_id')
        preserved = self.request('GET', f"/notes/{section_material['id']}")[2]
        self.assertIsNone(preserved['section_id'])

    def test_delete_foreign_or_missing_section_is_404(self):
        foreign = self.foreign_section()
        with patch.object(self.fixture.storage, 'delete_file',
                          wraps=self.fixture.storage.delete_file) as deletion:
            for section_id in (foreign.id, 999999):
                with self.subTest(section_id=section_id):
                    self.assert_error(self.request('DELETE', f'/sections/{section_id}'),
                                      404, 'SECTION_NOT_FOUND', context=None)
        deletion.assert_not_called()
        self.fixture.db.expire_all()
        self.assertIsNotNone(self.fixture.db.get(RunSection, foreign.id))
        self.assertEqual(self.fixture.storage.objects, {})

    def test_delete_related_data_and_database_failures_are_typed(self):
        created = self.section(title='Doomed')
        material = self.create_material(
            self.upload_file('doomed.txt', 'text/plain', b'doomed')['id'],
            title='Doomed material', section_id=created['id'])
        note = self.note(section_id=created['id'], material_id=material['id'],
                         title='Doomed note')
        objects_before = dict(self.fixture.storage.objects)
        with patch.object(self.fixture.storage, 'delete_file',
                          wraps=self.fixture.storage.delete_file) as deletion:
            with patch.object(runtime.SectionRepository, 'delete_section',
                              side_effect=IntegrityError('fake', {}, Exception('internal'))):
                self.assert_error(self.request('DELETE', f"/sections/{created['id']}"),
                                  409, 'RELATED_DATA_CHANGED', context=None)
            with patch.object(runtime.SectionRepository, 'delete_section',
                              side_effect=SQLAlchemyError('fake deletion failure')):
                self.assert_error(self.request('DELETE', f"/sections/{created['id']}"),
                                  503, 'CONTENT_DELETION_FAILED', context=None)
        deletion.assert_not_called()
        self.assertEqual(self.request('GET', f"/sections/{created['id']}")[2], created)
        self.assertEqual(self.request('GET', f"/materials/{material['id']}")[2], material)
        self.assertEqual(self.request('GET', f"/notes/{note['id']}")[2], note)
        self.assertEqual(self.fixture.storage.objects, objects_before)


class StoredFileUploadTests(ZoneTestCase):
    def test_upload_registers_owned_unused_file(self):
        first = self.upload_file('library.txt', 'text/plain', b'Library bytes')
        self.assert_stored_file(first, usage_count=0, filename='library.txt',
                                mime='text/plain', size=len(b'Library bytes'))
        self.assertNotIn('storage_key', first)
        self.assertNotIn('bucket', first)
        self.assertIsNone(first['indexing_error_code'])
        self.assertIsNone(first['indexed_at'])
        self.fixture.db.expire_all()
        row = self.fixture.db.get(StoredFile, first['id'])
        self.assertIsNotNone(row)
        self.assertEqual(row.uploaded_by_id, 1)
        self.assertEqual(row.bucket, S3_BUCKET)
        self.assertRegex(row.storage_key, r'^materials/[0-9a-f]{32}/library\.txt$')
        self.assertEqual(self.fixture.storage.objects[row.storage_key],
                         (b'Library bytes', 'text/plain'))
        self.assertEqual(self.count(Material), 0)
        self.assertEqual(self.count(StoredFile), 1)

        status, _, fetched = self.request('GET', f"/stored-files/{first['id']}")
        self.assertEqual(status, 200)
        self.assert_stored_file(fetched, usage_count=0, filename='library.txt',
                                mime='text/plain', size=len(b'Library bytes'))
        self.assertEqual(fetched, first)
        status, _, listing = self.request('GET', '/stored-files')
        self.assertEqual(status, 200)
        self.assertEqual(list(listing), [str(first['id'])])
        self.assertEqual(listing[str(first['id'])], first)
        self.assertEqual(self.request_as(2, 'GET', '/stored-files')[2], {})
        downloaded = self.assert_download(
            self.request('GET', f"/stored-files/{first['id']}/download"))
        self.assertIn(row.storage_key, downloaded['url'])

        second = self.upload_file('library.txt', 'text/plain', b'Other bytes')
        self.assertNotEqual(second['id'], first['id'])
        self.assert_stored_file(second, usage_count=0, filename='library.txt',
                                mime='text/plain', size=len(b'Other bytes'))
        self.fixture.db.expire_all()
        second_row = self.fixture.db.get(StoredFile, second['id'])
        self.assertRegex(second_row.storage_key, r'^materials/[0-9a-f]{32}/library\.txt$')
        self.assertNotEqual(second_row.storage_key, row.storage_key)
        self.assertEqual(len(self.fixture.storage.objects), 2)
        status, _, listing = self.request('GET', '/stored-files')
        self.assertEqual(status, 200)
        self.assertEqual(sorted(listing), sorted([str(first['id']), str(second['id'])]))
        for body in listing.values():
            self.assert_fields(body, STORED_FILE_FIELDS)
            self.assertEqual(body['uploaded_by_id'], 1)
            self.assertEqual(body['usage_count'], 0)
        self.assertEqual(self.count(Material), 0)

    def test_upload_accepts_supported_fixtures_and_normalizes_names(self):
        expected_rows = 0
        for mime, (filename, data) in SAMPLES.items():
            with self.subTest(mime=mime):
                body = self.upload_file(filename, mime, data)
                expected_rows += 1
                self.assert_stored_file(body, usage_count=0, filename=filename, mime=mime,
                                        size=len(data))
                self.fixture.db.expire_all()
                row = self.fixture.db.get(StoredFile, body['id'])
                self.assertRegex(
                    row.storage_key,
                    rf'^materials/[0-9a-f]{{32}}/{re.escape(filename)}$')
                self.assertEqual(self.fixture.storage.objects[row.storage_key], (data, mime))
        normalized = self.upload_file('../nested/My.TXT', 'text/plain', b'text')
        expected_rows += 1
        self.assert_stored_file(normalized, usage_count=0, filename='My.TXT', mime='text/plain')
        backslash = self.upload_file('C:\\folder\\Note.TXT', 'text/plain', b'text')
        expected_rows += 1
        self.assert_stored_file(backslash, usage_count=0, filename='Note.TXT', mime='text/plain')
        jpeg_name, jpeg_data = SAMPLES['image/jpeg']
        uppercase = self.upload_file('PHOTO.JPEG', 'image/jpeg', jpeg_data)
        expected_rows += 1
        self.assert_stored_file(uppercase, usage_count=0, filename='PHOTO.JPEG',
                                mime='image/jpeg', size=len(jpeg_data))
        self.assertEqual(self.count(StoredFile), expected_rows)
        self.assertEqual(self.count(Material), 0)
        self.assertEqual(len(self.fixture.storage.objects), expected_rows)
        self.assertEqual(self.fixture.journal.pending(), [])

    def test_upload_rejects_invalid_part_and_size(self):
        invalid_files = [
            (('application/sql', 'material.sql', b'select 1'), 'UNSUPPORTED_FILE_TYPE'),
            (('text/plain; charset=utf-8', 'material.txt', b'text'),
             'UNSUPPORTED_FILE_TYPE'),
            (('application/octet-stream', 'material.txt', b'text'),
             'UNSUPPORTED_FILE_TYPE'),
            (('text/plain', '', b'text'), 'INVALID_FILENAME'),
            (('text/plain', '.', b'text'), 'INVALID_FILENAME'),
            (('text/plain', '..', b'text'), 'INVALID_FILENAME'),
            (('text/plain', '../..', b'text'), 'INVALID_FILENAME'),
            (('text/plain', 'bad\x01name.txt', b'text'), 'INVALID_FILENAME'),
            (('text/plain', 'bad\x7fname.txt', b'text'), 'INVALID_FILENAME'),
            (('text/plain', 'a' * 252 + '.txt', b'text'), 'INVALID_FILENAME'),
            (('text/plain', '😀' * 248 + '.txt', b'text'), 'FILENAME_TOO_LONG'),
            (('text/plain', 'material.exe', b'text'), 'FILE_EXTENSION_MISMATCH'),
            (('image/png', 'test.jpg', SAMPLES['image/png'][1]),
             'FILE_EXTENSION_MISMATCH'),
            (('text/plain', 'empty.txt', b''), 'EMPTY_FILE'),
            (('image/png', 'bad.png', b'not-a-png'), 'INVALID_FILE_CONTENT'),
            (('application/pdf', 'bad.pdf', b'MZ\x90\x00' + b'\x00' * 128),
             'INVALID_FILE_CONTENT'),
            (('text/plain', 'binary.txt', b'a\x00b'), 'INVALID_FILE_CONTENT'),
        ]
        for (mime, filename, data), code in invalid_files:
            with self.subTest(code=code, filename=filename):
                response = self.upload_file_response(filename, mime, data)
                self.assert_error(response, 400, code, field='file', context=None)
        self.assertEqual(self.count(StoredFile), 0)
        self.assertEqual(self.count(Material), 0)
        self.assertEqual(self.fixture.storage.objects, {})
        self.assertEqual(self.fixture.journal.pending(), [])

        raw, headers = self.multipart([('title', 'No file')], file=None)
        response = self.request('POST', '/stored-files', raw=raw, headers=headers)
        self.assert_validation_error(response, ['body', 'file'], 'missing')
        raw, headers = self.multipart(
            [('title', 'Unexpected field')],
            file=(b'text', 'unexpected.txt', 'text/plain'))
        response = self.request('POST', '/stored-files', raw=raw, headers=headers)
        self.assert_validation_error(response, ['body', 'title'], 'extra_forbidden')
        self.assertEqual(self.count(StoredFile), 0)
        self.assertEqual(self.fixture.storage.objects, {})
        self.assertEqual(self.fixture.journal.pending(), [])

        response = self.request('POST', '/stored-files', raw=b'garbage',
                                headers={'Content-Type': 'multipart/form-data'})
        status, headers, body = response
        self.assertEqual(status, 400, body)
        self.assertEqual(headers['content-type'], 'application/json')
        self.assertEqual(set(body), {'detail'})
        self.assertIsInstance(body['detail'], str)
        self.assertEqual(self.count(StoredFile), 0)
        self.assertEqual(self.fixture.storage.objects, {})
        self.assertEqual(self.fixture.journal.pending(), [])

        max_data = b'a' * MAX_UPLOAD_SIZE
        maximum = self.upload_file('max.txt', 'text/plain', max_data)
        self.assert_stored_file(maximum, usage_count=0, filename='max.txt',
                                mime='text/plain', size=MAX_UPLOAD_SIZE)
        max_objects = dict(self.fixture.storage.objects)
        self.assertEqual(len(next(iter(max_objects.values()))[0]), MAX_UPLOAD_SIZE)
        self.assertEqual(self.fixture.journal.pending(), [])
        over = self.upload_file_response(
            'too-big.txt', 'text/plain', b'a' * (MAX_UPLOAD_SIZE + 1))
        self.assert_error(over, 413, 'FILE_TOO_LARGE', field='file', context=None)
        self.assertEqual(self.count(StoredFile), 1)
        self.assertEqual(self.fixture.storage.objects, max_objects)
        self.assertEqual(self.fixture.journal.pending(), [])

    def test_upload_rejects_malformed_multipart_with_transport_400(self):
        response = self.request('POST', '/stored-files', raw=b'garbage',
                                headers={'Content-Type': 'multipart/form-data'})
        status, headers, body = response
        self.assertEqual(status, 400, body)
        self.assertEqual(headers['content-type'], 'application/json')
        self.assertEqual(set(body), {'detail'})
        self.assertIsInstance(body['detail'], str)
        self.assertEqual(self.count(StoredFile), 0)
        self.assertEqual(self.fixture.storage.objects, {})
        self.assertEqual(self.fixture.journal.pending(), [])

    def test_upload_without_file_part_is_validation_422(self):
        raw, headers = self.multipart([], file=None)
        response = self.request('POST', '/stored-files', raw=raw, headers=headers)
        self.assert_validation_error(response, ['body', 'file'], 'missing')
        self.assertEqual(self.count(StoredFile), 0)
        self.assertEqual(self.fixture.storage.objects, {})

    def test_upload_failed_registration_has_typed_outcome(self):
        self.fixture.storage.upload_error = True
        response = self.upload_file_response('fail.txt', 'text/plain', b'fail')
        self.assert_error(response, 503, 'FILE_UPLOAD_FAILED', context=None)
        self.assertEqual(self.count(StoredFile), 0)
        self.assertEqual(self.count(Material), 0)
        self.assertEqual(self.fixture.storage.objects, {})
        self.fixture.storage.upload_error = False

        with patch.object(self.fixture.journal, 'create',
                          side_effect=JournalError('fake journal failure')), \
             patch.object(self.fixture.storage, 'upload_file',
                          wraps=self.fixture.storage.upload_file) as uploading:
            response = self.upload_file_response('journal.txt', 'text/plain', b'journal')
        self.assert_error(response, 503, 'FILE_JOURNAL_UNAVAILABLE', context=None)
        uploading.assert_not_called()
        self.assertEqual(self.count(StoredFile), 0)
        self.assertEqual(self.fixture.storage.objects, {})

        original_flush = self.fixture.db.flush
        original_commit = self.fixture.db.commit

        def fail_new_stored_file():
            if any(isinstance(obj, StoredFile) for obj in self.fixture.db.new):
                raise SQLAlchemyError('fake stored file registration failure')

        def guarded_flush(*args, **kwargs):
            fail_new_stored_file()
            return original_flush(*args, **kwargs)

        def guarded_commit():
            fail_new_stored_file()
            return original_commit()

        with patch.object(self.fixture.db, 'flush', side_effect=guarded_flush), \
             patch.object(self.fixture.db, 'commit', side_effect=guarded_commit), \
             patch.object(self.fixture.storage, 'delete_file',
                          wraps=self.fixture.storage.delete_file) as deletion:
            response = self.upload_file_response('row-fail.txt', 'text/plain', b'row-fail')
        self.assert_error(response, 503, 'FILE_UPLOAD_FAILED', context=None)
        self.assertEqual(self.count(StoredFile), 0)
        self.assertEqual(self.count(Material), 0)
        self.assertEqual(self.fixture.storage.objects, {})
        self.assertGreaterEqual(deletion.call_count, 1)


class MaterialCreateTests(ZoneTestCase):
    def test_json_attach_reuses_file_and_exposes_required_summary(self):
        uploaded = self.upload_file('lecture.txt', 'text/plain', b'Lecture text')
        summary = {name: uploaded[name] for name in SUMMARY_FIELDS}
        section = self.section(title='Section')
        target_section = self.section(self.fixture.target['id'], title='Target section')
        with patch.object(self.fixture.storage, 'upload_file',
                          wraps=self.fixture.storage.upload_file) as uploading, \
             patch.object(self.fixture.storage, 'delete_file',
                          wraps=self.fixture.storage.delete_file) as deleting:
            created = self.create_material(
                uploaded['id'], title='Lecture', description='Описание',
                section_id=section['id'], kind='reading', position=4)
            self.assert_material(created, self.fixture.run['id'], 'Lecture', kind='reading',
                                 position=4, section_id=section['id'])
            self.assertEqual(created['description'], 'Описание')
            self.assertEqual(created['file'], summary)
            kind_materials = {}
            for kind in ('plan', 'presentation', 'assignment', 'reading', 'feedback', 'other'):
                body = self.create_material(uploaded['id'], title=f'Kind {kind}', kind=kind)
                self.assertEqual(body['kind'], kind)
                self.assertEqual(body['file'], summary)
                self.assert_material(body, self.fixture.run['id'], f'Kind {kind}', kind=kind)
                kind_materials[kind] = body
            status, _, stored = self.request('GET', f"/stored-files/{uploaded['id']}")
            self.assertEqual(status, 200)
            self.assert_stored_file(stored, usage_count=1, filename='lecture.txt',
                                    mime='text/plain', size=len(b'Lecture text'))
            self.assertEqual(self.count(StoredFile), 1)
            self.assertEqual(self.count(Material), 7)
            status, _, listed = self.request(
                'GET', f"/launches/{self.fixture.run['id']}/materials")
            self.assertEqual(status, 200)
            self.assertEqual(len(listed), 7)
            for material in listed.values():
                self.assert_fields(material, MATERIAL_FIELDS)
                self.assertEqual(material['file'], summary)
            self.assertEqual(listed[str(created['id'])], created)
            self.assertEqual(self.request('GET', f"/materials/{created['id']}")[2], created)
            status, _, patched = self.patch_material(
                created['id'], {'title': 'Edited', 'kind': 'assignment', 'position': 9})
            self.assertEqual(status, 200, patched)
            self.assert_material(patched, self.fixture.run['id'], 'Edited', kind='assignment',
                                 position=9, section_id=section['id'],
                                 stored_file_id=uploaded['id'])
            self.assertEqual(patched['description'], 'Описание')
            self.assertEqual(patched['file'], summary)
            self.assertEqual(self.request('GET', f"/materials/{created['id']}")[2], patched)
            status, _, copied = self.request(
                'POST', f"/materials/{created['id']}/copy",
                body={'launch_id': self.fixture.target['id'],
                      'section_id': target_section['id'], 'position': 3})
            self.assertEqual(status, 201, copied)
            self.assert_material(copied, self.fixture.target['id'], 'Edited',
                                 kind='assignment', position=3,
                                 section_id=target_section['id'],
                                 copied_from_material_id=created['id'],
                                 stored_file_id=uploaded['id'])
            self.assertEqual(copied['file'], summary)
            self.assertEqual(copied['description'], 'Описание')
            status, _, target_listed = self.request(
                'GET', f"/launches/{self.fixture.target['id']}/materials")
            self.assertEqual(status, 200)
            self.assertEqual(list(target_listed), [str(copied['id'])])
            self.assertEqual(target_listed[str(copied['id'])], copied)
            status, _, stored = self.request('GET', f"/stored-files/{uploaded['id']}")
            self.assertEqual(status, 200)
            self.assert_stored_file(stored, usage_count=2, filename='lecture.txt',
                                    mime='text/plain', size=len(b'Lecture text'))
        uploading.assert_not_called()
        deleting.assert_not_called()
        self.assertEqual(self.count(StoredFile), 1)
        self.assertEqual(len(self.fixture.storage.objects), 1)
        self.assertEqual(self.fixture.journal.pending(), [])

    def test_json_create_defaults_and_boundary_title(self):
        uploaded = self.upload_file('defaults.txt', 'text/plain', b'defaults')
        objects_before = dict(self.fixture.storage.objects)
        for title in ('a', 'b' * 255):
            with self.subTest(length=len(title)):
                body = self.create_material(uploaded['id'], title=title)
                self.assert_material(body, self.fixture.run['id'], title)
                self.assertIsNone(body['description'])
                self.assertIsNone(body['section_id'])
                self.assertEqual(body['file'], {name: uploaded[name] for name in SUMMARY_FIELDS})
        status, _, explicit_null = self.request(
            'POST', f"/launches/{self.fixture.run['id']}/materials",
            body={'stored_file_id': uploaded['id'], 'title': 'Null optional',
                  'description': None, 'section_id': None})
        self.assertEqual(status, 201, explicit_null)
        self.assertIsNone(explicit_null['description'])
        self.assertIsNone(explicit_null['section_id'])
        self.assertEqual(explicit_null['kind'], 'other')
        self.assertEqual(explicit_null['position'], 0)
        self.assertEqual(self.count(Material), 3)
        self.assertEqual(self.count(StoredFile), 1)
        self.assertEqual(self.fixture.storage.objects, objects_before)

    def test_json_create_section_must_belong_to_launch(self):
        uploaded = self.upload_file('section-check.txt', 'text/plain', b'section')
        other_launch_section = self.section(self.fixture.target['id'], title='Other launch')
        with patch.object(self.fixture.storage, 'upload_file',
                          wraps=self.fixture.storage.upload_file) as uploading, \
             patch.object(self.fixture.storage, 'delete_file',
                          wraps=self.fixture.storage.delete_file) as deleting:
            for section_id in (other_launch_section['id'], 999999):
                with self.subTest(section_id=section_id):
                    response = self.request(
                        'POST', f"/launches/{self.fixture.run['id']}/materials",
                        body={'stored_file_id': uploaded['id'], 'title': 'Wrong section',
                              'section_id': section_id})
                    self.assert_error(response, 404, 'SECTION_NOT_FOUND_IN_LAUNCH',
                                      field='section_id', context=None)
            for launch_id in (self.fixture.other_run['id'], 999999):
                with self.subTest(launch_id=launch_id):
                    response = self.request(
                        'POST', f'/launches/{launch_id}/materials',
                        body={'stored_file_id': uploaded['id'], 'title': 'Foreign launch'})
                    self.assert_error(response, 404, 'LAUNCH_NOT_FOUND', context=None)
        uploading.assert_not_called()
        deleting.assert_not_called()
        self.assertEqual(self.count(Material), 0)
        self.assertEqual(self.count(StoredFile), 1)
        stored = self.request('GET', f"/stored-files/{uploaded['id']}")[2]
        self.assert_stored_file(stored, usage_count=0, filename='section-check.txt',
                                deletion_pending=False)
        self.assertEqual(len(self.fixture.storage.objects), 1)
        self.assertEqual(self.fixture.journal.pending(), [])

    def test_json_attach_rejects_invalid_request_without_writes(self):
        uploaded = self.upload_file('valid.txt', 'text/plain', b'valid')
        objects_before = dict(self.fixture.storage.objects)
        invalid_payloads = [
            ({'title': 'Missing file'}, ['body', 'stored_file_id'], 'missing'),
            ({'stored_file_id': None, 'title': 'Null file'},
             ['body', 'stored_file_id'], 'int_type'),
            ({'stored_file_id': 0, 'title': 'Zero file'},
             ['body', 'stored_file_id'], 'greater_than_equal'),
            ({'stored_file_id': -1, 'title': 'Negative file'},
             ['body', 'stored_file_id'], 'greater_than_equal'),
            ({'stored_file_id': uploaded['id'], 'title': ''},
             ['body', 'title'], 'string_too_short'),
            ({'stored_file_id': uploaded['id'], 'title': 'x' * 256},
             ['body', 'title'], 'string_too_long'),
            ({'stored_file_id': uploaded['id'], 'title': 'X', 'kind': 'invalid'},
             ['body', 'kind'], 'enum'),
            ({'stored_file_id': uploaded['id'], 'title': 'X', 'position': -1},
             ['body', 'position'], 'greater_than_equal'),
            ({'stored_file_id': uploaded['id'], 'title': 'X', 'section_id': 0},
             ['body', 'section_id'], 'greater_than_equal'),
            ({'stored_file_id': uploaded['id'], 'title': 'X',
              'file': {'id': uploaded['id']}}, ['body', 'file'], 'extra_forbidden'),
            ({'stored_file_id': uploaded['id'], 'title': 'X', 'unknown': 'x'},
             ['body', 'unknown'], 'extra_forbidden'),
        ]
        with patch.object(self.fixture.storage, 'upload_file',
                          wraps=self.fixture.storage.upload_file) as uploading, \
             patch.object(self.fixture.storage, 'delete_file',
                          wraps=self.fixture.storage.delete_file) as deleting:
            for payload, loc, error_type in invalid_payloads:
                with self.subTest(payload=payload):
                    response = self.request(
                        'POST', f"/launches/{self.fixture.run['id']}/materials", body=payload)
                    self.assert_validation_error(response, loc, error_type)
            self.assertEqual(self.count(Material), 0)
            self.assertEqual(self.count(StoredFile), 1)
            self.assertEqual(self.fixture.storage.objects, objects_before)
            self.assertEqual(self.fixture.journal.pending(), [])

            raw, headers = self.multipart(
                [('title', 'Old multipart')],
                file=(b'Old multipart text', 'old.txt', 'text/plain'))
            response = self.request(
                'POST', f"/launches/{self.fixture.run['id']}/materials", raw=raw, headers=headers)
            status, response_headers, body = response
            self.assertEqual(status, 422, body)
            self.assertEqual(response_headers['content-type'], 'application/json')
            self.assertEqual(set(body), {'detail'})
            self.assertIsInstance(body['detail'], list)
            self.assertEqual(self.count(Material), 0)
            self.assertEqual(self.count(StoredFile), 1)
            self.assertEqual(self.fixture.storage.objects, objects_before)
            self.assertEqual(self.fixture.journal.pending(), [])

            material = self.create_material(uploaded['id'], title='Valid material')
            raw, headers = self.multipart(file=(b'new bytes', 'new.txt', 'text/plain'))
            response = self.request(
                'PUT', f"/materials/{material['id']}/file", raw=raw, headers=headers)
            status, response_headers, body = response
            self.assertEqual(status, 404, body)
            self.assertEqual(response_headers['content-type'], 'application/json')
            self.assertEqual(body, {'detail': 'Not Found'})
            self.assertEqual(self.request('GET', f"/materials/{material['id']}")[2], material)
            self.assertEqual(self.count(StoredFile), 1)
            self.assertEqual(self.fixture.storage.objects, objects_before)
            self.assertEqual(self.fixture.journal.pending(), [])
        uploading.assert_not_called()
        deleting.assert_not_called()

    def test_json_attach_save_failure_is_typed_and_keeps_registered_file(self):
        uploaded = self.upload_file('registered.txt', 'text/plain', b'registered')
        objects_before = dict(self.fixture.storage.objects)
        with patch.object(runtime.MaterialRepository, 'create_material',
                          side_effect=SQLAlchemyError('fake save failure')), \
             patch.object(self.fixture.storage, 'upload_file',
                          wraps=self.fixture.storage.upload_file) as uploading, \
             patch.object(self.fixture.storage, 'delete_file',
                          wraps=self.fixture.storage.delete_file) as deleting:
            response = self.request(
                'POST', f"/launches/{self.fixture.run['id']}/materials",
                body={'stored_file_id': uploaded['id'], 'title': 'Database down'})
        self.assert_error(response, 503, 'MATERIAL_SAVE_FAILED', context=None)
        uploading.assert_not_called()
        deleting.assert_not_called()
        self.assertEqual(self.count(Material), 0)
        self.assertEqual(self.count(StoredFile), 1)
        self.assertEqual(self.fixture.storage.objects, objects_before)
        stored = self.request('GET', f"/stored-files/{uploaded['id']}")[2]
        self.assert_stored_file(stored, usage_count=0, filename='registered.txt',
                                mime='text/plain', size=len(b'registered'),
                                deletion_pending=False)
        self.assert_download(self.request('GET', f"/stored-files/{uploaded['id']}/download"))
        self.assertEqual(self.fixture.journal.pending(), [])

    def test_upload_journal_is_empty_after_successful_lifecycle(self):
        first = self.upload_file('lifecycle.txt', 'text/plain', b'one')
        material = self.create_material(first['id'], title='Lifecycle')
        self.assertEqual(self.fixture.journal.pending(), [])
        second = self.upload_file('replacement.txt', 'text/plain', b'two')
        self.assertEqual(self.fixture.journal.pending(), [])
        status, _, patched = self.patch_material(
            material['id'], {'stored_file_id': second['id']})
        self.assertEqual(status, 200, patched)
        self.assertEqual(patched['stored_file_id'], second['id'])
        self.assertEqual(self.fixture.journal.pending(), [])
        self.assert_delete_message(self.request('DELETE', f"/materials/{material['id']}"))
        self.assertEqual(self.fixture.journal.pending(), [])
        self.assertEqual(self.count(StoredFile), 2)
        self.assertEqual(len(self.fixture.storage.objects), 2)
        for file_id in (first['id'], second['id']):
            self.assert_delete_message(self.request('DELETE', f'/stored-files/{file_id}'))
            self.assertEqual(self.fixture.journal.pending(), [])
            self.assert_error(self.request('DELETE', f'/stored-files/{file_id}'),
                              404, 'FILE_NOT_FOUND')
        self.assertEqual(self.fixture.storage.objects, {})
        self.assertEqual(self.fixture.journal.pending(), [])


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
        self.assertEqual(edited['stored_file_id'], created['stored_file_id'])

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
            ({'file': {'id': created['stored_file_id']}}, ['body', 'file'],
             'extra_forbidden'),
        ]
        for payload, loc, error_type in cases:
            with self.subTest(payload=payload):
                self.assert_validation_error(self.request('PATCH', path, body=payload), loc, error_type)
        self.assert_validation_error(
            self.request('PATCH', path, body={'stored_file_id': None}),
            ['body', 'stored_file_id'])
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

    def test_patch_file_id_preserves_old_file_and_is_atomic(self):
        old_file = self.upload_file('old.txt', 'text/plain', b'old')
        material = self.create_material(old_file['id'], title='Original', kind='reading',
                                        position=2)
        replacement = self.upload_file('replacement.txt', 'text/plain', b'replacement')
        self.fixture.db.expire_all()
        old_stored = self.fixture.db.get(StoredFile, old_file['id'])
        new_stored = self.fixture.db.get(StoredFile, replacement['id'])
        old_key = old_stored.storage_key
        new_key = new_stored.storage_key
        objects_before = dict(self.fixture.storage.objects)
        with patch.object(self.fixture.storage, 'upload_file',
                          wraps=self.fixture.storage.upload_file) as uploading, \
             patch.object(self.fixture.storage, 'delete_file',
                          wraps=self.fixture.storage.delete_file) as deleting:
            status, _, patched = self.patch_material(
                material['id'], {'stored_file_id': replacement['id']})
        self.assertEqual(status, 200, patched)
        self.assertEqual(patched['id'], material['id'])
        self.assert_material(patched, self.fixture.run['id'], 'Original', kind='reading',
                             position=2, stored_file_id=replacement['id'])
        self.assertEqual(patched['file'],
                         {name: replacement[name] for name in SUMMARY_FIELDS})
        uploading.assert_not_called()
        deleting.assert_not_called()
        self.assertEqual(self.fixture.storage.objects, objects_before)
        self.assertEqual(self.request('GET', f"/materials/{material['id']}")[2], patched)
        downloaded = self.assert_download(
            self.request('GET', f"/materials/{material['id']}/download"))
        self.assertIn(new_key, downloaded['url'])
        status, _, old_metadata = self.request('GET', f"/stored-files/{old_file['id']}")
        self.assertEqual(status, 200)
        self.assert_stored_file(old_metadata, usage_count=0, filename='old.txt',
                                mime='text/plain', size=len(b'old'), deletion_pending=False)
        self.assertIn(old_key, self.fixture.storage.objects)
        self.assert_download(self.request('GET', f"/stored-files/{old_file['id']}/download"))
        status, _, new_metadata = self.request('GET', f"/stored-files/{replacement['id']}")
        self.assertEqual(status, 200)
        self.assert_stored_file(new_metadata, usage_count=1, filename='replacement.txt',
                                mime='text/plain', size=len(b'replacement'),
                                deletion_pending=False)

        objects_before = dict(self.fixture.storage.objects)
        with patch.object(self.fixture.storage, 'upload_file',
                          wraps=self.fixture.storage.upload_file) as uploading, \
             patch.object(self.fixture.storage, 'delete_file',
                          wraps=self.fixture.storage.delete_file) as deleting:
            status, _, same_id = self.patch_material(
                material['id'], {'stored_file_id': replacement['id'],
                                 'title': 'Metadata changed'})
            self.assertEqual(status, 200, same_id)
            self.assertEqual(same_id['stored_file_id'], replacement['id'])
            self.assertEqual(same_id['title'], 'Metadata changed')
            self.assertEqual(same_id['file'], patched['file'])
            status, _, omitted = self.patch_material(
                material['id'], {'description': 'Changed description'})
            self.assertEqual(status, 200, omitted)
            self.assertEqual(omitted['stored_file_id'], replacement['id'])
            self.assertEqual(omitted['description'], 'Changed description')
        uploading.assert_not_called()
        deleting.assert_not_called()
        self.assertEqual(self.fixture.storage.objects, objects_before)

        shared_file = self.upload_file('shared.txt', 'text/plain', b'shared')
        source = self.create_material(shared_file['id'], title='Shared source', kind='plan',
                                      position=1)
        status, _, copy = self.request(
            'POST', f"/materials/{source['id']}/copy", body={'launch_id': self.fixture.target['id']})
        self.assertEqual(status, 201, copy)
        self.assertEqual(copy['stored_file_id'], shared_file['id'])
        replacement_two = self.upload_file('replacement-two.txt', 'text/plain', b'two')
        self.fixture.db.expire_all()
        replacement_two_key = self.fixture.db.get(StoredFile, replacement_two['id']).storage_key
        objects_before = dict(self.fixture.storage.objects)
        with patch.object(self.fixture.storage, 'upload_file',
                          wraps=self.fixture.storage.upload_file) as uploading, \
             patch.object(self.fixture.storage, 'delete_file',
                          wraps=self.fixture.storage.delete_file) as deleting:
            status, _, edited_copy = self.patch_material(
                copy['id'], {'stored_file_id': replacement_two['id'], 'title': 'Copy edited',
                             'kind': 'presentation', 'position': 7})
        self.assertEqual(status, 200, edited_copy)
        self.assert_material(edited_copy, self.fixture.target['id'], 'Copy edited',
                             kind='presentation', position=7,
                             copied_from_material_id=source['id'],
                             stored_file_id=replacement_two['id'])
        self.assertEqual(edited_copy['file'],
                         {name: replacement_two[name] for name in SUMMARY_FIELDS})
        uploading.assert_not_called()
        deleting.assert_not_called()
        self.assertEqual(self.fixture.storage.objects, objects_before)
        self.assertEqual(self.request('GET', f"/materials/{source['id']}")[2], source)
        self.assertEqual(self.request('GET', f"/materials/{source['id']}")[2]['stored_file_id'],
                         shared_file['id'])
        status, _, shared_metadata = self.request('GET', f"/stored-files/{shared_file['id']}")
        self.assertEqual(status, 200)
        self.assert_stored_file(shared_metadata, usage_count=1, filename='shared.txt',
                                deletion_pending=False)
        self.assert_download(self.request('GET', f"/materials/{source['id']}/download"))
        copy_download = self.assert_download(
            self.request('GET', f"/materials/{copy['id']}/download"))
        self.assertIn(replacement_two_key, copy_download['url'])
        self.assertEqual(
            self.request('GET', f"/stored-files/{replacement_two['id']}")[2]['usage_count'], 1)

        valid_unused = self.upload_file('valid-unused.txt', 'text/plain', b'unused')
        pending_file = self.upload_file('pending.txt', 'text/plain', b'pending')
        pending_row = self.fixture.db.get(StoredFile, pending_file['id'])
        pending_row.deletion_pending = True
        self.fixture.db.commit()
        foreign_file_id = self.insert_stored_file(user_id=2)
        foreign_material = self.foreign_material()
        current = self.request('GET', f"/materials/{material['id']}")[2]
        objects_before = dict(self.fixture.storage.objects)
        journal_before = self.fixture.journal.pending()
        with patch.object(self.fixture.storage, 'upload_file',
                          wraps=self.fixture.storage.upload_file) as uploading, \
             patch.object(self.fixture.storage, 'delete_file',
                          wraps=self.fixture.storage.delete_file) as deleting:
            for payload, loc, error_type in (
                ({'stored_file_id': 0}, ['body', 'stored_file_id'], 'greater_than_equal'),
                ({'stored_file_id': -2}, ['body', 'stored_file_id'], 'greater_than_equal'),
                ({'stored_file_id': None}, ['body', 'stored_file_id'], None),
            ):
                with self.subTest(payload=payload):
                    self.assert_validation_error(
                        self.patch_material(material['id'], payload), loc, error_type)
            for file_id in (999999, foreign_file_id):
                self.assert_error(
                    self.patch_material(material['id'], {'stored_file_id': file_id}),
                    404, 'FILE_NOT_FOUND', context=None)
            self.assert_error(
                self.patch_material(material['id'], {'stored_file_id': pending_file['id']}),
                409, 'FILE_DELETION_PENDING', context=None)
            self.assert_error(
                self.request('PATCH', '/materials/999999',
                             body={'stored_file_id': valid_unused['id']}),
                404, 'MATERIAL_NOT_FOUND', context=None)
            self.assert_error(
                self.request('PATCH', f'/materials/{foreign_material.id}',
                             body={'stored_file_id': valid_unused['id']}),
                404, 'MATERIAL_NOT_FOUND', context=None)
            self.assertEqual(self.request('GET', f"/materials/{material['id']}")[2], current)
            status, _, unused_metadata = self.request(
                'GET', f"/stored-files/{valid_unused['id']}")
            self.assertEqual(status, 200)
            self.assert_stored_file(unused_metadata, usage_count=0,
                                    filename='valid-unused.txt', deletion_pending=False)
            self.assert_download(self.request('GET', f"/stored-files/{valid_unused['id']}/download"))
            self.assertEqual(self.fixture.storage.objects, objects_before)
            self.assertEqual(self.fixture.journal.pending(), journal_before)
        uploading.assert_not_called()
        deleting.assert_not_called()

        other_section = self.section(title='Other')
        fail_file = self.upload_file('atomic-fail.txt', 'text/plain', b'atomic')
        current = self.request('GET', f"/materials/{material['id']}")[2]
        objects_before = dict(self.fixture.storage.objects)
        with patch.object(runtime.MaterialRepository, 'edit_material',
                          side_effect=IntegrityError('fake', {}, Exception('internal'))), \
             patch.object(self.fixture.storage, 'upload_file',
                          wraps=self.fixture.storage.upload_file) as uploading, \
             patch.object(self.fixture.storage, 'delete_file',
                          wraps=self.fixture.storage.delete_file) as deleting:
            response = self.patch_material(
                material['id'], {'stored_file_id': fail_file['id'],
                                 'title': 'Should not save',
                                 'section_id': other_section['id']})
        self.assert_error(response, 409, 'RELATED_DATA_CHANGED', context=None)
        uploading.assert_not_called()
        deleting.assert_not_called()
        self.assertEqual(self.request('GET', f"/materials/{material['id']}")[2], current)
        status, _, fail_metadata = self.request('GET', f"/stored-files/{fail_file['id']}")
        self.assertEqual(status, 200)
        self.assert_stored_file(fail_metadata, usage_count=0, filename='atomic-fail.txt',
                                deletion_pending=False)
        self.assert_download(self.request('GET', f"/stored-files/{fail_file['id']}/download"))
        self.assertEqual(self.fixture.storage.objects, objects_before)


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
        self.assertEqual(copied['file'], created['file'])
        self.assertEqual(len(self.fixture.storage.objects), 1)
        self.assertEqual(self.count(StoredFile), 1)

        status, _, placed = self.request(
            'POST', f"/materials/{created['id']}/copy",
            body={'launch_id': self.fixture.target['id'], 'section_id': target_section['id'],
                  'position': 3})
        self.assertEqual(status, 201, placed)
        self.assertEqual(placed['section_id'], target_section['id'])
        self.assertEqual(placed['position'], 3)
        self.assertEqual(placed['copied_from_material_id'], created['id'])
        self.assertEqual(placed['file'], created['file'])
        status, _, stored = self.request('GET', f"/stored-files/{created['stored_file_id']}")
        self.assertEqual(status, 200)
        self.assert_stored_file(stored, usage_count=2, deletion_pending=False)
        self.assertEqual(self.fixture.journal.pending(), [])

    def test_copy_rejects_same_launch_and_cross_module(self):
        created = self.upload_material(title='Source')
        same = self.request('POST', f"/materials/{created['id']}/copy",
                            body={'launch_id': self.fixture.run['id']})
        self.assert_error(same, 400, 'SAME_LAUNCH_COPY', field='launch_id', context=None)

        other_module = self.create_owned_module('Other module')
        other_launch = self.create_launch(other_module['id'], title='Other launch', year=2030)
        cross = self.request('POST', f"/materials/{created['id']}/copy",
                             body={'launch_id': other_launch['id']})
        self.assert_error(cross, 400, 'CROSS_MODULE_COPY', field='launch_id', context=None)
        self.assertEqual(self.count(Material), 1)
        self.assertEqual(self.count(StoredFile), 1)
        self.assertEqual(len(self.fixture.storage.objects), 1)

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
        self.assertEqual(self.count(StoredFile), 2)

    def test_copy_of_file_pending_deletion_is_409(self):
        created = self.upload_material(title='Source')
        stored = self.fixture.db.get(StoredFile, created['stored_file_id'])
        stored.deletion_pending = True
        self.fixture.db.commit()

        response = self.request('POST', f"/materials/{created['id']}/copy",
                                body={'launch_id': self.fixture.target['id']})

        self.assert_error(response, 409, 'FILE_UNAVAILABLE_FOR_COPY', context=None)
        self.assertEqual(self.count(Material), 1)
        self.assertEqual(len(self.fixture.storage.objects), 1)

    def test_copy_validates_body_and_reports_related_data_conflict(self):
        created = self.upload_material(title='Source')
        path = f"/materials/{created['id']}/copy"
        for payload, loc, error_type in [
            ({}, ['body', 'launch_id'], 'missing'),
            ({'launch_id': 0}, ['body', 'launch_id'], 'greater_than_equal'),
            ({'launch_id': self.fixture.target['id'], 'title': 'Copy'}, ['body', 'title'],
             'extra_forbidden'),
            ({'launch_id': self.fixture.target['id'], 'stored_file_id': created['stored_file_id']},
             ['body', 'stored_file_id'], 'extra_forbidden'),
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
    def test_replace_switches_file_and_keeps_unshared_old_file(self):
        old_file = self.upload_file('old.txt', 'text/plain', b'old')
        material = self.create_material(old_file['id'], title='Replaceable', kind='reading',
                                        position=2)
        new_file = self.upload_file('new.txt', 'text/plain', b'new')
        self.fixture.db.expire_all()
        old_key = self.fixture.db.get(StoredFile, old_file['id']).storage_key
        new_key = self.fixture.db.get(StoredFile, new_file['id']).storage_key
        objects_before = dict(self.fixture.storage.objects)

        with patch.object(self.fixture.storage, 'upload_file',
                          wraps=self.fixture.storage.upload_file) as uploading, \
             patch.object(self.fixture.storage, 'delete_file',
                          wraps=self.fixture.storage.delete_file) as deleting:
            status, _, replaced = self.patch_material(
                material['id'], {'stored_file_id': new_file['id']})

        self.assertEqual(status, 200, replaced)
        self.assertEqual(replaced['id'], material['id'])
        self.assert_material(replaced, self.fixture.run['id'], 'Replaceable', kind='reading',
                             position=2, stored_file_id=new_file['id'])
        self.assertEqual(replaced['file'], {name: new_file[name] for name in SUMMARY_FIELDS})
        uploading.assert_not_called()
        deleting.assert_not_called()
        self.assertEqual(self.fixture.storage.objects, objects_before)
        self.assertIn(old_key, self.fixture.storage.objects)
        self.assertIn(new_key, self.fixture.storage.objects)
        self.assertEqual(self.request('GET', f'/stored-files/{old_file["id"]}')[0], 200)
        old_metadata = self.request('GET', f"/stored-files/{old_file['id']}")[2]
        self.assert_stored_file(old_metadata, usage_count=0, filename='old.txt',
                                deletion_pending=False)
        self.assert_download(self.request('GET', f"/stored-files/{old_file['id']}/download"))
        new_metadata = self.request('GET', f"/stored-files/{new_file['id']}")[2]
        self.assert_stored_file(new_metadata, usage_count=1, filename='new.txt',
                                deletion_pending=False)
        self.assertEqual(self.request('GET', f"/materials/{material['id']}")[2], replaced)
        downloaded = self.assert_download(
            self.request('GET', f"/materials/{material['id']}/download"))
        self.assertIn(new_key, downloaded['url'])
        self.assertEqual(self.count(StoredFile), 2)
        self.assertEqual(self.fixture.journal.pending(), [])

    def test_replace_keeps_old_file_used_by_another_material(self):
        old_file = self.upload_file('shared.txt', 'text/plain', b'shared')
        material = self.create_material(old_file['id'], title='Shared', kind='reading',
                                        position=2)
        status, _, copied = self.request(
            'POST', f"/materials/{material['id']}/copy",
            body={'launch_id': self.fixture.target['id']})
        self.assertEqual(status, 201, copied)
        new_file = self.upload_file('new.txt', 'text/plain', b'new')
        self.fixture.db.expire_all()
        old_key = self.fixture.db.get(StoredFile, old_file['id']).storage_key
        new_key = self.fixture.db.get(StoredFile, new_file['id']).storage_key
        objects_before = dict(self.fixture.storage.objects)

        with patch.object(self.fixture.storage, 'upload_file',
                          wraps=self.fixture.storage.upload_file) as uploading, \
             patch.object(self.fixture.storage, 'delete_file',
                          wraps=self.fixture.storage.delete_file) as deleting:
            status, _, replaced = self.patch_material(
                material['id'], {'stored_file_id': new_file['id']})

        self.assertEqual(status, 200, replaced)
        self.assert_material(replaced, self.fixture.run['id'], 'Shared', kind='reading',
                             position=2, stored_file_id=new_file['id'])
        uploading.assert_not_called()
        deleting.assert_not_called()
        self.assertEqual(self.fixture.storage.objects, objects_before)
        old_metadata = self.request('GET', f"/stored-files/{old_file['id']}")[2]
        self.assert_stored_file(old_metadata, usage_count=1, filename='shared.txt',
                                deletion_pending=False)
        self.assertEqual(self.request('GET', f"/materials/{copied['id']}")[2], copied)
        self.assertEqual(self.request('GET', f"/materials/{copied['id']}")[2]['stored_file_id'],
                         old_file['id'])
        copied_download = self.assert_download(
            self.request('GET', f"/materials/{copied['id']}/download"))
        self.assertIn(old_key, copied_download['url'])
        replaced_download = self.assert_download(
            self.request('GET', f"/materials/{material['id']}/download"))
        self.assertIn(new_key, replaced_download['url'])
        self.assertEqual(self.request('GET', f"/stored-files/{new_file['id']}")[2]['usage_count'], 1)
        self.assertEqual(len(self.fixture.storage.objects), 2)
        self.assertEqual(self.count(StoredFile), 2)
        self.assertEqual(self.fixture.journal.pending(), [])

    def test_replace_rejects_invalid_files_and_keeps_original(self):
        material = self.upload_material(title='Replaceable')
        objects_before = dict(self.fixture.storage.objects)
        stored_count = self.count(StoredFile)

        invalid = self.upload_file_response('invalid.sql', 'application/sql', b'select 1')
        self.assert_error(invalid, 400, 'UNSUPPORTED_FILE_TYPE', field='file', context=None)
        invalid_png = self.upload_file_response('invalid.png', 'image/png', b'not-a-png')
        self.assert_error(invalid_png, 400, 'INVALID_FILE_CONTENT', field='file', context=None)
        self.assertEqual(self.fixture.storage.objects, objects_before)
        self.assertEqual(self.count(StoredFile), stored_count)
        self.assertEqual(self.request('GET', f"/materials/{material['id']}")[2], material)

        response = self.patch_material(
            material['id'], {'title': 'Changed', 'stored_file_id': 999999})
        self.assert_error(response, 404, 'FILE_NOT_FOUND', context=None)
        self.assertEqual(self.request('GET', f"/materials/{material['id']}")[2], material)
        self.assertEqual(self.fixture.storage.objects, objects_before)
        self.assertEqual(self.count(StoredFile), stored_count)
        self.assert_validation_error(
            self.patch_material(material['id'], {'stored_file_id': 0, 'title': 'Changed'}),
            ['body', 'stored_file_id'], 'greater_than_equal')
        self.assertEqual(self.request('GET', f"/materials/{material['id']}")[2], material)
        self.assertEqual(self.fixture.journal.pending(), [])

    def test_replace_never_cleans_up_old_file_even_when_storage_deletion_is_poisoned(self):
        old_file = self.upload_file('old.txt', 'text/plain', b'old')
        material = self.create_material(old_file['id'], title='Replaceable')
        new_file = self.upload_file('new.txt', 'text/plain', b'new')
        self.fixture.storage.delete_error = True
        objects_before = dict(self.fixture.storage.objects)

        with patch.object(self.fixture.storage, 'upload_file',
                          wraps=self.fixture.storage.upload_file) as uploading, \
             patch.object(self.fixture.storage, 'delete_file',
                          wraps=self.fixture.storage.delete_file) as deleting:
            status, _, replaced = self.patch_material(
                material['id'], {'stored_file_id': new_file['id']})

        self.assertEqual(status, 200, replaced)
        uploading.assert_not_called()
        deleting.assert_not_called()
        self.assertEqual(self.fixture.storage.objects, objects_before)
        old_metadata = self.request('GET', f"/stored-files/{old_file['id']}")[2]
        self.assert_stored_file(old_metadata, usage_count=0, filename='old.txt',
                                deletion_pending=False)
        self.assert_download(self.request('GET', f"/stored-files/{old_file['id']}/download"))
        self.assertEqual(self.fixture.journal.pending(), [])

        atomic_file = self.upload_file('atomic.txt', 'text/plain', b'atomic')
        current = self.request('GET', f"/materials/{material['id']}")[2]
        objects_before = dict(self.fixture.storage.objects)
        with patch.object(runtime.MaterialRepository, 'edit_material',
                          side_effect=IntegrityError('fake', {}, Exception('internal'))), \
             patch.object(self.fixture.storage, 'upload_file',
                          wraps=self.fixture.storage.upload_file) as uploading, \
             patch.object(self.fixture.storage, 'delete_file',
                          wraps=self.fixture.storage.delete_file) as deleting:
            response = self.patch_material(
                material['id'], {'stored_file_id': atomic_file['id'],
                                 'title': 'Should not save'})
        self.assert_error(response, 409, 'RELATED_DATA_CHANGED', context=None)
        uploading.assert_not_called()
        deleting.assert_not_called()
        self.assertEqual(self.request('GET', f"/materials/{material['id']}")[2], current)
        atomic_metadata = self.request('GET', f"/stored-files/{atomic_file['id']}")[2]
        self.assert_stored_file(atomic_metadata, usage_count=0, filename='atomic.txt',
                                deletion_pending=False)
        self.assert_download(
            self.request('GET', f"/stored-files/{atomic_file['id']}/download"))
        self.assertEqual(self.fixture.storage.objects, objects_before)
        self.assertEqual(self.fixture.journal.pending(), [])

    def test_replace_missing_or_foreign_material_is_404(self):
        candidate = self.upload_file('candidate.txt', 'text/plain', b'candidate')
        foreign = self.foreign_material()
        objects_before = dict(self.fixture.storage.objects)
        with patch.object(self.fixture.storage, 'delete_file',
                          wraps=self.fixture.storage.delete_file) as deleting:
            for material_id in (foreign.id, 999999):
                with self.subTest(material_id=material_id):
                    response = self.patch_material(
                        material_id, {'stored_file_id': candidate['id']})
                    self.assert_error(response, 404, 'MATERIAL_NOT_FOUND', context=None)
        deleting.assert_not_called()
        self.assertEqual(self.fixture.storage.objects, objects_before)
        candidate_metadata = self.request('GET', f"/stored-files/{candidate['id']}")[2]
        self.assert_stored_file(candidate_metadata, usage_count=0, filename='candidate.txt',
                                deletion_pending=False)
        self.assert_download(
            self.request('GET', f"/stored-files/{candidate['id']}/download"))
        self.assertEqual(self.count(Material), 1)
        self.assertEqual(self.fixture.journal.pending(), [])

    def test_retired_replace_material_file_route_is_absent(self):
        material = self.upload_material(title='Existing')
        objects_before = dict(self.fixture.storage.objects)
        raw, headers = self.multipart(file=(b'replacement bytes', 'replacement.txt', 'text/plain'))
        with patch.object(self.fixture.storage, 'upload_file',
                          wraps=self.fixture.storage.upload_file) as uploading, \
             patch.object(self.fixture.storage, 'delete_file',
                          wraps=self.fixture.storage.delete_file) as deleting:
            response = self.request(
                'PUT', f"/materials/{material['id']}/file", raw=raw, headers=headers)
        status, response_headers, body = response
        self.assertEqual(status, 404, body)
        self.assertEqual(response_headers['content-type'], 'application/json')
        self.assertEqual(body, {'detail': 'Not Found'})
        uploading.assert_not_called()
        deleting.assert_not_called()
        self.assertEqual(self.request('GET', f"/materials/{material['id']}")[2], material)
        self.assertEqual(self.fixture.storage.objects, objects_before)
        self.assertEqual(self.count(StoredFile), 1)
        self.assertEqual(self.fixture.journal.pending(), [])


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
    def test_delete_preserves_notes_and_file(self):
        section = self.section(title='Surviving section')
        created = self.upload_material(title='Doomed', section_id=section['id'], kind='reading',
                                       position=2)
        note_fields = {'problem_or_practice': 'Practice', 'proposed_solution': 'Solution',
                       'priority': 'high', 'status': 'in_progress'}
        linked = self.note(section_id=section['id'], material_id=created['id'],
                           title='Linked note', content='Text', **note_fields)
        material_only = self.note(material_id=created['id'], title='Material only',
                                  content='Text', **note_fields)
        unrelated = self.note(title='Unrelated', content='Unchanged')
        objects_before = dict(self.fixture.storage.objects)
        stored_before = self.count(StoredFile)
        self.fixture.storage.delete_error = True
        with patch.object(self.fixture.storage, 'delete_file',
                          wraps=self.fixture.storage.delete_file) as deletion, \
             patch.object(self.fixture.storage, 'upload_file',
                          wraps=self.fixture.storage.upload_file) as uploading:
            self.assert_delete_message(self.request('DELETE', f"/materials/{created['id']}"))
        deletion.assert_not_called()
        uploading.assert_not_called()
        self.fixture.storage.delete_error = False
        self.assert_error(self.request('GET', f"/materials/{created['id']}"),
                          404, 'MATERIAL_NOT_FOUND')
        self.assert_error(self.request('DELETE', f"/materials/{created['id']}"),
                          404, 'MATERIAL_NOT_FOUND')
        self.assertEqual(self.request('GET', f"/sections/{section['id']}")[2], section)
        self.assertEqual(self.request('GET', f"/launches/{self.fixture.run['id']}/materials")[2],
                         {})
        self.assertEqual(self.fixture.storage.objects, objects_before)
        self.assertEqual(self.count(StoredFile), stored_before)
        status, _, stored = self.request('GET', f"/stored-files/{created['stored_file_id']}")
        self.assertEqual(status, 200)
        self.assert_stored_file(stored, usage_count=0, filename='material.txt',
                                mime='text/plain', size=len(b'Material text'),
                                deletion_pending=False)
        self.assert_download(
            self.request('GET', f"/stored-files/{created['stored_file_id']}/download"))
        self.assert_error(self.request('GET', f"/materials/{created['id']}/download"),
                          404, 'MATERIAL_NOT_FOUND')
        self.assertEqual(self.fixture.journal.pending(), [])
        for original, expected_section, expected_material in (
            (linked, section['id'], None),
            (material_only, None, None),
            (unrelated, None, None),
        ):
            status, _, saved = self.request('GET', f"/notes/{original['id']}")
            self.assertEqual(status, 200, saved)
            for name in ('launch_id', 'author_id', 'title', 'content',
                         'problem_or_practice', 'proposed_solution', 'priority', 'status'):
                self.assertEqual(saved[name], original[name])
            self.assertEqual(saved['section_id'], expected_section)
            self.assertEqual(saved['material_id'], expected_material)
            self.assertEqual(saved['created_at'], original['created_at'])
        listed = self.request('GET', f"/launches/{self.fixture.run['id']}/notes")[2]
        for original in (linked, material_only, unrelated):
            self.assertEqual(listed[str(original['id'])],
                             self.request('GET', f"/notes/{original['id']}")[2])
        target_section = self.section(self.fixture.target['id'], title='Target section')
        self.assert_error(
            self.request('PATCH', f"/notes/{linked['id']}",
                         body={'section_id': target_section['id']}),
            404, 'SECTION_NOT_FOUND_IN_LAUNCH', field='section_id')
        self.assertEqual(self.request('GET', f"/notes/{linked['id']}")[2]['section_id'],
                         section['id'])
        status, _, copied = self.request(
            'POST', f"/launches/{self.fixture.run['id']}/copy",
            body={'title': 'Copied launch', 'year': 2031, 'semester': 'autumn-2031',
                  'material_ids': []})
        self.assertEqual(status, 201, copied)
        context = self.request(
            'GET', f"/launches/{copied['id']}/previous-context")[2]
        self.assertEqual(context['notes'], listed)

    def test_delete_keeps_file_shared_with_another_material(self):
        created = self.upload_material(title='Shared')
        status, _, copied = self.request(
            'POST', f"/materials/{created['id']}/copy", body={'launch_id': self.fixture.target['id']})
        self.assertEqual(status, 201, copied)
        file_id = created['stored_file_id']
        status, _, before = self.request('GET', f'/stored-files/{file_id}')
        self.assertEqual(status, 200)
        self.assert_stored_file(before, usage_count=2, deletion_pending=False)
        self.fixture.storage.delete_error = True
        objects_before = dict(self.fixture.storage.objects)
        with patch.object(self.fixture.storage, 'delete_file',
                          wraps=self.fixture.storage.delete_file) as deletion:
            self.assert_delete_message(self.request('DELETE', f"/materials/{created['id']}"))
            self.assert_download(self.request('GET', f"/materials/{copied['id']}/download"))
            status, _, stored = self.request('GET', f'/stored-files/{file_id}')
            self.assertEqual(status, 200)
            self.assert_stored_file(stored, usage_count=1, deletion_pending=False)
            self.assert_delete_message(self.request('DELETE', f"/materials/{copied['id']}"))
        deletion.assert_not_called()
        self.fixture.storage.delete_error = False
        self.assertEqual(self.fixture.storage.objects, objects_before)
        status, _, stored = self.request('GET', f'/stored-files/{file_id}')
        self.assertEqual(status, 200)
        self.assert_stored_file(stored, usage_count=0, deletion_pending=False)
        self.assert_download(self.request('GET', f'/stored-files/{file_id}/download'))
        self.assertEqual(self.count(StoredFile), 1)
        self.assertEqual(self.fixture.journal.pending(), [])
        self.assert_delete_message(self.request('DELETE', f'/stored-files/{file_id}'))
        self.assertEqual(self.fixture.storage.objects, {})
        self.assert_error(self.request('DELETE', f'/stored-files/{file_id}'),
                          404, 'FILE_NOT_FOUND')

    def test_delete_never_calls_storage_and_leaves_file_for_explicit_delete(self):
        created = self.upload_material(title='Doomed')
        key = next(iter(self.fixture.storage.objects))
        note = self.note(material_id=created['id'], title='Survivor')
        self.fixture.storage.delete_error = True
        objects_before = dict(self.fixture.storage.objects)
        with patch.object(self.fixture.storage, 'delete_file',
                          wraps=self.fixture.storage.delete_file) as deletion:
            self.assert_delete_message(self.request('DELETE', f"/materials/{created['id']}"))
        deletion.assert_not_called()
        self.assertEqual(self.fixture.storage.objects, objects_before)
        self.assertIn(key, self.fixture.storage.objects)
        file_id = created['stored_file_id']
        status, _, stored = self.request('GET', f'/stored-files/{file_id}')
        self.assertEqual(status, 200)
        self.assert_stored_file(stored, usage_count=0, deletion_pending=False)
        self.assert_download(self.request('GET', f'/stored-files/{file_id}/download'))
        self.assertEqual(self.request('GET', f"/notes/{note['id']}")[2],
                         {**note, 'material_id': None})
        self.assertEqual(self.fixture.journal.pending(), [])
        response = self.request('DELETE', f'/stored-files/{file_id}')
        self.assert_error(response, 503, 'STORAGE_DELETION_PENDING', context=None)
        pending = self.request('GET', f'/stored-files/{file_id}')[2]
        self.assert_stored_file(pending, usage_count=0, deletion_pending=True)
        self.assert_error(self.request('GET', f'/stored-files/{file_id}/download'),
                          409, 'FILE_DELETION_PENDING', context=None)
        self.fixture.storage.delete_error = False
        self.assert_delete_message(self.request('DELETE', f'/stored-files/{file_id}'))
        self.assertIsNone(self.fixture.storage.objects.get(key))
        self.assert_error(self.request('GET', f'/stored-files/{file_id}'),
                          404, 'FILE_NOT_FOUND')
        self.assertEqual(self.fixture.journal.pending(), [])

    def test_delete_foreign_or_missing_material_is_404(self):
        foreign = self.foreign_material()
        with patch.object(self.fixture.storage, 'delete_file',
                          wraps=self.fixture.storage.delete_file) as deletion:
            for material_id in (foreign.id, 999999):
                with self.subTest(material_id=material_id):
                    self.assert_error(self.request('DELETE', f'/materials/{material_id}'),
                                      404, 'MATERIAL_NOT_FOUND', context=None)
        deletion.assert_not_called()
        self.fixture.db.expire_all()
        self.assertIsNotNone(self.fixture.db.get(Material, foreign.id))
        self.assertEqual(self.fixture.storage.objects, {})

    def test_delete_related_data_conflict_is_409(self):
        created = self.upload_material(title='Doomed')
        note = self.note(material_id=created['id'], title='Keep')
        objects_before = dict(self.fixture.storage.objects)
        with patch.object(runtime.MaterialRepository, 'delete_material',
                          side_effect=IntegrityError('fake', {}, Exception('internal'))), \
             patch.object(self.fixture.storage, 'delete_file',
                          wraps=self.fixture.storage.delete_file) as deletion:
            response = self.request('DELETE', f"/materials/{created['id']}")
        self.assert_error(response, 409, 'RELATED_DATA_CHANGED', context=None)
        deletion.assert_not_called()
        self.assertEqual(self.request('GET', f"/materials/{created['id']}")[2], created)
        self.assertEqual(self.request('GET', f"/notes/{note['id']}")[2], note)
        self.assertEqual(self.fixture.storage.objects, objects_before)
        self.assertEqual(self.count(StoredFile), 1)


class StoredFileListAndGetTests(ZoneTestCase):
    def test_list_returns_only_own_files_ordered_by_id(self):
        first = self.upload_file('first.txt', 'text/plain', b'first')
        second = self.upload_file('second.txt', 'text/plain', b'second')
        foreign_file_id = self.insert_stored_file(user_id=2)

        status, headers, body = self.request('GET', '/stored-files')

        self.assertEqual(status, 200)
        self.assertEqual(headers['content-type'], 'application/json')
        expected = sorted((first['id'], second['id']))
        self.assertEqual(list(body), [str(file_id) for file_id in expected])
        self.assertNotIn(str(foreign_file_id), body)
        for value in body.values():
            self.assert_fields(value, STORED_FILE_FIELDS)
            self.assertEqual(value['uploaded_by_id'], 1)
            self.assertEqual(value['usage_count'], 0)

    def test_get_returns_metadata_without_storage_columns(self):
        uploaded = self.upload_file('metadata.txt', 'text/plain', b'metadata')

        status, headers, body = self.request('GET', f"/stored-files/{uploaded['id']}")

        self.assertEqual(status, 200)
        self.assertEqual(headers['content-type'], 'application/json')
        self.assert_fields(body, STORED_FILE_FIELDS)
        self.assertNotIn('storage_key', body)
        self.assertNotIn('bucket', body)
        self.assertEqual(body['original_filename'], 'metadata.txt')
        self.assertEqual(body['mime_type'], 'text/plain')
        self.assertEqual(body['usage_count'], 0)
        self.assertEqual(body, uploaded)

    def test_get_missing_or_foreign_file_is_404(self):
        foreign_file_id = self.insert_stored_file(user_id=2)
        for file_id in (foreign_file_id, 999999):
            with self.subTest(file_id=file_id):
                self.assert_error(self.request('GET', f'/stored-files/{file_id}'),
                                  404, 'FILE_NOT_FOUND', context=None)


class StoredFileReindexTests(ZoneTestCase):
    def test_reindex_resets_failed_file_to_pending(self):
        uploaded = self.upload_file('reindex.txt', 'text/plain', b'reindex')
        stored = self.fixture.db.get(StoredFile, uploaded['id'])
        stored.indexing_status = FileIndexStatus.failed
        stored.indexing_error_code = 'INDEX_INVALID_FILE'
        stored.indexed_at = datetime(2026, 1, 1, 12, 0, 0)
        self.fixture.db.commit()

        status, headers, body = self.request(
            'POST', f"/stored-files/{uploaded['id']}/reindex")

        self.assertEqual(status, 202, body)
        self.assertEqual(headers['content-type'], 'application/json')
        self.assert_fields(body, STORED_FILE_FIELDS)
        self.assertEqual(body['usage_count'], 0)
        self.assertEqual(body['indexing_status'], 'pending')
        self.assertIsNone(body['indexing_error_code'])
        self.assertIsNone(body['indexed_at'])
        self.assertEqual(self.request('GET', f"/stored-files/{uploaded['id']}")[2], body)

    def test_reindex_missing_or_foreign_file_is_404(self):
        foreign_file_id = self.insert_stored_file(user_id=2)
        for file_id in (foreign_file_id, 999999):
            with self.subTest(file_id=file_id):
                self.assert_error(self.request('POST', f'/stored-files/{file_id}/reindex'),
                                  404, 'FILE_NOT_FOUND', context=None)

    def test_reindex_rejects_deletion_pending_and_processing_files(self):
        uploaded = self.upload_file('reindex.txt', 'text/plain', b'reindex')
        path = f"/stored-files/{uploaded['id']}/reindex"
        stored = self.fixture.db.get(StoredFile, uploaded['id'])

        stored.deletion_pending = True
        self.fixture.db.commit()
        self.assert_error(self.request('POST', path), 409, 'FILE_DELETION_PENDING', context=None)

        stored.deletion_pending = False
        stored.indexing_status = FileIndexStatus.processing
        self.fixture.db.commit()
        self.assert_error(self.request('POST', path), 409, 'INDEX_ALREADY_PROCESSING', context=None)
        self.fixture.db.expire_all()
        self.assertEqual(self.fixture.db.get(StoredFile, uploaded['id']).indexing_status,
                         FileIndexStatus.processing)


class StoredFileDownloadTests(ZoneTestCase):
    def test_download_returns_presigned_link(self):
        uploaded = self.upload_file('downloadable.txt', 'text/plain', b'downloadable')
        self.assert_download(
            self.request('GET', f"/stored-files/{uploaded['id']}/download"))

    def test_download_missing_object_and_misconfigured_bucket(self):
        uploaded = self.upload_file('downloadable.txt', 'text/plain', b'downloadable')
        stored = self.fixture.db.get(StoredFile, uploaded['id'])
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
        uploaded = self.upload_file('delete.txt', 'text/plain', b'delete')
        file_id = uploaded['id']

        self.assert_delete_message(self.request('DELETE', f'/stored-files/{file_id}'))

        self.assertIsNone(self.fixture.db.get(StoredFile, file_id))
        self.assertEqual(self.fixture.storage.objects, {})
        self.assert_error(self.request('DELETE', f'/stored-files/{file_id}'),
                          404, 'FILE_NOT_FOUND')
        self.assertEqual(self.fixture.journal.pending(), [])

    def test_delete_in_use_file_is_409(self):
        uploaded = self.upload_file('in-use.txt', 'text/plain', b'in use')
        created = self.create_material(uploaded['id'], title='In use')
        objects_before = dict(self.fixture.storage.objects)

        response = self.request('DELETE', f"/stored-files/{uploaded['id']}")

        self.assert_error(response, 409, 'FILE_IN_USE', context=None)
        stored = self.request('GET', f"/stored-files/{uploaded['id']}")
        self.assertEqual(stored[0], 200)
        self.assert_stored_file(stored[2], usage_count=1, filename='in-use.txt',
                                deletion_pending=False)
        self.assertEqual(self.fixture.storage.objects, objects_before)
        self.assertEqual(self.request('GET', f"/materials/{created['id']}")[2], created)
        self.assertEqual(self.fixture.journal.pending(), [])

    def test_delete_storage_failure_leaves_pending_record_and_retry_finishes(self):
        uploaded = self.upload_file('delete-pending.txt', 'text/plain', b'pending')
        file_id = uploaded['id']
        self.fixture.storage.delete_error = True

        response = self.request('DELETE', f'/stored-files/{file_id}')

        self.assert_error(response, 503, 'STORAGE_DELETION_PENDING', context=None)
        pending = self.request('GET', f'/stored-files/{file_id}')
        self.assertEqual(pending[0], 200)
        self.assert_stored_file(pending[2], usage_count=0, filename='delete-pending.txt',
                                deletion_pending=True)
        self.assertEqual(len(self.fixture.storage.objects), 1)
        self.assert_error(self.request('GET', f'/stored-files/{file_id}/download'),
                          409, 'FILE_DELETION_PENDING', context=None)
        self.fixture.storage.delete_error = False
        self.assert_delete_message(self.request('DELETE', f'/stored-files/{file_id}'))
        self.assertIsNone(self.fixture.db.get(StoredFile, file_id))
        self.assertEqual(self.fixture.storage.objects, {})
        self.assertEqual(self.fixture.journal.pending(), [])

    def test_delete_foreign_or_missing_file_is_404(self):
        foreign_file_id = self.insert_stored_file(user_id=2)
        objects_before = dict(self.fixture.storage.objects)
        with patch.object(self.fixture.storage, 'delete_file',
                          wraps=self.fixture.storage.delete_file) as deletion:
            for file_id in (foreign_file_id, 999999):
                with self.subTest(file_id=file_id):
                    self.assert_error(self.request('DELETE', f'/stored-files/{file_id}'),
                                      404, 'FILE_NOT_FOUND', context=None)
        deletion.assert_not_called()
        self.assertIsNotNone(self.fixture.db.get(StoredFile, foreign_file_id))
        self.assertEqual(self.fixture.storage.objects, objects_before)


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
        uploaded = self.upload_file('protected.txt', 'text/plain', b'protected')
        created = self.create_material(uploaded['id'], title='Protected')
        self.drop_auth()
        requests = [
            ('POST', f"/launches/{self.fixture.run['id']}/materials",
             {'stored_file_id': uploaded['id'], 'title': 'Anonymous'}),
            ('GET', f"/launches/{self.fixture.run['id']}/materials", None),
            ('GET', f"/materials/{created['id']}", None),
            ('PATCH', f"/materials/{created['id']}", {'title': 'Anonymous'}),
            ('POST', f"/materials/{created['id']}/copy",
             {'launch_id': self.fixture.target['id']}),
            ('GET', f"/materials/{created['id']}/download", None),
            ('DELETE', f"/materials/{created['id']}", None),
        ]
        for method, path, body in requests:
            with self.subTest(method=method, path=path):
                response = self.request(method, path, body=body)
                self.assert_error(response, 401, 'AUTHENTICATION_REQUIRED', context=None)
                self.assertEqual(response[1]['www-authenticate'], 'Bearer')
        self.restore_auth()
        self.assertEqual(self.request('GET', f"/materials/{created['id']}")[2], created)
        self.assertEqual(self.count(StoredFile), 1)
        self.assertEqual(len(self.fixture.storage.objects), 1)

    def test_stored_file_operations_require_authentication(self):
        uploaded = self.upload_file('protected.txt', 'text/plain', b'protected')
        raw, multipart_headers = self.multipart(
            file=(b'anonymous bytes', 'anonymous.txt', 'text/plain'))
        requests = [
            ('POST', '/stored-files', None, raw, multipart_headers),
            ('GET', '/stored-files', None, None, None),
            ('GET', f"/stored-files/{uploaded['id']}", None, None, None),
            ('GET', f"/stored-files/{uploaded['id']}/references", None, None, None),
            ('POST', f"/stored-files/{uploaded['id']}/deletions",
             {'include_referencing_materials': True}, None, None),
            ('GET', f"/stored-files/{uploaded['id']}/download", None, None, None),
            ('POST', f"/stored-files/{uploaded['id']}/reindex", None, None, None),
            ('DELETE', f"/stored-files/{uploaded['id']}", None, None, None),
        ]
        objects_before = dict(self.fixture.storage.objects)
        self.drop_auth()
        for auth_headers, expected_code in (
            (None, 'AUTHENTICATION_REQUIRED'),
            ({'Authorization': 'Bearer invalid-token'}, 'INVALID_TOKEN'),
        ):
            for method, path, body, raw_body, headers in requests:
                merged = dict(headers or {})
                merged.update(auth_headers or {})
                with self.subTest(method=method, path=path, auth=expected_code):
                    response = self.request(
                        method, path, body=body,
                        raw=raw_body if raw_body is not None else None,
                        headers=merged or None)
                    self.assert_error(response, 401, expected_code, context=None)
                    self.assertEqual(response[1]['www-authenticate'], 'Bearer')
            self.assertEqual(self.count(StoredFile), 1)
            self.assertEqual(self.fixture.storage.objects, objects_before)
            self.assertEqual(self.fixture.journal.pending(), [])
        self.restore_auth()
        self.assertIsNotNone(self.fixture.db.get(StoredFile, uploaded['id']))
        self.assertEqual(self.request('GET', '/stored-files')[0], 200)
        self.assertEqual(self.request('GET', f"/stored-files/{uploaded['id']}")[2]['usage_count'],
                         0)


class StoredFileReferencesTests(ZoneTestCase):
    def test_usage_counts_distinct_launches_but_references_list_every_material(self):
        second_module = self.create_owned_module('Second module')
        second_launch = self.create_launch(second_module['id'], title='Second launch', year=2030)
        shared = self.upload_file('shared.txt', 'text/plain', b'shared')
        unused = self.upload_file('unused.txt', 'text/plain', b'unused')

        def reference(material, module, launch):
            return {
                'module_id': module['id'], 'module_title': module['title'],
                'launch_id': launch['id'], 'launch_title': launch['title'],
                'material_id': material['id'], 'material_title': material['title'],
            }

        module_two_material = self.create_material(
            shared['id'], launch_id=second_launch['id'], title='Second module material')
        target_material = self.create_material(
            shared['id'], launch_id=self.fixture.target['id'], title='Target material')
        run_material_b = self.create_material(shared['id'], title='Run material B')
        run_material_a = self.create_material(shared['id'], title='Run material A')
        entries = [
            reference(module_two_material, second_module, second_launch),
            reference(target_material, self.fixture.module, self.fixture.target),
            reference(run_material_b, self.fixture.module, self.fixture.run),
            reference(run_material_a, self.fixture.module, self.fixture.run),
        ]
        expected = sorted(entries, key=lambda item: (
            item['module_id'], item['launch_id'], item['material_id']))
        self.assertNotEqual(entries, expected)

        status, headers, body = self.request('GET', f"/stored-files/{shared['id']}/references")
        self.assertEqual(status, 200)
        self.assertEqual(headers['content-type'], 'application/json')
        self.assert_references(body, expected)
        shared_metadata = self.request('GET', f"/stored-files/{shared['id']}")[2]
        self.assert_stored_file(shared_metadata, usage_count=3, filename='shared.txt',
                                deletion_pending=False)
        unused_metadata = self.request('GET', f"/stored-files/{unused['id']}")[2]
        self.assert_stored_file(unused_metadata, usage_count=0, filename='unused.txt',
                                deletion_pending=False)
        self.assertEqual(self.request('GET', f"/stored-files/{unused['id']}/references")[2], [])
        listing = self.request('GET', '/stored-files')[2]
        self.assertEqual(listing[str(shared['id'])]['usage_count'], 3)
        self.assertEqual(listing[str(unused['id'])]['usage_count'], 0)

        self.assert_delete_message(self.request('DELETE', f"/materials/{run_material_b['id']}"))
        after_one = [entry for entry in expected if entry['material_id'] != run_material_b['id']]
        self.assert_references(
            self.request('GET', f"/stored-files/{shared['id']}/references")[2], after_one)
        self.assertEqual(self.request('GET', f"/stored-files/{shared['id']}")[2]['usage_count'],
                         3)
        self.assert_delete_message(self.request('DELETE', f"/materials/{run_material_a['id']}"))
        after_two = [entry for entry in expected
                     if entry['material_id'] not in {run_material_a['id'], run_material_b['id']}]
        self.assert_references(
            self.request('GET', f"/stored-files/{shared['id']}/references")[2], after_two)
        self.assertEqual(self.request('GET', f"/stored-files/{shared['id']}")[2]['usage_count'],
                         2)
        self.assertEqual(len(self.fixture.storage.objects), 2)

        status, _, patched = self.patch_material(
            target_material['id'], {'stored_file_id': unused['id']})
        self.assertEqual(status, 200, patched)
        self.assertEqual(patched['stored_file_id'], unused['id'])
        self.assertEqual(patched['file'], {name: unused[name] for name in SUMMARY_FIELDS})
        module_two_ref = reference(module_two_material, second_module, second_launch)
        target_ref = reference(target_material, self.fixture.module, self.fixture.target)
        self.assert_references(
            self.request('GET', f"/stored-files/{shared['id']}/references")[2],
            [module_two_ref])
        self.assertEqual(self.request('GET', f"/stored-files/{shared['id']}")[2]['usage_count'],
                         1)
        self.assert_references(
            self.request('GET', f"/stored-files/{unused['id']}/references")[2], [target_ref])
        self.assertEqual(self.request('GET', f"/stored-files/{unused['id']}")[2]['usage_count'],
                         1)

        status, _, patched_two = self.patch_material(
            module_two_material['id'], {'stored_file_id': unused['id']})
        self.assertEqual(status, 200, patched_two)
        expected_unused = sorted([module_two_ref, target_ref],
                                 key=lambda item: (item['module_id'], item['launch_id'],
                                                   item['material_id']))
        self.assert_references(
            self.request('GET', f"/stored-files/{unused['id']}/references")[2], expected_unused)
        self.assertEqual(self.request('GET', f"/stored-files/{unused['id']}")[2]['usage_count'],
                         2)
        self.assert_references(
            self.request('GET', f"/stored-files/{shared['id']}/references")[2], [])
        shared_metadata = self.request('GET', f"/stored-files/{shared['id']}")[2]
        self.assert_stored_file(shared_metadata, usage_count=0, filename='shared.txt',
                                deletion_pending=False)
        self.assertEqual(len(self.fixture.storage.objects), 2)
        listing = self.request('GET', '/stored-files')[2]
        self.assertEqual(listing[str(shared['id'])]['usage_count'], 0)
        self.assertEqual(listing[str(unused['id'])]['usage_count'], 2)

        foreign_file_id = self.insert_stored_file(user_id=2)
        for file_id in (foreign_file_id, 999999):
            with self.subTest(file_id=file_id):
                self.assert_error(
                    self.request('GET', f'/stored-files/{file_id}/references'),
                    404, 'FILE_NOT_FOUND', context=None)
        status, headers, body = self.request('GET', '/stored-files/not-an-id/references')
        self.assertEqual(status, 422, body)
        self.assertEqual(headers['content-type'], 'application/json')
        self.assertEqual(set(body), {'detail'})
        self.assertIsInstance(body['detail'], list)
        self.assertTrue(any(item['loc'] == ['path', 'file_id'] for item in body['detail']))
        listing = self.request('GET', '/stored-files')[2]
        self.assertNotIn(str(foreign_file_id), listing)
        self.assertEqual(set(listing), {str(shared['id']), str(unused['id'])})
        for value in listing.values():
            self.assert_fields(value, STORED_FILE_FIELDS)
            self.assertEqual(value['uploaded_by_id'], 1)


class StoredFileCascadeDeletionTests(ZoneTestCase):
    def test_explicit_delete_cascades_all_references_and_preserves_notes(self):
        second_module = self.create_owned_module('Second module')
        second_launch = self.create_launch(second_module['id'], title='Second launch', year=2030)
        shared = self.upload_file('shared.txt', 'text/plain', b'shared')
        unused = self.upload_file('unused.txt', 'text/plain', b'unused')
        unrelated_file = self.upload_file('unrelated.txt', 'text/plain', b'unrelated')
        section = self.section(title='F section', description='Keep me')
        run_m1 = self.create_material(
            shared['id'], title='Run F1', section_id=section['id'], kind='reading', position=1)
        run_m2 = self.create_material(shared['id'], title='Run F2', kind='plan', position=2)
        target_m = self.create_material(
            shared['id'], launch_id=self.fixture.target['id'], title='Target F', kind='other')
        second_m = self.create_material(
            shared['id'], launch_id=second_launch['id'], title='Second module F',
            kind='assignment')
        unrelated_material = self.create_material(
            unrelated_file['id'], launch_id=self.fixture.target['id'],
            title='Unrelated material')
        note_fields = {'problem_or_practice': 'Practice', 'proposed_solution': 'Solution',
                       'priority': 'high', 'status': 'in_progress'}
        section_material = self.note(
            section_id=section['id'], material_id=run_m1['id'], title='Section and material',
            content='Keep', **note_fields)
        material_only = self.note(
            material_id=run_m2['id'], title='Material only', content='Keep', **note_fields)
        section_only = self.note(
            section_id=section['id'], title='Section only', content='Keep', **note_fields)
        unrelated_note = self.note(title='Unrelated note', content='Keep', **note_fields)
        target_note = self.note(
            launch_id=self.fixture.target['id'], material_id=target_m['id'],
            title='Target note', content='Keep', **note_fields)
        self.fixture.db.expire_all()
        shared_row = self.fixture.db.get(StoredFile, shared['id'])
        shared_key = shared_row.storage_key
        objects_before = dict(self.fixture.storage.objects)
        materials_before = self.count(Material)
        stored_before = self.count(StoredFile)
        notes_before = self.count(runtime.Note)
        initial_refs = self.request('GET', f"/stored-files/{shared['id']}/references")[2]
        self.assertEqual(len(initial_refs), 4)
        initial_file = self.request('GET', f"/stored-files/{shared['id']}")[2]
        self.assert_stored_file(initial_file, usage_count=3, filename='shared.txt',
                                deletion_pending=False)

        with patch.object(self.fixture.storage, 'delete_file',
                          wraps=self.fixture.storage.delete_file) as deletion:
            response = self.request('DELETE', f"/stored-files/{shared['id']}")
            self.assert_error(response, 409, 'FILE_IN_USE', context=None)
            deletion.assert_not_called()
            self.assertEqual(self.count(Material), materials_before)
            self.assertEqual(self.count(StoredFile), stored_before)
            self.assertEqual(self.count(runtime.Note), notes_before)
            self.assertEqual(self.fixture.storage.objects, objects_before)
            self.assertEqual(self.fixture.journal.pending(), [])
            blocked_file = self.request('GET', f"/stored-files/{shared['id']}")[2]
            self.assert_stored_file(blocked_file, usage_count=3, filename='shared.txt',
                                    deletion_pending=False)
            self.assertEqual(self.request('GET', f"/materials/{run_m1['id']}")[2], run_m1)
            self.assertEqual(self.request('GET', f"/sections/{section['id']}")[2], section)
            self.assertEqual(self.request('GET', f"/notes/{section_material['id']}")[2],
                             section_material)
            self.assertEqual(self.request('GET', f"/stored-files/{shared['id']}/references")[2],
                             initial_refs)

            self.assert_delete_message(self.request(
                'POST', f"/stored-files/{shared['id']}/deletions",
                body={'include_referencing_materials': True}))
            self.assertIn(shared_key, [call.args[0] for call in deletion.call_args_list])

        self.assert_error(self.request('GET', f"/stored-files/{shared['id']}"),
                          404, 'FILE_NOT_FOUND')
        self.assert_error(self.request('GET', f"/stored-files/{shared['id']}/download"),
                          404, 'FILE_NOT_FOUND')
        self.assert_error(self.request('GET', f"/stored-files/{shared['id']}/references"),
                          404, 'FILE_NOT_FOUND')
        self.fixture.db.expire_all()
        self.assertIsNone(self.fixture.db.get(StoredFile, shared['id']))
        self.assertNotIn(shared_key, self.fixture.storage.objects)
        for material in (run_m1, run_m2, target_m, second_m):
            with self.subTest(material_id=material['id']):
                self.assert_error(self.request('GET', f"/materials/{material['id']}"),
                                  404, 'MATERIAL_NOT_FOUND')
                self.assert_error(self.request('GET', f"/materials/{material['id']}/download"),
                                  404, 'MATERIAL_NOT_FOUND')
        self.assertEqual(self.request('GET', f"/launches/{self.fixture.run['id']}/materials")[2],
                         {})
        self.assertEqual(self.request('GET', f"/launches/{second_launch['id']}/materials")[2],
                         {})
        target_materials = self.request(
            'GET', f"/launches/{self.fixture.target['id']}/materials")[2]
        self.assertEqual(list(target_materials), [str(unrelated_material['id'])])
        self.assertEqual(target_materials[str(unrelated_material['id'])], unrelated_material)
        self.assertEqual(self.count(Material), 1)
        self.assertEqual(self.request('GET', f"/sections/{section['id']}")[2], section)
        unrelated_meta = self.request('GET', f"/stored-files/{unrelated_file['id']}")[2]
        self.assert_stored_file(unrelated_meta, usage_count=1, filename='unrelated.txt',
                                deletion_pending=False)
        self.assert_download(
            self.request('GET', f"/stored-files/{unrelated_file['id']}/download"))
        unused_meta = self.request('GET', f"/stored-files/{unused['id']}")[2]
        self.assert_stored_file(unused_meta, usage_count=0, filename='unused.txt',
                                deletion_pending=False)
        self.assertEqual(self.request('GET', f"/stored-files/{unused['id']}/references")[2], [])
        self.assert_error(self.request(
            'POST', f"/stored-files/{shared['id']}/deletions",
            body={'include_referencing_materials': True}), 404, 'FILE_NOT_FOUND')
        self.assertEqual(self.fixture.journal.pending(), [])

        for original, expected_section, expected_material in (
            (section_material, section['id'], None),
            (material_only, None, None),
            (section_only, section['id'], None),
            (unrelated_note, None, None),
            (target_note, None, None),
        ):
            status, _, saved = self.request('GET', f"/notes/{original['id']}")
            self.assertEqual(status, 200, saved)
            for name in ('launch_id', 'author_id', 'title', 'content',
                         'problem_or_practice', 'proposed_solution', 'priority', 'status'):
                self.assertEqual(saved[name], original[name])
            self.assertEqual(saved['section_id'], expected_section)
            self.assertEqual(saved['material_id'], expected_material)
            self.assertEqual(saved['created_at'], original['created_at'])
        run_listing = self.request('GET', f"/launches/{self.fixture.run['id']}/notes")[2]
        self.assertEqual(set(run_listing), {
            str(section_material['id']), str(material_only['id']),
            str(section_only['id']), str(unrelated_note['id'])})
        self.assertIn(str(section_material['id']), run_listing)
        self.assertEqual(run_listing[str(section_material['id'])]['material_id'], None)
        self.assertEqual(run_listing[str(section_material['id'])]['section_id'], section['id'])
        target_listing = self.request(
            'GET', f"/launches/{self.fixture.target['id']}/notes")[2]
        self.assertEqual(target_listing[str(target_note['id'])]['material_id'], None)
        self.assertEqual(target_listing[str(target_note['id'])]['launch_id'],
                         self.fixture.target['id'])

        self.assert_delete_message(self.request(
            'POST', f"/stored-files/{unused['id']}/deletions",
            body={'include_referencing_materials': True}))
        self.assert_error(self.request('GET', f"/stored-files/{unused['id']}"),
                          404, 'FILE_NOT_FOUND')
        self.assertEqual(self.fixture.journal.pending(), [])
        self.fixture.db.expire_all()
        self.assertIsNone(self.fixture.db.get(StoredFile, unused['id']))
        self.assert_error(self.request(
            'POST', f"/stored-files/{unused['id']}/deletions",
            body={'include_referencing_materials': True}), 404, 'FILE_NOT_FOUND')
        self.assertEqual(self.fixture.journal.pending(), [])

    def test_confirmation_and_ownership_guard_every_side_effect(self):
        uploaded = self.upload_file('guarded.txt', 'text/plain', b'guarded')
        section = self.section(title='Guarded section')
        material = self.create_material(
            uploaded['id'], title='Guarded material', section_id=section['id'])
        note = self.note(section_id=section['id'], material_id=material['id'],
                         title='Guarded note', problem_or_practice='Kept')
        foreign_file_id = self.insert_stored_file(user_id=2)
        stored_before = self.count(StoredFile)
        materials_before = self.count(Material)
        notes_before = self.count(runtime.Note)
        objects_before = dict(self.fixture.storage.objects)
        file_before = self.request('GET', f"/stored-files/{uploaded['id']}")[2]
        material_before = self.request('GET', f"/materials/{material['id']}")[2]
        note_before = self.request('GET', f"/notes/{note['id']}")[2]

        def assert_untouched():
            self.assertEqual(self.count(StoredFile), stored_before)
            self.assertEqual(self.count(Material), materials_before)
            self.assertEqual(self.count(runtime.Note), notes_before)
            self.assertEqual(self.fixture.storage.objects, objects_before)
            self.assertEqual(self.fixture.journal.pending(), [])
            self.assertEqual(self.request('GET', f"/stored-files/{uploaded['id']}")[2],
                             file_before)
            self.assertEqual(self.request('GET', f"/materials/{material['id']}")[2],
                             material_before)
            self.assertEqual(self.request('GET', f"/notes/{note['id']}")[2], note_before)
            self.assertIsNotNone(self.fixture.db.get(StoredFile, foreign_file_id))

        invalid = [
            ({}, ['body', 'include_referencing_materials'], 'missing'),
            ({'include_referencing_materials': False},
             ['body', 'include_referencing_materials'], None),
            ({'include_referencing_materials': None},
             ['body', 'include_referencing_materials'], None),
            ({'include_referencing_materials': 'true'},
             ['body', 'include_referencing_materials'], None),
            ({'include_referencing_materials': 1},
             ['body', 'include_referencing_materials'], None),
            ({'include_referencing_materials': True, 'confirm': True},
             ['body', 'confirm'], 'extra_forbidden'),
        ]
        with patch.object(self.fixture.storage, 'delete_file',
                          wraps=self.fixture.storage.delete_file) as deletion:
            for payload, loc, error_type in invalid:
                with self.subTest(payload=payload):
                    response = self.request(
                        'POST', f"/stored-files/{uploaded['id']}/deletions", body=payload)
                    self.assert_validation_error(response, loc, error_type)
                    assert_untouched()
            response = self.request(
                'POST', f"/stored-files/{uploaded['id']}/deletions")
            status, headers, body = response
            self.assertEqual(status, 422, body)
            self.assertEqual(headers['content-type'], 'application/json')
            self.assertEqual(set(body), {'detail'})
            self.assertIsInstance(body['detail'], list)
            assert_untouched()

            for file_id in (foreign_file_id, 999999):
                with self.subTest(file_id=file_id):
                    response = self.request(
                        'POST', f'/stored-files/{file_id}/deletions',
                        body={'include_referencing_materials': True})
                    self.assert_error(response, 404, 'FILE_NOT_FOUND', context=None)
                    assert_untouched()

            self.drop_auth()
            for auth_headers, expected_code in (
                (None, 'AUTHENTICATION_REQUIRED'),
                ({'Authorization': 'Bearer invalid-token'}, 'INVALID_TOKEN'),
            ):
                response = self.request(
                    'POST', f"/stored-files/{uploaded['id']}/deletions",
                    body={'include_referencing_materials': True}, headers=auth_headers)
                self.assert_error(response, 401, expected_code, context=None)
                self.assertEqual(response[1]['www-authenticate'], 'Bearer')
                self.assertEqual(self.count(StoredFile), stored_before)
                self.assertEqual(self.count(Material), materials_before)
                self.assertEqual(self.count(runtime.Note), notes_before)
                self.assertEqual(self.fixture.storage.objects, objects_before)
                self.assertEqual(self.fixture.journal.pending(), [])
                deletion.assert_not_called()
            self.restore_auth()
            assert_untouched()
            deletion.assert_not_called()
        self.assert_download(
            self.request('GET', f"/stored-files/{uploaded['id']}/download"))
        self.assertIsNotNone(self.fixture.db.get(StoredFile, foreign_file_id))


class MaterialCopyReconciliationFlowTests(ZoneTestCase):
    def test_selected_copy_is_complete_before_any_client_writes(self):
        run_id = self.fixture.run['id']
        section_a = self.section(title='Section A', description='First', position=1)
        section_b = self.section(title='Section B', position=2)
        selected_file = self.upload_file('slides.txt', 'text/plain', b'slides')
        unselected_file = self.upload_file('plan.txt', 'text/plain', b'plan')
        feedback_file = self.upload_file('feedback.txt', 'text/plain', b'feedback')
        selected = self.create_material(
            selected_file['id'], title='Slides', description='Selected slides',
            section_id=section_a['id'], kind='presentation', position=5)
        unselected = self.create_material(
            unselected_file['id'], title='Plan', description='Unselected plan',
            section_id=section_a['id'], kind='plan', position=2)
        feedback = self.create_material(
            feedback_file['id'], title='Feedback', section_id=section_b['id'],
            kind='feedback', position=1)
        source_sections = self.request('GET', f'/launches/{run_id}/sections')[2]
        source_materials = self.request('GET', f'/launches/{run_id}/materials')[2]
        objects_before = dict(self.fixture.storage.objects)
        stored_before = self.count(StoredFile)
        with patch.object(self.fixture.storage, 'upload_file',
                          wraps=self.fixture.storage.upload_file) as uploading, \
             patch.object(self.fixture.storage, 'delete_file',
                          wraps=self.fixture.storage.delete_file) as deleting:
            status, _, copy = self.request(
                'POST', f'/launches/{run_id}/copy',
                body={'title': 'Copied launch', 'year': 2031, 'semester': 'autumn-2031',
                      'material_ids': [selected['id']]})
            self.assertEqual(status, 201, copy)
            self.assertEqual(copy['copied_from_launch_id'], run_id)
            self.assertEqual(self.fixture.storage.objects, objects_before)
            self.assertEqual(self.count(StoredFile), stored_before)
            status, _, target_materials = self.request(
                'GET', f"/launches/{copy['id']}/materials")
            self.assertEqual(status, 200)
            self.assertEqual(len(target_materials), 1)
            copied = next(iter(target_materials.values()))
            status, _, target_sections = self.request(
                'GET', f"/launches/{copy['id']}/sections")
            self.assertEqual(status, 200)
            copied_section = target_sections[str(copied['section_id'])]
            self.assertEqual(copied_section['title'], section_a['title'])
            self.assertEqual(copied_section['position'], section_a['position'])
            self.assert_material(
                copied, copy['id'], 'Slides', kind='presentation', position=5,
                section_id=copied_section['id'],
                copied_from_material_id=selected['id'],
                stored_file_id=selected_file['id'])
            self.assertEqual(copied['description'], 'Selected slides')
            self.assertEqual(copied['file'],
                             {name: selected_file[name] for name in SUMMARY_FIELDS})
            self.assertNotEqual(copied['section_id'], section_a['id'])
            self.assertNotEqual(copied['id'], selected['id'])
            source_section_values = sorted(
                source_sections.values(), key=lambda item: (item['position'], item['id']))
            target_section_values = sorted(
                target_sections.values(), key=lambda item: (item['position'], item['id']))
            self.assertEqual(
                [(s['title'], s['description'], s['position']) for s in target_section_values],
                [(s['title'], s['description'], s['position']) for s in source_section_values])
            self.assertTrue(set(target_sections).isdisjoint(source_sections))
            self.assertEqual(self.request('GET', f'/launches/{run_id}/materials')[2],
                             source_materials)
            self.assertEqual(self.request('GET', f'/launches/{run_id}/sections')[2],
                             source_sections)
            self.assertEqual(self.request('GET', f"/materials/{selected['id']}")[2], selected)
            self.assertEqual(self.request('GET', f"/materials/{unselected['id']}")[2],
                             unselected)
            self.assertEqual(self.request('GET', f"/materials/{feedback['id']}")[2],
                             feedback)
            self.assert_download(self.request('GET', f"/materials/{selected['id']}/download"))
            self.assert_download(self.request('GET', f"/materials/{unselected['id']}/download"))
            selected_refs = self.request(
                'GET', f"/stored-files/{selected_file['id']}/references")[2]
            self.assertEqual(len(selected_refs), 2)
            self.assertEqual({ref['launch_id'] for ref in selected_refs},
                             {run_id, copy['id']})
            selected_metadata = self.request(
                'GET', f"/stored-files/{selected_file['id']}")[2]
            self.assertEqual(selected_metadata['usage_count'], 2)
            for unselected_upload, source_material in ((unselected_file, unselected),
                                                       (feedback_file, feedback)):
                refs = self.request(
                    'GET', f"/stored-files/{unselected_upload['id']}/references")[2]
                self.assertEqual(len(refs), 1)
                self.assertEqual(refs[0]['launch_id'], run_id)
                self.assertEqual(refs[0]['material_id'], source_material['id'])
                metadata = self.request(
                    'GET', f"/stored-files/{unselected_upload['id']}")[2]
                self.assertEqual(metadata['usage_count'], 1)
            listing = self.request('GET', '/stored-files')[2]
            self.assertEqual(listing[str(selected_file['id'])]['usage_count'], 2)
            self.assertEqual(listing[str(unselected_file['id'])]['usage_count'], 1)
            self.assertEqual(listing[str(feedback_file['id'])]['usage_count'], 1)
            self.assertEqual(self.fixture.journal.pending(), [])
        uploading.assert_not_called()
        deleting.assert_not_called()
        self.assertEqual(self.fixture.storage.objects, objects_before)


if __name__ == '__main__':
    unittest.main()
