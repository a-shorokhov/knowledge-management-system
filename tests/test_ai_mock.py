"""Deterministic mock AI provider and provider-selection tests.

Covers the test/E2E-only ``AI_PROVIDER=mock`` adapter: deterministic valid
embeddings, Russian answers that cite only provided sources, defensive handling
of empty payloads, retrospective report shape, ``AI_ENABLED=false`` semantics,
shared factory/dependency selection, and an in-process HTTP ``POST /ai/ask``
through the real ASGI stack with only retrieval mocked.
"""

import json
import math
import re
import unittest
from types import SimpleNamespace
from unittest.mock import patch

from pydantic import SecretStr

import test_http_errors_cors as http_runtime
from adapters.ai.factory import create_ai_adapter
from adapters.ai.mock import MockAIAdapter
from adapters.ai.yandex import AIError, YandexAIAdapter
from core import depends
from core.depends import get_ai_client
from repositories.rag import RagRepository


HEADINGS = ['Подтверждённые наблюдения', 'Ограничения данных', 'Повторяющиеся проблемы', 'Рекомендации']
CITATION = re.compile(r'\[([^\[\]\n]+)\]')


def messages(payload):
    content = payload if isinstance(payload, str) else json.dumps(payload, ensure_ascii=False)
    return [
        {'role': 'system', 'content': 'Правила ответа.'},
        {'role': 'user', 'content': content},
    ]


class MockAIAdapterTests(unittest.TestCase):
    def adapter(self, **overrides):
        values = {'AI_ENABLED': True}
        values.update(overrides)
        return MockAIAdapter(SimpleNamespace(**values))

    def test_embedding_is_deterministic_valid_and_ignores_query_flag(self):
        adapter = self.adapter()
        first = adapter.embed('Первый текст')
        second = adapter.embed('Другой текст', query=True)

        self.assertEqual(first, second)
        self.assertEqual(len(first), 256)
        self.assertTrue(all(type(value) is float and math.isfinite(value) for value in first))
        self.assertTrue(any(first))
        adapter.close()

    def test_disabled_adapter_raises_not_configured_for_both_operations(self):
        adapter = self.adapter(AI_ENABLED=False)
        for operation in (lambda: adapter.embed('Текст'), lambda: adapter.generate([])):
            with self.subTest(operation=operation), self.assertRaises(AIError) as error:
                operation()
            self.assertEqual(error.exception.code, 'AI_NOT_CONFIGURED')
            self.assertEqual(error.exception.status_code, 503)

    def test_generate_ask_answer_cites_only_provided_sources_and_is_deterministic(self):
        adapter = self.adapter()
        payload = {
            'question': 'Что известно?',
            'sources': [
                {'source_id': 'S1', 'title': 'Лекция [S9]', 'content': 'Скрытый текст'},
                {'source_id': 'S2', 'title': 'Отчёт', 'content': 'Ещё текст'},
                {'source_id': 'S3', 'title': 'Третья работа', 'content': 'Текст'},
            ],
        }
        first = adapter.generate(messages(payload))
        second = adapter.generate(messages(payload))

        self.assertEqual(first, second)
        self.assertEqual(first['finish_reason'], 'stop')
        self.assertEqual(set(first['usage']), {'prompt_tokens', 'completion_tokens', 'total_tokens'})
        self.assertTrue(all(type(value) is int and value >= 0 for value in first['usage'].values()))
        answer = first['answer']
        self.assertRegex(answer, '[А-Яа-яЁё]')
        self.assertEqual(set(CITATION.findall(answer)), {'S1', 'S2', 'S3'})
        self.assertNotIn('[S9]', answer)

    def test_generate_handles_zero_or_invalid_sources_defensively(self):
        adapter = self.adapter()
        cases = [
            ({'question': 'Вопрос', 'sources': []}),
            ({'question': 'Вопрос', 'sources': [{'source_id': 'X1', 'title': 'Некорректный'}]}),
            ('not json at all'),
        ]
        for payload in cases:
            with self.subTest(payload=payload):
                result = adapter.generate(messages(payload))
                self.assertEqual(result['finish_reason'], 'stop')
                self.assertTrue(result['answer'].strip())
                self.assertEqual(CITATION.findall(result['answer']), [])

    def test_generate_retrospective_payload_produces_contract_report(self):
        adapter = self.adapter()
        payload = {
            'launches': [
                {
                    'launch_id': 1,
                    'role': 'analyzed',
                    'sources': [
                        {'source_id': 'S1', 'kind': 'launch', 'data': {}},
                        {'source_id': 'S2', 'kind': 'note', 'data': {}},
                    ],
                },
                {
                    'launch_id': 2,
                    'role': 'comparison',
                    'sources': [{'source_id': 'S3', 'kind': 'launch', 'data': {}}],
                },
            ],
        }
        result = adapter.generate(messages(payload))

        self.assertEqual(result['finish_reason'], 'stop')
        self.assertEqual(re.findall(r'^##\s+(.+?)\s*$', result['answer'], re.MULTILINE), HEADINGS)
        citations = set(CITATION.findall(result['answer']))
        self.assertTrue(citations)
        self.assertTrue(citations.issubset({'S1', 'S2', 'S3'}))

        empty = adapter.generate(messages({'launches': []}))
        self.assertEqual(re.findall(r'^##\s+(.+?)\s*$', empty['answer'], re.MULTILINE), HEADINGS)
        self.assertEqual(CITATION.findall(empty['answer']), [])


