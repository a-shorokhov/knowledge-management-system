import { screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';

import { server } from '../server';
import {
  API,
  businessError,
  materialCheckbox,
  materialRow,
  materialRows,
  materialsRoute,
  renderCopy,
  selectionCount,
  serveCopyWizard,
  sourceMaterialsOnlyFeedback,
} from './copyFixtures';

describe('copy launch — materials step (08)', () => {
  it('lists selectable materials by position then id with nested file filenames', async () => {
    const controller = serveCopyWizard();

    renderCopy(materialsRoute, controller);

    await screen.findByRole('heading', { name: 'Перенос материалов' });

    expect(materialRows().map((row) => row.getAttribute('data-testid'))).toEqual([
      'copy-material-1002',
      'copy-material-1001',
      'copy-material-1003',
      'copy-material-1004',
    ]);
    expect(materialRow(1001)).toHaveTextContent('Программа (programma.pdf)');
    expect(materialRow(1002)).toHaveTextContent('Презентация (prezentaciya.pdf)');
    expect(materialRow(1003)).toHaveTextContent('Задание (zadanie.pdf)');
    expect(materialRow(1004)).toHaveTextContent('Обратная связь (otzyv.pdf)');
    expect(controller.log.requests.some((entry) => entry.path.startsWith('/stored-files'))).toBe(false);
  });

  it('keeps feedback visible, unchecked, disabled and outside the selectable count', async () => {
    const user = userEvent.setup();
    const controller = serveCopyWizard();

    renderCopy(materialsRoute, controller);

    await screen.findByRole('heading', { name: 'Перенос материалов' });

    const feedback = materialCheckbox(1004);

    expect(feedback).toBeDisabled();
    expect(feedback).not.toBeChecked();
    expect(materialRow(1004)).toHaveTextContent('Не копируется');
    expect(selectionCount()).toHaveTextContent(/^Выбрано \d+ из 3$/);

    await user.click(screen.getByRole('button', { name: /Выбрать все/i }));
    expect(selectionCount()).toHaveTextContent('Выбрано 3 из 3');

    await user.click(feedback);
    expect(feedback).not.toBeChecked();
    expect(selectionCount()).toHaveTextContent('Выбрано 3 из 3');

    feedback.focus();
    await user.keyboard(' ');
    expect(feedback).not.toBeChecked();
    expect(selectionCount()).toHaveTextContent('Выбрано 3 из 3');
  });

  it('renders nested MaterialResponse.file metadata without any stored-files enrichment read', async () => {
    const user = userEvent.setup();
    const controller = serveCopyWizard();
    let storedFileReads = 0;

    server.use(
      http.get(`${API}/stored-files`, () => {
        storedFileReads += 1;

        return HttpResponse.json({ detail: 'stored-files enrichment is unavailable' }, { status: 503 });
      }),
    );

    renderCopy(materialsRoute, controller);

    await screen.findByRole('heading', { name: 'Перенос материалов' });

    expect(materialRows()).toHaveLength(4);
    expect(materialRow(1001)).toHaveTextContent('Программа (programma.pdf)');
    expect(materialRow(1002)).toHaveTextContent('Презентация (prezentaciya.pdf)');
    expect(materialRow(1003)).toHaveTextContent('Задание (zadanie.pdf)');
    expect(materialCheckbox(1001)).toBeEnabled();

    await user.click(materialCheckbox(1001));

    expect(materialCheckbox(1001)).toBeChecked();
    expect(storedFileReads).toBe(0);
    expect(controller.log.requests.some((entry) => entry.path.startsWith('/stored-files'))).toBe(false);
  });

  it('supports select all and select none over the eligible rows only', async () => {
    const user = userEvent.setup();
    const controller = serveCopyWizard();

    renderCopy(materialsRoute, controller);

    await screen.findByRole('heading', { name: 'Перенос материалов' });

    await user.click(screen.getByRole('button', { name: /Выбрать все/i }));

    expect(selectionCount()).toHaveTextContent('Выбрано 3 из 3');
    expect(materialCheckbox(1001)).toBeChecked();
    expect(materialCheckbox(1002)).toBeChecked();
    expect(materialCheckbox(1003)).toBeChecked();
    expect(materialCheckbox(1004)).not.toBeChecked();

    await user.click(materialCheckbox(1002));

    expect(selectionCount()).toHaveTextContent('Выбрано 2 из 3');

    await user.click(screen.getByRole('button', { name: /Снять выбор|Очистить выбор|Снять все/i }));

    expect(selectionCount()).toHaveTextContent('Выбрано 0 из 3');
    expect(materialCheckbox(1001)).not.toBeChecked();
    expect(materialCheckbox(1003)).not.toBeChecked();
    expect(materialCheckbox(1004)).not.toBeChecked();
    expect(materialCheckbox(1004)).toBeDisabled();
  });

  it('renders a distinct select-none state when only feedback material exists', async () => {
    const controller = serveCopyWizard({ sourceMaterials: sourceMaterialsOnlyFeedback() });

    renderCopy(materialsRoute, controller);

    await screen.findByRole('heading', { name: 'Перенос материалов' });

    expect(selectionCount()).toHaveTextContent('Выбрано 0 из 0');
    expect(materialRow(1004)).toBeInTheDocument();
    expect(materialCheckbox(1004)).toBeDisabled();
    expect(
      screen.getByText(/нет материалов, которые можно|нечего переносить|Нет доступных материалов/i),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Создать копию' })).toBeInTheDocument();
  });

  it('renders an empty state when the source has no materials at all', async () => {
    const controller = serveCopyWizard({ sourceMaterials: [] });

    renderCopy(materialsRoute, controller);

    await screen.findByRole('heading', { name: 'Перенос материалов' });

    expect(selectionCount()).toHaveTextContent('Выбрано 0 из 0');
    expect(materialRows()).toHaveLength(0);
    expect(screen.getByText(/Нет материалов/i)).toBeInTheDocument();
  });

  it('surfaces a source material read failure with a retry instead of a fake empty list', async () => {
    const controller = serveCopyWizard();

    server.use(
      http.get(`${API}/launches/10/materials`, () =>
        businessError(404, 'LAUNCH_NOT_FOUND', 'Запуск не найден'),
      ),
    );

    renderCopy(materialsRoute, controller);

    await screen.findByRole('heading', { name: 'Перенос материалов' });

    expect(await screen.findByRole('button', { name: /Повторить/i })).toBeInTheDocument();
    expect(screen.queryAllByTestId(/^copy-material-/)).toHaveLength(0);
    expect(screen.queryByText(/Выбрано 0 из 0/)).toBeNull();
    expect(controller.log.requests.some((entry) => entry.path.startsWith('/stored-files'))).toBe(false);
  });
});
