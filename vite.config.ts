import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The server runs Vite in middleware mode in dev (one process, one port); `npm run build` writes dist/.
export default defineConfig({
  root: 'client',
  publicDir: false,
  plugins: [react()],
  build: { outDir: '../dist', emptyOutDir: true },
});
