import { screen } from '@testing-library/react';
import { http } from 'msw';
import { describe, expect, it } from 'vitest';

import { paths } from '../../routes/routes';
import { server } from '../server';
import {
  API,
  MODULE_ID,
  SOURCE_LAUNCH_ID,
  businessError,
  fieldsRoute,
  makeLaunch,
  nonCopyMutations,
  renderCopy,
  serveCopyWizard,
} from './copyFixtures';

describe('copy launch — source guard', () => {
  it.each(['0', '-1', '1.5', 'abc', '99999999999999999999'])(
    'issues no API request for the invalid route id %s',
    async (launchId) => {
      const controller = serveCopyWizard();

      renderCopy(paths.copyFields(MODULE_ID, launchId), controller);

      expect(await screen.findByText('Не найдено')).toBeInTheDocument();
      expect(controller.log.requests).toHaveLength(0);
      expect(screen.queryByLabelText('Название запуска')).toBeNull();
    },
  );

  it('shows the neutral not-found state for a source that belongs to another module', async () => {
    const controller = serveCopyWizard();

    controller.state.modules.push({
      ...controller.state.modules[0]!,
      id: 2,
      title: 'Другой модуль',
    });
    controller.state.launches.push(
      makeLaunch(2, 11, { title: 'Запуск 11', copied_from_launch_id: null }),
    );

    renderCopy(paths.copyFields(MODULE_ID, 11), controller);

    expect(await screen.findByText('Не найдено')).toBeInTheDocument();
    expect(screen.queryByText('Запуск 11')).toBeNull();
    expect(screen.queryByLabelText('Название запуска')).toBeNull();
    expect(controller.copyPosts()).toBe(0);
    expect(nonCopyMutations(controller)).toEqual([]);
    expect(controller.log.requests.some((entry) => entry.path.startsWith('/stored-files'))).toBe(false);
    expect(
      screen.getByRole('link', { name: /К списку модулей|Вернуться к модулям/i }),
    ).toBeInTheDocument();
  });

  it('shows the neutral not-found state when the source read fails', async () => {
    const controller = serveCopyWizard();

    server.use(
      http.get(`${API}/launches/${SOURCE_LAUNCH_ID}`, () =>
        businessError(404, 'LAUNCH_NOT_FOUND', 'Запуск не найден'),
      ),
    );

    renderCopy(fieldsRoute, controller);

    expect(await screen.findByText('Не найдено')).toBeInTheDocument();
    expect(screen.queryByLabelText('Название запуска')).toBeNull();
    expect(controller.copyPosts()).toBe(0);
    expect(nonCopyMutations(controller)).toEqual([]);
    expect(
      screen.getByRole('link', { name: /К списку модулей|Вернуться к модулям/i }),
    ).toBeInTheDocument();
  });
});
