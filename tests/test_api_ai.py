"""HTTP contract tests for the AI zone of docs/openapi.yaml.

Covers `POST /ai/ask`, `POST /launches/{id}/ai-retrospectives` and
`GET /launches/{id}/ai-retrospectives` on the wire: request bounds, the
`strip_whitespace` wire normalisation of `question`, module/launch ownership
404s, citation filtering and Top-5 numbering, the documented AI status mapping
(502/503/504, including `AI_ENABLED=false` through the real adapter), the
optional/`null` retrospective body, same-module comparison rules, the
413/409/503/502 retrospective failures, history pagination bounds and the
multi-operation ask/retrospective flows the frontend performs.

The suite runs the real ASGI app through the shared client in
tests/test_http_errors_cors.py (which reuses the in-process SQLite fixture from
tests/test_erd.py), so statuses, envelopes, field sets and ordering are observed
on the wire. Only the AI provider and, where stated, the retrieval step are
mocked.

Existing suites already prove and are not repeated here: Yandex adapter request
shaping, embedding validation and `finish_reason` classification, and the
pgvector retrieval SQL (tests/test_rag.py); retrospective context assembly,
report validation and save semantics (tests/test_ai_retrospectives.py); the
insufficient-data 200 for `/ai/ask`, the single-run 201 without a body,
`RETROSPECTIVE_SAME_LAUNCH`, the 504 mapping and the POST/GET ownership 404s
with 401 for both retrospective methods (tests/test_ai_retrospectives.py).

pgvector `cosine_distance` cannot run on the SQLite fixture, so
`RagRepository.search` is patched where retrieval results matter; ownership
(`has_scope`), the RAG/retrospective services, serialisation and error handling
stay real.
"""

import asyncio
import json
import re
import unittest
from datetime import datetime
from types import SimpleNamespace
from unittest.mock import Mock, patch
from urllib.parse import urlencode
from uuid import uuid4

from pydantic import SecretStr
from sqlalchemy import func, select
from sqlalchemy.exc import SQLAlchemyError

import test_erd as runtime
import test_http_errors_cors as http_runtime
from adapters.ai.yandex import AIError, YandexAIAdapter
from core.depends import get_ai_client
from models.ai_retrospectives import AIRetrospective
from repositories.ai_retrospectives import AIRetrospectiveRepository
from repositories.rag import RagRepository


REPORT = '''## Подтверждённые наблюдения
Проведён запуск [S1].
## Ограничения данных
Результаты не измерялись.
## Повторяющиеся проблемы
Недостаточно данных.
## Рекомендации
Собрать отзывы.'''

HEADINGS = ['Подтверждённые наблюдения', 'Ограничения данных', 'Повторяющиеся проблемы', 'Рекомендации']
ASK_FIELDS = {'status', 'answer', 'sources'}
SOURCE_FIELDS = {
    'source_id', 'material_id', 'launch_id', 'title', 'page_number', 'slide_number',
    'sheet_name', 'cell_range', 'chunk_index', 'download_path', 'excerpt',
}
RETROSPECTIVE_FIELDS = {'id', 'launch_id', 'compared_to_launch_id', 'generated_by_id', 'content', 'created_at'}
DOWNLOAD_FIELDS = {'url', 'expires_in'}

# Documented status mapping for the AI codes reachable from each call.
EMBED_ERRORS = {
    'AI_INVALID_EMBEDDING': 502,
    'AI_INVALID_RESPONSE': 502,
    'AI_AUTH_FAILED': 502,
    'AI_UPSTREAM_ERROR': 502,
    'AI_NOT_CONFIGURED': 503,
    'AI_UNAVAILABLE': 503,
    'AI_RATE_LIMIT': 503,
    'AI_TIMEOUT': 504,
}
GENERATE_ERRORS = {
    'AI_OUTPUT_LIMIT': 502,
    'AI_CONTENT_FILTER': 502,
    'AI_UNFINISHED_RESPONSE': 502,
    'AI_EMPTY_RESPONSE': 502,
    'AI_AUTH_FAILED': 502,
    'AI_UPSTREAM_ERROR': 502,
    'AI_UNAVAILABLE': 503,
    'AI_RATE_LIMIT': 503,
    'AI_TIMEOUT': 504,
}


