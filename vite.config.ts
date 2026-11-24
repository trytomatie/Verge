import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const page = (f: string) => fileURLToPath(new URL(`./client/${f}`, import.meta.url));

// The server runs Vite in middleware mode in dev (one process, one port); `npm run build` writes dist/.
// Pages: the app (index.html) and the OBS overlay for streaming (overlay.html, served at /overlay).
export default defineConfig({
  root: 'client',
  publicDir: false,
  plugins: [react()],
  build: { outDir: '../dist', emptyOutDir: true, rollupOptions: { input: { main: page('index.html'), overlay: page('overlay.html') } } },
});
