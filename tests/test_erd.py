import asyncio
import inspect
import io
import json
import logging
import os
import sys
import threading
import types
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
from uuid import uuid4

import sqlalchemy as sa
from pydantic import SecretStr, ValidationError
from sqlalchemy import create_engine, event, func, select
from sqlalchemy.dialects import postgresql
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.orm import Session, declarative_base
from sqlalchemy.pool import StaticPool
from sqlalchemy.schema import CreateTable
from file_samples import SAMPLES

APP = Path(__file__).resolve().parents[1] / 'app'
sys.path.insert(0, str(APP))
engine = create_engine('sqlite://', connect_args={'check_same_thread': False}, poolclass=StaticPool)
@event.listens_for(engine, 'connect')
def enable_foreign_keys(connection, record):
    connection.execute('PRAGMA foreign_keys=ON')

database = types.ModuleType('core.database')
database.Base = declarative_base()
database.engine = engine
database.get_db = lambda: None
sys.modules['core.database'] = database
config = types.ModuleType('core.config')
config.settings = types.SimpleNamespace(S3_BUCKET='fake-test-bucket', SECRET_KEY=SecretStr('test-secret-key-that-is-only-used-in-tests'), TOKEN_ALGORITHM='HS256', TOKEN_LIFETIME_MINUTES=30, CORS_ORIGINS=[])
sys.modules['core.config'] = config

import models
from models.users import User
from models.modules import Module
from models.launches import Launch
from models.sections import RunSection
from models.stored_files import StoredFile
from models.materials import Material
from models.notes import Note
from models.launch_reflections import LaunchReflection
from models.enums import MaterialKind, FileIndexStatus
from repositories.modules import ModuleRepository
from repositories.launches import LaunchRepository
from repositories.sections import SectionRepository
from repositories.materials import MaterialRepository
from repositories.notes import NoteRepository
from repositories.stored_files import StoredFileRepository
from services.modules import ModuleService
from services.launches import LaunchService
from services.sections import SectionService
from services.materials import MaterialService
from services.notes import NoteService
from services.stored_files import StoredFileService
from services.file_cleanup import FileCleanupService
from schemas.launches import CreateLaunchRequest, UpdateLaunchRequest
from schemas.modules import CreateModuleRequest, UpdateModuleRequest
from schemas.sections import CreateSectionRequest, UpdateSectionRequest
from schemas.materials import CopyMaterialRequest, MaterialUpload, UpdateMaterialRequest
from schemas.notes import CreateNoteRequest, UpdateNoteRequest
from adapters.file_storage.base import FileStorageError, StoredFileNotFound
from core.depends import get_current_user, get_file_storage
from core.depends import get_file_cleanup_journal
from adapters.file_cleanup_journal import FileCleanupJournal
from main import app

logging.disable(logging.CRITICAL)


MAX_FILE_SIZE = 25 * 1024 * 1024


class FakeStorage:

    def __init__(self):
        self.objects = {}
        self.upload_error = False
        self.delete_error = False
        self.download_error = False
        self.delete_calls = []

    def upload_file(self, key, data, content_type='application/octet-stream'):
        if self.upload_error:
            raise FileStorageError('fake upload failure')
        self.objects[key] = (data, content_type)
        return key

    def delete_file(self, key):
        if self.delete_error:
            raise FileStorageError('fake delete failure')
        self.delete_calls.append(key)
        self.objects.pop(key, None)

    def get_download_url(self, key, expires_in=3600):
        if self.download_error:
            raise FileStorageError('fake download failure')
        if key not in self.objects:
            raise StoredFileNotFound('fake missing file')
        return f'https://fake.invalid/{key}?expires={expires_in}'

    def read_file(self, key):
        if key not in self.objects:
            raise StoredFileNotFound('fake missing file')
        return self.objects[key][0]


def upload(name='test.txt', mime='text/plain', data=b'a', declared_size=None):
    return MaterialUpload(io.BytesIO(data), name, mime, len(data) if declared_size is None else declared_size)


def build_service(cls, candidates):
    parameters = inspect.signature(cls.__init__).parameters
    return cls(**{name: candidates[name] for name in parameters if name != 'self' and name in candidates})


def build_stored_file_service(repository, materials, storage, journal):
    return build_service(StoredFileService, {
        'repository': repository, 'materials': materials, 'storage': storage,
        'journal': journal, 'cleanup_journal': journal, 'file_cleanup_journal': journal,
    })


UPLOAD_METHOD_NAMES = ('create_file', 'upload_file', 'create_stored_file', 'register_file', 'upload')


def upload_via_service(service, user_id, file):
    target = getattr(service, '_service', service)
    name = next((candidate for candidate in UPLOAD_METHOD_NAMES
                 if callable(getattr(target, candidate, None))), None)
    if name is None:
        raise AssertionError('StoredFileService has no library upload method')
    method = getattr(target, name)
    positional = [parameter.name for parameter in inspect.signature(method).parameters.values()
                  if parameter.kind in (parameter.POSITIONAL_ONLY, parameter.POSITIONAL_OR_KEYWORD)]
    if positional and positional[0] in ('file', 'upload'):
        return getattr(service, name)(file, user_id)
    return getattr(service, name)(user_id, file)