class ZoneTestCase(http_runtime.HTTPTestCase):
    """HTTP client, mocks and contract assertions shared by the AI zone tests."""

    def setUp(self):
        super().setUp()
        self.ai = Mock()
        self.ai.embed.return_value = [0.5] * 256
        self.ai.generate.return_value = {'answer': REPORT, 'usage': {}, 'finish_reason': 'stop'}
        self.use_ai(self.ai)

    # --- AI client wiring -----------------------------------------------

    def use_ai(self, client):
        """Install `client` as the AI dependency, closing it like the real one."""

        def dependency():
            try:
                yield client
            finally:
                close = getattr(client, 'close', None)
                if callable(close):
                    close()

        self.app.dependency_overrides[get_ai_client] = dependency

    @staticmethod
    def ai_settings(**overrides):
        values = dict(
            AI_ENABLED=True,
            YANDEX_AI_API_KEY=SecretStr('ci-only-key'),
            YANDEX_AI_FOLDER_ID='ci-only-folder',
            AI_REQUEST_TIMEOUT_SECONDS=5,
            AI_EMBED_QUERY_MODEL='query-model',
            AI_EMBED_DOC_MODEL='doc-model',
            AI_LLM_MODEL='llm-model',
        )
        values.update(overrides)
        return SimpleNamespace(**values)

    # --- request helpers ------------------------------------------------

    def request(self, method, path, body=None, headers=None, raw=None, query=None):
        """Shared client plus query-string support, which the base client lacks."""
        if not query:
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

    def module(self, title='AI module'):
        status, _, body = self.request('POST', '/modules', body={'title': title, 'description': ''})
        self.assertEqual(status, 201, body)
        return body

    def launch(self, module_id, title='AI launch', year=2031, semester=None):
        status, _, body = self.request(
            'POST', f'/modules/{module_id}/launches',
            body={'title': title, 'year': year, 'semester': semester or f'spring-{year}'})
        self.assertEqual(status, 201, body)
        return body

    def multipart(self, fields=(), file=(b'Material text', 'material.txt', 'text/plain')):
        boundary = f'kms-ai-zone-{uuid4().hex}'
        parts = []
        for name, value in fields:
            parts.append(
                f'--{boundary}\r\nContent-Disposition: form-data; name="{name}"\r\n\r\n{value}\r\n'.encode())
        data, filename, mime = file
        parts.append(
            f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="{filename}"\r\n'
            f'Content-Type: {mime}\r\n\r\n'.encode() + data + b'\r\n')
        parts.append(f'--{boundary}--\r\n'.encode())
        return b''.join(parts), {'Content-Type': f'multipart/form-data; boundary={boundary}'}

    def upload_material(self, launch_id, title='AI material'):
        raw, headers = self.multipart([])
        status, _, stored_file = self.request('POST', '/stored-files', raw=raw, headers=headers)
        self.assertEqual(status, 201, stored_file)
        status, _, body = self.request(
            'POST', f'/launches/{launch_id}/materials',
            body={'stored_file_id': stored_file['id'], 'title': title})
        self.assertEqual(status, 201, body)
        return body

    def chunk(self, index=0, launch_id=None, material_id=7, title='Лекция', content='Git flow', year=2026):
        return dict(
            chunk_id=100 + index, material_id=material_id, launch_id=launch_id or self.fixture.run['id'],
            title=title, year=year, content=content, chunk_index=index,
            page_number=2, slide_number=None, sheet_name=None, cell_range=None,
        )

    def with_chunks(self, rows):
        return patch.object(RagRepository, 'search', return_value=rows)

    def ask(self, module_id=None, question='Что известно о результатах?', **fields):
        return self.request('POST', '/ai/ask', body={
            'module_id': self.fixture.module['id'] if module_id is None else module_id,
            'question': question, **fields})

    def retrospectives_path(self, launch_id=None):
        return f"/launches/{launch_id or self.fixture.run['id']}/ai-retrospectives"

    def generate_retrospective(self, body=None, raw=None, launch_id=None, headers=None):
        return self.request('POST', self.retrospectives_path(launch_id), body=body, raw=raw, headers=headers)

    # --- assertions -----------------------------------------------------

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

    def assert_documented_error(self, response, status_expected, code):
        """Check the four-field business envelope without fixing incidental wording."""
        status, headers, body = response
        self.assertEqual(status, status_expected, body)
        self.assertEqual(headers['content-type'], 'application/json')
        self.assertEqual(set(body), {'error'})
        error = body['error']
        self.assertEqual(set(error), {'ErrorCode', 'ErrorMessage', 'ErrorField', 'ErrorContext'})
        self.assertEqual(error['ErrorCode'], code)
        self.assertIsNone(error['ErrorField'])
        self.assertIsNone(error['ErrorContext'])
        self.assertIsInstance(error['ErrorMessage'], str)
        self.assertTrue(error['ErrorMessage'])
        return error

    def assert_retrospective(self, body, launch_id, compared_to=None):
        self.assert_fields(body, RETROSPECTIVE_FIELDS)
        self.assertEqual(body['launch_id'], launch_id)
        self.assertEqual(body['compared_to_launch_id'], compared_to)
        self.assertEqual(body['generated_by_id'], 1)
        self.assert_timestamp(body['created_at'])
        self.assertEqual(re.findall(r'^##\s+(.+?)\s*$', body['content'], re.MULTILINE), HEADINGS)
        self.assertIn('### Источники на момент генерации', body['content'])

    def report_count(self):
        return self.fixture.db.scalar(select(func.count()).select_from(AIRetrospective))

    def drop_auth(self):
        del self.app.dependency_overrides[runtime.get_current_user]


