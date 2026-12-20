import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';

import { PROMPT_SUGGESTIONS } from '../../utils/assistant';
import {
  MODULE_ID,
  makeNoSourcesResponse,
  makeOkResponse,
  makeSource,
  renderAssistant,
  serveAssistant,
  teacher,
} from './assistantFixtures';

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });

  return { promise, resolve };
}

describe('assistant welcome and composer', () => {
  it('renders the username greeting, logo, three exact prompt links and default composer scope', async () => {
    const controller = serveAssistant();

    renderAssistant();

    const heading = await screen.findByRole('heading', {
      level: 1,
      name: `Чем могу помочь, ${teacher.username}?`,
    });
    const welcome = screen.getByTestId('assistant-welcome');

    expect(heading).toBeVisible();
    expect(within(welcome).getByRole('img', { name: 'Модуль' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Новый диалог' })).not.toBeInTheDocument();

    const promptLinks = within(welcome).getAllByRole('link');

    expect(promptLinks).toHaveLength(3);
    promptLinks.forEach((link, index) => {
      const text = PROMPT_SUGGESTIONS[index]!;

      expect(link).toHaveAccessibleName(text);
      expect(link.firstElementChild?.tagName).toBe('IMG');
      expect(link.textContent).toBe(text);
    });

    for (const text of PROMPT_SUGGESTIONS) {
      expect(within(welcome).getByRole('link', { name: text })).toBeInTheDocument();
    }

    expect(
      await screen.findByRole('button', { name: 'Вайб-кодинг и AI-разработка' }),
    ).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByRole('button', { name: 'Все запуски модуля' })).toBeEnabled();

    const textarea = screen.getByLabelText('Вопрос ассистенту');

    expect(textarea).toHaveAttribute(
      'placeholder',
      'Спросите что-нибудь по содержимому модулей...',
    );
    expect(textarea).toHaveAttribute('maxlength', '2000');
    expect(screen.getByRole('button', { name: 'Отправить' })).toBeDisabled();
    expect(controller.askRequests).toEqual([]);
  });

  it('sends a prompt suggestion immediately, shows searching, then renders the answer', async () => {
    const user = userEvent.setup();
    const gate = deferred();
    const started = deferred();
    const controller = serveAssistant({
      askHandler: async () => {
        started.resolve();
        await gate.promise;

        return HttpResponse.json(makeOkResponse('Ответ по материалам [S1].', [makeSource()]));
      },
    });

    renderAssistant();
    await screen.findByRole('heading', { level: 1, name: /Чем могу помочь/ });
    await screen.findByRole('button', { name: 'Вайб-кодинг и AI-разработка' });

    await user.click(screen.getByRole('link', { name: PROMPT_SUGGESTIONS[0] }));
    await started.promise;

    expect(controller.askRequests).toEqual([
      { module_id: MODULE_ID, question: PROMPT_SUGGESTIONS[0] },
    ]);
    expect('launch_id' in (controller.askRequests[0] ?? {})).toBe(false);
    expect(screen.getByText(PROMPT_SUGGESTIONS[0])).toBeVisible();
    expect(screen.getByText('Ищу по материалам...')).toHaveAttribute('role', 'status');
    expect(screen.getByRole('button', { name: 'Новый диалог' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Отправить' })).toBeDisabled();
    expect(screen.queryByTestId('assistant-welcome')).not.toBeInTheDocument();

    await act(async () => {
      gate.resolve();
    });

    expect(await screen.findByText(/Ответ по материалам/)).toBeVisible();
    expect(screen.queryByText('Ищу по материалам...')).not.toBeInTheDocument();
    expect(screen.getByTestId('source-card-S1')).toBeVisible();
  });

  it('trims the composer question before sending and ignores blank clicks', async () => {
    const user = userEvent.setup();
    const gate = deferred();
    const started = deferred();
    const controller = serveAssistant({
      askHandler: async () => {
        started.resolve();
        await gate.promise;

        return HttpResponse.json(makeNoSourcesResponse());
      },
    });

    renderAssistant();
    await screen.findByRole('heading', { level: 1, name: /Чем могу помочь/ });
    await screen.findByRole('button', { name: 'Вайб-кодинг и AI-разработка' });

    const textarea = screen.getByLabelText('Вопрос ассистенту');
    const send = screen.getByRole('button', { name: 'Отправить' });

    await user.type(textarea, '   ');
    expect(send).toBeDisabled();
    await user.click(send);
    expect(controller.askRequests).toEqual([]);

    await user.clear(textarea);
    await user.type(textarea, '  Какие материалы обновить?  ');
    expect(send).toBeEnabled();
    await user.click(send);
    await started.promise;

    expect(controller.askRequests).toEqual([
      { module_id: MODULE_ID, question: 'Какие материалы обновить?' },
    ]);

    await act(async () => {
      gate.resolve();
    });

    expect(await screen.findByText(/не нашлось фрагментов/)).toBeVisible();
  });

  it('validates the 2000-character guard and clears the error on a valid edit', async () => {
    serveAssistant();
    renderAssistant();
    await screen.findByRole('heading', { level: 1, name: /Чем могу помочь/ });

    const textarea = screen.getByLabelText('Вопрос ассистенту');
    const send = screen.getByRole('button', { name: 'Отправить' });

    fireEvent.change(textarea, { target: { value: 'а'.repeat(2001) } });

    expect(textarea).toHaveValue('а'.repeat(2000));
    expect(textarea).toHaveAttribute('aria-invalid', 'true');
    expect(textarea).toHaveAccessibleDescription('Вопрос не должен превышать 2000 символов');
    expect(screen.getByRole('alert')).toHaveTextContent('Вопрос не должен превышать 2000 символов');
    expect(send).toBeDisabled();

    fireEvent.change(textarea, { target: { value: 'Короткий вопрос' } });

    expect(textarea).toHaveAttribute('aria-invalid', 'false');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(send).toBeEnabled();
  });

  it('sends on Enter and keeps Shift+Enter as a newline', async () => {
    const user = userEvent.setup();
    const controller = serveAssistant();

    renderAssistant();
    await screen.findByRole('heading', { level: 1, name: /Чем могу помочь/ });
    await screen.findByRole('button', { name: 'Вайб-кодинг и AI-разработка' });

    const textarea = screen.getByLabelText('Вопрос ассистенту');

    await user.type(textarea, 'Первая строка');
    await user.keyboard('{Shift>}{Enter}{/Shift}');
    expect(controller.askRequests).toEqual([]);
    expect(textarea).toHaveValue('Первая строка\n');

    await user.type(textarea, 'Вторая строка');
    await user.keyboard('{Enter}');

    await waitFor(() => expect(controller.askRequests).toHaveLength(1));
    expect(controller.askRequests[0]).toEqual({
      module_id: MODULE_ID,
      question: 'Первая строка\nВторая строка',
    });
  });

  it('disables sending and suggestions when no module is available', async () => {
    const user = userEvent.setup();
    const controller = serveAssistant({ modules: [] });

    renderAssistant();

    expect(await screen.findByRole('button', { name: 'Модуль не выбран' })).toBeVisible();
    const textarea = screen.getByLabelText('Вопрос ассистенту');

    await user.type(textarea, 'Вопрос без модуля');
    expect(screen.getByRole('button', { name: 'Отправить' })).toBeDisabled();

    await user.click(screen.getByRole('link', { name: PROMPT_SUGGESTIONS[0] }));
    expect(controller.askRequests).toEqual([]);
  });
});
