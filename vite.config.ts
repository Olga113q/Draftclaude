import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { viteSingleFile } from 'vite-plugin-singlefile';

// Сборка в один index.html: его можно открыть локально, выложить на любой хостинг или GitHub Pages.
export default defineConfig({
  base: './',
  plugins: [react(), viteSingleFile()],
  // Время сборки — видно на странице «Данные», чтобы понять, открыта ли свежая версия
  define: { __BUILD_TIME__: JSON.stringify(new Date().toISOString()) },
});
