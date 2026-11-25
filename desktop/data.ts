// Where the Windows app keeps the DM's files: one data folder with verge.config.json, campaigns/ (the DM's
// custom campaigns, same shape as the built-in ones) and saves/, so Claude Code can work in it. Default
// %APPDATA%\Verge; the DM can pick another folder on the first start, and its path is remembered in
// location.json in Electron's own folder. The built-in campaigns ship with the app and are read from there.
// No Electron in here, so tests run it under plain Node.
import fs from 'node:fs';
import path from 'node:path';

export const CONFIG = 'verge.config.json';

export interface DataPaths {
  dir: string;
  configFile: string;
  customCampaignsDir: string; // the DM's own campaign seeds (never shipped)
  savesDir: string;
}

/** The files in a data folder. A Verge checkout (the repo) keeps its custom campaigns in campaigns-custom/
 *  (campaigns/ holds the built-in ones there), so that folder is used when it exists. */
export function dataPaths(dir: string): DataPaths {
  const repoCustom = path.join(dir, 'campaigns-custom');
  return {
    dir,
    configFile: path.join(dir, CONFIG),
    customCampaignsDir: fs.existsSync(repoCustom) ? repoCustom : path.join(dir, 'campaigns'),
    savesDir: path.join(dir, 'saves'),
  };
}

/** %APPDATA%\Verge (falls back to the home folder when APPDATA isn't set). */
export function defaultDataDir(env: NodeJS.ProcessEnv = process.env, home = ''): string {
  return path.join(env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'Verge');
}

/** The data folder remembered in location.json, or null on the first start (or when it's gone). */
export function readLocation(file: string): string | null {
  try {
    const dir = JSON.parse(fs.readFileSync(file, 'utf8')).dataDir;
    return typeof dir === 'string' && dir && fs.existsSync(dir) ? dir : null;
  } catch {
    return null;
  }
}

export function writeLocation(file: string, dataDir: string) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ dataDir }, null, 2) + '\n');
}

/** Does this folder already hold a Verge table (a config, campaigns or saves)? */
export function isVergeFolder(dir: string): boolean {
  return [CONFIG, 'saves', 'campaigns', 'campaigns-custom'].some(f => fs.existsSync(path.join(dir, f)));
}

/** Copies an existing table (e.g. the repo) into the data folder: verge.config.json (so passwords, DM key
 *  and AI token stay the same), its custom campaigns (campaigns-custom/, and campaigns/ minus the built-in
 *  ids) and each save. Nothing that is already there is overwritten. Returns what was copied
 *  ("verge.config.json", "campaigns/<id>", "saves/<id>"), or why nothing was: 'same' (that is the data
 *  folder), 'empty' (no Verge table there). */
export function importTable(fromDir: string, toDir: string, builtIn: string[] = []): string[] | 'same' | 'empty' {
  const from = path.resolve(fromDir);
  const to = dataPaths(path.resolve(toDir));
  if (from.toLowerCase() === to.dir.toLowerCase()) return 'same';
  if (!isVergeFolder(from)) return 'empty';
  const done: string[] = [];
  fs.mkdirSync(to.dir, { recursive: true });
  const cfg = path.join(from, CONFIG);
  if (fs.existsSync(cfg) && !fs.existsSync(to.configFile)) {
    JSON.parse(fs.readFileSync(cfg, 'utf8')); // refuse a broken file before copying it
    fs.copyFileSync(cfg, to.configFile);
    done.push(CONFIG);
  }
  for (const src of ['campaigns-custom', 'campaigns'])
    for (const id of copyMissing(path.join(from, src), to.customCampaignsDir, builtIn)) done.push(`campaigns/${id}`);
  for (const id of copyMissing(path.join(from, 'saves'), to.savesDir)) done.push(`saves/${id}`);
  return done;
}

/** Copies each sub-folder of `from` that `to` doesn't have yet (and isn't in `skip`); returns their names. */
export function copyMissing(from: string, to: string, skip: string[] = []): string[] {
  if (!fs.existsSync(from)) return [];
  const out: string[] = [];
  for (const d of fs.readdirSync(from, { withFileTypes: true })) {
    if (!d.isDirectory() || skip.includes(d.name) || fs.existsSync(path.join(to, d.name))) continue;
    fs.cpSync(path.join(from, d.name), path.join(to, d.name), { recursive: true });
    out.push(d.name);
  }
  return out;
}

/** Makes sure the data folder and its custom campaigns and saves folders exist. */
export function prepareDataDir(dir: string): DataPaths {
  const p = dataPaths(dir);
  fs.mkdirSync(p.savesDir, { recursive: true });
  fs.mkdirSync(p.customCampaignsDir, { recursive: true });
  return p;
}

/** Window size and position, remembered between starts. */
export interface Bounds {
  x?: number;
  y?: number;
  width: number;
  height: number;
  maximized?: boolean;
}

export function readBounds(file: string): Bounds | null {
  try {
    const b = JSON.parse(fs.readFileSync(file, 'utf8'));
    return Number.isFinite(b.width) && Number.isFinite(b.height) && b.width >= 400 && b.height >= 300 ? b : null;
  } catch {
    return null;
  }
}

export function writeBounds(file: string, b: Bounds) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(b) + '\n');
}

/** Is at least 100x50 px of the window on one of the screens (work areas)? Else it opens centred. */
export function onScreen(b: Bounds, screens: { x: number; y: number; width: number; height: number }[]): boolean {
  if (b.x === undefined || b.y === undefined) return false;
  const { x, y } = b;
  return screens.some(s => Math.min(x + b.width, s.x + s.width) - Math.max(x, s.x) >= 100 && Math.min(y + b.height, s.y + s.height) - Math.max(y, s.y) >= 50);
}

/** Is this frame the table's own page (the DM screen at `base`, e.g. http://localhost:8090)? The DM screen's
 *  bridge calls (Open to players, Stop table) are answered only then: never for another site or a lookalike host. */
export function fromTable(frameUrl: string | undefined, base: string): boolean {
  return !!frameUrl && !!base && (frameUrl === base || frameUrl.startsWith(base + '/'));
}
