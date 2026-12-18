import { act, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';

import { server } from '../server';
import { API, makeModule, openModuleDialog, renderModules, toModuleMap } from './moduleFixtures';

/** The edit/create dialogs are the only module entry points besides the list. */
describe('module create dialog', () => {
  it('posts the required create body, closes, and shows the created module', async () => {
    const user = userEvent.setup();
    const posts: unknown[] = [];
    let listCalls = 0;
    const created = makeModule(4, { title: 'Новый модуль', description: 'Описание' });

    server.use(
      http.get(`${API}/modules`, () => {
        listCalls += 1;

        return HttpResponse.json(listCalls === 1 ? {} : toModuleMap([created]));
      }),
      http.get(`${API}/modules/:moduleId/launches`, () => HttpResponse.json({})),
      http.post(`${API}/modules`, async ({ request }) => {
        posts.push(JSON.parse(await request.text()));

        return HttpResponse.json(created, { status: 201 });
      }),
    );

    renderModules();
    await user.click(screen.getByRole('button', { name: 'Создать модуль' }));

    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText('Название модуля'), 'Новый модуль');
    await user.type(within(dialog).getByLabelText('Описание модуля'), 'Описание');
    await user.click(within(dialog).getByRole('button', { name: /^Создать/ }));

    expect(await screen.findByTestId('module-card-4')).toBeInTheDocument();
    expect(posts).toEqual([{ title: 'Новый модуль', description: 'Описание' }]);
    expect(listCalls).toBe(2);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('rejects a blank title locally without a request', async () => {
    const user = userEvent.setup();
    const posts: unknown[] = [];

    server.use(
      http.get(`${API}/modules`, () => HttpResponse.json({})),
      http.post(`${API}/modules`, async ({ request }) => {
        posts.push(JSON.parse(await request.text()));

        return HttpResponse.json(makeModule(4), { status: 201 });
      }),
    );

    renderModules();
    await user.click(screen.getByRole('button', { name: 'Создать модуль' }));

    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: /^Создать/ }));

    expect(within(dialog).getByLabelText('Название модуля')).toHaveAttribute('aria-invalid', 'true');
    expect(posts).toHaveLength(0);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('rejects a title longer than 255 characters locally without a request', async () => {
    const user = userEvent.setup();
    const posts: unknown[] = [];

    server.use(
      http.get(`${API}/modules`, () => HttpResponse.json({})),
      http.post(`${API}/modules`, async ({ request }) => {
        posts.push(JSON.parse(await request.text()));

        return HttpResponse.json(makeModule(4), { status: 201 });
      }),
    );

    renderModules();
    await user.click(screen.getByRole('button', { name: 'Создать модуль' }));

    const dialog = await screen.findByRole('dialog');
    const title = within(dialog).getByLabelText('Название модуля');
    await user.click(title);
    await user.paste('а'.repeat(256));
    await user.click(within(dialog).getByRole('button', { name: /^Создать/ }));

    expect(title).toHaveAttribute('aria-invalid', 'true');
    expect(posts).toHaveLength(0);
  });

  it('keeps entered values and maps a server 422 to the title field', async () => {
    const user = userEvent.setup();

    server.use(
      http.get(`${API}/modules`, () => HttpResponse.json({})),
      http.post(`${API}/modules`, () =>
        HttpResponse.json(
          {
            detail: [
              { loc: ['body', 'title'], msg: 'String should have at least 1 character', type: 'string_too_short' },
            ],
          },
          { status: 422 },
        ),
      ),
    );

    renderModules();
    await user.click(screen.getByRole('button', { name: 'Создать модуль' }));

    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText('Название модуля'), 'Почти модуль');
    await user.click(within(dialog).getByRole('button', { name: /^Создать/ }));

    await waitFor(() =>
      expect(within(screen.getByRole('dialog')).getByLabelText('Название модуля')).toHaveAttribute(
        'aria-invalid',
        'true',
      ),
    );
    expect(within(screen.getByRole('dialog')).getByLabelText('Название модуля')).toHaveValue('Почти модуль');
    expect(within(screen.getByRole('dialog')).getAllByRole('alert').length).toBeGreaterThan(0);
  });

  it('reports a server business error inline and keeps the form usable', async () => {
    const user = userEvent.setup();

    server.use(
      http.get(`${API}/modules`, () => HttpResponse.json({})),
      http.post(`${API}/modules`, () =>
        HttpResponse.json(
          {
            error: {
              ErrorCode: 'RELATED_DATA_CHANGED',
              ErrorMessage: 'related data changed',
              ErrorField: null,
              ErrorContext: null,
            },
          },
          { status: 409 },
        ),
      ),
    );

    renderModules();
    await user.click(screen.getByRole('button', { name: 'Создать модуль' }));

    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText('Название модуля'), 'Новый модуль');
    await user.click(within(dialog).getByRole('button', { name: /^Создать/ }));

    const errors = await screen.findAllByText('Данные изменились, обновите страницу и повторите');
    expect(errors.length).toBeGreaterThan(0);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(within(screen.getByRole('dialog')).getByLabelText('Название модуля')).toHaveValue('Новый модуль');
    expect(within(screen.getByRole('dialog')).getByRole('button', { name: /^Создать/ })).toBeEnabled();
  });

  it('sends nothing when the create dialog is cancelled', async () => {
    const user = userEvent.setup();
    const posts: unknown[] = [];

    server.use(
      http.get(`${API}/modules`, () => HttpResponse.json({})),
      http.post(`${API}/modules`, async ({ request }) => {
        posts.push(JSON.parse(await request.text()));

        return HttpResponse.json(makeModule(4), { status: 201 });
      }),
    );

    renderModules();
    await user.click(screen.getByRole('button', { name: 'Создать модуль' }));

    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText('Название модуля'), 'Черновик');
    await user.click(within(dialog).getByRole('button', { name: /Отмена|Закрыть/ }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(posts).toHaveLength(0);
  });
});

