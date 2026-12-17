import os
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from contextvars import ContextVar
from tempfile import TemporaryDirectory
from unittest.mock import patch
from uuid import uuid4

import sqlalchemy as sa
from sqlalchemy import event
from sqlalchemy.orm import Session

import test_erd as runtime
from adapters.file_cleanup_journal import FileCleanupJournal
from core.exceptions import AppException
from models.launches import Launch
from models.materials import Material
from models.modules import Module
from models.notes import Note
from models.sections import RunSection
from models.stored_files import StoredFile
from models.users import User
from repositories.materials import MaterialRepository
from repositories.stored_files import StoredFileRepository
from services.file_cleanup import FileCleanupService
from services.stored_files import StoredFileService


class CleanupAttemptTests(unittest.TestCase):
    setUp = runtime.ERDTests.setUp
    tearDown = runtime.ERDTests.tearDown
    material = runtime.ERDTests.material
    request = runtime.ERDTests.request
    run_data = staticmethod(runtime.ERDTests.run_data)

    def worker(self):
        return FileCleanupService(
            self.files, self.storage, runtime.config.settings.S3_BUCKET, self.journal)

    def add_file(self, key, *, content=b'a'):
        self.db.rollback()
        stored = StoredFile(
            bucket=runtime.config.settings.S3_BUCKET, storage_key=key,
            original_filename='test.txt', mime_type='text/plain',
            size_bytes=len(content), uploaded_by_id=1)
        self.db.add(stored)
        self.db.commit()
        self.storage.objects[key] = (content, 'text/plain')
        return stored.id

    def test_each_attempt_releases_read_transactions_including_skipped_files(self):
        bucket = runtime.config.settings.S3_BUCKET
        valid_key = 'cleanup/valid-skipped.txt'
        file_id = self.add_file(valid_key)
        with self.journal.create(bucket, valid_key) as job:
            job.update(state='uploaded')
        with self.journal.create(bucket, 'cleanup/orphan-skipped.txt') as job:
            job.update(state='uploaded')
        starts = []
        original = self.files.get_object_for_cleanup

        def observe(bucket, key):
            starts.append(self.db.in_transaction())
            return original(bucket, key)

        self.db.rollback()
        with patch.object(self.files, 'get_object_for_cleanup', side_effect=observe):
            result = self.worker().run()
        self.assertEqual(result['protected'], 1)
        self.assertEqual(result['deleted'], 1)
        self.assertEqual(starts, [False, False])
        self.assertFalse(self.db.in_transaction())
        self.assertIsNotNone(self.db.get(StoredFile, file_id))
        self.assertIn(valid_key, self.storage.objects)
        self.assertEqual(self.journal.pending(), [])

        service = StoredFileService(self.files, self.materials, self.storage)
        get_starts = []
        original_get = self.files.get_file_by_id

        def observe_get(fid, user_id):
            get_starts.append(self.db.in_transaction())
            return original_get(fid, user_id)

        self.db.rollback()
        with patch.object(self.files, 'get_file_by_id', side_effect=observe_get):
            self.assertTrue(service.delete_file(file_id, 1)['success'])
        self.assertTrue(get_starts)
        self.assertIs(get_starts[0], False)
        self.assertFalse(self.db.in_transaction())
        self.assertIsNone(self.db.get(StoredFile, file_id))
        self.assertNotIn(valid_key, self.storage.objects)

    def test_rollback_failure_is_reported_and_later_attempt_can_recover(self):
        key = 'cleanup/recover.txt'
        file_id = self.add_file(key)
        service = StoredFileService(self.files, self.materials, self.storage)
        original = self.files.get_file_by_id

        def fail_once(fid, user_id):
            if fid == file_id:
                raise sa.exc.SQLAlchemyError('Temporary lookup failure')
            return original(fid, user_id)

        with patch.object(self.files, 'get_file_by_id', side_effect=fail_once):
            with self.assertRaises(AppException) as error:
                service.delete_file(file_id, 1)
        self.assertEqual(error.exception.status_code, 503)
        self.assertEqual(error.exception.detail['ErrorCode'], 'FILE_DELETION_START_FAILED')
        self.assertFalse(self.db.in_transaction())
        stored = self.files.get_file_by_id(file_id, 1)
        self.assertIsNotNone(stored)
        self.assertFalse(stored['deletion_pending'])
        self.assertIn(key, self.storage.objects)
        self.assertTrue(service.delete_file(file_id, 1)['success'])
        self.assertIsNone(self.files.get_file_by_id(file_id, 1))
        self.assertNotIn(key, self.storage.objects)


