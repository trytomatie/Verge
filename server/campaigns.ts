// Campaigns on disk: list, create (empty or from a template), duplicate, export/import and delete.
// A campaign is a seed (<seeds>/<id>/campaign.json + its files) and/or a save (saves/<id>/state.json +
// uploads). Seeds are built-in (campaigns/, in git, shipped) or custom (campaigns-custom/ or the app's
// data folder: the DM's own, never in git or the installer; a built-in id wins). New, duplicated and
// imported campaigns are saves only, with the files they need copied in. Switching the running table is
// app.ts's job (it owns the saver and sockets).
import fs from 'node:fs';
import path from 'node:path';
import type { GameState } from '../shared/types.ts';
import { campaignDir, migrate, ROOT } from './store.ts';

export interface CampaignInfo {
  id: string;
  name: string;
  seed: boolean; // has a seed, built-in or custom (deleting only drops the save)
  builtIn: boolean; // its seed is a built-in one (else custom: a custom seed or only a save)
  saved: boolean; // has a save
  backup?: number; // when the newest backup of its save was made (ms): a Reset keeps the old save, Restore brings it back
}
/** Export format: the state and every file the campaign serves under /c/ (base64), in one JSON. */
export interface CampaignExport {
  format: 'verge-campaign';
  v: 1;
  state: GameState;
  files: Record<string, string>;
}

const ID = /^[a-z0-9][a-z0-9-]{0,59}$/;
/** Old saves a Reset keeps per campaign (saves/.backups/<id>/<ms>/, the whole save folder with its history). */
export const BACKUPS_KEEP = 3;
const SKIP = new Set(['campaign.json', 'state.json', 'state.json.tmp', 'history']);
export const slug = (name: string) =>
  name.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'campaign';

/** A campaign with nothing in it but one blank scene. Players may create characters: there are none to pick yet,
 *  so with it off the first player to join would be stuck (the DM can switch it off in Settings). */
export function emptyState(id: string, name: string): GameState {
  return {
    v: 1,
    campaign: { id, name },
    settings: { creativeCharges: 2, aiRole: 'off', dmCalcs: false, animMs: 280, allowCreate: true },
    activeScene: 's1',
    scenes: { s1: { id: 's1', name: 'Start', grid: { size: 120, offsetX: 0, offsetY: 0, feet: 5, cols: 20, rows: 15 }, tokens: {} } },
    characters: {},
    library: {},
    players: {},
    combat: null,
    log: [],
    queue: [],
    logN: 0,
  };
}

/** A template's state as a new game: no players, log, queue or fight. */
function fresh(s: GameState) {
  s.players = {};
  s.log = [];
  s.logN = 0;
  s.queue = [];
  s.combat = null;
  s.talk = null;
  s.narration = undefined;
  s.requests = undefined;
  s.chat = undefined;
  s.asks = undefined;
  s.jobs = undefined;
  s.pace = undefined; // the pacing meter counts this game's log (server/dmtools.ts)
  s.hints = undefined; // player hints belong to the players, who are gone too
  s.settings.allowNames = undefined;
  for (const c of Object.values(s.characters)) delete c.player;
}

/** Every file under dir (relative, forward slashes), skipping the state files and history. */
function filesIn(dir: string, rel = ''): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(d => {
    if (!rel && SKIP.has(d.name)) return [];
    const r = rel ? `${rel}/${d.name}` : d.name;
    return d.isDirectory() ? filesIn(path.join(dir, d.name), r) : [r];
  });
}

