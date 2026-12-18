import { screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { server } from '../server';
import {
  API,
  DRAFT_TITLE,
  SOURCE_LAUNCH_ID,
  TITLE_LABEL,
  fieldValue,
  fieldsRoute,
  fillCopyFields,
  fixtureSourceMaterials,
  goToMaterialsStep,
  renderCopy,
  selectionCount,
  serveCopyWizard,
  submitButton,
  toMaterialMap,
} from './copyFixtures';

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((resolvePromise) => {
    resolve = resolvePromise;
  });

  return { promise, resolve };
}

/**
 * Lets queued microtasks and MSW handlers run, so an assertion that no copy POST
 * was issued cannot pass merely because the request is still one tick away.
 */
async function settleRequests(): Promise<void> {
  for (let turn = 0; turn < 8; turn += 1) {
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    });
  }
}

/**
 * R04/R05: the wizard may only commit a copy whose source materials were
 * successfully read, reviewed and journaled. Neither a pending read, a failed
 * read, nor an unwritable attempt journal may reach the copy POST.
 */
describe('copy launch — material readiness', () => {
  it('does not submit while the source materials read is pending and submits after it succeeds', async () => {
    const user = userEvent.setup();
    const controller = serveCopyWizard();
    const gate = deferred();

    server.use(
      http.get(`${API}/launches/${SOURCE_LAUNCH_ID}/materials`, async ({ request }) => {
        await controller.log.record(request);
        await gate.promise;

        return HttpResponse.json(toMaterialMap(fixtureSourceMaterials));
      }),
    );

    renderCopy(fieldsRoute, controller);
    await screen.findByRole('heading', { level: 1, name: 'Скопировать запуск' });
    await fillCopyFields(user);
    await user.click(submitButton());
    await screen.findByText('Загрузка материалов…');

    await user.click(submitButton());
    await settleRequests();

    expect(controller.copyPosts()).toBe(0);
    expect(controller.log.paths('POST')).toHaveLength(0);

    gate.resolve();

    await waitFor(() => expect(selectionCount()).toHaveTextContent('Выбрано 3 из 3'));

    await user.click(submitButton());
    await waitFor(() => expect(controller.copyPosts()).toBe(1));
    await screen.findByText(/успешно создан/i);
  });

  it('does not submit after a failed source materials read and submits after a successful retry', async () => {
    const user = userEvent.setup();
    const controller = serveCopyWizard();
    let readFails = true;

    server.use(
      http.get(`${API}/launches/${SOURCE_LAUNCH_ID}/materials`, async ({ request }) => {
        await controller.log.record(request);

        if (readFails) {
          return HttpResponse.json({ detail: 'Материалы источника недоступны' }, { status: 503 });
        }

        return HttpResponse.json(toMaterialMap(fixtureSourceMaterials));
      }),
    );

    renderCopy(fieldsRoute, controller);
    await goToMaterialsStep(user);
    await screen.findByText('Не удалось загрузить материалы источника');

    submitButton().focus();
    await user.keyboard('{Enter}');
    await settleRequests();

    expect(controller.copyPosts()).toBe(0);
    expect(controller.log.paths('POST')).toHaveLength(0);

    readFails = false;
    await user.click(screen.getByRole('button', { name: 'Повторить' }));

    await waitFor(() => expect(selectionCount()).toHaveTextContent('Выбрано 3 из 3'));

    await user.click(submitButton());
    await waitFor(() => expect(controller.copyPosts()).toBe(1));
    await screen.findByText(/успешно создан/i);
  });
});

describe('copy launch — durable intent', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('fails closed with an inline error when the attempt journal cannot be persisted', async () => {
    const user = userEvent.setup();
    const controller = serveCopyWizard();
    const originalSetItem = Storage.prototype.setItem;

    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (
      this: Storage,
      key: string,
      value: string,
    ) {
      if (key.startsWith('kms.copy-attempt.v1')) {
        throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
      }

      originalSetItem.call(this, key, value);
    });

    renderCopy(fieldsRoute, controller);
    await goToMaterialsStep(user);
    await user.click(submitButton());
    await settleRequests();

    expect(controller.copyPosts()).toBe(0);
    expect(controller.log.paths('POST')).toHaveLength(0);

    const notices = [...screen.queryAllByRole('alert'), ...screen.queryAllByRole('status')];

    expect(
      notices.some((node) => /не удалось|невозможно|повтор|сохран|ошибк/i.test(node.textContent ?? '')),
    ).toBe(true);

    expect(selectionCount()).toHaveTextContent('Выбрано 3 из 3');

    await user.click(screen.getByRole('link', { name: 'Основные сведения' }));
    await screen.findByRole('heading', { level: 1, name: 'Скопировать запуск' });

    expect(fieldValue(TITLE_LABEL)).toBe(DRAFT_TITLE);
  });
});
