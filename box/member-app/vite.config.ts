import { defineConfig } from 'vite';

export default defineConfig({
  base: '/member/',
  build: { outDir: '../web/member', emptyOutDir: false, target: 'es2022' },
});
