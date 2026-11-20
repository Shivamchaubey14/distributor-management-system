import { defineConfig } from 'tsup';

/**
 * One file per process entry for production (ARCHITECTURE §1). The shared
 * workspace packages (@dms/*) are TypeScript source, so they are bundled in;
 * npm dependencies stay external and come from node_modules.
 */
export default defineConfig({
  entry: ['src/main.ts'],
  format: ['esm'],
  platform: 'node',
  target: 'node22',
  outDir: 'dist',
  clean: true,
  sourcemap: true,
  noExternal: [/^@dms\//],
});
