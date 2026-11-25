// What the installer may ship: only the built-in campaign seeds in SEEDS, never other campaigns (custom ones
// in campaigns-custom/, or a stray folder in campaigns/), their sprites, saves or a verge.config.json.
// Checked on desktop/electron-builder.json (tests) and on the built app (`npm run dist` runs this after electron-builder; it fails the build).
// `node desktop/check-package.ts [resources dir]`   (default desktop/release/win-unpacked/resources)
import fs from 'node:fs';
import path from 'node:path';

/** The campaign seeds the installer ships. Add one here AND as its own extraResources entry. */
export const SEEDS = ['guild-of-last-resort'];
/** The node_modules the app ships (esbuild leaves them out of the bundle): sharp and what it loads at runtime. */
export const NATIVE = ['sharp', '@img', 'detect-libc', 'semver'];

interface Entry {
  from: string;
  to: string;
}

/** Problems in the electron-builder config: anything taken from campaigns/ that isn't exactly one allowed
 *  seed folder, anything from saves/, the config file, or a glob. */
export function configProblems(cfg: { extraResources?: Entry[]; files?: string[] }): string[] {
  const out: string[] = [];
  const norm = (p: string) => p.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/$/, '');
  for (const e of cfg.extraResources || []) {
    const from = norm(e.from);
    if (/[*?{}[\]!]/.test(from)) out.push(`glob in extraResources: ${e.from}`);
    if (from === 'campaigns' || from.startsWith('campaigns/')) {
      const id = from.slice('campaigns/'.length);
      if (!SEEDS.includes(id)) out.push(`campaign not in the allowlist: ${e.from}`);
      else if (norm(e.to) !== `app-files/campaigns/${id}`) out.push(`seed ${id} goes to ${e.to}, not app-files/campaigns/${id}`);
    }
    if (from.startsWith('campaigns-custom')) out.push(`custom campaigns never ship: ${e.from}`);
    if (from === 'saves' || from.startsWith('saves/') || from.endsWith('verge.config.json')) out.push(`private data in extraResources: ${e.from}`);
  }
  // the bundle, the launcher's preload, package.json and the native image library with its runtime dependencies (NATIVE)
  for (const f of cfg.files || []) if (!f.startsWith('!') && !/^(desktop\/dist\/main\.mjs|desktop\/dist\/preload\.cjs|package\.json)$/.test(f) && !NATIVE.some(m => f === `node_modules/${m}/**/*`)) out.push(`unexpected app file pattern: ${f}`);
  return out;
}

/** Problems in a built app's resources folder: campaigns outside SEEDS, custom campaigns, saves, a config file,
 *  and any file or folder named like a custom campaign or one of its sprites (`custom`, see customNames). */
export function packagedProblems(resources: string, custom: string[] = []): string[] {
  const out: string[] = [];
  const camps = path.join(resources, 'app-files', 'campaigns');
  if (fs.existsSync(camps)) for (const id of fs.readdirSync(camps)) if (!SEEDS.includes(id)) out.push(`campaign not in the allowlist: ${id}`);
  const walk = (dir: string) => {
    for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, d.name);
      if (custom.includes(d.name.replace(/.[^.]*$/, ''))) out.push(`custom campaign file: ${path.relative(resources, p)}`);
      else if (d.name === 'verge.config.json' || (d.isDirectory() && (d.name === 'saves' || d.name === 'campaigns-custom'))) out.push(`private data: ${path.relative(resources, p)}`);
      else if (d.isDirectory()) walk(p);
    }
  };
  walk(resources);
  return out;
}

/** The ids of the custom campaigns in `dir` and of the sprites they bring (<id>/sprites/index.json). */
export function customNames(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).flatMap(id => {
    let sprites: { id?: unknown }[] = [];
    try {
      sprites = JSON.parse(fs.readFileSync(path.join(dir, id, 'sprites', 'index.json'), 'utf8'));
    } catch {}
    return [id, ...(Array.isArray(sprites) ? sprites.map(x => String(x?.id)) : [])];
  });
}

if (import.meta.main) {
  const root = path.resolve(import.meta.dirname, '..');
  const cfg = JSON.parse(fs.readFileSync(path.join(root, 'desktop/electron-builder.json'), 'utf8'));
  const resources = path.resolve(process.argv[2] || path.join(root, 'desktop/release/win-unpacked/resources'));
  const problems = [...configProblems(cfg), ...(fs.existsSync(resources) ? packagedProblems(resources, customNames(path.join(root, 'campaigns-custom'))) : [`not built: ${resources}`])];
  if (problems.length) {
    console.error('Package check failed:\n  ' + problems.join('\n  '));
    process.exit(1);
  }
  console.log(`Package check: only ${SEEDS.join(', ')} shipped, no custom campaigns, saves or config`);
}
