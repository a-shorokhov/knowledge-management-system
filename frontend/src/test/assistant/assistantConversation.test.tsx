import { act, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';

import {
  MODULE_ID,
  SOURCE_LAUNCH_ID,
  makeNoSourcesResponse,
  makeOkResponse,
  makeSource,
  renderAssistant,
  serveAssistant,
  teacher,
} from './assistantFixtures';

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });

  return { promise, resolve, reject };
}

async function waitForLoadedAssistant() {
  await screen.findByRole('button', { name: 'Вайб-кодинг и AI-разработка' });
  return screen.getByLabelText('Вопрос ассистенту');
}

async function sendComposer(user: ReturnType<typeof userEvent.setup>, text: string) {
  const textarea = screen.getByLabelText('Вопрос ассистенту');

  await user.type(textarea, text);
  await user.click(screen.getByRole('button', { name: 'Отправить' }));
}

describe('assistant conversation states', () => {
  it('shows searching state with pending duplicate-send protection and then the answer', async () => {
    const user = userEvent.setup();
    const gate = deferred();
    const started = deferred();
    const controller = serveAssistant({
      askHandler: async () => {
        started.resolve();
        await gate.promise;

        return HttpResponse.json(makeOkResponse('Готовый ответ [S1].', [makeSource()]));
      },
    });

    renderAssistant();
    const textarea = await waitForLoadedAssistant();

    await user.type(textarea, 'Первый вопрос');
    await user.click(screen.getByRole('button', { name: 'Отправить' }));
    await started.promise;

    expect(screen.getByText('Первый вопрос')).toBeVisible();
    const newDialog = screen.getByRole('button', { name: 'Новый диалог' });

    expect(newDialog.firstElementChild?.tagName).toBe('IMG');
    const reply = screen.getByTestId('assistant-reply-1');
    const header = within(reply).getByText('Ассистент');

    expect(header.parentElement?.getElementsByTagName('img')).toHaveLength(1);
    expect(within(reply).getByRole('status')).toHaveTextContent('Ищу по материалам...');
    expect(screen.getByRole('button', { name: 'Отправить' })).toBeDisabled();
    expect(screen.getByLabelText('Вопрос ассистенту')).toBeEnabled();

    // Typing and pressing Enter while pending must not dispatch a duplicate turn.
    await user.type(textarea, 'Второй вопрос');
    await user.keyboard('{Enter}');

    expect(controller.askRequests).toHaveLength(1);
    expect(within(screen.getByTestId('assistant-messages')).getAllByText('Ассистент')).toHaveLength(1);

    await act(async () => {
      gate.resolve();
    });

    expect(await screen.findByText(/Готовый ответ/)).toBeVisible();
    expect(screen.queryByText('Ищу по материалам...')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Вопрос ассистенту')).toHaveAttribute(
      'placeholder',
      'Задайте уточняющий вопрос...',
    );
  });

  it('renders answer citations safely, source cards with page fallbacks, citation focus and download', async () => {
    const user = userEvent.setup();
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
    const originalScroll = Element.prototype.scrollIntoView;
    const scrollSpy = vi.fn();

    Element.prototype.scrollIntoView = scrollSpy;

    const answer = 'Строка один [S1]\nСтрока <b>два</b> [S2] и неизвестная [S9].';
    const sources = [
      makeSource({
        source_id: 'S1',
        material_id: 1001,
        title: 'Тематический план модуля',
        page_number: 4,
      }),
      makeSource({
        source_id: 'S2',
        material_id: 1002,
        title: 'Практическое задание №2: REST API',
        page_number: null,
        slide_number: 3,
      }),
      makeSource({
        source_id: 'S3',
        material_id: 1003,
        title: 'Чек-лист безопасности кода',
        page_number: null,
        slide_number: null,
        sheet_name: 'Sheet1',
        cell_range: 'A1:B2',
      }),
      makeSource({
        source_id: 'S4',
        material_id: 1004,
        title: 'Фрагмент без локации',
        page_number: null,
        slide_number: null,
        sheet_name: null,
        cell_range: null,
        chunk_index: 5,
      }),
    ];
    const controller = serveAssistant({
      askHandler: () => HttpResponse.json(makeOkResponse(answer, sources)),
    });

    try {
      renderAssistant();
      await waitForLoadedAssistant();
      await sendComposer(user, 'Вопрос по источникам');

      const citation1 = await screen.findByRole('link', { name: '[S1]' });
      const citation2 = screen.getByRole('link', { name: '[S2]' });
      const answerParagraph = citation1.closest('p');

      expect(citation1).toHaveAttribute('href', '#src-1');
      expect(citation2).toHaveAttribute('href', '#src-2');
      expect(screen.queryByRole('link', { name: '[S9]' })).not.toBeInTheDocument();
      expect(answerParagraph?.textContent).toContain('Строка <b>два</b> [S2] и неизвестная [S9].');
      expect(answerParagraph?.textContent).toContain('\n');
      expect(answerParagraph?.getElementsByTagName('b')).toHaveLength(0);

      const cards = screen.getAllByTestId(/^source-card-/);

      expect(cards.map((card) => card.getAttribute('data-testid'))).toEqual([
        'source-card-S1',
        'source-card-S2',
        'source-card-S3',
        'source-card-S4',
      ]);

      const card1 = screen.getByTestId('source-card-S1');
      const card2 = screen.getByTestId('source-card-S2');
      const card3 = screen.getByTestId('source-card-S3');
      const card4 = screen.getByTestId('source-card-S4');

      expect(card1).toHaveAttribute('id', 'src-1');
      expect(within(card1).getByText('S1')).toBeVisible();
      expect(within(card1).getByRole('heading', { level: 3, name: 'Тематический план модуля' })).toBeVisible();
      expect(within(card1).getByText('Стр. 4')).toBeVisible();
      expect(within(card1).getByRole('button', { name: 'Скачать источник S1' })).toBeVisible();
      expect(within(card2).getByText('Слайд 3')).toBeVisible();
      expect(within(card3).getByText('Лист Sheet1, A1:B2')).toBeVisible();
      expect(within(card4).getByText('Фрагмент 5')).toBeVisible();
      expect(
        screen
          .getAllByRole('button', { name: /^Скачать источник S/ })
          .map((button) => button.getAttribute('aria-label')),
      ).toEqual([
        'Скачать источник S1',
        'Скачать источник S2',
        'Скачать источник S3',
        'Скачать источник S4',
      ]);

      await user.click(citation2);
      expect(card2).toHaveFocus();
      expect(scrollSpy).toHaveBeenCalledTimes(1);

      await user.click(within(card1).getByRole('button', { name: 'Скачать источник S1' }));
      await waitFor(() => expect(controller.downloadRequests).toEqual([1001]));
      expect(openSpy).toHaveBeenCalledWith(
        'https://downloads.example.test/materials/1001',
        '_blank',
        'noopener,noreferrer',
      );
    } finally {
      if (originalScroll === undefined) {
        delete (Element.prototype as unknown as Record<string, unknown>).scrollIntoView;
      } else {
        Element.prototype.scrollIntoView = originalScroll;
      }
      openSpy.mockRestore();
    }
  });

  it('appends follow-up turns with the current scope and updates the launch scope', async () => {
    const user = userEvent.setup();
    const controller = serveAssistant({
      askHandler: (body) =>
        HttpResponse.json(
          makeOkResponse(`Ответ на «${body.question}» [S1].`, [makeSource()]),
        ),
    });

    renderAssistant();
    await waitForLoadedAssistant();

    await sendComposer(user, 'Первый вопрос');
    await screen.findByText(/Ответ на «Первый вопрос»/);
    expect(screen.getByLabelText('Вопрос ассистенту')).toHaveAttribute(
      'placeholder',
      'Задайте уточняющий вопрос...',
    );

    await user.click(screen.getByRole('button', { name: 'Все запуски модуля' }));
    await user.click(screen.getByRole('option', { name: 'Запуск 2' }));
    expect(screen.getByRole('button', { name: 'Запуск 2' })).toBeVisible();

    await sendComposer(user, 'Второй вопрос');
    await screen.findByText(/Ответ на «Второй вопрос»/);

    expect(controller.askRequests).toEqual([
      { module_id: MODULE_ID, question: 'Первый вопрос' },
      { module_id: MODULE_ID, launch_id: SOURCE_LAUNCH_ID, question: 'Второй вопрос' },
    ]);
    expect(within(screen.getByTestId('assistant-messages')).getAllByText('Ассистент')).toHaveLength(2);
    expect(screen.getByText('Первый вопрос')).toBeVisible();
    expect(screen.getByText('Второй вопрос')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Запуск 2' })).toBeVisible();
  });

  it('renders the design-faithful no-sources copy for the selected module and launch scope', async () => {
    const user = userEvent.setup();
    const controller = serveAssistant({
      askHandler: () => HttpResponse.json(makeNoSourcesResponse()),
    });

    renderAssistant();
    await waitForLoadedAssistant();
    await user.click(screen.getByRole('button', { name: 'Все запуски модуля' }));
    await user.click(screen.getByRole('option', { name: 'Запуск 2' }));

    const question = 'Какие билеты были на экзамене по алгоритмам?';

    await sendComposer(user, question);

    expect(
      await screen.findByText(
        'В проиндексированных материалах выбранной области («Вайб-кодинг и AI-разработка • Запуск 2») не нашлось фрагментов по этому запросу. Попробуйте расширить область поиска до «Все запуски модуля» или выбрать другой модуль.',
      ),
    ).toBeVisible();
    expect(controller.askRequests).toEqual([
      { module_id: MODULE_ID, launch_id: SOURCE_LAUNCH_ID, question },
    ]);
    expect(screen.getByLabelText('Вопрос ассистенту')).toHaveAttribute(
      'placeholder',
      'Задайте другой вопрос...',
    );
    expect(screen.queryByTestId('assistant-source-grid')).not.toBeInTheDocument();
    expect(screen.queryAllByTestId(/^source-card-/)).toHaveLength(0);
    expect(screen.queryByRole('link', { name: /^\[S\d+\]$/ })).not.toBeInTheDocument();
  });

  it('resets a conversation and composer with Новый диалог and ignores a stale pending answer', async () => {
    const user = userEvent.setup();
    const gate = deferred();
    const started = deferred();
    serveAssistant({
      askHandler: async () => {
        started.resolve();
        await gate.promise;

        return HttpResponse.json(makeOkResponse('Устаревший ответ [S1].', [makeSource()]));
      },
    });

    renderAssistant();
    const textarea = await waitForLoadedAssistant();

    await user.type(textarea, 'Вопрос до сброса');
    await user.click(screen.getByRole('button', { name: 'Отправить' }));
    await started.promise;

    await user.type(textarea, 'Черновик');
    await user.click(screen.getByRole('button', { name: 'Новый диалог' }));

    expect(
      screen.getByRole('heading', { level: 1, name: `Чем могу помочь, ${teacher.username}?` }),
    ).toBeVisible();
    expect(screen.getByTestId('assistant-welcome')).toBeVisible();
    expect(screen.queryByTestId('assistant-messages')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Новый диалог' })).not.toBeInTheDocument();
    expect(screen.getByLabelText('Вопрос ассистенту')).toHaveValue('');
    expect(screen.getByLabelText('Вопрос ассистенту')).toHaveAttribute(
      'placeholder',
      'Спросите что-нибудь по содержимому модулей...',
    );
    expect(screen.getByRole('button', { name: 'Вайб-кодинг и AI-разработка' })).toBeVisible();

    await act(async () => {
      gate.resolve();
      await Promise.resolve();
    });

    expect(screen.getByTestId('assistant-welcome')).toBeVisible();
    expect(screen.queryByText(/Устаревший ответ/)).not.toBeInTheDocument();
  });

  it('keeps the chosen scope after starting a new dialog from an answered conversation', async () => {
    const user = userEvent.setup();
    serveAssistant({
      askHandler: () => HttpResponse.json(makeOkResponse('Ответ [S1].', [makeSource()])),
    });

    renderAssistant();
    await waitForLoadedAssistant();
    await user.click(screen.getByRole('button', { name: 'Все запуски модуля' }));
    await user.click(screen.getByRole('option', { name: 'Запуск 2' }));
    await sendComposer(user, 'Вопрос');
    await screen.findByText(/Ответ/);

    await user.click(screen.getByRole('button', { name: 'Новый диалог' }));

    expect(screen.getByTestId('assistant-welcome')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Вайб-кодинг и AI-разработка' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Запуск 2' })).toBeVisible();
    expect(screen.getByLabelText('Вопрос ассистенту')).toHaveValue('');
  });
});
