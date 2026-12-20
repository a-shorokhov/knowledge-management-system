import { screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';

import {
  MODULE_ID,
  makeOkResponse,
  makeSource,
  renderAssistant,
  serveAssistant,
} from './assistantFixtures';

async function waitForAssistant() {
  await screen.findByRole('button', { name: 'Вайб-кодинг и AI-разработка' });
}

async function submit(user: ReturnType<typeof userEvent.setup>, question: string) {
  const textarea = screen.getByLabelText('Вопрос ассистенту');

  await user.type(textarea, question);
  await user.click(screen.getByRole('button', { name: 'Отправить' }));
}

describe('assistant errors and retry', () => {
  it('shows AI_NOT_CONFIGURED inline, keeps the question and composer, and retries the same payload', async () => {
    const user = userEvent.setup();
    let calls = 0;
    const controller = serveAssistant({
      askHandler: () => {
        calls += 1;

        if (calls === 1) {
          return HttpResponse.json(
            {
              error: {
                ErrorCode: 'AI_NOT_CONFIGURED',
                ErrorMessage: 'AI is disabled',
                ErrorField: null,
                ErrorContext: null,
              },
            },
            { status: 503 },
          );
        }

        return HttpResponse.json(makeOkResponse('Ответ после повтора [S1].', [makeSource()]));
      },
    });

    renderAssistant();
    await waitForAssistant();
    const question = '  Вопрос при ошибке  ';

    await submit(user, question);

    const alert = await screen.findByRole('alert');

    expect(alert).toHaveTextContent('Не удалось получить ответ');
    expect(alert).toHaveTextContent('ИИ недоступен в этой конфигурации');
    expect(within(screen.getByTestId('assistant-messages')).getByText('Вопрос при ошибке')).toBeVisible();
    expect(screen.getByLabelText('Вопрос ассистенту')).toHaveValue('Вопрос при ошибке');
    expect(controller.askRequests).toEqual([{ module_id: MODULE_ID, question: 'Вопрос при ошибке' }]);

    await user.click(within(alert).getByRole('button', { name: 'Повторить' }));

    expect(await screen.findByText(/Ответ после повтора/)).toBeVisible();
    expect(controller.askRequests).toEqual([
      { module_id: MODULE_ID, question: 'Вопрос при ошибке' },
      { module_id: MODULE_ID, question: 'Вопрос при ошибке' },
    ]);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Вопрос ассистенту')).toHaveValue('');
  });

  it.each([
    {
      label: '503 AI_UNAVAILABLE',
      response: () =>
        HttpResponse.json(
          {
            error: {
              ErrorCode: 'AI_UNAVAILABLE',
              ErrorMessage: 'Provider unavailable',
              ErrorField: null,
              ErrorContext: null,
            },
          },
          { status: 503 },
        ),
      expected: 'ИИ временно недоступен',
    },
    {
      label: '422 validation',
      response: () =>
        HttpResponse.json(
          {
            detail: [
              {
                loc: ['body', 'question'],
                msg: 'String should have at most 2000 characters',
                type: 'string_too_long',
              },
            ],
          },
          { status: 422 },
        ),
      expected: 'String should have at most 2000 characters',
    },
    {
      label: 'network failure',
      response: () => HttpResponse.error(),
      expected: 'Не удалось связаться с сервером. Проверьте подключение и повторите',
    },
  ])('shows an accessible inline alert for $label and keeps the question', async ({
    response,
    expected,
  }) => {
    const user = userEvent.setup();

    serveAssistant({ askHandler: () => response() });
    renderAssistant();
    await waitForAssistant();
    await submit(user, 'Вопрос без ответа');

    const alert = await screen.findByRole('alert');

    expect(alert).toHaveTextContent(expected);
    expect(alert).toHaveAttribute('aria-live', 'assertive');
    expect(within(alert).getByRole('button', { name: 'Повторить' })).toBeVisible();
    expect(within(screen.getByTestId('assistant-messages')).getByText('Вопрос без ответа')).toBeVisible();
    expect(screen.getByLabelText('Вопрос ассистенту')).toHaveValue('Вопрос без ответа');
    expect(screen.queryByTestId('assistant-source-grid')).not.toBeInTheDocument();
  });

  it('shows a source download failure inline without opening a window', async () => {
    const user = userEvent.setup();
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);

    serveAssistant({
      askHandler: () => HttpResponse.json(makeOkResponse('Ответ [S1].', [makeSource()])),
      downloadHandler: () =>
        HttpResponse.json(
          {
            error: {
              ErrorCode: 'MATERIAL_NOT_FOUND',
              ErrorMessage: 'Материал не найден',
              ErrorField: null,
              ErrorContext: null,
            },
          },
          { status: 404 },
        ),
    });

    try {
      renderAssistant();
      await waitForAssistant();
      await submit(user, 'Вопрос');

      const card = await screen.findByTestId('source-card-S1');

      await user.click(within(card).getByRole('button', { name: 'Скачать источник S1' }));

      await waitFor(() =>
        expect(within(card).getByRole('alert')).toHaveTextContent('Материал не найден'),
      );
      expect(openSpy).not.toHaveBeenCalled();
    } finally {
      openSpy.mockRestore();
    }
  });
});