class AskRequestContractTests(ZoneTestCase):
    def test_rejects_invalid_question_and_scope_values(self):
        cases = [
            ({'question': 'Вопрос'}, ['body', 'module_id'], 'missing'),
            ({'module_id': 1}, ['body', 'question'], 'missing'),
            ({'module_id': 0, 'question': 'Вопрос'}, ['body', 'module_id'], 'greater_than'),
            ({'module_id': -3, 'question': 'Вопрос'}, ['body', 'module_id'], 'greater_than'),
            ({'module_id': 'abc', 'question': 'Вопрос'}, ['body', 'module_id'], 'int_parsing'),
            ({'module_id': 1, 'question': ''}, ['body', 'question'], 'string_too_short'),
            ({'module_id': 1, 'question': '    '}, ['body', 'question'], 'string_too_short'),
            ({'module_id': 1, 'question': 'x' * 2001}, ['body', 'question'], 'string_too_long'),
            ({'module_id': 1, 'question': 'Вопрос', 'launch_id': 0}, ['body', 'launch_id'], 'greater_than'),
            ({'module_id': 1, 'question': 'Вопрос', 'launch_id': 'abc'}, ['body', 'launch_id'], 'int_parsing'),
        ]
        for payload, loc, error_type in cases:
            with self.subTest(payload=payload):
                self.assert_validation_error(
                    self.request('POST', '/ai/ask', body=payload), loc, error_type)
        self.ai.embed.assert_not_called()

    def test_accepts_question_limits_and_strips_wire_input(self):
        for question, expected in (('x' * 2000, 'x' * 2000), ('  hello  ', 'hello')):
            with self.subTest(length=len(question)):
                self.ai.reset_mock()
                with self.with_chunks([]):
                    status, headers, body = self.ask(question=question)
                self.assertEqual(status, 200, body)
                self.assertEqual(headers['content-type'], 'application/json')
                self.ai.embed.assert_called_once_with(expected, query=True)

    def test_no_chunks_returns_no_sources(self):
        with self.with_chunks([]):
            status, headers, body = self.ask()
        self.assertEqual(status, 200, body)
        self.assertEqual(headers['content-type'], 'application/json')
        self.assert_fields(body, ASK_FIELDS)
        self.assertEqual(body['status'], 'no_sources')
        self.assertEqual(body['sources'], [])
        self.assertIsInstance(body['answer'], str)
        self.assertTrue(body['answer'])

    def test_returns_only_cited_sources_in_retrieval_order(self):
        rows = [self.chunk(index, material_id=7 + index) for index in range(5)]
        self.ai.generate.return_value = {'answer': 'Факт [S1], повтор [S3].', 'usage': {}, 'finish_reason': 'stop'}
        with self.with_chunks(rows):
            status, _, body = self.ask(question='Что было?')

        self.assertEqual(status, 200, body)
        self.assert_fields(body, ASK_FIELDS)
        self.assertEqual(body['status'], 'ok')
        self.assertEqual(body['answer'], 'Факт [S1], повтор [S3].')
        self.assertEqual([source['source_id'] for source in body['sources']], ['S1', 'S3'])
        first, second = body['sources']
        self.assert_fields(first, SOURCE_FIELDS)
        self.assertEqual(first['material_id'], 7)
        self.assertEqual(first['launch_id'], self.fixture.run['id'])
        self.assertEqual(first['title'], 'Лекция')
        self.assertEqual(first['page_number'], 2)
        self.assertIsNone(first['slide_number'])
        self.assertIsNone(first['sheet_name'])
        self.assertIsNone(first['cell_range'])
        self.assertEqual(first['chunk_index'], 0)
        self.assertEqual(first['download_path'], '/materials/7/download')
        self.assertEqual(first['excerpt'], 'Git flow')
        self.assertEqual(second['material_id'], 9)
        self.assertEqual(second['chunk_index'], 2)
        self.assertEqual(second['download_path'], '/materials/9/download')

        messages = self.ai.generate.call_args.args[0]
        payload = json.loads(messages[1]['content'])
        self.assertEqual(payload['question'], 'Что было?')
        self.assertEqual([source['source_id'] for source in payload['sources']], ['S1', 'S2', 'S3', 'S4', 'S5'])
        self.assertEqual([source['material_id'] for source in payload['sources']], [7, 8, 9, 10, 11])
        self.assertTrue(all(source['year'] == 2026 for source in payload['sources']))

    def test_citation_outside_top_five_is_502(self):
        self.ai.generate.return_value = {'answer': 'Факт [S6].', 'usage': {}, 'finish_reason': 'stop'}
        with self.with_chunks([self.chunk()]):
            response = self.ask()
        self.assert_documented_error(response, 502, 'AI_INVALID_CITATIONS')

    def test_hides_foreign_and_missing_module_or_launch(self):
        cases = [
            (999999, None),
            (self.fixture.other_module['id'], None),
            (self.fixture.module['id'], self.fixture.other_run['id']),
            (self.fixture.module['id'], 999999),
        ]
        for module_id, launch_id in cases:
            with self.subTest(module_id=module_id, launch_id=launch_id):
                fields = {} if launch_id is None else {'launch_id': launch_id}
                self.assert_error(self.ask(module_id=module_id, **fields), 404,
                                  'MODULE_NOT_FOUND', 'Модуль не найден')
        self.ai.embed.assert_not_called()
        self.ai.generate.assert_not_called()

    def test_requires_authentication_with_bearer_challenge(self):
        self.drop_auth()
        response = self.ask()
        self.assert_error(response, 401, 'AUTHENTICATION_REQUIRED', 'Требуется авторизация')
        self.assertEqual(response[1]['www-authenticate'], 'Bearer')
        response = self.request(
            'POST', '/ai/ask', body={'module_id': 1, 'question': 'Вопрос'},
            headers={'Authorization': 'Bearer invalid-token'})
        self.assert_error(response, 401, 'INVALID_TOKEN', 'Недействительный токен')
        self.assertEqual(response[1]['www-authenticate'], 'Bearer')
        self.ai.embed.assert_not_called()