_request_session = ContextVar('accept_b_request_session', default=None)


class _SyncState:

    def __init__(self):
        self._condition = threading.Condition()
        self._flags = set()

    def set(self, flag):
        with self._condition:
            self._flags.add(flag)
            self._condition.notify_all()

    def has(self, flag):
        with self._condition:
            return flag in self._flags

    def wait_for(self, *flags, timeout=10):
        with self._condition:
            return self._condition.wait_for(
                lambda: any(flag in self._flags for flag in flags), timeout)


@unittest.skipUnless(
    os.environ.get('KMS_TEST_CLEANUP_DATABASE_URL') or os.environ.get('KMS_TEST_DATABASE_URL'),
    'Нужен отдельный PostgreSQL: KMS_TEST_CLEANUP_DATABASE_URL или KMS_TEST_DATABASE_URL',
)
class CleanupPostgreSQLTests(unittest.TestCase):
    request = runtime.ERDTests.request

    def setUp(self):
        url = os.environ.get('KMS_TEST_CLEANUP_DATABASE_URL') or os.environ['KMS_TEST_DATABASE_URL']
        self.engine = sa.create_engine(url, hide_parameters=True)
        self.schema = 'kms_cleanup_test_' + uuid4().hex
        self.connection = self.engine.connect()
        self.connection.execute(sa.schema.CreateSchema(self.schema))
        self.connection.execute(sa.text(f'SET search_path TO "{self.schema}"'))
        # Exercise the production tables on PostgreSQL itself. AI vector tables
        # are unrelated to file lifecycle and run in their own tests.
        tables = [table for table in runtime.database.Base.metadata.sorted_tables
                  if table.name not in {'document_chunks', 'ai_retrospectives'}]
        runtime.database.Base.metadata.create_all(self.connection, tables=tables)
        self.connection.commit()
        self.db = Session(bind=self.connection)
        self.db.add(User(id=1, username='cleanup', email='cleanup@example.com', hashed_password='unused'))
        self.db.flush()
        module = Module(owner_id=1, title='Delete', description='')
        other_module = Module(owner_id=1, title='Keep', description='')
        self.db.add_all([module, other_module])
        self.db.flush()
        launch = Launch(module_id=module.id, title='Delete', year=2026, semester='autumn-2026')
        other_launch = Launch(module_id=other_module.id, title='Keep', year=2026, semester='autumn-2026')
        self.db.add_all([launch, other_launch])
        self.db.flush()
        section = RunSection(launch_id=launch.id, title='Delete section')
        self.db.add(section)
        self.db.flush()
        self.module_id = module.id
        self.other_module_id = other_module.id
        self.launch_id = launch.id
        self.other_launch_id = other_launch.id
        self.section_id = section.id
        self.storage = runtime.FakeStorage()
        self.files = StoredFileRepository(self.db)
        self.materials = MaterialRepository(self.db)
        directory = TemporaryDirectory(prefix='kms-explicit-cleanup-')
        self.addCleanup(directory.cleanup)
        self.journal = FileCleanupJournal(directory.name)
        self.db.commit()
        runtime.app.dependency_overrides[runtime.database.get_db] = lambda: self.db
        runtime.app.dependency_overrides[runtime.get_current_user] = lambda: {'id': 1}
        runtime.app.dependency_overrides[runtime.get_file_storage] = lambda: self.storage
        runtime.app.dependency_overrides[runtime.get_file_cleanup_journal] = lambda: self.journal
        self.seed_used = self.add_file(used=True, section_id=self.section_id,
                                       title='Seed used', note=True)
        self.seed_unused = self.add_file(used=False)
        self.seed_other = self.add_file(used=True, launch_id=self.other_launch_id,
                                        title='Seed other', note=True)
        self.seed_material_ids = [
            self.seed_used['material_id'], self.seed_other['material_id']]
        self.seed_note_ids = [
            self.seed_used['note_id'], self.seed_other['note_id']]

    def tearDown(self):
        runtime.app.dependency_overrides.clear()
        self.db.close()
        self.connection.rollback()
        self.connection.execute(sa.schema.DropSchema(self.schema, cascade=True))
        self.connection.commit()
        self.connection.close()
        self.engine.dispose()

    # --- fixture helpers ------------------------------------------------

    def add_file(self, *, used=False, launch_id=None, section_id=None, title='Material',
                 bucket=None, note=False, key=None, content=b'a', object_present=True):
        self.db.rollback()
        key = key or f'cleanup/{uuid4().hex}.txt'
        stored = StoredFile(
            bucket=bucket or runtime.config.settings.S3_BUCKET, storage_key=key,
            original_filename='file.txt', mime_type='text/plain',
            size_bytes=len(content), uploaded_by_id=1)
        self.db.add(stored)
        self.db.flush()
        material = None
        note_row = None
        if used:
            material = Material(
                launch_id=launch_id or self.launch_id, section_id=section_id,
                stored_file_id=stored.id, title=title)
            self.db.add(material)
            self.db.flush()
            if note:
                note_row = Note(
                    launch_id=material.launch_id, material_id=material.id,
                    section_id=section_id, author_id=1, title='Note', content='Text')
                self.db.add(note_row)
                self.db.flush()
        self.db.commit()
        if object_present:
            self.storage.objects[key] = (content, 'text/plain')
        return {
            'file_id': stored.id,
            'key': key,
            'material_id': material.id if material is not None else None,
            'note_id': note_row.id if note_row is not None else None,
        }

    def attach_material(self, file_id, *, launch_id=None, section_id=None,
                        title='Material', note=False):
        self.db.rollback()
        material = Material(
            launch_id=launch_id or self.launch_id, section_id=section_id,
            stored_file_id=file_id, title=title)
        self.db.add(material)
        self.db.flush()
        note_row = None
        if note:
            note_row = Note(
                launch_id=material.launch_id, material_id=material.id,
                section_id=section_id, author_id=1, title='Note', content='Text')
            self.db.add(note_row)
            self.db.flush()
        self.db.commit()
        return material.id, (note_row.id if note_row is not None else None)

    @contextmanager
    def observe(self):
        connection = self.engine.connect()
        try:
            connection.execute(sa.text(f'SET search_path TO "{self.schema}"'))
            connection.commit()
            yield connection
        finally:
            connection.close()

    def send(self, method, path, body=None, fail_commit=None):
        connection = self.engine.connect()
        connection.execute(sa.text(f'SET search_path TO "{self.schema}"'))
        connection.commit()
        session = Session(bind=connection)
        previous = runtime.app.dependency_overrides.get(runtime.database.get_db)
        runtime.app.dependency_overrides[runtime.database.get_db] = lambda: session
        try:
            if fail_commit is None:
                return self.request(method, path, body=body)
            original = session.commit
            triggered = [False]

            def failing_commit(*args, **kwargs):
                if not triggered[0]:
                    triggered[0] = True
                    if fail_commit == 'sql':
                        raise sa.exc.SQLAlchemyError('Simulated marker failure')
                    raise sa.exc.IntegrityError('statement', {}, Exception('conflict'))
                return original(*args, **kwargs)

            with patch.object(session, 'commit', side_effect=failing_commit):
                return self.request(method, path, body=body)
        finally:
            runtime.app.dependency_overrides[runtime.database.get_db] = previous or (lambda: self.db)
            session.close()
            connection.close()

    def fresh_request(self, method, path, body=None):
        return self.send(method, path, body)

    @contextmanager
    def admin_session(self):
        connection = self.engine.connect()
        connection.execute(sa.text(f'SET search_path TO "{self.schema}"'))
        connection.commit()
        session = Session(bind=connection)
        try:
            yield session
        finally:
            session.close()
            connection.close()

    def assert_error(self, response, status, code, file_id=None):
        actual_status, body = response
        self.assertEqual(actual_status, status, body)
        self.assertEqual(set(body), {'error'}, body)
        error = body['error']
        self.assertEqual(set(error), {'ErrorCode', 'ErrorMessage', 'ErrorField', 'ErrorContext'})
        self.assertEqual(error['ErrorCode'], code)
        self.assertIsInstance(error['ErrorMessage'], str)
        self.assertTrue(error['ErrorMessage'])
        self.assertIn(error['ErrorField'], (None, 'file_id'))
        context = error['ErrorContext']
        if context is not None:
            self.assertNotIn('file_ids', context)
            self.assertEqual(context, {'file_id': file_id})
        return error

    def target_request(self, target):
        file_id = target['file_id']
        if target['kind'] == 'strict':
            return 'DELETE', f'/stored-files/{file_id}', None
        return 'POST', f'/stored-files/{file_id}/deletions', {
            'include_referencing_materials': True,
        }

    def create_target(self, kind, bucket=None):
        stored = self.add_file(used=False, bucket=bucket)
        target = {
            'kind': kind, 'file_id': stored['file_id'], 'key': stored['key'],
            'materials': [], 'notes': [], 'section_note_id': None,
        }
        if kind == 'cascade':
            first_material, first_note = self.attach_material(
                stored['file_id'], launch_id=self.launch_id,
                section_id=self.section_id, title='Target material', note=True)
            second_material, second_note = self.attach_material(
                stored['file_id'], launch_id=self.other_launch_id,
                title='Other launch material', note=True)
            self.db.rollback()
            section_note = Note(
                launch_id=self.launch_id, section_id=self.section_id,
                author_id=1, title='Section only', content='Text')
            self.db.add(section_note)
            self.db.commit()
            target['materials'] = [first_material, second_material]
            target['notes'] = [first_note, second_note]
            target['section_note_id'] = section_note.id
        return target

    def row_for(self, file_id):
        with self.observe() as conn:
            return conn.execute(sa.text(
                'SELECT deletion_pending, storage_key FROM stored_files WHERE id=:id'
            ), {'id': file_id}).first()

    def material_exists(self, material_id):
        with self.observe() as conn:
            return conn.scalar(sa.text(
                'SELECT count(*) FROM materials WHERE id=:id'
            ), {'id': material_id}) > 0

    def note_row(self, note_id):
        with self.observe() as conn:
            return conn.execute(sa.text(
                'SELECT material_id, section_id, launch_id, title, content '
                'FROM notes WHERE id=:id'
            ), {'id': note_id}).first()

    def assert_unrelated_intact(self):
        with self.observe() as conn:
            for file_id in (self.seed_used['file_id'], self.seed_unused['file_id'],
                            self.seed_other['file_id']):
                row = conn.execute(sa.text(
                    'SELECT deletion_pending FROM stored_files WHERE id=:id'
                ), {'id': file_id}).first()
                self.assertIsNotNone(row)
                self.assertFalse(row[0])
            for material_id in self.seed_material_ids:
                self.assertGreater(conn.scalar(sa.text(
                    'SELECT count(*) FROM materials WHERE id=:id'
                ), {'id': material_id}), 0)
            for note_id in self.seed_note_ids:
                self.assertGreater(conn.scalar(sa.text(
                    'SELECT count(*) FROM notes WHERE id=:id'
                ), {'id': note_id}), 0)
        for stored in (self.seed_used, self.seed_unused, self.seed_other):
            self.assertIn(stored['key'], self.storage.objects)

    def assert_target_untouched(self, target):
        row = self.row_for(target['file_id'])
        self.assertIsNotNone(row)
        self.assertFalse(row[0])
        self.assertIn(target['key'], self.storage.objects)
        for material_id in target['materials']:
            self.assertTrue(self.material_exists(material_id))
        for index, note in enumerate(target['notes']):
            saved = self.note_row(note)
            self.assertIsNotNone(saved)
            self.assertIsNotNone(saved[0])
            if target['kind'] == 'cascade' and index == 0:
                self.assertEqual(saved[1], self.section_id)
        if target['kind'] == 'cascade':
            section_note = self.note_row(target['section_note_id'])
            self.assertIsNotNone(section_note)
            self.assertEqual(section_note[1], self.section_id)
        self.assert_unrelated_intact()

    def assert_logical_cascade_deleted(self, target):
        self.assertIsNotNone(self.row_for(target['file_id']))
        self.assertTrue(self.row_for(target['file_id'])[0])
        for material_id in target['materials']:
            self.assertFalse(self.material_exists(material_id))
        for index, note in enumerate(target['notes']):
            saved = self.note_row(note)
            self.assertIsNotNone(saved)
            self.assertIsNone(saved[0])
            if target['kind'] == 'cascade' and index == 0:
                self.assertEqual(saved[1], self.section_id)
            if target['kind'] == 'cascade' and index == 1:
                self.assertIsNone(saved[1])
            self.assertEqual(saved[3:], ('Note', 'Text'))
        section_note = self.note_row(target['section_note_id'])
        self.assertIsNotNone(section_note)
        self.assertEqual(section_note[1], self.section_id)

    def assert_final_deleted(self, target):
        self.assertIsNone(self.row_for(target['file_id']))
        self.assertNotIn(target['key'], self.storage.objects)
        for material_id in target['materials']:
            self.assertFalse(self.material_exists(material_id))
        for index, note in enumerate(target['notes']):
            saved = self.note_row(note)
            self.assertIsNotNone(saved)
            self.assertIsNone(saved[0])
            if target['kind'] == 'cascade' and index == 0:
                self.assertEqual(saved[1], self.section_id)
            if target['kind'] == 'cascade' and index == 1:
                self.assertIsNone(saved[1])
        if target['kind'] == 'cascade':
            section_note = self.note_row(target['section_note_id'])
            self.assertIsNotNone(section_note)
            self.assertEqual(section_note[1], self.section_id)
        self.assertEqual(self.journal.pending(), [])
        self.assert_unrelated_intact()

    # --- B02 ------------------------------------------------------------

    def test_explicit_delete_resumes_after_storage_and_record_errors(self):
        from psycopg2.extensions import TRANSACTION_STATUS_INERROR

        for kind in ('strict', 'cascade'):
            for stage in ('marker', 'unconfigured', 'storage', 'record'):
                with self.subTest(kind=kind, stage=stage):
                    self.storage.delete_error = False
                    bucket = 'other-bucket' if stage == 'unconfigured' else None
                    target = self.create_target(kind, bucket=bucket)
                    method, path, body = self.target_request(target)
                    file_id = target['file_id']

                    if stage == 'marker':
                        with patch.object(self.storage, 'delete_file',
                                          wraps=self.storage.delete_file) as deletion:
                            response = self.send(method, path, body, fail_commit='sql')
                            deletion.assert_not_called()
                        self.assert_error(response, 503, 'FILE_DELETION_START_FAILED', file_id)
                        self.assert_target_untouched(target)
                        status, response = self.fresh_request(method, path, body)
                        self.assertEqual(status, 200, response)
                        self.assert_final_deleted(target)
                    elif stage == 'unconfigured':
                        with patch.object(self.storage, 'delete_file',
                                          wraps=self.storage.delete_file) as deletion:
                            response = self.send(method, path, body)
                            deletion.assert_not_called()
                        self.assert_error(response, 503, 'FILE_STORAGE_NOT_CONFIGURED', file_id)
                        self.assert_target_untouched(target)
                        with self.admin_session() as admin:
                            admin.execute(sa.text(
                                'UPDATE stored_files SET bucket=:bucket WHERE id=:id'
                            ), {'bucket': runtime.config.settings.S3_BUCKET, 'id': file_id})
                            admin.commit()
                        status, response = self.fresh_request(method, path, body)
                        self.assertEqual(status, 200, response)
                        self.assert_final_deleted(target)
                    elif stage == 'storage':
                        self.storage.delete_error = True
                        response = self.send(method, path, body)
                        self.assert_error(response, 503, 'STORAGE_DELETION_PENDING', file_id)
                        row = self.row_for(file_id)
                        self.assertIsNotNone(row)
                        self.assertTrue(row[0])
                        self.assertIn(target['key'], self.storage.objects)
                        if kind == 'cascade':
                            self.assert_logical_cascade_deleted(target)
                        status, response = self.send(
                            'POST', f'/launches/{self.launch_id}/materials',
                            {'stored_file_id': file_id, 'title': 'New reference'})
                        self.assertEqual(status, 409, response)
                        self.assertEqual(response['error']['ErrorCode'], 'FILE_DELETION_PENDING')
                        status, response = self.send(
                            'GET', f'/stored-files/{file_id}/download')
                        self.assertEqual(status, 409, response)
                        self.assertEqual(response['error']['ErrorCode'], 'FILE_DELETION_PENDING')
                        self.assert_unrelated_intact()
                        self.storage.delete_error = False
                        status, response = self.fresh_request(method, path, body)
                        self.assertEqual(status, 200, response)
                        self.assert_final_deleted(target)
                    else:
                        original = StoredFileRepository.delete_file
                        triggered = [False]
                        states = []

                        def fail_record(repository, target_file_id, *args, **kwargs):
                            if target_file_id == file_id and not triggered[0]:
                                triggered[0] = True
                                try:
                                    repository.db.execute(sa.text('SELECT 1 / 0'))
                                except sa.exc.DBAPIError as error:
                                    self.assertEqual(error.orig.pgcode, '22012')
                                    driver = repository.db.connection().connection.driver_connection
                                    states.append(driver.get_transaction_status())
                                    self.assertEqual(states, [TRANSACTION_STATUS_INERROR])
                                    raise
                            return original(repository, target_file_id, *args, **kwargs)

                        with patch.object(StoredFileRepository, 'delete_file', new=fail_record):
                            response = self.send(method, path, body)
                        self.assert_error(response, 503, 'FILE_RECORD_DELETION_PENDING', file_id)
                        self.assertEqual(triggered, [True])
                        self.assertEqual(states, [TRANSACTION_STATUS_INERROR])
                        row = self.row_for(file_id)
                        self.assertIsNotNone(row)
                        self.assertTrue(row[0])
                        self.assertNotIn(target['key'], self.storage.objects)
                        if kind == 'cascade':
                            self.assert_logical_cascade_deleted(target)
                        self.assert_unrelated_intact()
                        status, response = self.fresh_request(method, path, body)
                        self.assertEqual(status, 200, response)
                        self.assert_final_deleted(target)

                    response = self.fresh_request(method, path, body)
                    self.assert_error(response, 404, 'FILE_NOT_FOUND', file_id)
                    self.assert_unrelated_intact()

        # Cascade transaction conflict before any S3 work.
        target = self.create_target('cascade')
        method, path, body = self.target_request(target)
        with patch.object(self.storage, 'delete_file',
                          wraps=self.storage.delete_file) as deletion:
            response = self.send(method, path, body, fail_commit='integrity')
            deletion.assert_not_called()
        self.assert_error(response, 409, 'RELATED_DATA_CHANGED', target['file_id'])
        self.assert_target_untouched(target)
        status, response = self.fresh_request(method, path, body)
        self.assertEqual(status, 200, response)
        self.assert_final_deleted(target)

    # --- B03 ------------------------------------------------------------

    @contextmanager
    def thread_local_db(self, sessions):
        previous = runtime.app.dependency_overrides.get(runtime.database.get_db)
        runtime.app.dependency_overrides[runtime.database.get_db] = (
            lambda: _request_session.get())
        try:
            yield
        finally:
            runtime.app.dependency_overrides[runtime.database.get_db] = previous or (lambda: self.db)

    def open_session(self, role):
        connection = self.engine.connect()
        connection.execute(sa.text(f'SET search_path TO "{self.schema}"'))
        connection.commit()
        connection.info['role'] = role
        return connection, Session(bind=connection)

    def request_worker(self, sessions, method, path, body, role, state, label, after_flush=None):
        connection, session = self.open_session(role)
        if after_flush is not None:
            event.listen(session, 'after_flush', after_flush)
        previous = _request_session.get()
        token = _request_session.set(session)
        try:
            return self.request(method, path, body=body)
        finally:
            _request_session.reset(token)
            if after_flush is not None:
                event.remove(session, 'after_flush', after_flush)
            session.close()
            connection.close()
            state.set(label + '_done')

    @contextmanager
    def watch_delete_lock(self, state):
        signaled = [False]

        def listener(conn, cursor, statement, parameters, context, executemany):
            lower = statement.lower()
            if (conn.info.get('role') == 'delete' and not signaled[0]
                    and ('stored_files' in lower or 'pg_advisory' in lower)):
                signaled[0] = True
                state.set('delete_waiting')

        event.listen(self.engine, 'before_cursor_execute', listener)
        try:
            yield
        finally:
            event.remove(self.engine, 'before_cursor_execute', listener)

    def test_attach_and_delete_are_serialized(self):
        sessions = {}

        # Committed reference before strict delete -> FILE_IN_USE, no marker/S3.
        for variant in ('create', 'patch'):
            with self.subTest(outcome='reference_before_delete', variant=variant):
                target = self.add_file(used=False)
                file_id = target['file_id']
                if variant == 'patch':
                    old = self.add_file(used=False)
                    material_id, _ = self.attach_material(old['file_id'], title='Patch target')
                    attach_method, attach_path, attach_body = (
                        'PATCH', f'/materials/{material_id}',
                        {'stored_file_id': file_id})
                    expected_status = 200
                else:
                    attach_method, attach_path, attach_body = (
                        'POST', f'/launches/{self.launch_id}/materials',
                        {'stored_file_id': file_id, 'title': 'Race material'})
                    expected_status = 201
                state = _SyncState()
                release_attach = threading.Event()
                paused = [False]

                def pause_attach(session, flush_context):
                    if paused[0]:
                        return
                    if any(isinstance(obj, Material)
                           for obj in list(session.new) + list(session.dirty)):
                        paused[0] = True
                        state.set('attach_flushed')
                        if not release_attach.wait(10):
                            raise RuntimeError('Attach release timed out')

                deletes_before = len(self.storage.delete_calls)
                with self.thread_local_db(sessions), \
                        self.watch_delete_lock(state), \
                        ThreadPoolExecutor(max_workers=2) as pool:
                    attach_future = pool.submit(
                        self.request_worker, sessions, attach_method, attach_path,
                        attach_body, 'attach', state, 'attach', pause_attach)
                    try:
                        state.wait_for('attach_flushed', 'attach_done', timeout=10)
                        self.assertTrue(
                            state.has('attach_flushed'),
                            'Attach request did not reach the flushed material state before commit')
                        delete_future = pool.submit(
                            self.request_worker, sessions, 'DELETE',
                            f'/stored-files/{file_id}', None, 'delete', state, 'delete')
                        state.wait_for('delete_waiting', 'delete_done', timeout=10)
                        self.assertTrue(
                            state.has('delete_waiting'),
                            'Strict delete did not wait on the file lock')
                    finally:
                        release_attach.set()
                    attach_result = attach_future.result(timeout=20)
                    delete_result = delete_future.result(timeout=20)
                self.assertEqual(attach_result[0], expected_status, attach_result)
                self.assertEqual(delete_result[0], 409, delete_result)
                self.assertEqual(delete_result[1]['error']['ErrorCode'], 'FILE_IN_USE')
                self.assertEqual(len(self.storage.delete_calls), deletes_before)
                row = self.row_for(file_id)
                self.assertIsNotNone(row)
                self.assertFalse(row[0])
                self.assertIn(target['key'], self.storage.objects)
                with self.observe() as observer:
                    if variant == 'create':
                        self.assertEqual(observer.scalar(sa.text(
                            'SELECT count(*) FROM materials WHERE stored_file_id=:id'
                        ), {'id': file_id}), 1)
                    else:
                        self.assertEqual(observer.scalar(sa.text(
                            'SELECT stored_file_id FROM materials WHERE id=:id'
                        ), {'id': material_id}), file_id)
                self.assertEqual(self.journal.pending(), [])

        # Committed marker before attach -> FILE_DELETION_PENDING, no new reference/object deletion.
        for variant in ('create', 'patch'):
            with self.subTest(outcome='marker_before_attach', variant=variant):
                target = self.add_file(used=False)
                file_id = target['file_id']
                material_id = None
                if variant == 'patch':
                    old = self.add_file(used=False)
                    material_id, _ = self.attach_material(old['file_id'], title='Patch pending')
                    attach_method, attach_path, attach_body = (
                        'PATCH', f'/materials/{material_id}',
                        {'stored_file_id': file_id})
                else:
                    attach_method, attach_path, attach_body = (
                        'POST', f'/launches/{self.launch_id}/materials',
                        {'stored_file_id': file_id, 'title': 'Pending attach'})
                state = _SyncState()
                allow_s3 = threading.Event()
                original_delete = self.storage.delete_file
                paused = [False]

                def paused_delete(key):
                    if not paused[0]:
                        paused[0] = True
                        state.set('marker_committed')
                        if not allow_s3.wait(10):
                            raise RuntimeError('S3 delete release timed out')
                    return original_delete(key)

                with self.thread_local_db(sessions), \
                        patch.object(self.storage, 'delete_file', side_effect=paused_delete), \
                        ThreadPoolExecutor(max_workers=2) as pool:
                    delete_future = pool.submit(
                        self.request_worker, sessions, 'DELETE',
                        f'/stored-files/{file_id}', None, 'delete', state, 'delete')
                    try:
                        state.wait_for('marker_committed', 'delete_done', timeout=10)
                        self.assertTrue(
                            state.has('marker_committed'),
                            'Strict delete did not commit the pending marker before S3')
                        pending_row = self.row_for(file_id)
                        self.assertIsNotNone(pending_row)
                        self.assertTrue(pending_row[0])
                        self.assertIn(target['key'], self.storage.objects)
                        attach_future = pool.submit(
                            self.request_worker, sessions, attach_method, attach_path,
                            attach_body, 'attach', state, 'attach')
                        state.wait_for('attach_done', timeout=10)
                        self.assertTrue(
                            state.has('attach_done'),
                            'Attach blocked behind the S3 deletion phase')
                        attach_result = attach_future.result(timeout=10)
                    finally:
                        allow_s3.set()
                    delete_result = delete_future.result(timeout=20)
                self.assertEqual(delete_result[0], 200, delete_result)
                self.assertEqual(attach_result[0], 409, attach_result)
                self.assertEqual(attach_result[1]['error']['ErrorCode'], 'FILE_DELETION_PENDING')
                self.assertIsNone(self.row_for(file_id))
                self.assertNotIn(target['key'], self.storage.objects)
                with self.observe() as observer:
                    if variant == 'create':
                        self.assertEqual(observer.scalar(sa.text(
                            'SELECT count(*) FROM materials WHERE stored_file_id=:id'
                        ), {'id': file_id}), 0)
                    else:
                        self.assertNotEqual(observer.scalar(sa.text(
                            'SELECT stored_file_id FROM materials WHERE id=:id'
                        ), {'id': material_id}), file_id)
                self.assertEqual(self.journal.pending(), [])

        # Cascade includes a committed reference removed atomically with note detachment.
        with self.subTest(outcome='cascade_includes_committed_reference'):
            old = self.add_file(used=False)
            target = self.add_file(used=False)
            material_id, note_id = self.attach_material(
                old['file_id'], launch_id=self.launch_id,
                section_id=self.section_id, title='Cascade race', note=True)
            state = _SyncState()
            release_attach = threading.Event()
            paused = [False]

            def pause_attach(session, flush_context):
                if paused[0]:
                    return
                if any(isinstance(obj, Material)
                       for obj in list(session.new) + list(session.dirty)):
                    paused[0] = True
                    state.set('attach_flushed')
                    if not release_attach.wait(10):
                        raise RuntimeError('Attach release timed out')

            with self.thread_local_db(sessions), \
                    self.watch_delete_lock(state), \
                    ThreadPoolExecutor(max_workers=2) as pool:
                attach_future = pool.submit(
                    self.request_worker, sessions, 'PATCH', f'/materials/{material_id}',
                    {'stored_file_id': target['file_id']}, 'attach', state,
                    'attach', pause_attach)
                try:
                    state.wait_for('attach_flushed', 'attach_done', timeout=10)
                    self.assertTrue(
                        state.has('attach_flushed'),
                        'Cascade race attach did not flush before commit')
                    delete_future = pool.submit(
                        self.request_worker, sessions, 'POST',
                        f"/stored-files/{target['file_id']}/deletions",
                        {'include_referencing_materials': True}, 'delete', state, 'delete')
                    state.wait_for('delete_waiting', 'delete_done', timeout=10)
                    self.assertTrue(
                        state.has('delete_waiting'),
                        'Cascade delete did not wait on the file lock')
                finally:
                    release_attach.set()
                attach_result = attach_future.result(timeout=20)
                delete_result = delete_future.result(timeout=20)
            self.assertEqual(attach_result[0], 200, attach_result)
            self.assertEqual(delete_result[0], 200, delete_result)
            self.assertIsNone(self.row_for(target['file_id']))
            self.assertNotIn(target['key'], self.storage.objects)
            self.assertFalse(self.material_exists(material_id))
            saved_note = self.note_row(note_id)
            self.assertIsNotNone(saved_note)
            self.assertIsNone(saved_note[0])
            self.assertEqual(saved_note[1], self.section_id)
            self.assertIsNotNone(self.row_for(old['file_id']))
            self.assertIn(old['key'], self.storage.objects)
            self.assert_unrelated_intact()
            self.assertEqual(self.journal.pending(), [])
