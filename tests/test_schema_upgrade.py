"""Миграции проверяются отдельно от пользовательской БД и S3."""
import importlib.util
import os
import re
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory
from pathlib import Path
import unittest
from unittest.mock import patch
from uuid import uuid4

import test_erd as test_runtime
from alembic import command
from alembic.config import Config
from alembic.script import ScriptDirectory
import sqlalchemy as sa

ROOT = Path(__file__).resolve().parents[1]

LEGACY_REVISIONS = [
    '0005_embedding_dimension',
    '0004_ai_storage',
    '0003_notes_reflections',
    '0002_launch_designs',
    '0001_initial',
]


def migration_config(connection=None):
    config = Config(str(ROOT / 'alembic.ini'))
    if connection is not None:
        config.attributes['connection'] = connection
    return config


def copy_launch_request(**fields):
    """Build the v3 copy DTO exposed by the live launch schemas."""
    from schemas import launches

    for name in ('CopyLaunchRequest', 'LaunchCopyRequest'):
        model = getattr(launches, name, None)
        if model is not None:
            return model(**fields)
    raise AssertionError('schemas.launches must expose the launch copy request DTO')


class MigrationConfigurationTests(unittest.TestCase):
    def test_revision_chain_preserves_initial_schema(self):
        scripts = ScriptDirectory.from_config(migration_config())
        heads = scripts.get_heads()
        self.assertEqual(len(heads), 1)
        self.assertNotIn(heads[0], LEGACY_REVISIONS)
        revisions = [revision.revision for revision in scripts.walk_revisions()]
        self.assertGreater(len(revisions), len(LEGACY_REVISIONS))
        self.assertEqual(revisions[-len(LEGACY_REVISIONS):], LEGACY_REVISIONS)
        initial = scripts.get_revision('0001_initial').module._schema()
        actual = test_runtime.database.Base.metadata
        self.assertEqual(set(actual.tables), set(initial.tables) | {'launch_designs', 'launch_reflections', 'document_chunks', 'ai_retrospectives'})
        added_columns = {'starts_on', 'ends_on', 'participant_count', 'changes_summary', 'changes_reason'}
        for name, table in initial.tables.items():
            expected = set(table.columns.keys()) | (added_columns if name == 'launches' else {'problem_or_practice', 'proposed_solution', 'priority', 'status'} if name == 'notes' else set())
            self.assertEqual(set(actual.tables[name].columns.keys()), expected)
        self.assertNotIn('cause', actual.tables['notes'].columns)

    def test_start_runs_migrations_before_server_and_stops_on_failure(self):
        spec = importlib.util.spec_from_file_location('kms_start', ROOT / 'app' / 'start.py')
        start = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(start)
        events = []
        with patch.object(start.command, 'upgrade', side_effect=lambda *args: events.append('migration')), patch.object(start.os, 'execv', side_effect=lambda *args: events.append('server')):
            start.main()
        self.assertEqual(events, ['migration', 'server'])
        with patch.object(start.command, 'upgrade', side_effect=RuntimeError('migration failed')), patch.object(start.os, 'execv') as server:
            with self.assertRaises(RuntimeError):
                start.main()
            server.assert_not_called()