class AskAiErrorMappingTests(ZoneTestCase):
    def test_embed_stage_failures_map_to_documented_statuses(self):
        for code, expected_status in EMBED_ERRORS.items():
            with self.subTest(code=code):
                self.ai.embed.side_effect = AIError(code, 'Сбой ИИ', expected_status)
                self.ai.generate.side_effect = None
                self.assert_documented_error(self.ask(), expected_status, code)
                self.ai.generate.assert_not_called()
        self.ai.embed.side_effect = None

    def test_generate_stage_failures_map_to_documented_statuses(self):
        for code, expected_status in GENERATE_ERRORS.items():
            with self.subTest(code=code):
                self.ai.embed.side_effect = None
                self.ai.generate.side_effect = AIError(code, 'Сбой ИИ', expected_status)
                with self.with_chunks([self.chunk()]):
                    self.assert_documented_error(self.ask(), expected_status, code)
        self.ai.generate.side_effect = None


class AiConfigurationTests(ZoneTestCase):
    def test_disabled_or_unconfigured_ai_is_503_for_both_operations(self):
        cases = [
            dict(AI_ENABLED=False),
            dict(YANDEX_AI_API_KEY=SecretStr('')),
            dict(YANDEX_AI_FOLDER_ID=''),
        ]
        for overrides in cases:
            with self.subTest(overrides=sorted(overrides)):
                self.use_ai(YandexAIAdapter(self.ai_settings(**overrides)))
                with self.with_chunks([self.chunk()]):
                    self.assert_documented_error(self.ask(), 503, 'AI_NOT_CONFIGURED')
                self.assert_documented_error(self.generate_retrospective(), 503, 'AI_NOT_CONFIGURED')
                self.assertEqual(self.report_count(), 0)
                status, _, history = self.request('GET', self.retrospectives_path())
                self.assertEqual(status, 200, history)
                self.assertEqual(history, [])


