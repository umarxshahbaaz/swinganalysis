import { defineConfig } from 'vite';

// `base: './'` keeps asset paths relative, so the built `dist/` folder works
// from any static host (GitHub Pages, Netlify, a local folder server).
export default defineConfig({
  base: './',
});