class ERDTests(unittest.TestCase):

    def setUp(self):
        database.Base.metadata.create_all(engine)
        self.db = Session(engine)
        self.db.add_all([User(id=i, username=f'user{i}', email=f'user{i}@example.com', hashed_password='unused') for i in (1, 2)])
        self.db.commit()
        self.modules = ModuleRepository(self.db)
        self.launches = LaunchRepository(self.db)
        self.sections = SectionRepository(self.db)
        self.materials = MaterialRepository(self.db)
        self.notes = NoteRepository(self.db)
        self.files = StoredFileRepository(self.db)
        self.storage = FakeStorage()
        cleanup_directory = TemporaryDirectory(prefix='kms-cleanup-journal-')
        self.cleanup_directory = cleanup_directory
        self.addCleanup(cleanup_directory.cleanup)
        self.journal = FileCleanupJournal(cleanup_directory.name)
        self.file_service = build_stored_file_service(self.files, self.materials, self.storage, self.journal)
        file_candidates = {'files': self.file_service, 'stored_files': self.file_service,
                           'file_service': self.file_service, 'stored_file_service': self.file_service}
        self.module_service = build_service(ModuleService, {'repository': self.modules, **file_candidates})
        self.launch_service = build_service(LaunchService, {'repository': self.launches, 'modules': self.modules, **file_candidates})
        self.section_service = build_service(SectionService, {'repository': self.sections, 'launches': self.launches, **file_candidates})
        self.note_service = build_service(NoteService, {'repository': self.notes, 'launches': self.launches, 'materials': self.materials, 'sections': self.sections})
        self.material_service = build_service(MaterialService, {
            'repository': self.materials, 'launches': self.launches, 'sections': self.sections,
            'storage': self.storage, 'notes': self.notes, 'journal': self.journal,
            'cleanup_journal': self.journal, 'file_cleanup_journal': self.journal, **file_candidates,
        })
                # Поддержка старого и нового контрактов ошибок в тестах.
        from fastapi import HTTPException

        class ServiceErrorAdapter:
            def __init__(self, service):
                self._service = service

            def __getattr__(self, name):
                original = getattr(self._service, name)
                if not callable(original):
                    return original

                def call(*args, **kwargs):
                    try:
                        return original(*args, **kwargs)
                    except HTTPException as exc:
                        detail = exc.detail
                        if not (
                            isinstance(detail, dict)
                            and isinstance(detail.get("ErrorCode"), str)
                            and isinstance(detail.get("ErrorMessage"), str)
                            and detail["ErrorMessage"]
                            and 400 <= exc.status_code < 600
                        ):
                            raise AssertionError(
                                "Некорректный формат исключения"
                            ) from exc

                        return {
                            "success": False,
                            "status_code": exc.status_code,
                            "message": detail["ErrorMessage"],
                        }

                return call

        for name in (
            "file_service",
            "module_service",
            "launch_service",
            "section_service",
            "note_service",
            "material_service",
        ):
            setattr(
                self,
                name,
                ServiceErrorAdapter(getattr(self, name)),
            )
        self.module = self.modules.create_module(1, {'title': 'Module', 'description': ''})
        self.other_module = self.modules.create_module(2, {'title': 'Other', 'description': ''})
        self.run = self.launches.create_launch(self.module['id'], self.run_data('2026'))
        self.target = self.launches.create_launch(self.module['id'], self.run_data('2027'))
        self.other_run = self.launches.create_launch(self.other_module['id'], self.run_data('Other'))
        app.dependency_overrides[database.get_db] = lambda: self.db
        app.dependency_overrides[get_current_user] = lambda: {'id': 1}
        app.dependency_overrides[get_file_storage] = lambda: self.storage
        app.dependency_overrides[get_file_cleanup_journal] = lambda: self.journal

    def tearDown(self):
        app.dependency_overrides.clear()
        self.db.rollback()
        self.db.close()
        database.Base.metadata.drop_all(engine)
        self.cleanup_directory.cleanup()

    @staticmethod
    def run_data(title):
        return {'title': title, 'description': '', 'year': 2026, 'semester': 'autumn-2026'}

    def copy_request(self, title, **overrides):
        from schemas import launches as launch_schemas
        model = (getattr(launch_schemas, 'CopyLaunchRequest', None)
                 or getattr(launch_schemas, 'LaunchCopyRequest', None))
        if model is None:
            self.fail('v3 launch copy request schema is missing')
        return model(**{**self.run_data(title), **overrides})

    def multipart_file(self, filename='test.txt', mime='text/plain', data=b'a', fields=()):
        boundary = f'kms-erd-boundary-{threading.get_ident()}-{len(data)}'
        parts = []
        for name, value in fields:
            parts.append(
                f'--{boundary}\r\nContent-Disposition: form-data; name="{name}"\r\n\r\n'.encode()
                + str(value).encode() + b'\r\n')
        parts.append(
            f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="{filename}"\r\n'
            f'Content-Type: {mime}\r\n\r\n'.encode() + data + b'\r\n')
        parts.append(f'--{boundary}--\r\n'.encode())
        return b''.join(parts), {'content-type': f'multipart/form-data; boundary={boundary}'}

    def upload_library_http(self, filename='test.txt', mime='text/plain', data=b'a'):
        raw, headers = self.multipart_file(filename, mime, data)
        return self.request('POST', '/stored-files', raw=raw, headers=headers)

    def attach_material_http(self, stored_file_id, launch_id=None, title='Material',
                             section_id=None, kind=None, position=None, description=None):
        payload = {'stored_file_id': stored_file_id, 'title': title}
        for name, value in (('section_id', section_id), ('kind', kind), ('position', position),
                            ('description', description)):
            if value is not None:
                payload[name] = value
        return self.request('POST', f"/launches/{launch_id or self.run['id']}/materials", body=payload)

    def library_upload(self, file=None, user_id=1):
        return upload_via_service(self.file_service, user_id, file or upload())

    def material(self, section_id=None, launch_id=None, title='Material', kind=None,
                 position=None, description=None, filename='test.txt', mime='text/plain', data=b'a'):
        status, stored = self.upload_library_http(filename, mime, data)
        self.assertEqual(status, 201, stored)
        self.assertEqual(stored['usage_count'], 0)
        status, material = self.attach_material_http(
            stored['id'], launch_id=launch_id, title=title, section_id=section_id,
            kind=kind, position=position, description=description)
        self.assertEqual(status, 201, material)
        self.assertEqual(material['file']['id'], stored['id'])
        return material

    def section(self, launch=None, position=0):
        return self.sections.create_section(launch or self.run['id'], {'title': 'Section', 'position': position})

    def request(self, method, path, body=None, headers=None, raw=None):
        async def invoke():
            data = raw if raw is not None else json.dumps(body).encode() if body is not None else b''
            request_headers = [(b'content-type', b'application/json')] if raw is None else []
            request_headers += [(k.lower().encode(), v.encode()) for k, v in (headers or {}).items()]
            sent = False
            messages = []
            async def receive():
                nonlocal sent
                if sent:
                    return {'type': 'http.disconnect'}
                sent = True
                return {'type': 'http.request', 'body': data, 'more_body': False}
            async def send(message):
                messages.append(message)
            await app({'type': 'http', 'asgi': {'version': '3.0'}, 'http_version': '1.1', 'method': method, 'scheme': 'http', 'path': path, 'raw_path': path.encode(), 'query_string': b'', 'root_path': '', 'headers': request_headers, 'server': ('test', 80), 'client': ('test', 1)}, receive, send)
            status = next(m['status'] for m in messages if m['type'] == 'http.response.start')
            data = b''.join(m.get('body', b'') for m in messages if m['type'] == 'http.response.body')
            return status, json.loads(data) if data else None
        return asyncio.run(invoke())

    def test_delete_original_launch_preserves_copied_launch(self):
        section = self.section()
        material = self.material(section['id'])
        copied_run = self.launch_service.copy_launch(self.run['id'], 1, self.copy_request('Copy'))
        self.assertTrue(copied_run['success'])
        self.assertTrue(self.launch_service.delete_launch(self.run['id'], 1)['success'])
        copy = self.launches.get_launch_by_id(copied_run['id'], 1)
        self.assertIsNone(copy['copied_from_launch_id'])
        copied_material = next(iter(self.materials.get_all_materials(copy['id'], 1).values()))
        self.assertIsNone(copied_material['copied_from_material_id'])
        self.assertEqual(copied_material['stored_file_id'], material['stored_file_id'])
        self.assertTrue(self.file_service.get_material_download_url(copied_material['id'], 1)['success'])
        self.assertIsNotNone(self.files.get_file_by_id(material['stored_file_id'], 1))
        self.assertIn(self.db.get(StoredFile, material['stored_file_id']).storage_key, self.storage.objects)

    def test_http_section_note_and_cascade(self):
        section = self.section()
        material = self.material(section['id'])
        status, note = self.request('POST', f"/launches/{self.run['id']}/notes", {
            'title': 'Week note', 'content': 'Text', 'section_id': section['id'],
        })
        self.assertEqual(status, 201)
        self.assertEqual(note['section_id'], section['id'])
        status, linked = self.request('POST', f"/launches/{self.run['id']}/notes", {
            'title': 'Linked note', 'content': 'Text',
            'section_id': section['id'], 'material_id': material['id'],
        })
        self.assertEqual(status, 201)
        with patch.object(self.storage, 'delete_file', wraps=self.storage.delete_file) as deletion:
            status, body = self.request('DELETE', f"/sections/{section['id']}")
            self.assertEqual(status, 200, body)
            deletion.assert_not_called()
        self.assertEqual(self.request('GET', f"/sections/{section['id']}")[0], 404)
        self.assertEqual(self.request('GET', f"/materials/{material['id']}")[0], 404)
        status, kept = self.request('GET', f"/notes/{note['id']}")
        self.assertEqual(status, 200, kept)
        self.assertIsNone(kept['section_id'])
        self.assertIsNone(kept['material_id'])
        status, kept_linked = self.request('GET', f"/notes/{linked['id']}")
        self.assertEqual(status, 200, kept_linked)
        self.assertIsNone(kept_linked['section_id'])
        self.assertIsNone(kept_linked['material_id'])
        self.assertEqual(kept_linked['launch_id'], self.run['id'])
        self.assertIsNotNone(self.files.get_file_by_id(material['stored_file_id'], 1))
        self.assertFalse(self.files.get_file_by_id(material['stored_file_id'], 1)['deletion_pending'])
        self.assertIn(self.db.get(StoredFile, material['stored_file_id']).storage_key, self.storage.objects)
        self.assertEqual(self.journal.pending(), [])
        self.assertEqual(self.request('GET', f"/stored-files/{material['stored_file_id']}/download")[0], 200)

    def test_note_section_foreign_key_rejects_other_launch_in_database(self):
        section = self.section(self.target['id'])
        self.db.add(Note(launch_id=self.run['id'], section_id=section['id'], author_id=1, title='Bad', content='Text'))
        with self.assertRaises(IntegrityError):
            self.db.commit()
        self.db.rollback()

    def test_module_delete_preserves_file_used_outside_module(self):
        original = self.material()
        another = self.modules.create_module(1, {'title': 'Second module', 'description': ''})
        run = self.launches.create_launch(another['id'], self.run_data('Another launch'))
        shared = Material(launch_id=run['id'], stored_file_id=original['stored_file_id'], title='Existing shared file')
        self.db.add(shared)
        self.db.commit()
        shared_id = shared.id
        with patch.object(self.storage, 'delete_file', wraps=self.storage.delete_file) as deletion:
            self.assertTrue(self.module_service.delete_module(self.module['id'], 1)['success'])
            deletion.assert_not_called()
        self.assertTrue(self.file_service.get_material_download_url(shared_id, 1)['success'])
        self.assertFalse(self.files.get_file_by_id(original['stored_file_id'], 1)['deletion_pending'])
        with patch.object(self.storage, 'delete_file', wraps=self.storage.delete_file) as deletion:
            self.assertTrue(self.module_service.delete_module(another['id'], 1)['success'])
            deletion.assert_not_called()
        self.assertIsNotNone(self.files.get_file_by_id(original['stored_file_id'], 1))
        self.assertIn(self.db.get(StoredFile, original['stored_file_id']).storage_key, self.storage.objects)
        self.assertTrue(self.file_service.delete_file(original['stored_file_id'], 1)['success'])
        self.assertFalse(self.storage.objects)
        self.assertEqual(self.db.scalar(select(func.count()).select_from(User)), 2)

    def test_note_can_link_to_section_only(self):
        section = self.section()
        result = self.note_service.create_note(self.run['id'], 1, CreateNoteRequest(title='Week note', content='Text', section_id=section['id']))
        self.assertTrue(result['success'])
        self.assertEqual(result['section_id'], section['id'])
        self.assertIsNone(result['material_id'])
        self.assertFalse(self.note_service.create_note(self.target['id'], 1, CreateNoteRequest(title='Wrong run', content='Text', section_id=section['id']))['success'])

    def test_note_material_must_belong_to_selected_section(self):
        section = self.section()
        other = self.section()
        material = self.material(section['id'])
        bad = self.note_service.create_note(self.run['id'], 1, CreateNoteRequest(title='Mismatch', content='Text', material_id=material['id'], section_id=other['id']))
        self.assertEqual(bad['status_code'], 400)
        good = self.note_service.create_note(self.run['id'], 1, CreateNoteRequest(title='Match', content='Text', material_id=material['id'], section_id=section['id']))
        self.assertTrue(good['success'])
        bad = self.note_service.edit_note(good['id'], 1, UpdateNoteRequest(section_id=other['id']))
        self.assertEqual(bad['status_code'], 400)
        good = self.note_service.edit_note(good['id'], 1, UpdateNoteRequest(section_id=None))
        self.assertTrue(good['success'])
        self.assertIsNone(good['section_id'])

    def test_partial_note_patch_validates_existing_section_and_new_material(self):
        section = self.section()
        material = self.material()
        note = self.note_service.create_note(self.run['id'], 1, CreateNoteRequest(title='Section note', content='Text', section_id=section['id']))
        self.assertEqual(self.note_service.edit_note(note['id'], 1, UpdateNoteRequest(material_id=material['id']))['status_code'], 400)
        self.assertTrue(self.note_service.edit_note(note['id'], 1, UpdateNoteRequest(material_id=material['id'], section_id=None))['success'])

    def test_material_move_does_not_break_note_section_link(self):
        first = self.section()
        second = self.section()
        material = self.material(first['id'])
        note = self.note_service.create_note(self.run['id'], 1, CreateNoteRequest(title='Linked', content='Text', material_id=material['id'], section_id=first['id']))
        self.assertEqual(self.material_service.edit_material(material['id'], 1, UpdateMaterialRequest(section_id=second['id']))['status_code'], 409)
        self.assertEqual(self.material_service.edit_material(material['id'], 1, UpdateMaterialRequest(section_id=None))['status_code'], 409)
        self.assertTrue(self.note_service.edit_note(note['id'], 1, UpdateNoteRequest(section_id=None))['success'])
        self.assertTrue(self.material_service.edit_material(material['id'], 1, UpdateMaterialRequest(section_id=second['id']))['success'])

    def test_material_delete_cascades_notes_and_cleans_last_file(self):
        material = self.material()
        note = self.note_service.create_note(
            self.run['id'], 1, CreateNoteRequest(title='Note', content='Text', material_id=material['id']))
        self.assertTrue(note['success'])
        with patch.object(self.storage, 'delete_file', wraps=self.storage.delete_file) as deletion:
            self.assertTrue(self.material_service.delete_material(material['id'], 1)['success'])
            deletion.assert_not_called()
        saved = self.notes.get_note_by_id(note['id'], 1)
        self.assertIsNotNone(saved)
        self.assertIsNone(saved['material_id'])
        self.assertEqual(saved['launch_id'], self.run['id'])
        stored = self.files.get_file_by_id(material['stored_file_id'], 1)
        self.assertIsNotNone(stored)
        self.assertFalse(stored['deletion_pending'])
        self.assertIn(self.db.get(StoredFile, material['stored_file_id']).storage_key, self.storage.objects)
        self.assertEqual(self.journal.pending(), [])
        self.assertTrue(self.file_service.delete_file(material['stored_file_id'], 1)['success'])
        self.assertFalse(self.storage.objects)

    def test_section_delete_cascades_but_preserves_other_section(self):
        first = self.section()
        second = self.section()
        material = self.material(first['id'])
        survivor = self.material(second['id'])
        section_note = self.note_service.create_note(
            self.run['id'], 1, CreateNoteRequest(title='Section note', content='Text', section_id=first['id']))
        material_note = self.note_service.create_note(
            self.run['id'], 1, CreateNoteRequest(title='Material note', content='Text', material_id=material['id']))
        run_note = self.note_service.create_note(
            self.run['id'], 1, CreateNoteRequest(title='Run note', content='Text'))
        with patch.object(self.storage, 'delete_file', wraps=self.storage.delete_file) as deletion:
            self.assertTrue(self.section_service.delete_section(first['id'], 1)['success'])
            deletion.assert_not_called()
        self.assertEqual(set(self.notes.get_all_notes(self.run['id'], 1)), {run_note['id'], section_note['id'], material_note['id']})
        saved_section = self.notes.get_note_by_id(section_note['id'], 1)
        self.assertIsNone(saved_section['section_id'])
        self.assertIsNone(saved_section['material_id'])
        saved_material = self.notes.get_note_by_id(material_note['id'], 1)
        self.assertIsNone(saved_material['section_id'])
        self.assertIsNone(saved_material['material_id'])
        self.assertIsNone(self.materials.get_material_by_id(material['id'], 1))
        self.assertIsNotNone(self.materials.get_material_by_id(survivor['id'], 1))
        self.assertEqual(len(self.storage.objects), 2)
        self.assertIsNotNone(self.files.get_file_by_id(material['stored_file_id'], 1))
        self.assertIsNotNone(self.files.get_file_by_id(survivor['stored_file_id'], 1))
        self.assertEqual(self.journal.pending(), [])

    def test_launch_delete_keeps_file_shared_with_other_launch(self):
        section = self.section()
        material = self.material(section['id'])
        copied = self.material_service.copy_material(material['id'], 1, CopyMaterialRequest(launch_id=self.target['id']))
        self.note_service.create_note(
            self.run['id'], 1, CreateNoteRequest(title='Note', content='Text', section_id=section['id'], material_id=material['id']))
        with patch.object(self.storage, 'delete_file', wraps=self.storage.delete_file) as deletion:
            self.assertTrue(self.launch_service.delete_launch(self.run['id'], 1)['success'])
            deletion.assert_not_called()
        self.assertEqual(self.sections.get_all_sections(self.run['id'], 1), {})
        self.assertEqual(self.notes.get_all_notes(self.run['id'], 1), {})
        self.assertTrue(self.file_service.get_material_download_url(copied['id'], 1)['success'])
        self.assertFalse(self.files.get_file_by_id(material['stored_file_id'], 1)['deletion_pending'])
        with patch.object(self.storage, 'delete_file', wraps=self.storage.delete_file) as deletion:
            self.assertTrue(self.launch_service.delete_launch(self.target['id'], 1)['success'])
            deletion.assert_not_called()
        self.assertIsNotNone(self.files.get_file_by_id(material['stored_file_id'], 1))
        self.assertIn(self.db.get(StoredFile, material['stored_file_id']).storage_key, self.storage.objects)
        self.assertTrue(self.file_service.delete_file(material['stored_file_id'], 1)['success'])
        self.assertFalse(self.storage.objects)

    def test_module_delete_cleans_all_children_but_not_another_user(self):
        section = self.section()
        material = self.material(section['id'])
        self.material_service.copy_material(material['id'], 1, CopyMaterialRequest(launch_id=self.target['id']))
        self.note_service.create_note(
            self.run['id'], 1, CreateNoteRequest(title='Note', content='Text', section_id=section['id']))
        with patch.object(self.storage, 'delete_file', wraps=self.storage.delete_file) as deletion:
            self.assertTrue(self.module_service.delete_module(self.module['id'], 1)['success'])
            deletion.assert_not_called()
        self.assertEqual(self.launches.get_all_launches(self.module['id'], 1), {})
        self.assertIsNotNone(self.modules.get_module_by_id(self.other_module['id'], 2))
        self.assertIsNotNone(self.launches.get_launch_by_id(self.other_run['id'], 2))
        self.assertEqual(self.db.scalar(select(func.count()).select_from(Note)), 0)
        self.assertIsNotNone(self.files.get_file_by_id(material['stored_file_id'], 1))
        self.assertIn(self.db.get(StoredFile, material['stored_file_id']).storage_key, self.storage.objects)
        self.assertEqual(self.journal.pending(), [])
        self.assertTrue(self.file_service.delete_file(material['stored_file_id'], 1)['success'])
        self.assertFalse(self.storage.objects)

    def test_parent_delete_failure_rolls_back_before_s3(self):
        material = self.material()
        with patch.object(self.db, 'commit', side_effect=SQLAlchemyError('fake parent commit failure')):
            with patch.object(self.storage, 'delete_file', wraps=self.storage.delete_file) as deletion:
                result = self.launch_service.delete_launch(self.run['id'], 1)
                self.assertEqual(result['status_code'], 503)
                deletion.assert_not_called()
        self.assertIsNotNone(self.launches.get_launch_by_id(self.run['id'], 1))
        self.assertIsNotNone(self.materials.get_material_by_id(material['id'], 1))
        self.assertFalse(self.files.get_file_by_id(material['stored_file_id'], 1)['deletion_pending'])
        self.assertIn(self.db.get(StoredFile, material['stored_file_id']).storage_key, self.storage.objects)

    def test_parent_cleanup_failure_is_retryable_and_other_files_are_cleaned(self):
        first = self.material()
        second = self.material()
        self.storage.delete_error = True
        with patch.object(self.storage, 'delete_file', wraps=self.storage.delete_file) as deletion:
            status, result = self.request('DELETE', f"/launches/{self.run['id']}")
            deletion.assert_not_called()
        self.assertEqual(status, 200, result)
        self.assertFalse(self.db.in_transaction())
        self.assertIsNone(self.launches.get_launch_by_id(self.run['id'], 1))
        for material in (first, second):
            stored = self.files.get_file_by_id(material['stored_file_id'], 1)
            self.assertIsNotNone(stored)
            self.assertFalse(stored['deletion_pending'])
            self.assertIn(self.db.get(StoredFile, material['stored_file_id']).storage_key, self.storage.objects)
        self.assertEqual(self.journal.pending(), [])
        self.storage.delete_error = False
        for material in (first, second):
            self.assertTrue(self.file_service.delete_file(material['stored_file_id'], 1)['success'])
        self.assertFalse(self.storage.objects)

    def test_http_executable_as_pdf_returns_400_without_storage_upload(self):
        raw, headers = self.multipart_file('lecture.pdf', 'application/pdf', b'MZ\x90\x00')
        with patch.object(self.storage, 'upload_file', wraps=self.storage.upload_file) as uploading:
            status, response = self.request('POST', '/stored-files', raw=raw, headers=headers)
            self.assertEqual(status, 400, response)
            uploading.assert_not_called()
        self.assertEqual(response['error']['ErrorCode'], 'INVALID_FILE_CONTENT')
        self.assertEqual(self.db.scalar(select(func.count()).select_from(StoredFile)), 0)

    def test_executable_disguised_as_pdf_rejected_before_s3(self):
        executable = b'MZ\x90\x00' + b'\x00' * 128
        with patch.object(self.storage, 'upload_file', wraps=self.storage.upload_file) as uploading:
            result = self.library_upload(upload('lecture.pdf', 'application/pdf', executable))
            self.assertEqual(result['status_code'], 400)
            uploading.assert_not_called()
        self.assertEqual(self.db.scalar(select(func.count()).select_from(StoredFile)), 0)

    def test_invalid_replacement_keeps_original_file_and_material(self):
        material = self.material()
        before = dict(self.storage.objects)
        result = self.library_upload(upload('lecture.pdf', 'application/pdf', b'MZ\x00fake'))
        self.assertEqual(result['status_code'], 400)
        self.assertEqual(self.storage.objects, before)
        self.assertEqual(self.materials.get_material_by_id(material['id'], 1)['stored_file_id'], material['stored_file_id'])
        status, stored = self.upload_library_http('new.txt', 'text/plain', b'new')
        self.assertEqual(status, 201, stored)
        status, response = self.request('PATCH', f"/materials/{material['id']}", body={
            'stored_file_id': 999999, 'title': 'Changed',
        })
        self.assertEqual(status, 404, response)
        current = self.materials.get_material_by_id(material['id'], 1)
        self.assertEqual(current['stored_file_id'], material['stored_file_id'])
        self.assertEqual(current['title'], material['title'])
        self.assertIsNotNone(self.files.get_file_by_id(stored['id'], 1))
        self.assertFalse(self.files.get_file_by_id(stored['id'], 1)['deletion_pending'])
        self.assertIn(self.db.get(StoredFile, stored['id']).storage_key, self.storage.objects)

    def test_mime_extension_mismatch_and_uppercase_extension(self):
        with patch.object(self.storage, 'upload_file', wraps=self.storage.upload_file) as uploading:
            status, response = self.upload_library_http('test.exe', 'text/plain', b'a')
            self.assertEqual(status, 400, response)
            uploading.assert_not_called()
        status, stored = self.upload_library_http('test.TXT', 'text/plain', b'a')
        self.assertEqual(status, 201, stored)
        filename, data = SAMPLES['image/jpeg']
        status, jpeg = self.upload_library_http('test.JPEG', 'image/jpeg', data)
        self.assertEqual(status, 201, jpeg)
        self.assertEqual(jpeg['mime_type'], 'image/jpeg')
        self.assertEqual(jpeg['original_filename'], 'test.JPEG')

    def test_pending_download_never_calls_storage(self):
        material = self.material()
        stored = self.db.get(StoredFile, material['stored_file_id'])
        stored.deletion_pending = True
        self.db.commit()
        with patch.object(self.storage, 'get_download_url', wraps=self.storage.get_download_url) as download:
            status, response = self.request('GET', f"/stored-files/{stored.id}/download")
            self.assertEqual(status, 409)
            download.assert_not_called()
        status, metadata = self.request('GET', f"/stored-files/{stored.id}")
        self.assertEqual(status, 200)
        self.assertTrue(metadata['deletion_pending'])

    def test_delete_db_failure_leaves_durable_pending_state_and_can_retry(self):
        material = self.material()
        self.assertTrue(self.material_service.delete_material(material['id'], 1)['success'])
        file_id = material['stored_file_id']
        with patch.object(self.files, 'delete_file', side_effect=SQLAlchemyError('fake final commit failure')):
            result = self.file_service.delete_file(file_id, 1)
        self.assertEqual(result['status_code'], 503)
        stored = self.files.get_file_by_id(file_id, 1)
        self.assertTrue(stored['deletion_pending'])
        self.assertNotIn(stored['storage_key'], self.storage.objects)
        self.assertEqual(self.file_service.get_download_url(file_id, 1)['status_code'], 409)
        self.db.rollback()
        retry_service = build_stored_file_service(
            StoredFileRepository(self.db), MaterialRepository(self.db), self.storage, self.journal)
        self.assertTrue(retry_service.delete_file(file_id, 1)['success'])
        self.assertIsNone(self.db.get(StoredFile, file_id))

    def test_delete_marker_failure_never_calls_s3(self):
        stored = StoredFile(
            bucket='fake-test-bucket', storage_key='unused-key', original_filename='test.txt',
            mime_type='text/plain', size_bytes=1, uploaded_by_id=1)
        self.db.add(stored)
        self.db.commit()
        self.storage.objects[stored.storage_key] = (b'a', 'text/plain')
        with patch.object(self.db, 'commit', side_effect=SQLAlchemyError('fake marker commit failure')):
            with patch.object(self.storage, 'delete_file', wraps=self.storage.delete_file) as deletion:
                result = self.file_service.delete_file(stored.id, 1)
                self.assertEqual(result['status_code'], 503)
                deletion.assert_not_called()
        self.assertFalse(self.files.get_file_by_id(stored.id, 1)['deletion_pending'])
        self.assertEqual(len(self.storage.objects), 1)

    def test_s3_failure_keeps_pending_file_retryable(self):
        material = self.material()
        self.assertTrue(self.material_service.delete_material(material['id'], 1)['success'])
        file_id = material['stored_file_id']
        self.storage.delete_error = True
        result = self.file_service.delete_file(file_id, 1)
        self.assertEqual(result['status_code'], 503)
        self.assertTrue(self.files.get_file_by_id(file_id, 1)['deletion_pending'])
        self.assertEqual(self.file_service.get_download_url(file_id, 1)['status_code'], 409)
        self.assertEqual(len(self.storage.objects), 1)
        self.storage.delete_error = False
        self.assertTrue(self.file_service.delete_file(file_id, 1)['success'])
        self.assertFalse(self.storage.objects)
        self.assertIsNone(self.files.get_file_by_id(file_id, 1))

    def test_copy_cannot_reuse_file_pending_deletion(self):
        material = self.material()
        stored = self.db.get(StoredFile, material['stored_file_id'])
        stored.deletion_pending = True
        self.db.commit()
        result = self.material_service.copy_material(material['id'], 1, CopyMaterialRequest(launch_id=self.target['id']))
        self.assertEqual(result['status_code'], 409)
        result = self.launch_service.copy_launch(self.run['id'], 1, self.copy_request('Unavailable copy'))
        self.assertEqual(result['status_code'], 409)
        self.assertEqual(self.materials.get_all_materials(self.target['id'], 1), {})
        self.assertEqual(self.db.scalar(select(func.count()).select_from(Launch)), 3)

    def test_signed_download_adapter_uses_expiry_and_private_object(self):
        from urllib.parse import parse_qs, urlparse
        from botocore.stub import Stubber
        from adapters.file_storage.s3 import S3FileStorageAdapter
        storage = S3FileStorageAdapter('fake-test-bucket', 'fake-access-key', 'fake-secret-key')
        try:
            with Stubber(storage.client) as stub:
                stub.add_response('head_object', {'ContentLength': 1}, {'Bucket': 'fake-test-bucket', 'Key': 'materials/test.txt'})
                url = storage.get_download_url('materials/test.txt', 3600)
                params = parse_qs(urlparse(url).query)
                self.assertEqual(params['X-Amz-Expires'], ['3600'])
                self.assertIn('X-Amz-Signature', params)
                stub.assert_no_pending_responses()
        finally:
            storage.client.close()

    def test_shared_file_does_not_trigger_s3_deletion(self):
        original = self.material()
        copied = self.material_service.copy_material(original['id'], 1, CopyMaterialRequest(launch_id=self.target['id']))
        with patch.object(self.storage, 'delete_file', wraps=self.storage.delete_file) as deletion:
            self.assertTrue(self.material_service.delete_material(copied['id'], 1)['success'])
            deletion.assert_not_called()
        self.assertEqual(self.file_service.delete_file(original['stored_file_id'], 1)['status_code'], 409)
        with patch.object(self.storage, 'delete_file', wraps=self.storage.delete_file) as deletion:
            self.assertTrue(self.material_service.delete_material(original['id'], 1)['success'])
            deletion.assert_not_called()
        self.assertIsNotNone(self.files.get_file_by_id(original['stored_file_id'], 1))
        self.assertIn(self.db.get(StoredFile, original['stored_file_id']).storage_key, self.storage.objects)
        self.assertTrue(self.file_service.delete_file(original['stored_file_id'], 1)['success'])
        self.assertFalse(self.storage.objects)

    def test_repeated_cleanup_of_missing_file_is_safe(self):
        for _ in range(2):
            result = self.file_service.delete_file(99999, 1)
            self.assertEqual(result['status_code'], 404)
        self.assertFalse(self.storage.objects)

    def test_auto_cleanup_db_failure_preserves_record_for_retry(self):
        material = self.material()
        self.assertTrue(self.material_service.delete_material(material['id'], 1)['success'])
        file_id = material['stored_file_id']
        app.dependency_overrides[StoredFileRepository] = lambda: self.files
        with patch.object(self.files, 'delete_file', side_effect=SQLAlchemyError('fake cleanup failure')):
            status, result = self.request('DELETE', f"/stored-files/{file_id}")
        self.assertEqual(status, 503, result)
        self.assertEqual(result['error']['ErrorCode'], 'FILE_RECORD_DELETION_PENDING')
        self.assertFalse(self.db.in_transaction())
        self.assertIsNotNone(self.files.get_file_by_id(file_id, 1))
        self.assertTrue(self.files.get_file_by_id(file_id, 1)['deletion_pending'])
        self.assertNotIn(self.db.get(StoredFile, file_id).storage_key, self.storage.objects)
        status, result = self.request('DELETE', f"/stored-files/{file_id}")
        self.assertEqual(status, 200, result)
        self.assertIsNone(self.db.get(StoredFile, file_id))

    def test_last_material_deletion_removes_file_automatically(self):
        material = self.material()
        self.assertTrue(self.material_service.delete_material(material['id'], 1)['success'])
        self.assertIsNone(self.materials.get_material_by_id(material['id'], 1))
        stored = self.files.get_file_by_id(material['stored_file_id'], 1)
        self.assertIsNotNone(stored)
        self.assertFalse(stored['deletion_pending'])
        self.assertIn(self.db.get(StoredFile, material['stored_file_id']).storage_key, self.storage.objects)
        self.assertTrue(self.file_service.delete_file(material['stored_file_id'], 1)['success'])
        self.assertFalse(self.storage.objects)
        self.assertIsNone(self.files.get_file_by_id(material['stored_file_id'], 1))

    def test_replacement_removes_unshared_old_file_automatically(self):
        material = self.material()
        old_file = self.files.get_file_by_id(material['stored_file_id'], 1)
        status, new_file = self.upload_library_http('new.txt', 'text/plain', b'new')
        self.assertEqual(status, 201, new_file)
        status, replaced = self.request('PATCH', f"/materials/{material['id']}", body={
            'stored_file_id': new_file['id'],
        })
        self.assertEqual(status, 200, replaced)
        self.assertEqual(replaced['stored_file_id'], new_file['id'])
        self.assertIsNotNone(self.files.get_file_by_id(old_file['id'], 1))
        self.assertFalse(self.files.get_file_by_id(old_file['id'], 1)['deletion_pending'])
        self.assertIn(old_file['storage_key'], self.storage.objects)
        new_key = self.db.get(StoredFile, new_file['id']).storage_key
        self.assertIn(new_key, self.storage.objects)
        self.assertTrue(self.file_service.delete_file(old_file['id'], 1)['success'])
        self.assertNotIn(old_file['storage_key'], self.storage.objects)
        self.assertIn(new_key, self.storage.objects)

    def test_replacement_cleanup_failure_keeps_new_material_and_all_files(self):
        material = self.material()
        status, new_file = self.upload_library_http('new.txt', 'text/plain', b'new')
        self.assertEqual(status, 201, new_file)
        self.storage.delete_error = True
        with patch.object(self.storage, 'delete_file', wraps=self.storage.delete_file) as deletion:
            status, replaced = self.request('PATCH', f"/materials/{material['id']}", body={
                'stored_file_id': new_file['id'],
            })
            deletion.assert_not_called()
        self.assertEqual(status, 200, replaced)
        self.assertEqual(replaced['stored_file_id'], new_file['id'])
        self.assertEqual(self.materials.get_material_by_id(material['id'], 1)['stored_file_id'], new_file['id'])
        old_file = self.files.get_file_by_id(material['stored_file_id'], 1)
        self.assertIsNotNone(old_file)
        self.assertFalse(old_file['deletion_pending'])
        self.assertEqual(len(self.storage.objects), 2)
        self.assertEqual(self.journal.pending(), [])
        result = self.file_service.delete_file(old_file['id'], 1)
        self.assertEqual(result['status_code'], 503)
        self.assertTrue(self.files.get_file_by_id(old_file['id'], 1)['deletion_pending'])
        self.storage.delete_error = False
        self.assertTrue(self.file_service.delete_file(old_file['id'], 1)['success'])
        self.assertEqual(len(self.storage.objects), 1)
        self.assertIn(self.db.get(StoredFile, new_file['id']).storage_key, self.storage.objects)

    def test_failed_material_deletion_does_not_delete_file(self):
        material = self.material()
        with patch.object(self.materials, 'delete_material', side_effect=SQLAlchemyError('fake DB failure')):
            with patch.object(self.storage, 'delete_file', wraps=self.storage.delete_file) as deletion:
                self.assertEqual(self.material_service.delete_material(material['id'], 1)['status_code'], 503)
                deletion.assert_not_called()
        self.assertIsNotNone(self.files.get_file_by_id(material['stored_file_id'], 1))
        self.assertIn(self.db.get(StoredFile, material['stored_file_id']).storage_key, self.storage.objects)

    def test_copying_never_uploads_to_storage(self):
        material = self.material()
        with patch.object(self.storage, 'upload_file', wraps=self.storage.upload_file) as uploading:
            self.assertTrue(self.material_service.copy_material(material['id'], 1, CopyMaterialRequest(launch_id=self.target['id']))['success'])
            self.assertTrue(self.launch_service.copy_launch(self.run['id'], 1, self.copy_request('Copy'))['success'])
            uploading.assert_not_called()
        self.assertEqual(len(self.storage.objects), 1)
        self.assertEqual(self.db.scalar(select(func.count()).select_from(StoredFile)), 1)

    def test_metadata_edit_never_deletes_or_uploads_file(self):
        material = self.material()
        with patch.object(self.storage, 'delete_file') as deletion, patch.object(self.storage, 'upload_file') as uploading:
            self.assertTrue(self.material_service.edit_material(material['id'], 1, UpdateMaterialRequest(title='Edited'))['success'])
            deletion.assert_not_called()
            uploading.assert_not_called()

    def test_http_sections_notes_copy_and_replacement(self):
        status, section = self.request('POST', f"/launches/{self.run['id']}/sections", {'title': 'HTTP section'})
        self.assertEqual(status, 201)
        material = self.material(section['id'])
        status, note = self.request('POST', f"/launches/{self.run['id']}/notes", {
            'title': 'HTTP note', 'content': 'Content', 'material_id': material['id'],
        })
        self.assertEqual(status, 201, note)
        self.assertEqual(note['author_id'], 1)
        status, copied = self.request('POST', f"/launches/{self.run['id']}/copy", self.run_data('HTTP copy'))
        self.assertEqual(status, 201, copied)
        self.assertEqual(self.request('GET', f"/launches/{copied['id']}/notes"), (200, {}))
        status, listing = self.request('GET', f"/launches/{copied['id']}/materials")
        self.assertEqual(status, 200)
        copied_material = next(iter(listing.values()))
        self.assertEqual(copied_material['stored_file_id'], material['stored_file_id'])
        status, new_file = self.upload_library_http('replacement.txt', 'text/plain', b'Replacement')
        self.assertEqual(status, 201, new_file)
        status, replaced = self.request('PATCH', f"/materials/{copied_material['id']}", body={
            'stored_file_id': new_file['id'],
        })
        self.assertEqual(status, 200, replaced)
        self.assertEqual(replaced['stored_file_id'], new_file['id'])
        self.assertEqual(self.request('GET', f"/materials/{material['id']}")[1]['stored_file_id'], material['stored_file_id'])
        self.assertIn(self.db.get(StoredFile, new_file['id']).storage_key, self.storage.objects)
        self.assertIn(self.db.get(StoredFile, material['stored_file_id']).storage_key, self.storage.objects)

    def test_http_user_delete_respects_restrict(self):
        self.assertEqual(self.request('DELETE', '/users/1')[0], 409)
        self.assertEqual(self.request('DELETE', '/users/2')[0], 403)

    def test_erd_tables_and_postgres_ddl(self):
        self.assertEqual(set(database.Base.metadata.tables), {'users', 'modules', 'launches', 'run_sections', 'materials', 'stored_files', 'notes', 'launch_designs', 'launch_reflections', 'document_chunks', 'ai_retrospectives'})
        for table in database.Base.metadata.sorted_tables:
            self.assertTrue(str(CreateTable(table).compile(dialect=postgresql.dialect())))
        self.assertEqual(len(database.Base.metadata.tables['materials'].foreign_key_constraints), 4)

    def test_module_and_launch_crud(self):
        created = self.module_service.create_module(1, CreateModuleRequest(title='New', description='Description'))
        self.assertTrue(created['success'])
        self.assertEqual(created['owner_id'], 1)
        self.assertTrue(self.module_service.edit_module(created['id'], 1, UpdateModuleRequest(title='Edited'))['success'])
        self.assertTrue(self.module_service.delete_module(created['id'], 1)['success'])
        run = self.launch_service.create_launch(self.module['id'], 1, CreateLaunchRequest(**self.run_data('New run')))
        self.assertEqual(run['status'], 'draft')
        self.assertEqual(self.launch_service.edit_launch(run['id'], 1, UpdateLaunchRequest(status='active'))['status'], 'active')
        self.assertTrue(self.launch_service.delete_launch(run['id'], 1)['success'])

    def test_sections_crud_and_order(self):
        first = self.section_service.create_section(self.run['id'], 1, CreateSectionRequest(title='First', position=8))
        second = self.section_service.create_section(self.run['id'], 1, CreateSectionRequest(title='Second', position=2))
        self.assertEqual(list(self.section_service.get_all_sections(self.run['id'], 1)['data']), [second['id'], first['id']])
        self.assertEqual(self.section_service.edit_section(first['id'], 1, UpdateSectionRequest(position=1))['position'], 1)
        self.assertTrue(self.section_service.delete_section(first['id'], 1)['success'])

    def test_upload_metadata_and_mime(self):
        status, stored = self.upload_library_http('test.txt', 'text/plain', b'a')
        self.assertEqual(status, 201, stored)
        row = self.db.get(StoredFile, stored['id'])
        self.assertIsNotNone(row)
        self.assertEqual(row.size_bytes, 1)
        self.assertEqual(row.mime_type, 'text/plain')
        self.assertEqual(row.original_filename, 'test.txt')
        self.assertEqual(row.indexing_status, FileIndexStatus.pending)
        self.assertEqual(row.uploaded_by_id, 1)
        self.assertTrue(row.storage_key.startswith('materials/'))
        self.assertTrue(row.storage_key.endswith('/test.txt'))
        self.assertEqual(self.storage.objects[row.storage_key], (b'a', 'text/plain'))
        self.assertEqual(self.db.scalar(select(func.count()).select_from(Material)), 0)
        status, metadata = self.request('GET', f"/stored-files/{stored['id']}")
        self.assertEqual(status, 200, metadata)
        self.assertEqual(metadata['usage_count'], 0)
        self.assertIs(metadata['deletion_pending'], False)
        self.assertEqual(metadata['indexing_status'], 'pending')
        self.assertNotIn('storage_key', metadata)
        self.assertNotIn('bucket', metadata)

    def test_upload_validation(self):
        cases = [
            (upload('test.sql', 'application/sql'), 400),
            (upload(mime=None), 400),
            (upload(data=b''), 400),
            (upload(declared_size=MAX_FILE_SIZE + 1), 413),
            (upload(name='../..'), 400),
            (upload('test.sql'), 400),
        ]
        for file, status in cases:
            with self.subTest(file=file.filename, mime=file.content_type):
                result = self.library_upload(file)
                self.assertEqual(result['status_code'], status)
                self.assertFalse(self.storage.objects)
                self.assertEqual(self.db.scalar(select(func.count()).select_from(StoredFile)), 0)

    def test_all_allowed_mime_types(self):
        for mime, (filename, data) in SAMPLES.items():
            with self.subTest(mime=mime):
                result = self.library_upload(upload(filename, mime, data))
                self.assertFalse(result.get('status_code'), result)
                self.assertTrue(result.get('success', False), result)
                self.assertEqual(self.db.get(StoredFile, result['id']).mime_type, mime)
        self.assertEqual(len(self.storage.objects), len(SAMPLES))

    def test_real_read_size_limit(self):
        file = upload(data=b'a' * (MAX_FILE_SIZE + 1))
        file.size = None
        result = self.library_upload(file)
        self.assertEqual(result['status_code'], 413)
        self.assertFalse(self.storage.objects)
        self.assertEqual(self.db.scalar(select(func.count()).select_from(StoredFile)), 0)

    def test_cross_run_section_rejected(self):
        other_section = self.section(self.target['id'])
        status, stored = self.upload_library_http('test.txt', 'text/plain', b'a')
        self.assertEqual(status, 201, stored)
        before_objects = dict(self.storage.objects)
        with patch.object(self.storage, 'upload_file', wraps=self.storage.upload_file) as uploading:
            status, response = self.attach_material_http(
                stored['id'], title='T', section_id=other_section['id'])
            self.assertEqual(status, 404, response)
            self.assertEqual(response['error']['ErrorCode'], 'SECTION_NOT_FOUND_IN_LAUNCH')
            uploading.assert_not_called()
        self.assertEqual(self.storage.objects, before_objects)
        status, material = self.attach_material_http(stored['id'], title='T')
        self.assertEqual(status, 201, material)
        before_objects = dict(self.storage.objects)
        with patch.object(self.storage, 'upload_file', wraps=self.storage.upload_file) as uploading:
            result = self.material_service.edit_material(
                material['id'], 1, UpdateMaterialRequest(section_id=other_section['id']))
            self.assertEqual(result['status_code'], 404)
            uploading.assert_not_called()
        self.assertEqual(self.storage.objects, before_objects)

    def test_material_edit_and_detach_section(self):
        section = self.section()
        material = self.material(section['id'])
        edited = self.material_service.edit_material(material['id'], 1, UpdateMaterialRequest(title='Edited', section_id=None, kind=MaterialKind.reading, position=3))
        self.assertEqual(edited['title'], 'Edited')
        self.assertIsNone(edited['section_id'])
        self.assertEqual(edited['kind'], 'reading')
        self.assertEqual(edited['position'], 3)

    def test_notes_material_link_and_author(self):
        material = self.material()
        note = self.note_service.create_note(self.run['id'], 1, CreateNoteRequest(title='Note', content='Content', material_id=material['id']))
        self.assertEqual(note['author_id'], 1)
        self.assertEqual(note['material_id'], material['id'])
        self.assertFalse(self.note_service.create_note(self.target['id'], 1, CreateNoteRequest(title='Bad', content='Content', material_id=material['id']))['success'])
        self.assertTrue(self.note_service.edit_note(note['id'], 1, UpdateNoteRequest(material_id=None))['success'])
        self.assertTrue(self.material_service.delete_material(material['id'], 1)['success'])
        saved = self.notes.get_note_by_id(note['id'], 1)
        self.assertIsNotNone(saved)
        self.assertIsNone(saved['material_id'])
        self.assertIsNotNone(self.files.get_file_by_id(material['stored_file_id'], 1))

    def test_note_edit_cannot_link_other_run(self):
        material = self.material()
        note = self.note_service.create_note(self.target['id'], 1, CreateNoteRequest(title='Note', content='Content'))
        self.assertFalse(self.note_service.edit_note(note['id'], 1, UpdateNoteRequest(material_id=material['id']))['success'])

    def test_database_section_cascade_deletes_material_and_notes(self):
        section = self.section()
        other_section = self.section(position=1)
        material = self.material(section['id'])
        survivor = self.material(other_section['id'])
        linked = self.note_service.create_note(
            self.run['id'], 1, CreateNoteRequest(
                title='Linked', content='Content', material_id=material['id'], section_id=section['id']))
        section_only = self.note_service.create_note(
            self.run['id'], 1, CreateNoteRequest(title='Section', content='Content', section_id=section['id']))
        material_only = self.note_service.create_note(
            self.run['id'], 1, CreateNoteRequest(title='Material', content='Content', material_id=survivor['id']))
        self.db.delete(self.db.get(RunSection, section['id']))
        self.db.commit()
        self.db.expire_all()
        self.assertIsNone(self.materials.get_material_by_id(material['id'], 1))
        self.assertIsNotNone(self.materials.get_material_by_id(survivor['id'], 1))
        for note_id in (linked['id'], section_only['id'], material_only['id']):
            self.assertIsNotNone(self.notes.get_note_by_id(note_id, 1), note_id)
        self.assertIsNone(self.notes.get_note_by_id(linked['id'], 1)['material_id'])
        self.assertIsNone(self.notes.get_note_by_id(linked['id'], 1)['section_id'])
        self.assertIsNone(self.notes.get_note_by_id(section_only['id'], 1)['section_id'])
        self.assertEqual(self.notes.get_note_by_id(material_only['id'], 1)['material_id'], survivor['id'])
        for row in (material, survivor):
            self.assertIsNotNone(self.files.get_file_by_id(row['stored_file_id'], 1))
            self.assertIn(self.db.get(StoredFile, row['stored_file_id']).storage_key, self.storage.objects)

    def test_copy_run_remaps_sections_and_keeps_shared_files(self):
        section = self.section(position=5)
        material = self.material(section['id'])
        self.note_service.create_note(self.run['id'], 1, CreateNoteRequest(title='Note', content='Content'))
        result = self.launch_service.copy_launch(self.run['id'], 1, self.copy_request('Copy'))
        self.assertTrue(result['success'])
        self.assertEqual(result['copied_from_launch_id'], self.run['id'])
        copied_sections = self.sections.get_all_sections(result['id'], 1)
        copied_materials = self.materials.get_all_materials(result['id'], 1)
        self.assertEqual(len(copied_sections), 1)
        copied_section = next(iter(copied_sections.values()))
        copied = next(iter(copied_materials.values()))
        self.assertNotEqual(copied_section['id'], section['id'])
        self.assertEqual(copied['section_id'], copied_section['id'])
        self.assertEqual(copied['stored_file_id'], material['stored_file_id'])
        self.assertEqual(copied['copied_from_material_id'], material['id'])
        self.assertEqual(self.notes.get_all_notes(result['id'], 1), {})
        self.assertEqual(len(self.storage.objects), 1)
        self.assertIsNotNone(self.files.get_file_by_id(material['stored_file_id'], 1))

    def test_copy_material_delete_does_not_touch_source(self):
        original = self.material()
        copied = self.material_service.copy_material(original['id'], 1, CopyMaterialRequest(launch_id=self.target['id']))
        self.assertTrue(copied['success'])
        self.assertEqual(copied['stored_file_id'], original['stored_file_id'])
        self.assertTrue(self.material_service.delete_material(copied['id'], 1)['success'])
        self.assertIsNotNone(self.materials.get_material_by_id(original['id'], 1))
        self.assertIsNotNone(self.files.get_file_by_id(original['stored_file_id'], 1))
        self.assertEqual(len(self.storage.objects), 1)
        self.assertEqual(self.file_service.delete_file(original['stored_file_id'], 1)['status_code'], 409)
        self.assertTrue(self.material_service.delete_material(original['id'], 1)['success'])
        self.assertIsNotNone(self.files.get_file_by_id(original['stored_file_id'], 1))
        self.assertEqual(len(self.storage.objects), 1)

    def test_copy_material_rejects_other_module(self):
        material = self.material()
        another = self.modules.create_module(1, {'title': 'Another', 'description': ''})
        run = self.launches.create_launch(another['id'], self.run_data('Another'))
        self.assertEqual(self.material_service.copy_material(material['id'], 1, CopyMaterialRequest(launch_id=run['id']))['status_code'], 400)
        self.assertFalse(self.material_service.copy_material(material['id'], 1, CopyMaterialRequest(launch_id=self.other_run['id']))['success'])
        self.assertEqual(self.material_service.copy_material(material['id'], 1, CopyMaterialRequest(launch_id=self.run['id']))['status_code'], 400)

    def test_replace_file_only_changes_selected_copy(self):
        original = self.material()
        copied = self.material_service.copy_material(original['id'], 1, CopyMaterialRequest(launch_id=self.target['id']))
        status, new_file = self.upload_library_http('new.txt', 'text/plain', b'new')
        self.assertEqual(status, 201, new_file)
        status, replaced = self.request('PATCH', f"/materials/{copied['id']}", body={
            'stored_file_id': new_file['id'],
        })
        self.assertEqual(status, 200, replaced)
        self.assertEqual(replaced['stored_file_id'], new_file['id'])
        self.assertEqual(self.materials.get_material_by_id(original['id'], 1)['stored_file_id'], original['stored_file_id'])
        self.assertEqual(len(self.storage.objects), 2)
        self.assertIsNotNone(self.files.get_file_by_id(original['stored_file_id'], 1))
        self.assertIsNotNone(self.files.get_file_by_id(new_file['id'], 1))

    def test_file_deletion_only_when_no_materials_use_it(self):
        original = self.material()
        copied = self.material_service.copy_material(original['id'], 1, CopyMaterialRequest(launch_id=self.target['id']))
        file_id = original['stored_file_id']
        self.material_service.delete_material(original['id'], 1)
        self.assertEqual(self.file_service.delete_file(file_id, 1)['status_code'], 409)
        self.assertIsNotNone(self.files.get_file_by_id(file_id, 1))
        self.assertEqual(len(self.storage.objects), 1)
        self.material_service.delete_material(copied['id'], 1)
        self.assertIsNotNone(self.files.get_file_by_id(file_id, 1))
        self.assertFalse(self.files.get_file_by_id(file_id, 1)['deletion_pending'])
        self.assertTrue(self.file_service.delete_file(file_id, 1)['success'])
        self.assertEqual(self.storage.objects, {})
        self.assertIsNone(self.files.get_file_by_id(file_id, 1))

    def test_deleting_source_nulls_copy_provenance(self):
        original = self.material()
        copied = self.material_service.copy_material(original['id'], 1, CopyMaterialRequest(launch_id=self.target['id']))
        self.material_service.delete_material(original['id'], 1)
        self.db.expire_all()
        self.assertIsNone(self.materials.get_material_by_id(copied['id'], 1)['copied_from_material_id'])

    def test_ownership_on_all_services(self):
        section = self.section()
        material = self.material()
        note = self.note_service.create_note(self.run['id'], 1, CreateNoteRequest(title='Note', content='Content'))
        for service, identifier, methods in [
            (self.module_service, self.module['id'], ['get_module_by_id', 'delete_module']),
            (self.launch_service, self.run['id'], ['get_launch_by_id', 'delete_launch']),
            (self.section_service, section['id'], ['get_section_by_id', 'delete_section']),
            (self.material_service, material['id'], ['get_material_by_id', 'delete_material']),
            (self.note_service, note['id'], ['get_note_by_id', 'delete_note']),
            (self.file_service, material['stored_file_id'], ['get_file_by_id', 'delete_file', 'get_download_url']),
        ]:
            for method in methods:
                self.assertFalse(getattr(service, method)(identifier, 2)['success'], method)
        self.assertEqual(len(self.storage.objects), 1)
        self.assertIsNotNone(self.files.get_file_by_id(material['stored_file_id'], 1))

    def test_unauthorized_upload_does_not_touch_storage(self):
        raw, headers = self.multipart_file()
        del app.dependency_overrides[get_current_user]
        with patch.object(self.storage, 'upload_file', wraps=self.storage.upload_file) as uploading:
            status, response = self.request('POST', '/stored-files', raw=raw, headers=headers)
            self.assertEqual(status, 401, response)
            uploading.assert_not_called()
        self.assertFalse(self.storage.objects)
        self.assertEqual(self.db.scalar(select(func.count()).select_from(StoredFile)), 0)

    def test_upload_storage_failure(self):
        self.storage.upload_error = True
        result = self.library_upload()
        self.assertEqual(result['status_code'], 503)
        self.assertEqual(self.db.scalar(select(func.count()).select_from(StoredFile)), 0)
        self.assertFalse(self.storage.objects)

    def test_database_failure_removes_just_uploaded_file(self):
        original_commit = self.db.commit
        failed = [False]
        def fail_once(*args, **kwargs):
            if not failed[0]:
                failed[0] = True
                raise SQLAlchemyError('fake registration failure')
            return original_commit(*args, **kwargs)
        with patch.object(self.db, 'commit', side_effect=fail_once):
            result = self.library_upload()
        self.assertEqual(result['status_code'], 503)
        self.assertFalse(self.storage.objects)
        self.assertEqual(self.db.scalar(select(func.count()).select_from(StoredFile)), 0)
        self.assertEqual(self.journal.pending(), [])

    def test_replace_database_failure_keeps_original(self):
        material = self.material()
        status, new_file = self.upload_library_http('new.txt', 'text/plain', b'new')
        self.assertEqual(status, 201, new_file)
        before_objects = dict(self.storage.objects)
        with patch.object(MaterialRepository, 'edit_material',
                          side_effect=IntegrityError('statement', {}, Exception('fake conflict'))):
            status, response = self.request('PATCH', f"/materials/{material['id']}", body={
                'stored_file_id': new_file['id'], 'title': 'Changed',
            })
        self.assertEqual(status, 409, response)
        self.assertEqual(response['error']['ErrorCode'], 'RELATED_DATA_CHANGED')
        current = self.materials.get_material_by_id(material['id'], 1)
        self.assertEqual(current['stored_file_id'], material['stored_file_id'])
        self.assertEqual(current['title'], material['title'])
        self.assertEqual(self.storage.objects, before_objects)
        self.assertIsNotNone(self.files.get_file_by_id(new_file['id'], 1))
        self.assertFalse(self.files.get_file_by_id(new_file['id'], 1)['deletion_pending'])
        self.assertEqual(self.journal.pending(), [])

    def test_delete_storage_failure_keeps_database_record(self):
        material = self.material()
        self.assertTrue(self.material_service.delete_material(material['id'], 1)['success'])
        self.storage.delete_error = True
        result = self.file_service.delete_file(material['stored_file_id'], 1)
        self.assertEqual(result['status_code'], 503)
        self.assertTrue(self.files.get_file_by_id(material['stored_file_id'], 1)['deletion_pending'])
        self.assertIn(self.db.get(StoredFile, material['stored_file_id']).storage_key, self.storage.objects)
        self.storage.delete_error = False
        self.assertTrue(self.file_service.delete_file(material['stored_file_id'], 1)['success'])
        self.assertIsNone(self.files.get_file_by_id(material['stored_file_id'], 1))
        self.assertFalse(self.storage.objects)

    def test_download_and_error_handling(self):
        material = self.material()
        result = self.file_service.get_material_download_url(material['id'], 1)
        self.assertTrue(result['success'])
        self.assertEqual(result['expires_in'], 3600)
        self.storage.download_error = True
        self.assertEqual(self.file_service.get_material_download_url(material['id'], 1)['status_code'], 503)
        self.storage.download_error = False
        self.storage.objects.clear()
        self.assertFalse(self.file_service.get_material_download_url(material['id'], 1)['success'])

    def test_cross_run_links_enforced_in_database(self):
        section = self.section(self.target['id'])
        stored = StoredFile(bucket='fake', storage_key='key', original_filename='f', mime_type='text/plain', size_bytes=1, uploaded_by_id=1)
        self.db.add(stored)
        self.db.commit()
        self.db.add(Material(launch_id=self.run['id'], section_id=section['id'], stored_file_id=stored.id, title='Bad'))
        with self.assertRaises(IntegrityError):
            self.db.commit()
        self.db.rollback()
        material = self.material()
        self.db.add(Note(launch_id=self.target['id'], material_id=material['id'], author_id=1, title='Bad', content='Bad'))
        with self.assertRaises(IntegrityError):
            self.db.commit()
        self.db.rollback()

    def test_invalid_patch_and_enum_fields(self):
        for model, values in [(UpdateModuleRequest, {'description': None}), (UpdateLaunchRequest, {'status': None}), (CreateLaunchRequest, {**self.run_data('T'), 'status': 'invalid'}), (UpdateSectionRequest, {'position': -1}), (UpdateMaterialRequest, {'kind': 'bad'}), (UpdateNoteRequest, {'content': None}), (CopyMaterialRequest, {'launch_id': 0})]:
            with self.assertRaises(ValidationError):
                model(**values)

    def test_openapi_endpoints_and_private_storage_fields(self):
        schema = app.openapi()
        for path in [
            '/launches/{launch_id}/copy', '/launches/{launch_id}/sections', '/launches/{launch_id}/notes',
            '/sections/{section_id}', '/materials/{material_id}/download', '/materials/{material_id}/copy',
            '/stored-files', '/stored-files/{file_id}', '/stored-files/{file_id}/download',
            '/stored-files/{file_id}/references', '/stored-files/{file_id}/deletions',
        ]:
            self.assertIn(path, schema['paths'])
        self.assertIn('post', schema['paths']['/stored-files'])
        self.assertIn('get', schema['paths']['/stored-files'])
        self.assertIn('post', schema['paths']['/stored-files/{file_id}/deletions'])
        self.assertIn('get', schema['paths']['/stored-files/{file_id}/references'])
        self.assertNotIn('/materials/{material_id}/file', schema['paths'])
        schemas = schema['components']['schemas']
        self.assertIn('file', schemas['MaterialResponse']['properties'])
        self.assertIn('file', schemas['MaterialResponse']['required'])
        self.assertIn('usage_count', schemas['StoredFileResponse']['properties'])
        self.assertIn('usage_count', schemas['StoredFileResponse']['required'])
        self.assertNotIn('storage_key', schemas['StoredFileResponse']['properties'])
        self.assertNotIn('bucket', schemas['StoredFileResponse']['properties'])

    def test_parent_delete_never_schedules_or_attempts_file_deletion(self):
        def usage_count(file_id):
            return len(set(self.db.scalars(
                select(Material.launch_id).where(Material.stored_file_id == file_id)).all()))

        def assert_file_preserved(file_id, owner=1):
            stored = self.db.get(StoredFile, file_id)
            self.assertIsNotNone(stored, file_id)
            self.assertFalse(stored.deletion_pending)
            self.assertIn(stored.storage_key, self.storage.objects)
            self.assertEqual(self.storage.objects[stored.storage_key][0], b'a')
            result = self.file_service.get_file_by_id(file_id, owner)
            self.assertTrue(result['success'], result)
            self.assertEqual(result['usage_count'], usage_count(file_id))
            download = self.file_service.get_download_url(file_id, owner)
            self.assertTrue(download['success'], download)
            self.assertIn(stored.storage_key, download['url'])
            listed = self.file_service.get_all_files(owner)
            self.assertIn(file_id, listed['data'])
            self.assertEqual(listed['data'][file_id]['usage_count'], usage_count(file_id))

        def poison_delete():
            return patch.object(self.storage, 'delete_file', side_effect=AssertionError('parent delete must not touch S3'))

        # Module deletion with a file shared outside the module plus a unique file.
        module = self.module_service.create_module(1, CreateModuleRequest(title='Delete module', description=''))
        launch = self.launch_service.create_launch(module['id'], 1, CreateLaunchRequest(**self.run_data('Delete launch')))
        section = self.section_service.create_section(launch['id'], 1, CreateSectionRequest(title='Delete section', position=0))
        status, shared_file = self.upload_library_http('shared.txt', 'text/plain', b'a')
        self.assertEqual(status, 201, shared_file)
        status, shared_material = self.attach_material_http(
            shared_file['id'], launch_id=launch['id'], title='Shared inside', section_id=section['id'])
        self.assertEqual(status, 201, shared_material)
        other_launch = self.launch_service.create_launch(self.module['id'], 1, CreateLaunchRequest(**self.run_data('Other launch')))
        status, outside_material = self.attach_material_http(
            shared_file['id'], launch_id=other_launch['id'], title='Shared outside')
        self.assertEqual(status, 201, outside_material)
        status, unique_file = self.upload_library_http('unique.txt', 'text/plain', b'a')
        self.assertEqual(status, 201, unique_file)
        status, unique_material = self.attach_material_http(
            unique_file['id'], launch_id=launch['id'], title='Unique inside')
        self.assertEqual(status, 201, unique_material)
        self.note_service.create_note(launch['id'], 1, CreateNoteRequest(title='Child note', content='Text'))
        self.db.add(LaunchReflection(launch_id=launch['id'], what_went_well='Kept'))
        other_file = StoredFile(
            bucket=runtime_bucket(), storage_key='materials/other/other.txt', original_filename='other.txt',
            mime_type='text/plain', size_bytes=1, uploaded_by_id=2)
        self.db.add(other_file)
        self.db.flush()
        other_material = Material(launch_id=self.other_run['id'], stored_file_id=other_file.id, title='Other owner')
        self.db.add(other_material)
        self.storage.objects[other_file.storage_key] = (b'a', 'text/plain')
        self.db.commit()
        with poison_delete() as deletion:
            self.assertTrue(self.module_service.delete_module(module['id'], 1)['success'])
            deletion.assert_not_called()
        self.assertEqual(self.journal.pending(), [])
        self.assertEqual(self.db.scalar(select(func.count()).select_from(Launch).where(Launch.module_id == module['id'])), 0)
        self.assertIsNone(self.db.get(LaunchReflection, launch['id']))
        self.assertEqual(self.db.scalar(select(func.count()).select_from(Note).where(Note.launch_id == launch['id'])), 0)
        self.assertIsNotNone(self.materials.get_material_by_id(outside_material['id'], 1))
        self.assertIsNotNone(self.launches.get_launch_by_id(self.other_run['id'], 2))
        self.assertIsNotNone(self.materials.get_material_by_id(other_material.id, 2))
        assert_file_preserved(shared_file['id'])
        assert_file_preserved(unique_file['id'])
        assert_file_preserved(other_file.id, owner=2)
        self.assertEqual(usage_count(shared_file['id']), 1)
        self.assertEqual(usage_count(unique_file['id']), 0)
        self.assertEqual(self.file_service.get_file_by_id(shared_file['id'], 1)['usage_count'], 1)
        # Replacing a link must not let a later journal run delete valid objects.
        status, replacement = self.upload_library_http('replacement.txt', 'text/plain', b'a')
        self.assertEqual(status, 201, replacement)
        self.assertTrue(self.material_service.edit_material(
            outside_material['id'], 1, UpdateMaterialRequest(stored_file_id=replacement['id']))['success'])
        cleanup = FileCleanupService(self.files, self.storage, runtime_bucket(), self.journal)
        self.assertEqual(cleanup.run()['processed'], 0)
        assert_file_preserved(shared_file['id'])
        assert_file_preserved(replacement['id'])

        # Launch deletion removes child notes/reflection, preserves copied lineage and files.
        status, launch_file = self.upload_library_http('launch.txt', 'text/plain', b'a')
        self.assertEqual(status, 201, launch_file)
        status, source_material = self.attach_material_http(
            launch_file['id'], launch_id=other_launch['id'], title='Source material')
        self.assertEqual(status, 201, source_material)
        note = self.note_service.create_note(
            other_launch['id'], 1, CreateNoteRequest(title='Launch note', content='Text'))
        self.db.add(LaunchReflection(launch_id=other_launch['id'], decisions_to_keep='Keep'))
        self.db.commit()
        copied_launch = self.launch_service.copy_launch(other_launch['id'], 1, self.copy_request('Copied launch'))
        self.assertTrue(copied_launch['success'])
        with poison_delete() as deletion:
            self.assertTrue(self.launch_service.delete_launch(other_launch['id'], 1)['success'])
            deletion.assert_not_called()
        self.assertIsNone(self.db.get(LaunchReflection, other_launch['id']))
        self.assertIsNone(self.notes.get_note_by_id(note['id'], 1))
        copy = self.launches.get_launch_by_id(copied_launch['id'], 1)
        self.assertIsNotNone(copy)
        self.assertIsNone(copy['copied_from_launch_id'])
        copied_materials = self.materials.get_all_materials(copied_launch['id'], 1)
        self.assertTrue(any(
            material['stored_file_id'] == launch_file['id']
            for material in copied_materials.values()))
        assert_file_preserved(launch_file['id'])
        self.assertEqual(usage_count(launch_file['id']), 1)
        cleanup = FileCleanupService(self.files, self.storage, runtime_bucket(), self.journal)
        self.assertEqual(cleanup.run()['processed'], 0)
        self.assertIsNotNone(self.files.get_file_by_id(launch_file['id'], 1))

        # Section deletion preserves linked notes and files until explicit deletion.
        status, section = self.request('POST', f"/launches/{self.target['id']}/sections", {'title': 'Delete section'})
        self.assertEqual(status, 201, section)
        status, section_file = self.upload_library_http('section.txt', 'text/plain', b'a')
        self.assertEqual(status, 201, section_file)
        status, section_material = self.attach_material_http(
            section_file['id'], launch_id=self.target['id'], title='Section material', section_id=section['id'])
        self.assertEqual(status, 201, section_material)
        section_note = self.note_service.create_note(
            self.target['id'], 1, CreateNoteRequest(
                title='Section note', content='Text', section_id=section['id'], material_id=section_material['id']))
        self.assertTrue(section_note['success'])
        with poison_delete() as deletion:
            self.assertTrue(self.section_service.delete_section(section['id'], 1)['success'])
            deletion.assert_not_called()
        self.assertIsNone(self.materials.get_material_by_id(section_material['id'], 1))
        saved = self.notes.get_note_by_id(section_note['id'], 1)
        self.assertIsNotNone(saved)
        self.assertIsNone(saved['material_id'])
        self.assertIsNone(saved['section_id'])
        assert_file_preserved(section_file['id'])
        self.assertEqual(usage_count(section_file['id']), 0)

        # Material deletion preserves notes, section link and file.
        material = self.material()
        note = self.note_service.create_note(
            self.run['id'], 1, CreateNoteRequest(title='Material note', content='Text', material_id=material['id']))
        with poison_delete() as deletion:
            self.assertTrue(self.material_service.delete_material(material['id'], 1)['success'])
            deletion.assert_not_called()
        saved = self.notes.get_note_by_id(note['id'], 1)
        self.assertIsNotNone(saved)
        self.assertIsNone(saved['material_id'])
        assert_file_preserved(material['stored_file_id'])
        self.assertEqual(usage_count(material['stored_file_id']), 0)

        # Explicit deletion of a now-unused file is the only path that removes it.
        unique_key = self.db.get(StoredFile, unique_file['id']).storage_key
        self.assertTrue(self.file_service.delete_file(unique_file['id'], 1)['success'])
        self.assertIsNone(self.files.get_file_by_id(unique_file['id'], 1))
        self.assertIsNone(self.db.get(StoredFile, unique_file['id']))
        self.assertNotIn(unique_key, self.storage.objects)
        self.assertEqual(self.journal.pending(), [])

    def test_http_crud_and_validation(self):
        status, response = self.request('POST', '/modules', {'title': 'HTTP', 'description': 'test'})
        self.assertEqual(status, 201)
        self.assertEqual(response['owner_id'], 1)
        status, listing = self.request('GET', '/modules')
        self.assertEqual(status, 200)
        self.assertIn(str(response['id']), listing)
        status, _ = self.request('POST', f"/modules/{self.module['id']}/launches", {**self.run_data('HTTP'), 'year': 0})
        self.assertEqual(status, 422)
        self.assertEqual(self.request('GET', f"/launches/{self.other_run['id']}")[0], 404)
        self.assertEqual(self.request('DELETE', f"/modules/{self.module['id']}")[0], 200)

    def test_http_multipart_upload_download_and_delete(self):
        status, stored = self.upload_library_http('test.txt', 'text/plain', b'a')
        self.assertEqual(status, 201, stored)
        status, material = self.attach_material_http(stored['id'], title='HTTP file')
        self.assertEqual(status, 201, material)
        self.assertEqual(material['stored_file_id'], stored['id'])
        self.assertEqual(self.request('GET', f"/materials/{material['id']}/download")[0], 200)
        status, metadata = self.request('GET', f"/stored-files/{stored['id']}")
        self.assertEqual(status, 200, metadata)
        self.assertEqual(metadata['original_filename'], 'test.txt')
        self.assertNotIn('storage_key', metadata)
        self.assertEqual(metadata['usage_count'], 1)
        status, _ = self.request('DELETE', f"/materials/{material['id']}")
        self.assertEqual(status, 200)
        status, metadata = self.request('GET', f"/stored-files/{stored['id']}")
        self.assertEqual(status, 200, metadata)
        self.assertEqual(metadata['usage_count'], 0)
        self.assertIs(metadata['deletion_pending'], False)
        self.assertEqual(self.storage.objects[self.db.get(StoredFile, stored['id']).storage_key],
                         (b'a', 'text/plain'))
        status, _ = self.request('DELETE', f"/stored-files/{stored['id']}")
        self.assertEqual(status, 200)
        self.assertEqual(self.request('GET', f"/stored-files/{stored['id']}")[0], 404)
        self.assertEqual(self.request('GET', f"/materials/{material['id']}")[0], 404)
        self.assertFalse(self.storage.objects)

    def test_http_unauthenticated_is_401(self):
        del app.dependency_overrides[get_current_user]
        self.assertEqual(self.request('GET', '/modules')[0], 401)

    def test_note_create_commit_failure_rolls_back(self):
        before = self.db.scalar(select(func.count()).select_from(Note))
        with patch.object(self.db, 'commit', side_effect=SQLAlchemyError('fake commit failure')):
            with self.assertRaises(SQLAlchemyError):
                self.note_service.create_note(self.run['id'], 1, CreateNoteRequest(title='Note', content='Content'))
        self.assertEqual(self.db.scalar(select(func.count()).select_from(Note)), before)
        self.assertTrue(self.note_service.create_note(self.run['id'], 1, CreateNoteRequest(title='Retry', content='Content'))['success'])

    def test_note_edit_commit_failure_restores_links_and_content(self):
        material = self.material()
        note = self.note_service.create_note(self.run['id'], 1, CreateNoteRequest(title='Note', content='Original', material_id=material['id']))
        with patch.object(self.db, 'commit', side_effect=SQLAlchemyError('fake commit failure')):
            with self.assertRaises(SQLAlchemyError):
                self.note_service.edit_note(note['id'], 1, UpdateNoteRequest(content='Changed', material_id=None))
        saved = self.notes.get_note_by_id(note['id'], 1)
        self.assertEqual(saved['content'], 'Original')
        self.assertEqual(saved['material_id'], material['id'])

    def test_material_edit_commit_failure_restores_section(self):
        first, second = self.section(), self.section()
        material = self.material(first['id'])
        with patch.object(self.db, 'commit', side_effect=SQLAlchemyError('fake commit failure')):
            with self.assertRaises(SQLAlchemyError):
                self.material_service.edit_material(material['id'], 1, UpdateMaterialRequest(section_id=second['id']))
        self.assertEqual(self.materials.get_material_by_id(material['id'], 1)['section_id'], first['id'])
        self.assertEqual(len(self.storage.objects), 1)

    def test_copy_launch_transaction_rolls_back_on_error(self):
        section = self.section()
        self.material(section['id'])
        before_runs = self.db.scalar(select(func.count()).select_from(Launch))
        before_sections = self.db.scalar(select(func.count()).select_from(RunSection))
        original_flush = self.db.flush

        def failing_flush(*args, **kwargs):
            if any(isinstance(obj, RunSection) for obj in self.db.new):
                raise SQLAlchemyError('fake copy failure')
            return original_flush(*args, **kwargs)
        with patch.object(self.db, 'flush', side_effect=failing_flush):
            with self.assertRaises(SQLAlchemyError):
                self.launch_service.copy_launch(self.run['id'], 1, self.copy_request('Failed copy'))
        self.assertEqual(self.db.scalar(select(func.count()).select_from(Launch)), before_runs)
        self.assertEqual(self.db.scalar(select(func.count()).select_from(RunSection)), before_sections)