class AskFlowTests(ZoneTestCase):
    def test_sources_link_to_owned_materials_and_their_downloads(self):
        module = self.module('AI flow module')
        first_run = self.launch(module['id'], title='Первая группа')
        second_run = self.launch(module['id'], title='Вторая группа', year=2032)
        first_material = self.upload_material(first_run['id'], title='Отчёт первой группы')
        second_material = self.upload_material(second_run['id'], title='Отчёт второй группы')

        self.ai.generate.return_value = {'answer': 'Итог [S1].', 'usage': {}, 'finish_reason': 'stop'}
        with self.with_chunks([self.chunk(launch_id=first_run['id'], material_id=first_material['id'],
                                          title=first_material['title'])]):
            status, _, scoped = self.ask(module_id=module['id'], launch_id=first_run['id'])
        self.assertEqual(status, 200, scoped)
        self.assertEqual([source['material_id'] for source in scoped['sources']], [first_material['id']])
        self.assertEqual([source['launch_id'] for source in scoped['sources']], [first_run['id']])

        self.ai.generate.return_value = {
            'answer': 'Сравнение [S1] и [S2].', 'usage': {}, 'finish_reason': 'stop'}
        with self.with_chunks([
            self.chunk(launch_id=first_run['id'], material_id=first_material['id'],
                       title=first_material['title'], content='Первая цитата'),
            self.chunk(1, launch_id=second_run['id'], material_id=second_material['id'],
                       title=second_material['title'], content='Вторая цитата', year=2032),
        ]):
            status, _, whole_module = self.ask(module_id=module['id'])
        self.assertEqual(status, 200, whole_module)
        self.assertEqual([source['launch_id'] for source in whole_module['sources']],
                         [first_run['id'], second_run['id']])

        for source in whole_module['sources']:
            status, _, download = self.request('GET', source['download_path'])
            self.assertEqual(status, 200, download)
            self.assert_fields(download, DOWNLOAD_FIELDS)
            self.assertTrue(download['url'].startswith('https://fake.invalid/'))
            status, _, material = self.request('GET', f"/materials/{source['material_id']}")
            self.assertEqual(status, 200, material)
            self.assertEqual(material['title'], source['title'])
            self.assertEqual(material['launch_id'], source['launch_id'])


