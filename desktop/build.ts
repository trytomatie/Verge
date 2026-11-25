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
  // minified so the shipped app isn't casually readable or editable (no runtime cost). keepNames: code that
  // reads a function's or class's name still sees the real one. The source map stays next to the bundle for
  // reading crash stacks; electron-builder.json ships main.mjs only, never the .map (and 'external' adds no
  // sourceMappingURL comment pointing at it).
  minify: true,
  keepNames: true,
  legalComments: 'none',
  sourcemap: 'external',
  logLevel: 'warning',
});

if (import.meta.main) {
  const root = path.resolve(import.meta.dirname, '..');
  await build(bundleOptions(path.join(root, 'desktop/main.ts'), path.join(root, 'desktop/dist/main.mjs')));
  // the launcher window's preload: sandboxed, so CommonJS, and only electron (provided) is loaded
  await build({ entryPoints: [path.join(root, 'desktop/preload.ts')], outfile: path.join(root, 'desktop/dist/preload.cjs'), bundle: true, platform: 'node', format: 'cjs', target: 'node22', external: ['electron'], minify: true, logLevel: 'warning' });
  console.log('desktop/dist/main.mjs, desktop/dist/preload.cjs');
}