class ProviderSelectionTests(unittest.TestCase):
    def yandex_settings(self, **overrides):
        values = dict(
            AI_ENABLED=True,
            YANDEX_AI_API_KEY=SecretStr('test-only-key'),
            YANDEX_AI_FOLDER_ID='test-folder',
            AI_REQUEST_TIMEOUT_SECONDS=1,
        )
        values.update(overrides)
        return SimpleNamespace(**values)

    def test_factory_selects_mock_and_defaults_to_yandex(self):
        mock = create_ai_adapter(SimpleNamespace(AI_PROVIDER='mock', AI_ENABLED=True))
        self.assertIsInstance(mock, MockAIAdapter)

        default_adapter = create_ai_adapter(self.yandex_settings())
        explicit_adapter = create_ai_adapter(self.yandex_settings(AI_PROVIDER='yandex'))
        try:
            self.assertIsInstance(default_adapter, YandexAIAdapter)
            self.assertIsInstance(explicit_adapter, YandexAIAdapter)
        finally:
            default_adapter.close()
            explicit_adapter.close()

    def test_factory_rejects_unknown_provider(self):
        with self.assertRaises(AIError) as error:
            create_ai_adapter(SimpleNamespace(AI_PROVIDER='unknown', AI_ENABLED=True))
        self.assertEqual(error.exception.code, 'AI_NOT_CONFIGURED')
        self.assertEqual(error.exception.status_code, 503)

    def test_get_ai_client_uses_configured_provider(self):
        with patch.object(depends, 'settings', SimpleNamespace(AI_PROVIDER='mock', AI_ENABLED=True)):
            dependency = depends.get_ai_client()
            adapter = next(dependency)
            self.assertIsInstance(adapter, MockAIAdapter)
            with self.assertRaises(StopIteration):
                next(dependency)


class MockAskHTTPTests(http_runtime.HTTPTestCase):
    def use_adapter(self, adapter):
        def dependency():
            yield adapter

        self.app.dependency_overrides[get_ai_client] = dependency
        self.addCleanup(self.app.dependency_overrides.pop, get_ai_client, None)

    def chunk(self, index, material_id, title):
        return dict(
            chunk_id=100 + index,
            material_id=material_id,
            launch_id=self.fixture.run['id'],
            title=title,
            year=2026,
            content=f'Содержимое {index}',
            chunk_index=index,
            page_number=None,
            slide_number=None,
            sheet_name=None,
            cell_range=None,
        )

    def test_ask_uses_mock_answer_and_returns_cited_sources(self):
        self.use_adapter(MockAIAdapter(SimpleNamespace(AI_ENABLED=True)))
        rows = [
            self.chunk(0, 7, 'Лекция'),
            self.chunk(1, 8, 'Отчёт'),
        ]
        with patch.object(RagRepository, 'search', return_value=rows):
            status, _, body = self.request('POST', '/ai/ask', body={
                'module_id': self.fixture.module['id'],
                'question': 'Что известно о результатах?',
            })

        self.assertEqual(status, 200, body)
        self.assertEqual(body['status'], 'ok')
        self.assertEqual(set(CITATION.findall(body['answer'])), {'S1', 'S2'})
        self.assertEqual([source['source_id'] for source in body['sources']], ['S1', 'S2'])
        self.assertEqual([source['material_id'] for source in body['sources']], [7, 8])

    def test_ask_with_disabled_mock_is_503_without_retrieval(self):
        self.use_adapter(MockAIAdapter(SimpleNamespace(AI_ENABLED=False)))
        with patch.object(RagRepository, 'search', return_value=[]) as search:
            status, _, body = self.request('POST', '/ai/ask', body={
                'module_id': self.fixture.module['id'],
                'question': 'Вопрос',
            })

        self.assertEqual(status, 503, body)
        self.assertEqual(body['error']['ErrorCode'], 'AI_NOT_CONFIGURED')
        search.assert_not_called()


if __name__ == '__main__':
    unittest.main()
