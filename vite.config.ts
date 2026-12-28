import { defineConfig } from 'vite';

export default defineConfig({
  // Relative paths, so the build works from any folder on a static host.
  base: './',
  // MapLibre loads its worker as an ES module.
  worker: { format: 'es' },
  // MapLibre alone is about 1 MB before compression.
  build: { chunkSizeWarningLimit: 1500 },
});
