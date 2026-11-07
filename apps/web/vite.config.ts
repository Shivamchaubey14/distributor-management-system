import { fileURLToPath, URL } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  server: {
    port: 5173,
    strictPort: false,
    // With the live API (pnpm dev:live) the app calls /api/v1 on its own origin, as in production.
    proxy: { '/api': { target: 'http://127.0.0.1:4000', changeOrigin: false } },
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    // Playwright owns e2e/; Vitest runs the unit and flow tests under src/.
    include: ['src/**/*.test.{ts,tsx}'],
    css: false,
    // Whole-app flow tests drive many screens; the dev laptop is slow under parallel load.
    testTimeout: 20_000,
  },
});