@unittest.skipUnless(os.environ.get('KMS_TEST_DATABASE_URL'), 'Для интеграционных проверок нужен отдельный PostgreSQL: KMS_TEST_DATABASE_URL')
class PostgreSQLMigrationTests(unittest.TestCase):
    def setUp(self):
        self.engine = sa.create_engine(os.environ['KMS_TEST_DATABASE_URL'], hide_parameters=True)
        self.schema = 'kms_migration_test_' + uuid4().hex
        with self.engine.begin() as connection:
            connection.execute(sa.schema.CreateSchema(self.schema))
        self.connection = self.connect()

    def connect(self):
        connection = self.engine.connect()
        connection.execute(sa.text(f'SET search_path TO "{self.schema}", public'))
        connection.commit()
        return connection

    def tearDown(self):
        self.connection.close()
        with self.engine.begin() as connection:
            connection.execute(sa.schema.DropSchema(self.schema, cascade=True))
        self.engine.dispose()

    def upgrade_to(self, revision):
        self.connection.commit()
        command.upgrade(migration_config(self.connection), revision)

    def upgrade(self):
        self.connection.commit()
        command.upgrade(migration_config(self.connection), 'head')

    def assert_current(self):
        heads = ScriptDirectory.from_config(migration_config()).get_heads()
        self.assertEqual(len(heads), 1)
        self.assertNotIn(heads[0], LEGACY_REVISIONS)
        self.connection.commit()
        command.check(migration_config(self.connection))
        self.assertEqual(self.connection.scalar(sa.text('SELECT version_num FROM alembic_version')), heads[0])

    def legacy_data(self, include_semester=True, semester='autumn-2025'):
        semester_column = ', semester VARCHAR(32)' if include_semester else ''
        statements = [
            "CREATE TABLE users (id SERIAL PRIMARY KEY, username VARCHAR(32) NOT NULL, email VARCHAR NOT NULL, hashed_password VARCHAR NOT NULL, CONSTRAINT uq_users_username UNIQUE(username), CONSTRAINT uq_users_email UNIQUE(email))",
            "CREATE TABLE modules (id SERIAL PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, title VARCHAR(255) NOT NULL, description TEXT)",
            f"CREATE TABLE launches (id SERIAL PRIMARY KEY, module_id INTEGER NOT NULL REFERENCES modules(id) ON DELETE CASCADE, year INTEGER NOT NULL{semester_column}, title VARCHAR(255), description TEXT)",
            "CREATE TABLE materials (id SERIAL PRIMARY KEY, launch_id INTEGER NOT NULL REFERENCES launches(id) ON DELETE CASCADE, title VARCHAR(255) NOT NULL, description TEXT, original_filename VARCHAR(255) NOT NULL, storage_key TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now())",
            "CREATE TABLE notes (id SERIAL PRIMARY KEY, launch_id INTEGER NOT NULL REFERENCES launches(id) ON DELETE CASCADE, title VARCHAR(255) NOT NULL, content TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now())",
            "CREATE TABLE templates (id SERIAL PRIMARY KEY, title TEXT)",
            "INSERT INTO users (username,email,hashed_password) VALUES ('old_user','old@example.com','original-hash')",
            "INSERT INTO modules (user_id,title) VALUES (1,'Existing module')",
            "INSERT INTO launches (module_id,year) VALUES (1,2025)",
            "INSERT INTO materials (launch_id,title,original_filename,storage_key) VALUES (1,'Lecture','lecture.txt','materials/keep/lecture.txt')",
            "INSERT INTO notes (launch_id,title,content) VALUES (1,'Note','Do not lose this text')",
            "INSERT INTO templates (title) VALUES ('Leave this table alone')",
        ]
        for statement in statements:
            self.connection.execute(sa.text(statement))
        if include_semester:
            self.connection.execute(
                sa.text('UPDATE launches SET semester=:semester WHERE id=1'),
                {'semester': semester},
            )
        self.connection.commit()

    def test_empty_database_repeat_upgrade_and_no_model_drift(self):
        self.upgrade()
        self.upgrade()
        self.assert_current()
        self.assertEqual(set(sa.inspect(self.connection).get_table_names()), set(test_runtime.database.Base.metadata.tables) | {'alembic_version'})

    def test_legacy_data_and_storage_keys_survive(self):
        self.legacy_data()
        self.upgrade()
        self.assert_current()
        self.assertEqual(self.connection.scalar(sa.text('SELECT hashed_password FROM users WHERE id=1')), 'original-hash')
        self.assertEqual(self.connection.scalar(sa.text('SELECT owner_id FROM modules WHERE id=1')), 1)
        self.assertEqual(self.connection.scalar(sa.text('SELECT author_id FROM notes WHERE id=1')), 1)
        self.assertEqual(self.connection.scalar(sa.text('SELECT content FROM notes WHERE id=1')), 'Do not lose this text')
        stored = self.connection.execute(sa.text('SELECT storage_key,mime_type,size_bytes FROM stored_files')).one()
        self.assertEqual(tuple(stored), ('materials/keep/lecture.txt', 'text/plain', 0))
        self.assertEqual(self.connection.scalar(sa.text('SELECT stored_file_id FROM materials WHERE id=1')), 1)
        self.assertEqual(self.connection.scalar(sa.text('SELECT title FROM templates')), 'Leave this table alone')
        self.connection.commit()
        self.upgrade()
        self.assertEqual(self.connection.scalar(sa.text('SELECT count(*) FROM stored_files')), 1)

    def test_design_migration_backfills_existing_launches_without_changing_data(self):
        self.legacy_data()
        command.upgrade(migration_config(self.connection), '0001_initial')
        before = self.connection.execute(sa.text('SELECT id,title,description,year,semester,status,created_at,updated_at FROM launches')).all()
        self.connection.commit()
        self.upgrade()
        after = self.connection.execute(sa.text('SELECT id,title,description,year,semester,status,created_at,updated_at FROM launches')).all()
        self.assertEqual(before, after)
        design = self.connection.execute(sa.text('SELECT launch_id,template_version,data,created_at,updated_at FROM launch_designs')).one()
        self.assertEqual(tuple(design[:3]), (1, 1, {}))
        self.assertIsNotNone(design.created_at)
        self.assertIsNotNone(design.updated_at)
        self.assertEqual(self.connection.scalar(sa.text('SELECT participant_count FROM launches WHERE id=1')), None)
        self.assert_current()
        self.upgrade()
        self.assertEqual(self.connection.scalar(sa.text('SELECT count(*) FROM launch_designs')), 1)

    def test_design_jsonb_constraints_and_cascade(self):
        self.legacy_data()
        self.upgrade()
        columns = {column['name']: column for column in sa.inspect(self.connection).get_columns('launch_designs')}
        self.assertIsInstance(columns['data']['type'], sa.dialects.postgresql.JSONB)
        invalid_updates = [
            "UPDATE launch_designs SET data='[]'::jsonb",
            "UPDATE launch_designs SET data='null'::jsonb",
            "UPDATE launch_designs SET template_version=0",
            "UPDATE launches SET participant_count=-1",
            "UPDATE launches SET starts_on='2027-05-01', ends_on='2027-02-01'",
        ]
        for statement in invalid_updates:
            with self.subTest(statement=statement):
                with self.assertRaises(sa.exc.IntegrityError):
                    with self.connection.begin_nested():
                        self.connection.execute(sa.text(statement))
        self.connection.execute(sa.text('DELETE FROM launches WHERE id=1'))
        self.assertEqual(self.connection.scalar(sa.text('SELECT count(*) FROM launch_designs')), 0)
        self.connection.commit()

    def test_postgresql_design_repository_roundtrip(self):
        self.legacy_data()
        self.upgrade()
        from sqlalchemy.orm import Session
        from repositories.launch_designs import LaunchDesignRepository
        from repositories.launches import LaunchRepository
        data = {'educational_concept': {'learning_outcomes': ['Third', 'First', 'Second']},
                'project': {'stages': [{'position': 5}, {'position': 1}]}}
        with Session(bind=self.connection) as session:
            launch = LaunchRepository(session).create_launch(1, {'title': 'New', 'year': 2027, 'semester': 'spring-2027'})
            repository = LaunchDesignRepository(session)
            self.assertEqual(repository.get_design(launch['id'], 1)['data'], {})
            repository.replace_design(launch['id'], 1, 1, data)
            session.expire_all()
            self.assertEqual(repository.get_design(launch['id'], 1)['data'], data)
            repository.replace_design(launch['id'], 1, 1, {})
            self.assertEqual(repository.get_design(launch['id'], 1)['data'], {})
        self.assert_current()

    def test_postgresql_launch_copy_preserves_design_and_shared_file_links(self):
        self.legacy_data()
        self.upgrade()
        self.connection.execute(sa.text("INSERT INTO run_sections (launch_id,title,position) VALUES (1,'Teaching',0),(1,'Empty',1)"))
        self.connection.execute(sa.text("UPDATE materials SET section_id=(SELECT id FROM run_sections WHERE title='Teaching') WHERE id=1"))
        self.connection.execute(sa.text("INSERT INTO materials (launch_id,stored_file_id,title,kind) SELECT 1,stored_file_id,'Feedback','feedback' FROM materials WHERE id=1"))
        self.connection.commit()
        from sqlalchemy.orm import Session
        from repositories.launch_designs import LaunchDesignRepository
        from repositories.launches import LaunchRepository
        from services.launches import LaunchService
        data = {'project': {'stages': [{'position': 2}, {'position': 0}]}}
        with Session(bind=self.connection) as session:
            designs = LaunchDesignRepository(session)
            designs.replace_design(1, 1, 1, data)
            copied = LaunchService(repository=LaunchRepository(session)).copy_launch(
                1, 1, copy_launch_request(title='Copy', year=2028, semester='spring-2028'),
            )
            self.assertEqual(designs.get_design(copied['id'], 1)['data'], data)
            designs.replace_design(copied['id'], 1, 1, {})
            self.assertEqual(designs.get_design(1, 1)['data'], data)
            launch_id = copied['id']
        self.assertEqual(self.connection.scalar(sa.text('SELECT count(*) FROM run_sections WHERE launch_id=:id'), {'id': launch_id}), 2)
        rows = self.connection.execute(sa.text('SELECT stored_file_id,copied_from_material_id,section_id FROM materials WHERE launch_id=:id'), {'id': launch_id}).all()
        self.assertEqual(len(rows), 1)
        self.assertEqual(tuple(rows[0][:2]), (1, 1))
        self.assertEqual(self.connection.scalar(sa.text('SELECT launch_id FROM run_sections WHERE id=:id'), {'id': rows[0].section_id}), launch_id)
        self.assertEqual(self.connection.scalar(sa.text('SELECT count(*) FROM notes WHERE launch_id=:id'), {'id': launch_id}), 0)
        self.assertEqual(self.connection.scalar(sa.text('SELECT count(*) FROM stored_files')), 1)
        self.assert_current()

    def test_notes_migration_preserves_existing_text_links_and_timestamps(self):
        self.legacy_data()
        command.upgrade(migration_config(self.connection), '0002_launch_designs')
        before = self.connection.execute(sa.text('SELECT id,launch_id,material_id,section_id,author_id,title,content,created_at,updated_at FROM notes')).all()
        self.connection.commit()
        self.upgrade_to('0003_notes_reflections')
        after = self.connection.execute(sa.text('SELECT id,launch_id,material_id,section_id,author_id,title,content,created_at,updated_at FROM notes')).all()
        self.assertEqual(before, after)
        values = self.connection.execute(sa.text('SELECT problem_or_practice,cause,proposed_solution,priority,status FROM notes')).one()
        self.assertEqual(tuple(values), (None, None, None, 'medium', 'open'))
        self.assertEqual(self.connection.scalar(sa.text('SELECT count(*) FROM launch_reflections')), 0)
        self.connection.execute(sa.text("UPDATE notes SET cause='Keep cause',priority='high',status='done' WHERE id=1"))
        self.connection.commit()
        self.upgrade_to('0003_notes_reflections')
        self.assertEqual(tuple(self.connection.execute(sa.text('SELECT cause,priority,status FROM notes WHERE id=1')).one()), ('Keep cause', 'high', 'done'))
        self.assertEqual(self.connection.scalar(sa.text('SELECT version_num FROM alembic_version')), '0003_notes_reflections')

    def test_postgresql_reflection_replacement_constraints_and_cascade(self):
        self.legacy_data()
        self.upgrade()
        from sqlalchemy.orm import Session
        from repositories.launch_reflections import LaunchReflectionRepository
        from schemas.launch_reflections import ReplaceLaunchReflectionRequest
        with Session(bind=self.connection) as session:
            repository = LaunchReflectionRepository(session)
            self.assertIsNone(repository.get_reflection(1, 1)['created_at'])
            fields = ReplaceLaunchReflectionRequest(what_went_well='Good', decisions_to_keep='Keep').model_dump()
            first = repository.replace_reflection(1, 1, fields)
            second = repository.replace_reflection(1, 1, ReplaceLaunchReflectionRequest(recurring_problems='Problem').model_dump())
            self.assertEqual(second['created_at'], first['created_at'])
            self.assertIsNone(second['what_went_well'])
            self.assertIsNone(second['decisions_to_keep'])
            self.assertEqual(repository.get_reflection(1, 1)['recurring_problems'], 'Problem')
        self.assertEqual(self.connection.scalar(sa.text('SELECT count(*) FROM launch_reflections')), 1)
        for statement in [
            "UPDATE notes SET priority='urgent'",
            "UPDATE notes SET status='closed'",
            "UPDATE notes SET priority=NULL",
            "UPDATE notes SET status=NULL",
            "INSERT INTO launch_reflections (launch_id) VALUES (1)",
            "INSERT INTO launch_reflections (launch_id) VALUES (999999)",
        ]:
            with self.subTest(statement=statement):
                with self.assertRaises(sa.exc.DBAPIError):
                    with self.connection.begin_nested():
                        self.connection.execute(sa.text(statement))
        self.connection.execute(sa.text('DELETE FROM launches WHERE id=1'))
        self.assertEqual(self.connection.scalar(sa.text('SELECT count(*) FROM launch_reflections')), 0)
        self.assertEqual(self.connection.scalar(sa.text('SELECT count(*) FROM notes')), 0)
        self.connection.commit()
        self.assert_current()

    def test_concurrent_reflection_puts_create_one_record(self):
        self.legacy_data()
        self.upgrade()
        self.connection.commit()
        code = f"""
import sys, os
sys.path.insert(0, {str(ROOT / 'tests')!r})
import test_erd
from sqlalchemy import create_engine, text
from sqlalchemy.orm import Session
from repositories.launch_reflections import LaunchReflectionRepository
engine = create_engine(os.environ['KMS_TEST_DATABASE_URL'], hide_parameters=True)
with engine.connect() as connection:
    connection.execute(text('SET search_path TO "{self.schema}", public'))
    connection.commit()
    with Session(bind=connection) as session:
        LaunchReflectionRepository(session).replace_reflection(1, 1, {{
            'what_went_well': sys.argv[1], 'recurring_problems': None,
            'materials_to_update': None, 'decisions_to_keep': None,
        }})
engine.dispose()
"""
        processes = [subprocess.Popen([sys.executable, '-B', '-c', code, value], stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
                     for value in ('First', 'Second')]
        try:
            for process in processes:
                stdout, stderr = process.communicate(timeout=30)
                self.assertEqual(process.returncode, 0, stderr)
        finally:
            for process in processes:
                if process.poll() is None:
                    process.kill()
                    process.communicate()
        self.assertEqual(self.connection.scalar(sa.text('SELECT count(*) FROM launch_reflections WHERE launch_id=1')), 1)
        self.assertIn(self.connection.scalar(sa.text('SELECT what_went_well FROM launch_reflections WHERE launch_id=1')), ('First', 'Second'))
        self.assert_current()

    def read_relational_state(self):
        columns = {
            'users': ['id', 'username', 'email', 'hashed_password'],
            'modules': ['id', 'owner_id', 'title', 'description', 'created_at', 'updated_at'],
            'launches': [
                'id', 'module_id', 'title', 'description', 'year', 'semester',
                'status', 'copied_from_launch_id', 'starts_on', 'ends_on',
                'participant_count', 'changes_summary', 'changes_reason',
                'created_at', 'updated_at',
            ],
            'run_sections': ['id', 'launch_id', 'title', 'description', 'position'],
            'stored_files': [
                'id', 'bucket', 'storage_key', 'original_filename', 'mime_type',
                'size_bytes', 'uploaded_by_id', 'deletion_pending',
                'indexing_status', 'indexing_error_code', 'indexed_at', 'created_at',
            ],
            'materials': [
                'id', 'launch_id', 'section_id', 'stored_file_id', 'title',
                'description', 'kind', 'position', 'copied_from_material_id',
                'created_at', 'updated_at',
            ],
            'notes': [
                'id', 'launch_id', 'material_id', 'section_id', 'author_id',
                'title', 'content', 'problem_or_practice', 'proposed_solution',
                'priority', 'status', 'created_at', 'updated_at',
            ],
            'launch_designs': [
                'launch_id', 'template_version', 'data', 'created_at', 'updated_at',
            ],
            'launch_reflections': [
                'launch_id', 'what_went_well', 'recurring_problems',
                'materials_to_update', 'decisions_to_keep', 'created_at', 'updated_at',
            ],
            'document_chunks': [
                'id', 'stored_file_id', 'chunk_index', 'content', 'page_number',
                'slide_number', 'sheet_name', 'cell_range',
                'CAST(embedding AS text)', 'created_at',
            ],
            'ai_retrospectives': [
                'id', 'launch_id', 'compared_to_launch_id', 'generated_by_id',
                'content', 'created_at',
            ],
        }
        with self.engine.connect() as connection:
            connection.execute(sa.text(f'SET search_path TO "{self.schema}", public'))
            return {
                table: [tuple(row) for row in connection.execute(sa.text(
                    f'SELECT {", ".join(columns_)} FROM "{table}" ORDER BY 1'
                )).all()]
                for table, columns_ in columns.items()
            }

    def independent_database_snapshot(self):
        with self.engine.connect() as connection:
            connection.execute(sa.text(f'SET search_path TO "{self.schema}", public'))
            inspector = sa.inspect(connection)
            result = {}
            for name in sorted(inspector.get_table_names()):
                columns = [
                    (column['name'], str(column['type']), bool(column['nullable']))
                    for column in inspector.get_columns(name)
                ]
                foreign_keys = sorted(
                    (
                        item.get('name') or '',
                        tuple(item['constrained_columns']),
                        item['referred_table'],
                        tuple(item['referred_columns']),
                        ((item.get('options') or {}).get('ondelete') or '').upper(),
                    )
                    for item in inspector.get_foreign_keys(name)
                )
                checks = sorted(
                    (item.get('name') or '', str(item.get('sqltext') or ''))
                    for item in inspector.get_check_constraints(name)
                )
                uniques = sorted(
                    (item.get('name') or '', tuple(item['column_names']))
                    for item in inspector.get_unique_constraints(name)
                )
                indexes = sorted(
                    (
                        item.get('name') or '',
                        tuple(item['column_names']),
                        bool(item.get('unique')),
                    )
                    for item in inspector.get_indexes(name)
                )
                rows = [tuple(row) for row in connection.execute(sa.text(
                    f'SELECT * FROM "{name}" ORDER BY 1'
                )).all()]
                result[name] = {
                    'columns': columns,
                    'foreign_keys': foreign_keys,
                    'checks': checks,
                    'uniques': uniques,
                    'indexes': indexes,
                    'rows': rows,
                }
            return result

    def test_upgrade_v2_canonical_rows_and_keep_manual_file_lifecycle(self):
        self.upgrade_to('0005_embedding_dimension')
        fixed = '2025-01-02T03:04:05+00:00'
        inserts = [
            ("INSERT INTO users (id,username,email,hashed_password) VALUES (1,'owner','owner@example.com','hash')", None),
            ("INSERT INTO modules (id,owner_id,title,description,created_at,updated_at) VALUES (1,1,'Module','Desc',:fixed,:fixed)", None),
            ("INSERT INTO launches (id,module_id,title,description,year,semester,status,copied_from_launch_id,starts_on,ends_on,participant_count,changes_summary,changes_reason,created_at,updated_at) VALUES (1,1,'Source','',2025,'autumn-2025','active',NULL,'2025-09-01','2025-12-31',12,'Summary','Reason',:fixed,:fixed)", None),
            ("INSERT INTO launches (id,module_id,title,description,year,semester,status,copied_from_launch_id,created_at,updated_at) VALUES (2,1,'Copy','',2026,'spring-2026','draft',1,:fixed,:fixed)", None),
            ("INSERT INTO run_sections (id,launch_id,title,description,position) VALUES (1,1,'Section A',NULL,0),(2,1,'Section B','B',1),(3,2,'Section A',NULL,0)", None),
            ("INSERT INTO stored_files (id,bucket,storage_key,original_filename,mime_type,size_bytes,uploaded_by_id,deletion_pending,indexing_status,indexing_error_code,indexed_at,created_at) VALUES (1,'test-bucket','materials/shared/shared.txt','shared.txt','text/plain',13,1,false,'ready',NULL,:fixed,:fixed),(2,'test-bucket','materials/unused/unused.pdf','unused.pdf','application/pdf',42,1,false,'pending',NULL,:fixed,:fixed),(3,'test-bucket','materials/pending/pending.txt','pending.txt','text/plain',7,1,true,'pending',NULL,:fixed,:fixed)", None),
            ("INSERT INTO materials (id,launch_id,section_id,stored_file_id,title,description,kind,position,copied_from_material_id,created_at,updated_at) VALUES (1,1,1,1,'Shared material','','plan',0,NULL,:fixed,:fixed),(2,2,3,1,'Shared material','','plan',0,1,:fixed,:fixed),(3,1,2,1,'Section material',NULL,'assignment',1,NULL,:fixed,:fixed)", None),
            ("INSERT INTO notes (id,launch_id,material_id,section_id,author_id,title,content,problem_or_practice,cause,proposed_solution,priority,status,created_at,updated_at) VALUES (1,1,1,1,1,'Linked note','Keep linked text','Practice','Legacy cause','Solution','high','in_progress',:fixed,:fixed),(2,1,3,2,1,'Section note','Keep section text',NULL,'Legacy second','','low','open',:fixed,:fixed),(3,1,NULL,2,1,'Section only','Keep section only',NULL,NULL,NULL,'medium','done',:fixed,:fixed),(4,2,2,3,1,'Copy note','Keep copy text',NULL,'Copy cause',NULL,'medium','open',:fixed,:fixed)", None),
            ("""INSERT INTO launch_designs (launch_id,template_version,data,created_at,updated_at) VALUES (1,1,'{"passport":{"annotation":"Plan"}}'::jsonb,:fixed,:fixed),(2,1,'{}'::jsonb,:fixed,:fixed)""", None),
            ("INSERT INTO launch_reflections (launch_id,what_went_well,recurring_problems,materials_to_update,decisions_to_keep,created_at,updated_at) VALUES (1,'Reflection','Problem','Material','Decision',:fixed,:fixed)", None),
            ("INSERT INTO document_chunks (stored_file_id,chunk_index,content,page_number,slide_number,sheet_name,cell_range,embedding,created_at) VALUES (1,0,'Chunk text',1,NULL,NULL,NULL,CAST(:embedding AS vector),:fixed)", {'embedding': str([0.5] + [0.0] * 255)}),
            ("INSERT INTO ai_retrospectives (id,launch_id,compared_to_launch_id,generated_by_id,content,created_at) VALUES (1,1,2,1,'AI report',:fixed)", None),
        ]
        for statement, params in inserts:
            values = {'fixed': fixed, **(params or {})}
            self.connection.execute(sa.text(statement), values)
        self.connection.commit()

        causes = dict(self.connection.execute(sa.text('SELECT id,cause FROM notes ORDER BY id')).all())
        self.assertTrue(any(value for value in causes.values()))
        before = self.read_relational_state()

        from botocore.client import BaseClient
        with patch.object(BaseClient, '_make_api_call', side_effect=AssertionError('migration touched S3')):
            self.upgrade()
            self.upgrade()
        self.assert_current()

        after = self.read_relational_state()
        self.assertEqual(after, before)
        self.assertNotIn(
            'cause',
            {column['name'] for column in sa.inspect(self.connection).get_columns('notes')},
        )
        from models.notes import Note
        from schemas.notes import CreateNoteRequest, NoteResponse, UpdateNoteRequest
        self.assertNotIn('cause', Note.__table__.columns)
        for model in (CreateNoteRequest, UpdateNoteRequest, NoteResponse):
            self.assertNotIn('cause', model.model_fields)

        stored = {
            row[0]: row for row in self.connection.execute(sa.text(
                'SELECT id,storage_key,deletion_pending,uploaded_by_id FROM stored_files ORDER BY id'
            )).all()
        }
        self.assertEqual(set(stored), {1, 2, 3})
        self.assertEqual(stored[1][1:], ('materials/shared/shared.txt', False, 1))
        self.assertEqual(stored[2][1:], ('materials/unused/unused.pdf', False, 1))
        self.assertEqual(stored[3][1:], ('materials/pending/pending.txt', True, 1))
        self.assertEqual(self.connection.scalar(sa.text('SELECT count(*) FROM materials WHERE stored_file_id IN (2,3)')), 0)
        self.assertEqual(self.connection.scalar(sa.text(
            "SELECT count(*) FROM document_chunks WHERE vector_dims(embedding) = 256"
        )), 1)
        self.connection.commit()

        note_columns = {item['name']: item for item in sa.inspect(self.connection).get_columns('notes')}
        self.assertFalse(note_columns['launch_id']['nullable'])
        invalid_statements = [
            "UPDATE notes SET launch_id=NULL WHERE id=1",
            "INSERT INTO notes (launch_id,material_id,section_id,author_id,title,content,priority,status) VALUES (1,2,NULL,1,'Cross material','x','medium','open')",
            "INSERT INTO notes (launch_id,material_id,section_id,author_id,title,content,priority,status) VALUES (1,NULL,3,1,'Cross section','x','medium','open')",
            "UPDATE notes SET material_id=2 WHERE id=3",
            "UPDATE notes SET section_id=3 WHERE id=3",
        ]
        for statement in invalid_statements:
            with self.subTest(statement=statement):
                with self.assertRaises(sa.exc.DBAPIError):
                    with self.connection.begin_nested():
                        self.connection.execute(sa.text(statement))

        self.connection.execute(sa.text('DELETE FROM materials WHERE id=1'))
        self.assertEqual(
            tuple(self.connection.execute(sa.text(
                'SELECT launch_id,material_id,section_id FROM notes WHERE id=1'
            )).one()),
            (1, None, 1),
        )

        self.connection.execute(sa.text('DELETE FROM run_sections WHERE id=2'))
        self.assertEqual(self.connection.scalar(sa.text('SELECT count(*) FROM materials WHERE id=3')), 0)
        self.assertEqual(
            tuple(self.connection.execute(sa.text(
                'SELECT launch_id,material_id,section_id FROM notes WHERE id=2'
            )).one()),
            (1, None, None),
        )
        self.assertEqual(
            tuple(self.connection.execute(sa.text(
                'SELECT launch_id,material_id,section_id FROM notes WHERE id=3'
            )).one()),
            (1, None, None),
        )

        self.connection.execute(sa.text('DELETE FROM launches WHERE id=2'))
        self.assertEqual(self.connection.scalar(sa.text('SELECT count(*) FROM notes WHERE id=4')), 0)
        self.assertEqual(
            [row[0] for row in self.connection.execute(sa.text('SELECT id FROM notes ORDER BY id')).all()],
            [1, 2, 3],
        )
        self.assertEqual(self.connection.scalar(sa.text('SELECT count(*) FROM stored_files')), 3)
        self.assertEqual(self.connection.scalar(sa.text('SELECT count(*) FROM document_chunks')), 1)

        self.connection.execute(sa.text('DELETE FROM launches WHERE id=1'))
        for table in ('notes', 'materials', 'run_sections', 'launch_designs', 'launch_reflections'):
            with self.subTest(table=table):
                self.assertEqual(self.connection.scalar(sa.text(f'SELECT count(*) FROM {table}')), 0)
        self.assertEqual(self.connection.scalar(sa.text('SELECT count(*) FROM stored_files')), 3)
        self.connection.commit()

    def test_v3_upgrade_rejects_legacy_semesters_without_partial_writes(self):
        self.legacy_data()
        self.upgrade_to('0005_embedding_dimension')
        self.connection.execute(sa.text("UPDATE notes SET cause='Keep old cause' WHERE id=1"))
        rows = [
            (2, 'Bad autumn', 2026, 'Осень'),
            (3, 'Bad unknown', 2026, 'Не указан'),
            (4, 'Bad english', 2026, 'summer-2026'),
            (5, 'Bad year', 999, 'spring-0999'),
            (6, 'Bad mismatch', 2026, 'autumn-2025'),
            (7, 'Valid control', 2027, 'spring-2027'),
        ]
        for launch_id, title, year, semester in rows:
            self.connection.execute(sa.text(
                'INSERT INTO launches (id,module_id,title,description,year,semester) '
                'VALUES (:id,1,:title,:title,:year,:semester)'
            ), {'id': launch_id, 'title': title, 'year': year, 'semester': semester})
        self.assertEqual(
            self.connection.scalar(sa.text('SELECT year FROM launches WHERE id=1')), 2025
        )
        self.assertEqual(
            self.connection.scalar(sa.text('SELECT semester FROM launches WHERE id=1')), 'autumn-2025'
        )
        self.connection.commit()
        before = self.independent_database_snapshot()

        with self.assertRaises(Exception) as first_error:
            self.upgrade()
        message = str(first_error.exception)
        for launch_id in (2, 3, 4, 5, 6):
            self.assertRegex(message, rf'(?<!\d){launch_id}(?!\d)')
        self.connection.rollback()
        self.assertEqual(self.independent_database_snapshot(), before)

        with self.assertRaises(Exception) as second_error:
            self.upgrade()
        self.assertEqual(str(second_error.exception), message)
        self.connection.rollback()
        self.assertEqual(self.independent_database_snapshot(), before)

        self.connection.execute(sa.text(
            "UPDATE launches SET year=2026, semester='autumn-2026' WHERE id IN (2,3,4,6)"
        ))
        self.connection.execute(sa.text(
            "UPDATE launches SET year=2025, semester='spring-2025' WHERE id=5"
        ))
        self.connection.commit()
        self.upgrade()
        self.assert_current()
        self.assertNotIn(
            'cause',
            {column['name'] for column in sa.inspect(self.connection).get_columns('notes')},
        )
        self.assertEqual(self.connection.scalar(sa.text('SELECT content FROM notes WHERE id=1')), 'Do not lose this text')
        self.assertEqual(
            self.connection.execute(sa.text(
                'SELECT semester FROM launches WHERE id=1'
            )).scalar(),
            'autumn-2025',
        )
        self.assertEqual(
            self.connection.execute(sa.text(
                'SELECT semester FROM launches WHERE id=7'
            )).scalar(),
            'spring-2027',
        )

    def test_pre_alembic_missing_semester_is_not_guessed(self):
        self.legacy_data(include_semester=False)
        self.upgrade_to('0005_embedding_dimension')
        self.assertEqual(
            self.connection.scalar(sa.text('SELECT semester FROM launches WHERE id=1')),
            'Не указан',
        )
        self.connection.commit()
        with self.assertRaises(Exception) as caught:
            self.upgrade()
        self.assertRegex(str(caught.exception), r'(?<!\d)1(?!\d)')
        self.connection.rollback()
        self.assertEqual(
            self.connection.scalar(sa.text('SELECT version_num FROM alembic_version')),
            '0005_embedding_dimension',
        )
        self.assertEqual(
            self.connection.scalar(sa.text('SELECT semester FROM launches WHERE id=1')),
            'Не указан',
        )
        self.connection.execute(sa.text(
            "UPDATE launches SET year=2025, semester='autumn-2025' WHERE id=1"
        ))
        self.connection.commit()
        self.upgrade()
        self.assert_current()

    def test_existing_erd_gets_missing_columns_and_cascades(self):
        ScriptDirectory.from_config(migration_config()).get_revision('0001_initial').module._schema().create_all(self.connection)
        self.connection.execute(sa.text('ALTER TABLE notes DROP COLUMN section_id CASCADE'))
        self.connection.execute(sa.text('ALTER TABLE stored_files DROP COLUMN deletion_pending'))
        self.connection.execute(sa.text('ALTER TABLE launches DROP CONSTRAINT fk_launch_module'))
        self.connection.execute(sa.text('ALTER TABLE launches ADD CONSTRAINT old_module_fk FOREIGN KEY (module_id) REFERENCES modules(id) ON DELETE RESTRICT'))
        self.connection.commit()
        self.upgrade()
        self.assert_current()

    def test_bad_data_rolls_back_entire_upgrade(self):
        self.legacy_data()
        self.connection.execute(sa.text('UPDATE launches SET year=0'))
        self.connection.commit()
        with self.assertRaises(sa.exc.IntegrityError):
            self.upgrade()
        columns = {item['name'] for item in sa.inspect(self.connection).get_columns('modules')}
        self.assertIn('user_id', columns)
        self.assertNotIn('owner_id', columns)
        self.assertEqual(self.connection.scalar(sa.text('SELECT storage_key FROM materials')), 'materials/keep/lecture.txt')
        self.assertNotIn('stored_files', sa.inspect(self.connection).get_table_names())
        self.assertNotIn('alembic_version', sa.inspect(self.connection).get_table_names())

    def test_conflicting_legacy_file_ownership_is_not_guessed(self):
        self.legacy_data()
        self.connection.execute(sa.text("INSERT INTO users (username,email,hashed_password) VALUES ('other','other@example.com','hash')"))
        self.connection.execute(sa.text("INSERT INTO modules (user_id,title) VALUES (2,'Other module')"))
        self.connection.execute(sa.text("INSERT INTO launches (module_id,year) VALUES (2,2026)"))
        self.connection.execute(sa.text("INSERT INTO materials (launch_id,title,original_filename,storage_key) VALUES (2,'Shared','lecture.txt','materials/keep/lecture.txt')"))
        self.connection.commit()
        with self.assertRaisesRegex(RuntimeError, 'разные владельцы'):
            self.upgrade()
        self.assertEqual(self.connection.scalar(sa.text('SELECT count(*) FROM materials')), 2)
        self.assertIn('user_id', {item['name'] for item in sa.inspect(self.connection).get_columns('modules')})
        self.assertNotIn('stored_files', sa.inspect(self.connection).get_table_names())

    def test_partial_unknown_schema_is_preserved(self):
        self.connection.execute(sa.text('CREATE TABLE users (id INTEGER PRIMARY KEY)'))
        self.connection.commit()
        with self.assertRaisesRegex(RuntimeError, 'неполная схема'):
            self.upgrade()
        self.assertEqual(sa.inspect(self.connection).get_table_names(), ['users'])

    def test_concurrent_startups_apply_initial_revision_once(self):
        code = f"""
import sys
sys.path.insert(0, {str(ROOT / 'tests')!r})
import test_erd
import os
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, text
engine = create_engine(os.environ['KMS_TEST_DATABASE_URL'], hide_parameters=True)
with engine.connect() as connection:
    connection.execute(text('SET search_path TO "{self.schema}", public'))
    connection.commit()
    config = Config({str(ROOT / 'alembic.ini')!r})
    config.attributes['connection'] = connection
    command.upgrade(config, 'head')
engine.dispose()
"""
        processes = [subprocess.Popen([sys.executable, '-B', '-c', code], stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True) for _ in range(2)]
        try:
            for process in processes:
                stdout, stderr = process.communicate(timeout=30)
                self.assertEqual(process.returncode, 0, stderr)
        finally:
            for process in processes:
                if process.poll() is None:
                    process.kill()
                    process.communicate()
        self.assert_current()

    def test_future_revision_keeps_existing_rows_and_runs_once(self):
        self.upgrade()
        self.connection.execute(sa.text("INSERT INTO users (username,email,hashed_password) VALUES ('kept','kept@example.com','kept-hash')"))
        self.connection.commit()
        with TemporaryDirectory() as directory:
            scripts = Path(directory) / 'alembic'
            shutil.copytree(ROOT / 'alembic', scripts)
            config = migration_config(self.connection)
            config.set_main_option('script_location', str(scripts))
            revision = command.revision(config, message='Добавить необязательное поле', rev_id='9999_acceptance_probe')
            path = Path(revision.path)
            path.write_text(path.read_text().replace('def upgrade():\n    pass', "def upgrade():\n    op.add_column('users', sa.Column('nickname', sa.String(50), nullable=True))"))
            command.upgrade(config, 'head')
            command.upgrade(config, 'head')
        user = self.connection.execute(sa.text('SELECT username,hashed_password,nickname FROM users')).one()
        self.assertEqual(tuple(user), ('kept', 'kept-hash', None))
        self.assertEqual(self.connection.scalar(sa.text('SELECT version_num FROM alembic_version')), '9999_acceptance_probe')
