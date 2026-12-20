from adapters.ai.mock import MockAIAdapter
from adapters.ai.yandex import AIError, YandexAIAdapter


PROVIDERS = {
    'yandex': YandexAIAdapter,
    'mock': MockAIAdapter,
}


def create_ai_adapter(settings):
    provider = getattr(settings, 'AI_PROVIDER', 'yandex')
    adapter = PROVIDERS.get(provider)
    if adapter is None:
        raise AIError('AI_NOT_CONFIGURED', 'Неизвестный AI_PROVIDER', 503)
    return adapter(settings)