class RetrospectiveGenerateTests(ZoneTestCase):
    def test_accepts_empty_object_and_explicit_null_body(self):
        for raw in (b'{}', b'null'):
            with self.subTest(body=raw):
                status, headers, body = self.generate_retrospective(
                    raw=raw, headers={'Content-Type': 'application/json'})
                self.assertEqual(status, 201, body)
                self.assertEqual(headers['content-type'], 'application/json')
                self.assert_retrospective(body, self.fixture.run['id'])

    def test_comparison_of_same_module_launches_is_created(self):
        status, headers, body = self.generate_retrospective(
            body={'compared_to_launch_id': self.fixture.target['id']})
        self.assertEqual(status, 201, body)
        self.assertEqual(headers['content-type'], 'application/json')
        self.assert_retrospective(body, self.fixture.run['id'], self.fixture.target['id'])
        payload = json.loads(self.ai.generate.call_args.args[0][1]['content'])
        self.assertEqual([run['role'] for run in payload['launches']], ['analyzed', 'comparison'])
        self.assertEqual([run['launch_id'] for run in payload['launches']],
                         [self.fixture.run['id'], self.fixture.target['id']])

    def test_rejects_comparison_across_modules_or_missing_launch(self):
        module = self.module('AI other module')
        foreign_module_run = self.launch(module['id'], title='Чужой модуль')
        for compared_to in (foreign_module_run['id'], self.fixture.other_run['id']):
            with self.subTest(compared_to=compared_to):
                response = self.generate_retrospective(body={'compared_to_launch_id': compared_to})
                if compared_to == foreign_module_run['id']:
                    self.assert_documented_error(response, 422, 'RETROSPECTIVE_DIFFERENT_MODULE')
                else:
                    self.assert_error(response, 404, 'LAUNCH_NOT_FOUND', 'Запуск не найден')
        self.assert_error(self.generate_retrospective(body={'compared_to_launch_id': 999999}),
                          404, 'LAUNCH_NOT_FOUND', 'Запуск не найден')
        self.ai.generate.assert_not_called()
        self.assertEqual(self.report_count(), 0)

    def test_rejects_invalid_compared_to_values(self):
        for value in ('2', 1.5, -5):
            with self.subTest(value=value):
                self.assert_validation_error(
                    self.generate_retrospective(body={'compared_to_launch_id': value}),
                    ['body', 'compared_to_launch_id'])
        self.ai.generate.assert_not_called()
        self.assertEqual(self.report_count(), 0)

    def test_oversized_context_is_413_before_generation(self):
        snapshot = {
            'launch': {'id': self.fixture.run['id'], 'module_id': self.fixture.module['id'],
                       'title': 'Run', 'year': 2026},
            'design': None, 'reflection': None, 'materials': [],
        }
        cases = [
            [{'id': index, 'content': 'Заметка'} for index in range(201)],
            [{'id': 1, 'content': 'x' * 50000}],
        ]
        for notes in cases:
            with self.subTest(notes=len(notes)):
                with patch.object(AIRetrospectiveRepository, 'get_context',
                                  return_value={**snapshot, 'notes': notes}):
                    response = self.generate_retrospective()
                self.assert_documented_error(response, 413, 'RETROSPECTIVE_CONTEXT_LIMIT')
                self.ai.generate.assert_not_called()
                self.assertEqual(self.report_count(), 0)

    def test_changed_context_and_save_failure_are_documented_errors(self):
        with patch.object(AIRetrospectiveRepository, 'save_report', return_value=None):
            self.assert_documented_error(self.generate_retrospective(), 409, 'RETROSPECTIVE_CONTEXT_CHANGED')
        with patch.object(AIRetrospectiveRepository, 'save_report',
                          side_effect=SQLAlchemyError('private diagnostic')):
            error = self.assert_documented_error(
                self.generate_retrospective(), 503, 'RETROSPECTIVE_SAVE_FAILED')
        self.assertNotIn('private', error['ErrorMessage'])
        self.assertEqual(self.report_count(), 0)

    def test_invalid_model_report_is_502_and_not_saved(self):
        for answer in (REPORT.replace('## Рекомендации', 'Рекомендации'), REPORT.replace('[S1]', '[S9]')):
            with self.subTest(answer=answer.splitlines()[0]):
                self.ai.generate.return_value = {'answer': answer, 'usage': {}, 'finish_reason': 'stop'}
                self.assert_documented_error(self.generate_retrospective(), 502, 'RETROSPECTIVE_INVALID_REPORT')
                self.assertEqual(self.report_count(), 0)
        self.ai.generate.return_value = {'answer': REPORT, 'usage': {}, 'finish_reason': 'stop'}

    def test_ai_failures_are_mapped_and_never_persisted(self):
        for code, expected_status in (('AI_RATE_LIMIT', 503), ('AI_UPSTREAM_ERROR', 502),
                                      ('AI_OUTPUT_LIMIT', 502), ('AI_UNFINISHED_RESPONSE', 502)):
            with self.subTest(code=code):
                self.ai.generate.side_effect = AIError(code, 'Сбой ИИ', expected_status)
                self.assert_documented_error(self.generate_retrospective(), expected_status, code)
                self.assertEqual(self.report_count(), 0)
        self.ai.generate.side_effect = None