describe('module edit dialog', () => {
  it('PATCHes only the changed title and refreshes the card', async () => {
    const user = userEvent.setup();
    const patches: unknown[] = [];
    let listCalls = 0;
    const original = makeModule(1, { title: 'UX/UI', description: 'Проектирование интерфейсов' });
    const updated = { ...original, title: 'UX/UI 2' };

    server.use(
      http.get(`${API}/modules`, () => {
        listCalls += 1;

        return HttpResponse.json(toModuleMap([listCalls === 1 ? original : updated]));
      }),
      http.get(`${API}/modules/:moduleId/launches`, () => HttpResponse.json({})),
      http.patch(`${API}/modules/1`, async ({ request }) => {
        patches.push(JSON.parse(await request.text()));

        return HttpResponse.json(updated);
      }),
    );

    renderModules();
    await screen.findByTestId('module-card-1');

    const dialog = await openModuleDialog(user, 1, 'edit');
    const title = within(dialog).getByLabelText('Название модуля');
    expect(title).toHaveValue('UX/UI');
    expect(within(dialog).getByLabelText('Описание модуля')).toHaveValue('Проектирование интерфейсов');

    await user.clear(title);
    await user.type(title, 'UX/UI 2');
    await user.click(within(dialog).getByRole('button', { name: /^Сохранить/ }));

    await waitFor(() => expect(patches).toHaveLength(1));
    expect(patches[0]).toEqual({ title: 'UX/UI 2' });
    expect(await screen.findByRole('link', { name: 'UX/UI 2' })).toBeInTheDocument();
    expect(listCalls).toBe(2);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('sends an explicit empty description when the description is cleared', async () => {
    const user = userEvent.setup();
    const patches: unknown[] = [];
    const original = makeModule(1, { title: 'UX/UI', description: 'Проектирование интерфейсов' });

    server.use(
      http.get(`${API}/modules`, () => HttpResponse.json(toModuleMap([original]))),
      http.get(`${API}/modules/:moduleId/launches`, () => HttpResponse.json({})),
      http.patch(`${API}/modules/1`, async ({ request }) => {
        patches.push(JSON.parse(await request.text()));

        return HttpResponse.json({ ...original, description: '' });
      }),
    );

    renderModules();
    await screen.findByTestId('module-card-1');

    const dialog = await openModuleDialog(user, 1, 'edit');
    await user.clear(within(dialog).getByLabelText('Описание модуля'));
    await user.click(within(dialog).getByRole('button', { name: /^Сохранить/ }));

    await waitFor(() => expect(patches).toHaveLength(1));
    expect(patches[0]).toEqual({ description: '' });
  });

  it('does not PATCH an unchanged form', async () => {
    const user = userEvent.setup();
    const patches: unknown[] = [];
    const original = makeModule(1, { title: 'UX/UI', description: 'Проектирование интерфейсов' });

    server.use(
      http.get(`${API}/modules`, () => HttpResponse.json(toModuleMap([original]))),
      http.get(`${API}/modules/:moduleId/launches`, () => HttpResponse.json({})),
      http.patch(`${API}/modules/1`, async ({ request }) => {
        patches.push(JSON.parse(await request.text()));

        return HttpResponse.json(original);
      }),
    );

    renderModules();
    await screen.findByTestId('module-card-1');

    const dialog = await openModuleDialog(user, 1, 'edit');
    await user.click(within(dialog).getByRole('button', { name: /^Сохранить/ }));

    // Let any dispatched request reach the HTTP boundary before asserting absence.
    await act(async () => {
      await new Promise((resolve) => {
        setTimeout(resolve, 0);
      });
    });

    expect(patches).toHaveLength(0);
  });
});
