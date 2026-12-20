import json
import logging
import re

from adapters.ai.yandex import AIError, validate_embedding


logger = logging.getLogger(__name__)

# Unit-length constant vector: deterministic, finite and non-zero, so every
# indexed chunk and every query are valid for cosine search.
MOCK_EMBEDDING = [1.0 / 16.0] * 256
SOURCE_ID = re.compile(r'^S\d+$')


class MockAIAdapter:
    """Deterministic in-process provider for tests and the disposable E2E stack."""

    def __init__(self, settings):
        self.settings = settings

    def close(self):
        pass

    def _ensure_enabled(self):
        if not getattr(self.settings, 'AI_ENABLED', False):
            raise AIError('AI_NOT_CONFIGURED', 'Включите AI_ENABLED для использования ИИ', 503)

    def embed(self, text, *, query=False):
        self._ensure_enabled()
        return validate_embedding(list(MOCK_EMBEDDING))

    def generate(self, messages, *, max_completion_tokens=32768):
        self._ensure_enabled()
        payload = self._payload(messages)
        items = self._source_items(payload)
        source_ids = self._source_ids(items)
        if self._is_retrospective(payload):
            answer = self._retrospective_answer(source_ids)
        else:
            answer = self._ask_answer(items, source_ids)
        usage = self._usage(messages, answer)
        logger.info('ai_mock_generation prompt_tokens=%s completion_tokens=%s',
                    usage['prompt_tokens'], usage['completion_tokens'])
        return {'answer': answer, 'usage': usage, 'finish_reason': 'stop'}

    @staticmethod
    def _payload(messages):
        if not isinstance(messages, list):
            return None
        for message in reversed(messages):
            if not isinstance(message, dict) or message.get('role') != 'user':
                continue
            content = message.get('content')
            if isinstance(content, dict):
                return content
            if not isinstance(content, str):
                return None
            try:
                return json.loads(content)
            except ValueError:
                return None
        return None

    @staticmethod
    def _is_retrospective(payload):
        return isinstance(payload, dict) and isinstance(payload.get('launches'), list)

    @staticmethod
    def _source_items(payload):
        if not isinstance(payload, dict):
            return []
        sources = payload.get('sources')
        if isinstance(sources, list):
            return sources
        launches = payload.get('launches')
        if not isinstance(launches, list):
            return []
        items = []
        for launch in launches:
            if isinstance(launch, dict) and isinstance(launch.get('sources'), list):
                items.extend(launch['sources'])
        return items

    @staticmethod
    def _source_ids(items):
        ids = []
        for item in items:
            if not isinstance(item, dict):
                continue
            source_id = item.get('source_id')
            if isinstance(source_id, str) and SOURCE_ID.fullmatch(source_id) and source_id not in ids:
                ids.append(source_id)
        return ids

    @classmethod
    def _ask_answer(cls, items, source_ids):
        if not source_ids:
            return 'В предоставленных источниках недостаточно данных для ответа.'
        titles = {}
        for item in items:
            if not isinstance(item, dict):
                continue
            source_id = item.get('source_id')
            if source_id in source_ids and source_id not in titles:
                titles[source_id] = cls._safe_label(item.get('title')) or f'Источник {source_id}'
        summary = '; '.join(f'[{source_id}] {titles[source_id]}' for source_id in source_ids)
        return f'Краткий ответ по предоставленным источникам: {summary}.'

    @staticmethod
    def _retrospective_answer(source_ids):
        citations = ' '.join(f'[{source_id}]' for source_id in source_ids[:5])
        observations = (f'По переданным источникам подтверждены сведения: {citations}.'
                        if source_ids else 'Подтверждённых данных в переданных источниках нет.')
        return '\n'.join((
            '## Подтверждённые наблюдения',
            observations,
            '## Ограничения данных',
            'Анализ основан только на переданных источниках; это выборка, а не полная статистика.',
            '## Повторяющиеся проблемы',
            'Недостаточно данных для вывода о повторяющихся проблемах.',
            '## Рекомендации',
            'Проверить выводы по первичным материалам.',
        ))

    @staticmethod
    def _safe_label(value):
        if value is None:
            return ''
        text = ' '.join(str(value).split()).replace('[', '(').replace(']', ')')
        return text[:77] + '...' if len(text) > 80 else text

    @staticmethod
    def _usage(messages, answer):
        prompt_chars = 0
        if isinstance(messages, list):
            for message in messages:
                if isinstance(message, dict) and isinstance(message.get('content'), str):
                    prompt_chars += len(message['content'])
        prompt_tokens = max(1, prompt_chars // 4)
        completion_tokens = max(1, len(answer) // 4)
        return {
            'prompt_tokens': prompt_tokens,
            'completion_tokens': completion_tokens,
            'total_tokens': prompt_tokens + completion_tokens,
        }