class RetrospectiveHistoryTests(ZoneTestCase):
    def test_returns_newest_first_with_pagination(self):
        first = self.generate_retrospective()[2]
        second = self.generate_retrospective(body={'compared_to_launch_id': self.fixture.target['id']})[2]
        third = self.generate_retrospective()[2]
        self.assertEqual([first['id'], second['id'], third['id']],
                         sorted([first['id'], second['id'], third['id']]))

        status, _, history = self.request('GET', self.retrospectives_path())
        self.assertEqual(status, 200, history)
        self.assertEqual([report['id'] for report in history], [third['id'], second['id'], first['id']])
        for report in history:
            self.assert_fields(report, RETROSPECTIVE_FIELDS)
        self.assertEqual(history[1]['compared_to_launch_id'], self.fixture.target['id'])

        expected_pages = [
            ({'limit': 1}, [third['id']]),
            ({'limit': 1, 'offset': 1}, [second['id']]),
            ({'limit': 2, 'offset': 2}, [first['id']]),
            ({'offset': 3}, []),
        ]
        for query, expected in expected_pages:
            with self.subTest(query=query):
                status, _, page = self.request('GET', self.retrospectives_path(), query=query)
                self.assertEqual(status, 200, page)
                self.assertEqual([report['id'] for report in page], expected)
        self.assertEqual(self.ai.generate.call_count, 3)
        self.ai.embed.assert_not_called()

    def test_rejects_out_of_bounds_pagination(self):
        cases = [
            ({'limit': 0}, ['query', 'limit'], 'greater_than_equal'),
            ({'limit': 101}, ['query', 'limit'], 'less_than_equal'),
            ({'limit': 'abc'}, ['query', 'limit'], 'int_parsing'),
            ({'offset': -1}, ['query', 'offset'], 'greater_than_equal'),
            ({'offset': 'abc'}, ['query', 'offset'], 'int_parsing'),
        ]
        for query, loc, error_type in cases:
            with self.subTest(query=query):
                self.assert_validation_error(
                    self.request('GET', self.retrospectives_path(), query=query), loc, error_type)

    def test_requires_authentication(self):
        self.drop_auth()
        response = self.request('GET', self.retrospectives_path())
        self.assert_error(response, 401, 'AUTHENTICATION_REQUIRED', 'Требуется авторизация')
        self.assertEqual(response[1]['www-authenticate'], 'Bearer')
        self.ai.generate.assert_not_called()


class RetrospectiveFlowTests(ZoneTestCase):
    def test_flow_appends_reports_and_keeps_manual_data(self):
        module = self.module('AI retrospective flow')
        analyzed = self.launch(module['id'], title='Анализируемый запуск')
        compared = self.launch(module['id'], title='Сравниваемый запуск', year=2032)
        note = self.request('POST', f"/launches/{analyzed['id']}/notes",
                            body={'title': 'Наблюдение', 'content': 'Студенты сдали не всё'})
        self.assertEqual(note[0], 201, note[2])
        reflection_body = {'what_went_well': 'Практика прошла', 'recurring_problems': 'Сроки'}
        reflection = self.request('PUT', f"/launches/{analyzed['id']}/reflection", body=reflection_body)
        self.assertEqual(reflection[0], 200, reflection[2])

        single = self.generate_retrospective(launch_id=analyzed['id'])
        self.assertEqual(single[0], 201, single[2])
        self.assert_retrospective(single[2], analyzed['id'])
        comparison = self.generate_retrospective(
            body={'compared_to_launch_id': compared['id']}, launch_id=analyzed['id'])
        self.assertEqual(comparison[0], 201, comparison[2])
        self.assert_retrospective(comparison[2], analyzed['id'], compared['id'])

        status, _, history = self.request('GET', self.retrospectives_path(analyzed['id']))
        self.assertEqual(status, 200, history)
        self.assertEqual([report['id'] for report in history], [comparison[2]['id'], single[2]['id']])
        self.assertEqual(self.report_count(), 2)

        status, _, stored_reflection = self.request('GET', f"/launches/{analyzed['id']}/reflection")
        self.assertEqual(status, 200, stored_reflection)
        self.assertEqual(stored_reflection['what_went_well'], reflection_body['what_went_well'])
        self.assertEqual(stored_reflection['recurring_problems'], reflection_body['recurring_problems'])
        status, _, notes = self.request('GET', f"/launches/{analyzed['id']}/notes")
        self.assertEqual(status, 200, notes)
        self.assertEqual([entry['content'] for entry in notes.values()], ['Студенты сдали не всё'])
        self.assertEqual(self.ai.embed.call_count, 0)


if __name__ == '__main__':
    unittest.main()
