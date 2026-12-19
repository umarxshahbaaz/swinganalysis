import { defineConfig } from 'vite';
import { resolve } from 'node:path';

// `base: './'` keeps asset paths relative, so the built `dist/` folder works
// from any static host (GitHub Pages, Netlify, a local folder server).
// Two pages: the swing analyzer (index.html) and the course tool (course.html).
export default defineConfig({
  base: './',
  build: {
    rollupOptions: {
      input: {
        main: resolve(import.meta.dirname, 'index.html'),
        course: resolve(import.meta.dirname, 'course.html'),
      },
    },
  },
});