def runtime_bucket():
    return config.settings.S3_BUCKET


class StoredFileIndexingPostgreSQLTests(unittest.TestCase):

    def setUp(self):
        url = os.environ.get('KMS_TEST_DATABASE_URL')
        if not url:
            self.skipTest('Нужен PostgreSQL: KMS_TEST_DATABASE_URL')
        self.engine = create_engine(url, hide_parameters=True)
        self.schema = 'kms_indexing_test_' + uuid4().hex
        self.connection = self.engine.connect()
        self.connection.execute(sa.schema.CreateSchema(self.schema))
        self.connection.execute(sa.text(f'SET search_path TO "{self.schema}"'))
        tables = [table for table in database.Base.metadata.sorted_tables
                  if table.name not in {'document_chunks', 'ai_retrospectives'}]
        database.Base.metadata.create_all(self.connection, tables=tables)
        self.connection.commit()
        self.db = Session(bind=self.connection)
        self.db.add(User(id=1, username='index', email='index@example.com', hashed_password='unused'))
        self.db.flush()
        module = Module(owner_id=1, title='Module', description='')
        self.db.add(module)
        self.db.flush()
        launch = Launch(module_id=module.id, title='Launch', year=2026, semester='autumn-2026')
        other = Launch(module_id=module.id, title='Other', year=2026, semester='autumn-2026')
        self.db.add_all([launch, other])
        self.db.commit()
        self.launch_id, self.other_launch_id = launch.id, other.id
        cleanup_directory = TemporaryDirectory(prefix='kms-indexing-journal-')
        self.addCleanup(cleanup_directory.cleanup)
        self.journal = FileCleanupJournal(cleanup_directory.name)
        self.storage = FakeStorage()
        app.dependency_overrides[database.get_db] = lambda: self.db
        app.dependency_overrides[get_current_user] = lambda: {'id': 1}
        app.dependency_overrides[get_file_storage] = lambda: self.storage
        app.dependency_overrides[get_file_cleanup_journal] = lambda: self.journal

    def tearDown(self):
        if not os.environ.get('KMS_TEST_DATABASE_URL'):
            return
        app.dependency_overrides.clear()
        self.db.close()
        self.connection.rollback()
        self.connection.execute(sa.schema.DropSchema(self.schema, cascade=True))
        self.connection.commit()
        self.connection.close()
        self.engine.dispose()

    def request(self, method, path, body=None, raw=None, headers=None):
        return ERDTests.request(self, method, path, body=body, raw=raw, headers=headers)

    def upload(self):
        boundary = 'kms-index-b5'
        body = (f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="test.txt"\r\n'
                f'Content-Type: text/plain\r\n\r\nGit text\r\n--{boundary}--\r\n').encode()
        return self.request('POST', '/stored-files', raw=body,
                            headers={'content-type': f'multipart/form-data; boundary={boundary}'})

    def test_indexing_claim_requires_live_material_reference(self):
        from unittest.mock import Mock, patch
        from adapters.file_cleanup_journal import FileCleanupJournal
        from models.stored_files import StoredFile
        from repositories.indexing import IndexingRepository
        from services.indexing import IndexingService

        status, stored = self.upload()
        self.assertEqual(status, 201, stored)
        file_id = stored['id']
        row = self.db.get(StoredFile, file_id)
        self.assertEqual(row.indexing_status.value, 'pending')
        self.assertIn(row.storage_key, self.storage.objects)
        ai, storage = Mock(), Mock()
        storage.read_file.return_value = b'Git text'
        ai.embed.return_value = [0.1] * 256
        repository = IndexingRepository(self.db)
        with patch.object(config.settings, 'AI_ENABLED', False, create=True):
            self.assertFalse(IndexingService(repository, storage, ai, config.settings.S3_BUCKET).process_next())
            ai.embed.assert_not_called()
            storage.read_file.assert_not_called()
        with patch.object(config.settings, 'AI_ENABLED', True, create=True):
            service = IndexingService(repository, storage, ai, config.settings.S3_BUCKET)
            self.assertFalse(service.process_next())
            ai.embed.assert_not_called()
            storage.read_file.assert_not_called()
        self.assertIsNone(repository.claim())
        self.db.refresh(row)
        self.assertEqual(row.indexing_status.value, 'pending')
        self.assertIn(row.storage_key, self.storage.objects)

        status, first_material = self.request('POST', f'/launches/{self.launch_id}/materials', body={
            'stored_file_id': file_id, 'title': 'First',
        })
        self.assertEqual(status, 201, first_material)
        status, second_material = self.request('POST', f'/launches/{self.other_launch_id}/materials', body={
            'stored_file_id': file_id, 'title': 'Second',
        })
        self.assertEqual(status, 201, second_material)
        claimed = repository.claim()
        self.assertIsNotNone(claimed)
        self.assertEqual(claimed['id'], file_id)
        other_connection = self.engine.connect()
        try:
            other_connection.execute(sa.text(f'SET search_path TO "{self.schema}"'))
            other_connection.commit()
            with Session(bind=other_connection) as other_db:
                self.assertIsNone(IndexingRepository(other_db).claim())
        finally:
            other_connection.close()
        repository.release()
        self.db.execute(sa.text('UPDATE stored_files SET indexing_status = :status WHERE id = :id'),
                        {'status': 'pending', 'id': file_id})
        self.db.commit()

        for material in (first_material, second_material):
            status, response = self.request('DELETE', f"/materials/{material['id']}")
            self.assertEqual(status, 200, response)
        row = self.db.get(StoredFile, file_id)
        self.assertIsNotNone(row)
        self.assertIn(row.storage_key, self.storage.objects)
        self.assertEqual(row.indexing_status.value, 'pending')
        self.assertIsNone(IndexingRepository(self.db).claim())

        status, attached = self.request('POST', f'/launches/{self.launch_id}/materials', body={
            'stored_file_id': file_id, 'title': 'Pending deletion',
        })
        self.assertEqual(status, 201, attached)
        row = self.db.get(StoredFile, file_id)
        row.deletion_pending = True
        self.db.commit()
        self.assertIsNone(IndexingRepository(self.db).claim())
        self.assertIsNotNone(self.db.get(StoredFile, file_id))
        self.assertIn(self.db.get(StoredFile, file_id).storage_key, self.storage.objects)


if __name__ == '__main__':
    unittest.main()
