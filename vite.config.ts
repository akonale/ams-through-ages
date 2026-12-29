import { defineConfig } from 'vite';
import { fillMadePage } from './made/fill';

export default defineConfig({
  // Relative paths, so the build works from any folder on a static host.
  base: './',
  plugins: [
    {
      name: 'fill-made-page',
      transformIndexHtml: {
        order: 'pre',
        handler: (html, { filename }) =>
          filename.endsWith('how-it-was-made.html') ? fillMadePage(html) : html,
      },
    },
  ],
  // MapLibre loads its worker as an ES module.
  worker: { format: 'es' },
  build: {
    // MapLibre alone is about 1 MB before compression.
    chunkSizeWarningLimit: 1500,
    rolldownOptions: { input: ['index.html', 'how-it-was-made.html'] },
  },
});
