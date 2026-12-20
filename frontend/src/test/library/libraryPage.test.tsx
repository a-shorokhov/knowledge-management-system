import { act, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { kmsApi } from '../../redux/api';
import {
  OTHER_LAUNCH_ID,
  LAUNCH_ID,
  businessError,
  makeReference,
  makeStoredFile,
  renderLibrary,
  requireStoredFile,
  serveLibrary,
} from './libraryFixtures';

const USED_FILE = makeStoredFile(7101, {
  original_filename: 'lecture_01_spec.pptx',
  mime_type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  size_bytes: Math.round(4.2 * 1024 * 1024),
  usage_count: 3,
  created_at: '2026-09-01T12:30:00Z',
});
const UNUSED_FILE = makeStoredFile(7102, {
  original_filename: 'draft_rubric_v1.csv',
  mime_type: 'text/csv',
  size_bytes: 18 * 1024,
  usage_count: 0,
  created_at: '2027-02-12T08:00:00Z',
});
const ONE_LAUNCH_FILE = makeStoredFile(7103, {
  original_filename: 'lab_02_api_task.docx',
  mime_type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  size_bytes: 640 * 1024,
  usage_count: 1,
  created_at: '2026-09-05T23:59:59Z',
});

const REFERENCES = [
  makeReference({
    launch_id: LAUNCH_ID,
    launch_title: 'Запуск 1',
    material_id: 1001,
    material_title: 'Первое задание',
  }),
  makeReference({
    launch_id: LAUNCH_ID,
    launch_title: 'Запуск 1',
    material_id: 1002,
    material_title: 'Второе задание',
  }),
  makeReference({
    launch_id: OTHER_LAUNCH_ID,
    launch_title: 'Запуск 2',
    material_id: 1003,
    material_title: 'Третье задание',
  }),
];

afterEach(() => {
  vi.restoreAllMocks();
});

describe('library page — reads, filters and search', () => {
  it('shows a labelled loading skeleton until the stored files read resolves', async () => {
    const controller = serveLibrary({ storedFiles: [USED_FILE, UNUSED_FILE] });
    const release = controller.deferNext('GET', '/stored-files');

    renderLibrary('/library');

    expect(screen.getByText('Загрузка библиотеки…')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { level: 1, name: 'Библиотека' })).not.toBeInTheDocument();
    expect(screen.queryByTestId('library-row-7101')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Используются' })).not.toBeInTheDocument();

    release();

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Библиотека' }),
    ).toBeInTheDocument();
    expect(await screen.findByText('lecture_01_spec.pptx')).toBeInTheDocument();
    expect(controller.log.count('GET', '/stored-files')).toBe(1);
  });

  it('renders the empty library state with the module CTA and toolbar controls', async () => {
    serveLibrary({ storedFiles: [] });
    renderLibrary('/library');

    expect(
      await screen.findByRole('heading', { level: 2, name: 'Файлов в библиотеке пока нет' }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        'Загруженные материалы запусков автоматически появляются здесь, чтобы их можно было переиспользовать в других запусках.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Перейти к модулям' })).toHaveAttribute(
      'href',
      '/modules',
    );
    expect(screen.getByRole('button', { name: 'Все' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Используются' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Не используются' })).toBeInTheDocument();
    expect(screen.getByRole('searchbox', { name: 'Поиск файлов' })).toHaveAttribute(
      'placeholder',
      'Поиск...',
    );
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('lists files with metadata, plural usage, dates and filters or searches locally', async () => {
    const user = userEvent.setup();
    const controller = serveLibrary({
      storedFiles: [USED_FILE, UNUSED_FILE, ONE_LAUNCH_FILE],
    });
    renderLibrary('/library');

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Библиотека' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('table')).toBeInTheDocument();
    for (const header of ['Файл', 'Использование', 'Загружен', 'Действия']) {
      expect(screen.getByRole('columnheader', { name: header })).toBeInTheDocument();
    }

    const usedRow = screen.getByTestId('library-row-7101');
    expect(usedRow).toHaveTextContent('lecture_01_spec.pptx');
    expect(usedRow).toHaveTextContent('PPTX • 4.2 МБ');
    expect(usedRow).toHaveTextContent('3 запуска');
    expect(usedRow).toHaveTextContent('01.09.2026');
    expect(
      within(usedRow).getByRole('button', { name: 'Скачать lecture_01_spec.pptx' }),
    ).toBeInTheDocument();
    expect(
      within(usedRow).getByRole('button', { name: 'Удалить lecture_01_spec.pptx' }),
    ).toBeInTheDocument();

    const unusedRow = screen.getByTestId('library-row-7102');
    expect(unusedRow).toHaveTextContent('CSV • 18 КБ');
    expect(unusedRow).toHaveTextContent('Не используется');
    expect(unusedRow).toHaveTextContent('12.02.2027');

    const oneLaunchRow = screen.getByTestId('library-row-7103');
    expect(oneLaunchRow).toHaveTextContent('DOCX • 640 КБ');
    expect(oneLaunchRow).toHaveTextContent('1 запуск');
    expect(oneLaunchRow).toHaveTextContent('05.09.2026');

    const search = screen.getByRole('searchbox', { name: 'Поиск файлов' });

    await user.click(screen.getByRole('button', { name: 'Используются' }));
    expect(screen.getByTestId('library-row-7101')).toBeInTheDocument();
    expect(screen.getByTestId('library-row-7103')).toBeInTheDocument();
    expect(screen.queryByTestId('library-row-7102')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Не используются' }));
    expect(screen.getByTestId('library-row-7102')).toBeInTheDocument();
    expect(screen.queryByTestId('library-row-7101')).not.toBeInTheDocument();
    expect(screen.queryByTestId('library-row-7103')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Все' }));
    await user.type(search, 'lab_02');
    expect(screen.getByTestId('library-row-7103')).toBeInTheDocument();
    expect(screen.queryByTestId('library-row-7101')).not.toBeInTheDocument();
    expect(screen.queryByTestId('library-row-7102')).not.toBeInTheDocument();

    await user.clear(search);
    await user.type(search, 'nope');
    expect(
      await screen.findByRole('heading', { level: 2, name: 'Ничего не найдено' }),
    ).toBeInTheDocument();
    expect(screen.getByText(/По запросу «nope» файлы не найдены/)).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Сбросить поиск' }));
    expect(search).toHaveValue('');
    expect(screen.getByTestId('library-row-7101')).toBeInTheDocument();
    expect(screen.getByTestId('library-row-7102')).toBeInTheDocument();
    expect(screen.getByTestId('library-row-7103')).toBeInTheDocument();

    await user.type(search, 'draft');
    await user.click(screen.getByRole('button', { name: 'Очистить' }));
    expect(search).toHaveValue('');
    expect(screen.getByTestId('library-row-7101')).toBeInTheDocument();
    expect(controller.log.paths('GET').filter((path) => path === '/stored-files')).toHaveLength(1);
  });

  it('shows an initial read error with retry and keeps stale rows when a refresh fails', async () => {
    const user = userEvent.setup();
    const controller = serveLibrary({ storedFiles: [USED_FILE] });

    controller.failNext('GET', '/stored-files', () =>
      businessError(503, 'CONTENT_READ_FAILED', 'Сервис временно недоступен'),
    );
    const view = renderLibrary('/library');

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Не удалось загрузить библиотеку');
    expect(alert).toHaveTextContent('Сервис временно недоступен');
    expect(screen.queryByRole('table')).not.toBeInTheDocument();

    await user.click(within(alert).getByRole('button', { name: 'Повторить' }));
    expect(await screen.findByText('lecture_01_spec.pptx')).toBeInTheDocument();
    expect(controller.log.count('GET', '/stored-files')).toBe(2);

    controller.failNext('GET', '/stored-files', () =>
      businessError(503, 'CONTENT_READ_FAILED', 'Повторное чтение не удалось'),
    );
    await act(async () => {
      await view.store
        .dispatch(
          kmsApi.endpoints.listStoredFiles.initiate(undefined, {
            subscribe: false,
            forceRefetch: true,
          }),
        )
        .unwrap()
        .catch(() => undefined);
    });

    expect(await screen.findByRole('alert')).toHaveTextContent(/ранее загруженные данные/);
    expect(screen.getByText('lecture_01_spec.pptx')).toBeInTheDocument();
  });

  it('downloads through the stored-file endpoint and reports failures inline', async () => {
    const user = userEvent.setup();
    const controller = serveLibrary({ storedFiles: [USED_FILE] });
    const opened: string[] = [];

    vi.spyOn(window, 'open').mockImplementation((url) => {
      if (url) {
        opened.push(String(url));
      }

      return null;
    });

    renderLibrary('/library');
    const download = await screen.findByRole('button', {
      name: 'Скачать lecture_01_spec.pptx',
    });

    await user.click(download);

    await waitFor(() =>
      expect(controller.log.count('GET', '/stored-files/7101/download')).toBe(1),
    );
    await waitFor(() =>
      expect(opened).toContain(
        'https://downloads.example.test/stored-files/7101?signature=test',
      ),
    );

    controller.failNext('GET', '/stored-files/7101/download', () =>
      businessError(503, 'DOWNLOAD_URL_FAILED', 'Не удалось получить ссылку'),
    );
    await user.click(download);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Не удалось получить ссылку');
    expect(opened).toHaveLength(1);
    expect(controller.log.count('GET', '/stored-files/7101/download')).toBe(2);
  });
});

describe('library page — explicit deletion', () => {
  it('deletes an unused file strictly after confirmation, blocks repeats and refreshes the list', async () => {
    const user = userEvent.setup();
    const controller = serveLibrary({ storedFiles: [UNUSED_FILE] });
    renderLibrary('/library');

    const deleteButton = await screen.findByRole('button', {
      name: 'Удалить draft_rubric_v1.csv',
    });
    await user.click(deleteButton);

    let dialog = await screen.findByRole('dialog', { name: 'Удалить файл?' });
    expect(within(dialog).getByRole('heading', { name: 'Удалить файл?' })).toBeInTheDocument();
    expect(within(dialog).getByRole('link', { name: 'Закрыть' })).toBeInTheDocument();
    expect(dialog).toHaveTextContent('Файл draft_rubric_v1.csv будет удалён из библиотеки.');
    expect(dialog).not.toHaveTextContent('следующих запусков');
    expect(controller.log.count('GET', '/stored-files/7102/references')).toBe(0);

    await user.click(within(dialog).getByRole('button', { name: 'Отмена' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(controller.log.count('DELETE', '/stored-files/7102')).toBe(0);
    expect(screen.getByTestId('library-row-7102')).toBeInTheDocument();

    await user.click(deleteButton);
    dialog = await screen.findByRole('dialog', { name: 'Удалить файл?' });
    const releaseDelete = controller.deferNext('DELETE', '/stored-files/7102');

    await user.click(within(dialog).getByRole('button', { name: 'Удалить файл' }));

    await waitFor(() => expect(controller.log.count('DELETE', '/stored-files/7102')).toBe(1));
    const pendingButton = within(dialog).getByRole('button', { name: 'Удалить файл' });
    expect(pendingButton).toBeDisabled();
    await user.click(pendingButton);
    expect(controller.log.count('DELETE', '/stored-files/7102')).toBe(1);

    releaseDelete();

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await waitFor(() => expect(screen.queryByTestId('library-row-7102')).not.toBeInTheDocument());
    expect(controller.log.count('POST', '/stored-files/7102/deletions')).toBe(0);
    expect(controller.log.count('GET', '/stored-files')).toBeGreaterThanOrEqual(2);
    expect(screen.getByTestId('library-search')).toHaveFocus();
  });

  it('lists unique affected launches for referenced files and cascade-deletes with confirmation', async () => {
    const user = userEvent.setup();
    const referenced = makeStoredFile(7101, {
      ...USED_FILE,
      usage_count: 2,
    });
    const controller = serveLibrary({
      storedFiles: [referenced],
      references: { 7101: REFERENCES },
    });
    const releaseReferences = controller.deferNext('GET', '/stored-files/7101/references');

    renderLibrary('/library');
    await user.click(
      await screen.findByRole('button', { name: 'Удалить lecture_01_spec.pptx' }),
    );

    const dialog = await screen.findByRole('dialog', { name: 'Удалить файл?' });
    expect(within(dialog).getByRole('status')).toHaveTextContent('Загрузка списка запусков…');
    expect(dialog).toHaveTextContent(
      'Файл lecture_01_spec.pptx будет удалён из библиотеки и из материалов следующих запусков:',
    );

    releaseReferences();

    expect(
      await within(dialog).findByText('Вайб-кодинг и AI-разработка • Запуск 1'),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByText('Вайб-кодинг и AI-разработка • Запуск 2'),
    ).toBeInTheDocument();
    expect(within(dialog).getAllByText(/•/)).toHaveLength(2);

    await user.click(within(dialog).getByRole('button', { name: 'Удалить файл' }));

    await waitFor(() =>
      expect(controller.log.count('POST', '/stored-files/7101/deletions')).toBe(1),
    );
    expect(controller.log.bodies('POST', '/stored-files/7101/deletions')).toEqual([
      { include_referencing_materials: true },
    ]);
    expect(controller.log.count('DELETE', '/stored-files/7101')).toBe(0);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await waitFor(() => expect(screen.queryByTestId('library-row-7101')).not.toBeInTheDocument());
    expect(controller.log.count('GET', '/stored-files')).toBeGreaterThanOrEqual(2);
  });

  it('recovers from references and cascade errors without losing the dialog', async () => {
    const user = userEvent.setup();
    const referenced = makeStoredFile(7101, { ...USED_FILE, usage_count: 2 });
    const controller = serveLibrary({
      storedFiles: [referenced],
      references: { 7101: REFERENCES },
    });
    controller.failNext('GET', '/stored-files/7101/references', () =>
      businessError(503, 'CONTENT_READ_FAILED', 'Список ссылок недоступен'),
    );
    controller.failNext('POST', '/stored-files/7101/deletions', () =>
      businessError(503, 'STORAGE_DELETION_PENDING', 'Объект ещё не удалён'),
    );

    renderLibrary('/library');
    await user.click(
      await screen.findByRole('button', { name: 'Удалить lecture_01_spec.pptx' }),
    );

    const dialog = await screen.findByRole('dialog', { name: 'Удалить файл?' });
    const referencesAlert = await within(dialog).findByRole('alert');
    expect(referencesAlert).toHaveTextContent('Список ссылок недоступен');
    await user.click(within(referencesAlert).getByRole('button', { name: 'Повторить' }));

    expect(
      await within(dialog).findByText('Вайб-кодинг и AI-разработка • Запуск 1'),
    ).toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: 'Удалить файл' }));
    const deleteAlert = await within(dialog).findByRole('alert');
    expect(deleteAlert).toHaveTextContent('Объект ещё не удалён');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByTestId('library-row-7101')).toBeInTheDocument();
    expect(controller.log.count('POST', '/stored-files/7101/deletions')).toBe(1);

    await user.click(within(dialog).getByRole('button', { name: 'Удалить файл' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await waitFor(() => expect(screen.queryByTestId('library-row-7101')).not.toBeInTheDocument());
    expect(controller.log.count('POST', '/stored-files/7101/deletions')).toBe(2);
  });

  it('uses the filename date part without timezone conversion in the row', async () => {
    const file = requireStoredFile(
      [
        makeStoredFile(7200, {
          original_filename: 'timezone.txt',
          created_at: '2026-03-01T00:00:00Z',
          usage_count: 0,
        }),
      ],
      0,
    );
    serveLibrary({ storedFiles: [file] });
    renderLibrary('/library');

    expect(await screen.findByTestId('library-row-7200')).toHaveTextContent('01.03.2026');
  });
});
