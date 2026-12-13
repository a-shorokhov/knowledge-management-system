import type { ReactElement } from 'react';
import { render, type RenderResult } from '@testing-library/react';
import { Provider } from 'react-redux';
import { MemoryRouter } from 'react-router-dom';

import { createAppStore, type RootState } from '../redux/store';

interface RenderOptions {
  route?: string;
  preloadedState?: Partial<RootState>;
}

/**
 * Renders under the real Redux store (kmsApi reducer + middleware) and a memory
 * router. Per-test stores keep RTK Query cache and slices isolated.
 */
export function renderWithProviders(ui: ReactElement, options: RenderOptions = {}): RenderResult & {
  store: ReturnType<typeof createAppStore>;
} {
  const { route = '/', preloadedState } = options;
  const store = createAppStore(preloadedState);

  const result = render(
    <Provider store={store}>
      <MemoryRouter initialEntries={[route]}>{ui}</MemoryRouter>
    </Provider>,
  );

  return { ...result, store };
}
