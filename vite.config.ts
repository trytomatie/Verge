import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const page = (f: string) => fileURLToPath(new URL(`./client/${f}`, import.meta.url));

// The server runs Vite in middleware mode in dev (one process, one port); `npm run build` writes dist/.
// Pages: the app (index.html), the OBS overlay for streaming (overlay.html, served at /overlay) and the
// Windows app's launcher (launcher.html, loaded by desktop/main.ts before any server runs).
export default defineConfig({
  root: 'client',
  publicDir: false,
  plugins: [react()],
  // Dev serves files from disk to anyone who can reach the port (no login in front of Vite), so it may only
  // read what the client imports. The default would be the whole repo, config secrets and saves included.
  server: {
    fs: {
      strict: true,
      allow: ['client', 'shared', 'assets', 'node_modules'].map(d => fileURLToPath(new URL(`./${d}`, import.meta.url))),
      deny: ['.env', '.env.*', '*.{crt,pem,key}', '**/.git/**', '**/verge.config.json', '**/saves/**', '**/ai-seats.json', '**/players.json'],
    },
  },
  build: { outDir: '../dist', emptyOutDir: true, rollupOptions: { input: { main: page('index.html'), overlay: page('overlay.html'), launcher: page('launcher.html') } } },
});
