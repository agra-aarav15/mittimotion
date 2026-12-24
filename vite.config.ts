import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath, URL } from 'node:url';

export default defineConfig({
  // Packaged Electron builds load dist/index.html via file://, so every asset URL
  // must be relative; an absolute "/assets/..." base resolves to file:///C:/assets/...
  // on Windows and to the filesystem root on Linux (blank window).
  base: './',
  plugins: [react()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    host: '0.0.0.0',
    port: 5174,
    strictPort: true,
    allowedHosts: ['asus.tail4626fa.ts.net', 'localhost'],
    watch: {
      ignored: ['**/android/**', '**/release/**', '**/.git/**', '**/tests/fixtures/**', '**/tests/screenshots/**'],
    },
  },
  preview: {
    host: '0.0.0.0',
    port: 5174,
    strictPort: true,
    allowedHosts: ['asus.tail4626fa.ts.net', 'localhost'],
  },
  build: {
    target: 'es2022',
    outDir: 'dist',
    sourcemap: true,
  },
});
