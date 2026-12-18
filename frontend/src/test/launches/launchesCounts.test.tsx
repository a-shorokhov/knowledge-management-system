import { screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';

import { server } from '../server';
import {
  API,
  fixtureLaunches,
  fixtureMaterials,
  fixtureModule,
  fixtureNotes,
  launchCard,
  renderLaunches,
  toLaunchMap,
  toMaterialMap,
  toNoteMap,
} from './launchFixtures';

interface CountProbe {
  materialReads: number[];
  noteReads: number[];
  maxInFlight: number;
  release: () => void;
}

/** Holds every per-launch count read until the test releases them. */
function holdCountReads(): CountProbe {
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let inFlight = 0;
  let maxInFlight = 0;
  const materialReads: number[] = [];
  const noteReads: number[] = [];

  const record = () => {
    inFlight += 1;
    maxInFlight = Math.max(maxInFlight, inFlight);
  };

  server.use(
    http.get(`${API}/modules/:moduleId`, () => HttpResponse.json(fixtureModule)),
    http.get(`${API}/modules/:moduleId/launches`, () => HttpResponse.json(toLaunchMap(fixtureLaunches))),
    http.get(`${API}/launches/:launchId/materials`, async ({ params }) => {
      const launchId = Number(params.launchId);
      materialReads.push(launchId);
      record();
      await gate;
      inFlight -= 1;

      return HttpResponse.json(toMaterialMap(fixtureMaterials[launchId] ?? []));
    }),
    http.get(`${API}/launches/:launchId/notes`, async ({ params }) => {
      const launchId = Number(params.launchId);
      noteReads.push(launchId);
      record();
      await gate;
      inFlight -= 1;

      return HttpResponse.json(toNoteMap(fixtureNotes[launchId] ?? []));
    }),
  );

  return { materialReads, noteReads, maxInFlight, release };
}

describe('launch count reads', () => {
  it('keeps the cards usable while counts load, queues them and reads each launch once', async () => {
    const probe = holdCountReads();

    renderLaunches();

    const cards = await screen.findAllByTestId(/^launch-card-/);

    expect(cards).toHaveLength(4);
    expect(screen.getByRole('button', { name: 'Создать запуск' })).toBeEnabled();
    expect(screen.getByRole('link', { name: 'Таблица' })).toBeInTheDocument();
    expect(probe.maxInFlight).toBeLessThanOrEqual(4);

    probe.release();

    await waitFor(() => expect(probe.materialReads).toHaveLength(4));
    await waitFor(() => expect(probe.noteReads).toHaveLength(4));

    expect([...probe.materialReads].sort((left, right) => left - right)).toEqual([9, 10, 11, 12]);
    expect([...probe.noteReads].sort((left, right) => left - right)).toEqual([9, 10, 11, 12]);
    expect(probe.maxInFlight).toBeLessThanOrEqual(4);

    await waitFor(() => expect(launchCard(10)).toHaveTextContent('Материалы: 3'));
    expect(launchCard(10)).toHaveTextContent('Заметки: 2');
    expect(launchCard(12)).toHaveTextContent('Материалы: 1');
    expect(launchCard(12)).toHaveTextContent('Заметки: 0');
  });

  it('shows a dash for a failed count read without breaking the card or reporting zero', async () => {
    server.use(
      http.get(`${API}/modules/:moduleId`, () => HttpResponse.json(fixtureModule)),
      http.get(`${API}/modules/:moduleId/launches`, () => HttpResponse.json(toLaunchMap(fixtureLaunches))),
      http.get(`${API}/launches/:launchId/materials`, ({ params }) =>
        Number(params.launchId) === 12
          ? HttpResponse.json({ detail: 'boom' }, { status: 500 })
          : HttpResponse.json(toMaterialMap(fixtureMaterials[Number(params.launchId)] ?? [])),
      ),
      http.get(`${API}/launches/:launchId/notes`, ({ params }) =>
        Number(params.launchId) === 12
          ? HttpResponse.json({ detail: 'boom' }, { status: 500 })
          : HttpResponse.json(toNoteMap(fixtureNotes[Number(params.launchId)] ?? [])),
      ),
    );

    renderLaunches();

    await screen.findAllByTestId(/^launch-card-/);

    await waitFor(() => expect(launchCard(12)).toHaveTextContent('Материалы: —'));
    expect(launchCard(12)).toHaveTextContent('Заметки: —');
    expect(launchCard(12)).not.toHaveTextContent('Материалы: 0');
    expect(launchCard(12)).toHaveTextContent('Запуск 12');
    expect(launchCard(12)).toHaveTextContent('Черновик');
  });

  it('reuses the cached counts when switching to the table view and back', async () => {
    const user = userEvent.setup();
    const probe = holdCountReads();

    renderLaunches();

    await screen.findAllByTestId(/^launch-card-/);
    probe.release();
    await waitFor(() => expect(probe.materialReads).toHaveLength(4));
    await waitFor(() => expect(launchCard(10)).toHaveTextContent('Материалы: 3'));

    await user.click(screen.getByRole('link', { name: 'Таблица' }));
    expect(await screen.findByRole('table')).toBeInTheDocument();

    await user.click(screen.getByRole('link', { name: 'Карточки' }));
    expect(await screen.findAllByTestId(/^launch-card-/)).toHaveLength(4);

    expect(probe.materialReads).toHaveLength(4);
    expect(probe.noteReads).toHaveLength(4);
  });
});