export function campaignStore(savesDir: string, seedsDir = path.join(ROOT, 'campaigns'), customDir?: string) {
  const custom = customDir && path.resolve(customDir) !== path.resolve(seedsDir) ? customDir : undefined;
  const seeds = custom ? [seedsDir, custom] : [seedsDir];
  const isBuiltIn = (id: string) => fs.existsSync(path.join(seedsDir, id, 'campaign.json'));
  const seedOf = (id: string) => campaignDir(id, seeds);
  const clashes = new Set<string>();
  const saveOf = (id: string) => path.join(savesDir, id);
  const hasSeed = (id: string) => fs.existsSync(path.join(seedOf(id), 'campaign.json'));
  const hasSave = (id: string) => fs.existsSync(path.join(saveOf(id), 'state.json'));
  const exists = (id: string) => ID.test(id) && (hasSeed(id) || hasSave(id));
  const read = (id: string): GameState =>
    migrate(JSON.parse(fs.readFileSync(hasSave(id) ? path.join(saveOf(id), 'state.json') : path.join(seedOf(id), 'campaign.json'), 'utf8')));
  const dirs = (d: string) => (fs.existsSync(d) ? fs.readdirSync(d) : []);
  // backups: saves/.backups/<id>/<ms>/ (a dot folder, so never listed as a campaign), newest last
  const backupsOf = (id: string) => path.join(savesDir, '.backups', id);
  const backups = (id: string) => dirs(backupsOf(id)).filter(f => /^\d+$/.test(f)).sort((a, b) => Number(a) - Number(b));
  /** Moves the save folder into the backups (dropping the oldest beyond BACKUPS_KEEP). */
  function backUp(id: string) {
    const dir = backupsOf(id);
    fs.mkdirSync(dir, { recursive: true });
    const last = Number(backups(id).at(-1) || 0);
    fs.renameSync(saveOf(id), path.join(dir, String(Math.max(Date.now(), last + 1))));
    const all = backups(id);
    for (const f of all.slice(0, Math.max(0, all.length - BACKUPS_KEEP))) fs.rmSync(path.join(dir, f), { recursive: true, force: true });
  }

  function freeId(name: string) {
    const base = slug(name);
    let id = base;
    for (let n = 2; exists(id) || fs.existsSync(saveOf(id)); n++) id = `${base}-${n}`;
    return id;
  }

  /** Writes a new save: copies the files of `from` campaigns (seed, then save), then the state. */
  function write(id: string, name: string, s: GameState, from: string[]) {
    const dir = saveOf(id);
    fs.mkdirSync(dir, { recursive: true });
    for (const src of from)
      for (const base of [seedOf(src), saveOf(src)])
        for (const f of filesIn(base)) {
          fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
          fs.copyFileSync(path.join(base, f), path.join(dir, f));
        }
    s.campaign = { id, name };
    fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify(s));
    return { id };
  }

  const cleanName = (n: unknown) => String(n ?? '').trim().slice(0, 60);

  return {
    exists,
    read,
    list(): CampaignInfo[] {
      const ids = [...new Set([...dirs(seedsDir), ...(custom ? dirs(custom) : []), ...dirs(savesDir)])].filter(exists).sort();
      return ids.map(id => {
        const builtIn = isBuiltIn(id);
        if (builtIn && custom && fs.existsSync(path.join(custom, id, 'campaign.json')) && !clashes.has(id)) {
          clashes.add(id);
          console.warn(`[campaigns] "${id}" is both a built-in and a custom campaign: the built-in one is used, ${path.join(custom, id)} is ignored`);
        }
        let name = id;
        try {
          name = read(id).campaign.name || id;
        } catch {}
        const last = backups(id).at(-1);
        return { id, name, seed: hasSeed(id), builtIn, saved: hasSave(id), ...(last ? { backup: Number(last) } : {}) };
      });
    },

    /** A new campaign: empty, or a fresh copy of a template campaign (its scenes, characters, library, files). */
    create(rawName: unknown, template?: string): { id: string } | string {
      const name = cleanName(rawName);
      if (!name) return 'Give the campaign a name';
      if (!template) return write(freeId(name), name, emptyState('', name), []);
      if (!exists(template)) return `No campaign "${template}"`;
      const s = read(template);
      fresh(s);
      return write(freeId(name), name, s, [template]);
    },

    /** A full copy (players, log and all) under a new name. */
    duplicate(src: string, rawName?: unknown): { id: string } | string {
      if (!exists(src)) return `No campaign "${src}"`;
      const s = read(src);
      const name = cleanName(rawName) || `${s.campaign.name} (copy)`;
      return write(freeId(name), name, s, [src]);
    },

    /** Deletes a save. Never the running campaign. A campaign with a seed is reset: it starts fresh next time and
     *  its old save (with its history) is kept as a backup that `restore` brings back. */
    remove(id: string, active: string): { reset: boolean } | string {
      if (id === active) return 'Switch to another campaign before deleting this one';
      if (!exists(id)) return `No campaign "${id}"`;
      if (!hasSave(id)) return isBuiltIn(id) ? 'A built-in campaign without a save: nothing to delete' : 'A custom campaign without a save: remove its folder to delete it';
      if (hasSeed(id)) {
        backUp(id);
        return { reset: true };
      }
      fs.rmSync(saveOf(id), { recursive: true, force: true });
      return { reset: false };
    },

    /** Brings back the newest backup of a reset campaign. The save it replaces becomes a backup itself, so a restore
     *  can be undone the same way. Never the running campaign (its state is in memory). */
    restore(id: string, active: string): { id: string } | string {
      if (id === active) return 'Switch to another campaign before restoring this one';
      if (!ID.test(id)) return `No campaign "${id}"`;
      const last = backups(id).at(-1);
      if (!last) return 'This campaign has no backup';
      const from = path.join(backupsOf(id), last);
      if (fs.existsSync(saveOf(id))) backUp(id);
      fs.renameSync(from, saveOf(id));
      return { id };
    },

    exportOf(id: string): CampaignExport | string {
      if (!exists(id)) return `No campaign "${id}"`;
      const files: Record<string, string> = {};
      for (const base of [seedOf(id), saveOf(id)]) for (const f of filesIn(base)) files[f] = fs.readFileSync(path.join(base, f)).toString('base64');
      return { format: 'verge-campaign', v: 1, state: read(id), files };
    },

    importFrom(data: unknown, rawName?: unknown): { id: string } | string {
      const d = data as Partial<CampaignExport> | null;
      const s = d?.state;
      if (d?.format !== 'verge-campaign' || !s || typeof s.scenes !== 'object' || typeof s.characters !== 'object' || !s.settings) return 'Not a Verge campaign export';
      const name = cleanName(rawName) || cleanName(s.campaign?.name) || 'Imported';
      const id = freeId(name);
      const dir = saveOf(id);
      for (const [rel, b64] of Object.entries(d.files || {})) {
        const file = path.resolve(dir, '.' + path.posix.normalize('/' + rel));
        if (!file.startsWith(path.resolve(dir) + path.sep) || SKIP.has(rel.split('/')[0])) continue; // nothing outside, no state files
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, Buffer.from(String(b64), 'base64'));
      }
      return write(id, name, migrate(s), []);
    },
  };
}
export type CampaignStore = ReturnType<typeof campaignStore>;
