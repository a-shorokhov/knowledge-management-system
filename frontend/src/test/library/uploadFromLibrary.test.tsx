import { screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import {
  LAUNCH_ID,
  MODULE_ID,
  businessError,
  makeLaunch,
  makeMaterial,
  makeSection,
  makeStoredFile,
  renderLibrary,
  serveLibrary,
} from './libraryFixtures';

const EXISTING_FILE = makeStoredFile(8101, {
  original_filename: 'lab_02_api_task.docx',
  mime_type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  size_bytes: 640 * 1024,
  usage_count: 1,
});
const UNUSED_FILE = makeStoredFile(8102, {
  original_filename: 'syllabus_ai_2026.pdf',
  mime_type: 'application/pdf',
  size_bytes: Math.round(1.4 * 1024 * 1024),
  usage_count: 0,
});

const FIRST_SECTION = makeSection(LAUNCH_ID, 301, {
  title: 'Неделя 1–2. Основы',
  position: 0,
});
const SECOND_SECTION = makeSection(LAUNCH_ID, 302, {
  title: 'Неделя 3–5. Практика',
  position: 1,
});
const EXISTING_MATERIAL = makeMaterial(LAUNCH_ID, 1001, EXISTING_FILE, {
  title: 'Практическое задание №2: REST API',
  section_id: SECOND_SECTION.id,
  kind: 'assignment',
  position: 0,
});

function materialsRoute(): string {
  return `/modules/${String(MODULE_ID)}/launches/${String(LAUNCH_ID)}/materials`;
}

describe('materials upload — attach from library tab', () => {
  it('loads the library only when its tab opens, prefills fields and creates a JSON material without upload', async () => {
    const user = userEvent.setup();
    const controller = serveLibrary({
      storedFiles: [EXISTING_FILE, UNUSED_FILE],
      launches: [makeLaunch(MODULE_ID, LAUNCH_ID, { title: 'Запуск 101' })],
      sections: [FIRST_SECTION, SECOND_SECTION],
      materials: [EXISTING_MATERIAL],
    });
    const releaseFiles = controller.deferNext('GET', '/stored-files');

    renderLibrary(materialsRoute());
    await screen.findByRole('heading', { level: 1, name: 'Запуск 101' });
    await screen.findByText('Практическое задание №2: REST API');
    expect(controller.log.count('GET', '/stored-files')).toBe(0);

    await user.click(screen.getByTestId('upload-material'));
    const dialog = await screen.findByRole('dialog', { name: 'Загрузить материал' });
    const computerTab = within(dialog).getByRole('tab', { name: 'С компьютера' });
    const libraryTab = within(dialog).getByRole('tab', { name: 'Из библиотеки' });

    expect(computerTab).toHaveAttribute('aria-selected', 'true');
    expect(libraryTab).toHaveAttribute('aria-selected', 'false');
    expect(within(dialog).getByLabelText('Файл')).toBeInTheDocument();
    expect(within(dialog).getByLabelText('Вид материала')).toBeInTheDocument();
    expect(controller.log.count('GET', '/stored-files')).toBe(0);

    await user.click(libraryTab);

    expect(libraryTab).toHaveAttribute('aria-selected', 'true');
    expect(computerTab).toHaveAttribute('aria-selected', 'false');
    expect(await within(dialog).findByRole('status')).toHaveTextContent(
      'Загрузка файлов библиотеки…',
    );
    expect(controller.log.count('GET', '/stored-files')).toBe(1);
    expect(within(dialog).queryByLabelText('Вид материала')).not.toBeInTheDocument();
    expect(within(dialog).queryByLabelText('Описание')).not.toBeInTheDocument();
    expect(
      within(dialog).getByText('Выберите файл из библиотеки', { exact: true }),
    ).toBeInTheDocument();

    releaseFiles();

    const existingOption = await within(dialog).findByRole('button', {
      name: /lab_02_api_task\.docx/,
    });
    const unusedOption = within(dialog).getByRole('button', {
      name: /syllabus_ai_2026\.pdf/,
    });
    expect(existingOption).toHaveTextContent('640 КБ');
    expect(unusedOption).toHaveTextContent('1.4 МБ');
    expect(within(dialog).getByRole('button', { name: /lab_02_api_task\.docx/ })).toHaveAttribute(
      'aria-pressed',
      'false',
    );

    const titleInput = within(dialog).getByLabelText('Название материала', {
      exact: true,
    }) as HTMLInputElement;
    const sectionSelect = within(dialog).getByLabelText('Раздел', {
      exact: true,
    }) as HTMLSelectElement;

    expect(titleInput).toHaveValue('');
    expect(sectionSelect).toHaveValue('');
    expect(
      Array.from(sectionSelect.options).map((option) => option.textContent?.trim()),
    ).toEqual(['Без раздела', FIRST_SECTION.title, SECOND_SECTION.title]);

    await user.click(unusedOption);
    expect(unusedOption).toHaveAttribute('aria-pressed', 'true');
    expect(titleInput).toHaveValue('syllabus_ai_2026');
    expect(sectionSelect).toHaveValue('');

    await user.click(existingOption);
    expect(existingOption).toHaveAttribute('aria-pressed', 'true');
    expect(unusedOption).toHaveAttribute('aria-pressed', 'false');
    expect(titleInput).toHaveValue('Практическое задание №2: REST API');
    expect(sectionSelect).toHaveValue(String(SECOND_SECTION.id));

    await user.clear(titleInput);
    await user.type(titleInput, 'Материал из библиотеки');
    await user.selectOptions(sectionSelect, String(FIRST_SECTION.id));
    await user.click(within(dialog).getByRole('button', { name: 'Добавить' }));

    await waitFor(() =>
      expect(controller.log.count('POST', `/launches/${String(LAUNCH_ID)}/materials`)).toBe(1),
    );
    expect(controller.log.bodies('POST', `/launches/${String(LAUNCH_ID)}/materials`)).toEqual([
      {
        stored_file_id: EXISTING_FILE.id,
        title: 'Материал из библиотеки',
        section_id: FIRST_SECTION.id,
      },
    ]);
    expect(controller.log.count('POST', '/stored-files')).toBe(0);
    expect(controller.log.paths('PATCH')).toEqual([]);
    expect(controller.log.paths('PUT')).toEqual([]);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(await screen.findByText('Материал из библиотеки')).toBeInTheDocument();
    const createdRow = screen.getByTestId('material-row-1002');
    expect(createdRow).toHaveTextContent('lab_02_api_task.docx');
    expect(createdRow).toHaveTextContent('640 КБ');
    expect(
      controller.log.count('GET', `/launches/${String(LAUNCH_ID)}/materials`),
    ).toBeGreaterThanOrEqual(2);
  });

  it('validates the selected library file and required title before submitting', async () => {
    const user = userEvent.setup();
    const controller = serveLibrary({
      storedFiles: [EXISTING_FILE],
      launches: [makeLaunch(MODULE_ID, LAUNCH_ID, { title: 'Запуск 101' })],
      sections: [FIRST_SECTION, SECOND_SECTION],
      materials: [],
    });

    renderLibrary(materialsRoute());
    await screen.findByRole('heading', { level: 1, name: 'Запуск 101' });
    await user.click(screen.getByTestId('upload-material'));
    const dialog = await screen.findByRole('dialog', { name: 'Загрузить материал' });

    await user.click(within(dialog).getByRole('tab', { name: 'Из библиотеки' }));
    await within(dialog).findByRole('button', { name: /lab_02_api_task\.docx/ });

    await user.click(within(dialog).getByRole('button', { name: 'Добавить' }));

    expect(within(dialog).getByText('Введите название материала')).toBeInTheDocument();
    const libraryFileAlert = within(dialog).getByText('Выберите файл из библиотеки', {
      selector: 'p',
    });
    expect(libraryFileAlert).toHaveAttribute('role', 'alert');
    expect(controller.log.count('POST', `/launches/${String(LAUNCH_ID)}/materials`)).toBe(0);
    expect(controller.log.count('POST', '/stored-files')).toBe(0);

    const fileField = libraryFileAlert.parentElement;
    expect(fileField).toHaveAttribute('aria-invalid', 'true');
    expect(fileField).toHaveFocus();

    await user.click(
      within(dialog).getByRole('button', { name: /lab_02_api_task\.docx/ }),
    );
    expect(
      within(dialog).queryByText('Выберите файл из библиотеки', { selector: 'p' }),
    ).toBeNull();
    expect(within(dialog).getByLabelText('Название материала')).toHaveValue('lab_02_api_task');
    expect(controller.log.count('POST', `/launches/${String(LAUNCH_ID)}/materials`)).toBe(0);
  });

  it('shows library loading errors with retry and keeps values on failed material creation', async () => {
    const user = userEvent.setup();
    const controller = serveLibrary({
      storedFiles: [EXISTING_FILE],
      launches: [makeLaunch(MODULE_ID, LAUNCH_ID, { title: 'Запуск 101' })],
      sections: [FIRST_SECTION],
      materials: [EXISTING_MATERIAL],
    });
    controller.failNext('GET', '/stored-files', () =>
      businessError(503, 'CONTENT_READ_FAILED', 'Библиотека временно недоступна'),
    );
    controller.failNext('POST', `/launches/${String(LAUNCH_ID)}/materials`, () =>
      businessError(503, 'MATERIAL_SAVE_FAILED', 'Не удалось сохранить материал'),
    );

    renderLibrary(materialsRoute());
    await screen.findByRole('heading', { level: 1, name: 'Запуск 101' });
    await user.click(screen.getByTestId('upload-material'));
    const dialog = await screen.findByRole('dialog', { name: 'Загрузить материал' });

    await user.click(within(dialog).getByRole('tab', { name: 'Из библиотеки' }));
    const readAlert = await within(dialog).findByRole('alert');
    expect(readAlert).toHaveTextContent('Библиотека временно недоступна');
    await user.click(within(readAlert).getByRole('button', { name: 'Повторить' }));

    const fileOption = await within(dialog).findByRole('button', {
      name: /lab_02_api_task\.docx/,
    });
    await user.click(fileOption);
    const titleInput = within(dialog).getByLabelText('Название материала', {
      exact: true,
    });
    await user.clear(titleInput);
    await user.type(titleInput, 'Черновик после ошибки');
    await user.click(within(dialog).getByRole('button', { name: 'Добавить' }));

    const writeAlert = await within(dialog).findByRole('alert');
    expect(writeAlert).toHaveTextContent('Не удалось сохранить материал');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(titleInput).toHaveValue('Черновик после ошибки');
    expect(fileOption).toHaveAttribute('aria-pressed', 'true');
    expect(controller.log.count('POST', '/stored-files')).toBe(0);
    expect(controller.log.count('POST', `/launches/${String(LAUNCH_ID)}/materials`)).toBe(1);

    await user.click(within(dialog).getByRole('button', { name: 'Добавить' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(controller.log.count('POST', `/launches/${String(LAUNCH_ID)}/materials`)).toBe(2);
    expect(await screen.findByText('Черновик после ошибки')).toBeInTheDocument();
  });

  it('shows an empty library state and preserves the local upload form when switching back', async () => {
    const user = userEvent.setup();
    const controller = serveLibrary({
      storedFiles: [],
      launches: [makeLaunch(MODULE_ID, LAUNCH_ID, { title: 'Запуск 101' })],
      sections: [],
      materials: [],
    });

    renderLibrary(materialsRoute());
    await screen.findByRole('heading', { level: 1, name: 'Запуск 101' });
    await user.click(screen.getByTestId('upload-material'));
    const dialog = await screen.findByRole('dialog', { name: 'Загрузить материал' });

    const fileInput = within(dialog).getByLabelText('Файл') as HTMLInputElement;
    const localFile = new File(['local body'], 'local-note.txt', { type: 'text/plain' });
    await user.upload(fileInput, localFile);
    expect(within(dialog).getByText(/Выбран файл: local-note\.txt/)).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText('Название материала'), 'Локальный черновик');

    await user.click(within(dialog).getByRole('tab', { name: 'Из библиотеки' }));
    expect(await within(dialog).findByText('В библиотеке пока нет файлов')).toBeInTheDocument();
    expect(controller.log.count('GET', '/stored-files')).toBe(1);

    await user.click(within(dialog).getByRole('tab', { name: 'С компьютера' }));
    expect(within(dialog).getByText(/Выбран файл: local-note\.txt/)).toBeInTheDocument();
    expect(within(dialog).getByLabelText('Название материала')).toHaveValue('Локальный черновик');
    expect(within(dialog).getByRole('button', { name: 'Загрузить' })).toBeInTheDocument();
    expect(controller.log.count('GET', '/stored-files')).toBe(1);
  });
});
