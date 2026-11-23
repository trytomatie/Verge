// Bundles the Windows app's main process (desktop/main.ts + the whole server) into desktop/dist/main.mjs
// with esbuild, so the packaged app runs plain JavaScript (no .ts files, no node_modules in the installer).
// `node desktop/build.ts`
import path from 'node:path';
import { build, type BuildOptions } from 'esbuild';

/** The esbuild settings for a Node-side bundle (also used by the smoke test). */
export const bundleOptions = (entry: string, outfile: string): BuildOptions => ({
  entryPoints: [entry],
  outfile,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node24',
  // electron is the runtime; vite is only loaded with --dev; ws's optional native speed-ups; sharp (map
  // pictures for the AI, server/mapview.ts) is native: shipped as node_modules and unpacked from the asar
  external: ['electron', 'vite', 'bufferutil', 'utf-8-validate', 'sharp'],
  // CommonJS packages inside an ES module bundle still call require() for Node's built-ins
  banner: { js: "import { createRequire as __vergeRequire } from 'node:module'; const require = __vergeRequire(import.meta.url);" },
  logLevel: 'warning',
});

if (import.meta.main) {
  const root = path.resolve(import.meta.dirname, '..');
  await build(bundleOptions(path.join(root, 'desktop/main.ts'), path.join(root, 'desktop/dist/main.mjs')));
  console.log('desktop/dist/main.mjs');
}
