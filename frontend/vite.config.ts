import react from '@vitejs/plugin-react';
import { configDefaults, defineConfig } from 'vitest/config';

/** Browser origin used by the dev server, Playwright and the E2E CORS allow-list. */
export const DEV_SERVER_PORT = 15173;

export default defineConfig({
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    port: DEV_SERVER_PORT,
    strictPort: true,
  },
  preview: {
    host: '127.0.0.1',
    port: DEV_SERVER_PORT,
    strictPort: true,
  },
  build: {
    outDir: 'dist',
    sourcemap: true,
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.ts'],
    // Playwright owns e2e/; Vitest must not collect those specs.
    exclude: [...configDefaults.exclude, 'e2e/**'],
    css: true,
    // MSW and the generated client need a deterministic API base outside Vite modes.
    env: {
      VITE_API_URL: 'http://127.0.0.1:8000',
    },
    restoreMocks: true,
    clearMocks: true,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html'],
      include: ['src/**/*.{ts,tsx}'],
      exclude: [
        'src/**/*.module.scss',
        'src/redux/api/kmsApi.generated.ts',
        'src/test/**',
        'src/vite-env.d.ts',
        'src/main.tsx',
      ],
    },
  },
});
