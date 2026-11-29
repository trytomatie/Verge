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
  states?: number; // how many save states it has (not counting a seed's Start)
}
/** A save state: a copy of a campaign's game (state.json) to load again later. `start` = a seed campaign's
 *  beginning (not a file: the seed as a fresh game). `auto` = made by itself before a load (kept AUTO_KEEP). */
export interface SaveState {
  id: string;
  name: string;
  t: number; // ms, when it was saved (0 for start)
  auto?: boolean;
  start?: boolean;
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
/** Save states per campaign (saves/.states/<id>/: <state id>.json + index.json): the DM's own, and the automatic
 *  ones made before a load (only the newest AUTO_KEEP of those). */
export const STATES_MAX = 50;
export const AUTO_KEEP = 5;
const STATE_ID = /^\d{1,16}$/;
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
  s.jobs = undefined;
  s.asks = undefined;
  s.pace = undefined; // the pacing meter counts this game's log (server/dmtools.ts)
  s.hints = undefined; // player hints belong to the players, who are gone too
  s.settings.allowNames = undefined;
  for (const c of Object.values(s.characters)) (delete c.player, delete c.kept);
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
  const nameOf = (id: string) => {
    try {
      return read(id).campaign.name || id;
    } catch {
      return id;
    }
  };

  // save states: saves/.states/<id>/ (a dot folder: never listed as a campaign; only state.json is kept, the
  // uploaded files stay in the save, so a state is small)
  const statesDir = (id: string) => path.join(savesDir, '.states', id);
  const stateIndex = (id: string): SaveState[] => {
    try {
      const raw = JSON.parse(fs.readFileSync(path.join(statesDir(id), 'index.json'), 'utf8'));
      return (Array.isArray(raw) ? raw : []).filter(x => x && STATE_ID.test(String(x.id)) && fs.existsSync(path.join(statesDir(id), `${x.id}.json`)));
    } catch {
      return [];
    }
  };
  const writeIndex = (id: string, list: SaveState[]) => {
    fs.mkdirSync(statesDir(id), { recursive: true });
    fs.writeFileSync(path.join(statesDir(id), 'index.json'), JSON.stringify(list, null, 1));
  };
  /** Keeps a copy of this game as a save state; auto ones beyond AUTO_KEEP go, the oldest first. */
  function keepState(id: string, s: GameState, rawName: unknown, auto = false): SaveState | string {
    const list = stateIndex(id);
    const name = cleanName(rawName) || `Save ${list.filter(x => !x.auto).length + 1}`;
    if (!auto && list.filter(x => !x.auto).length >= STATES_MAX) return `This campaign has ${STATES_MAX} save states already: delete one first`;
    const last = Math.max(0, ...list.map(x => Number(x.id)));
    const st: SaveState = { id: String(Math.max(Date.now(), last + 1)), name, t: Date.now(), ...(auto ? { auto: true } : {}) };
    fs.mkdirSync(statesDir(id), { recursive: true });
    fs.writeFileSync(path.join(statesDir(id), `${st.id}.json`), JSON.stringify(s));
    list.push(st);
    const autos = list.filter(x => x.auto);
    for (const x of autos.slice(0, Math.max(0, autos.length - AUTO_KEEP))) {
      fs.rmSync(path.join(statesDir(id), `${x.id}.json`), { force: true });
      list.splice(list.indexOf(x), 1);
    }
    writeIndex(id, list);
    return st;
  }
  const stateName = (id: string, sid: string) => (sid === 'start' ? 'Start' : stateIndex(id).find(x => x.id === sid)?.name || sid);
  /** The game of a save state, ready to open: its campaign id and name the campaign's own. */
  function stateGame(id: string, sid: string): GameState | string {
    if (!exists(id)) return `No campaign "${id}"`;
    let s: GameState;
    if (sid === 'start') {
      if (!hasSeed(id)) return 'This campaign has no Start of its own (a copy keeps its first game as the "Start" save state)';
      s = migrate(JSON.parse(fs.readFileSync(path.join(seedOf(id), 'campaign.json'), 'utf8')));
      fresh(s);
    } else {
      if (!stateIndex(id).some(x => x.id === sid)) return 'No such save state';
      s = migrate(JSON.parse(fs.readFileSync(path.join(statesDir(id), `${sid}.json`), 'utf8')));
    }
    s.campaign = { id, name: nameOf(id) };
    return s;
  }
  /** A campaign made as a save (a copy, from a template, imported): its first game kept as the "Start" state. */
  function withStart(r: { id: string }): { id: string } {
    keepState(r.id, read(r.id), 'Start');
    return r;
  }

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
        const n = stateIndex(id).length;
        return { id, name, seed: hasSeed(id), builtIn, saved: hasSave(id), ...(last ? { backup: Number(last) } : {}), ...(n ? { states: n } : {}) };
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
      return withStart(write(freeId(name), name, s, [template]));
    },

    /** A full copy (players, log and all) under a new name. */
    duplicate(src: string, rawName?: unknown): { id: string } | string {
      if (!exists(src)) return `No campaign "${src}"`;
      const s = read(src);
      const name = cleanName(rawName) || `${s.campaign.name} (copy)`;
      return withStart(write(freeId(name), name, s, [src]));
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
      fs.rmSync(statesDir(id), { recursive: true, force: true }); // its save states go with it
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
      return withStart(write(id, name, migrate(s), []));
    },

    /** A seed campaign's own game (campaign.json, never its save): what "add what's new" (server/pull.ts) reads. */
    seedGame(id: string): GameState | string {
      if (!ID.test(id) || !hasSeed(id)) return `No campaign "${id}" with a seed`;
      return migrate(JSON.parse(fs.readFileSync(path.join(seedOf(id), 'campaign.json'), 'utf8')));
    },
    /** The seed files of `from` the save of `to` lacks, or holds an older copy of (the seed was changed after the
     *  copy was made). From a campaign's own seed nothing is copied: /c/ serves the seed first anyway. dryRun
     *  only lists them. A replaced file goes to saves/.backups/<to>/pull-<ms>/ first; the sprite list is merged
     *  (the save's own sprites stay). */
    pullFiles(from: string, to: string, dryRun = false): string[] {
      if (from === to || !hasSeed(from)) return [];
      const src = seedOf(from), dst = saveOf(to), stamp = Date.now(), out: string[] = [];
      for (const f of filesIn(src)) {
        if (f.endsWith('.md') && !['bible.md', 'dm-notes.md', 'outline.md', 'art-list.md'].includes(f)) continue; // the DM's own notes stay
        const a = path.join(src, f), b = path.join(dst, f);
        const has = fs.existsSync(b);
        if (has && fs.statSync(b).mtimeMs >= fs.statSync(a).mtimeMs) continue;
        out.push(f);
        if (dryRun) continue;
        fs.mkdirSync(path.dirname(b), { recursive: true });
        if (has && f === 'sprites/index.json') {
          try {
            const mine = JSON.parse(fs.readFileSync(b, 'utf8')) as { id: string }[], theirs = JSON.parse(fs.readFileSync(a, 'utf8')) as { id: string }[];
            fs.writeFileSync(b, JSON.stringify([...theirs, ...mine.filter(m => !theirs.some(t => t.id === m.id))], null, 1));
            continue;
          } catch {} // not a list: copied over like any file
        }
        if (has) {
          const bak = path.join(backupsOf(to), `pull-${stamp}`, f);
          fs.mkdirSync(path.dirname(bak), { recursive: true });
          fs.copyFileSync(b, bak);
        }
        fs.copyFileSync(a, b);
      }
      return out;
    },

    /** Its save states, newest first; a seed campaign's Start (the seed as a fresh game) last. */
    states(id: string): SaveState[] | string {
      if (!exists(id)) return `No campaign "${id}"`;
      const list = stateIndex(id).sort((a, b) => b.t - a.t);
      return hasSeed(id) ? [...list, { id: 'start', name: 'Start', t: 0, start: true }] : list;
    },
    /** Keeps this game (the open campaign's live game, from app.ts; else the campaign's save) as a save state. */
    saveState(id: string, rawName: unknown, live?: GameState): SaveState | string {
      if (!exists(id)) return `No campaign "${id}"`;
      return keepState(id, live ?? read(id), rawName);
    },
    stateGame,
    /** Loads a save state into a campaign that is not open: its current game becomes an automatic save state first. */
    loadState(id: string, sid: string, active: string): { id: string } | string {
      if (id === active) return 'The open campaign loads through the table (app.ts)';
      const s = stateGame(id, sid);
      if (typeof s === 'string') return s;
      if (hasSave(id)) {
        const kept = keepState(id, read(id), `Before loading "${stateName(id, sid)}"`, true);
        if (typeof kept === 'string') return kept;
      }
      fs.mkdirSync(saveOf(id), { recursive: true });
      fs.writeFileSync(path.join(saveOf(id), 'state.json'), JSON.stringify(s));
      return { id };
    },
    /** Before the open campaign loads a state (app.ts): its game now, as an automatic save state. */
    keepBeforeLoad(id: string, live: GameState, sid: string): SaveState | string {
      return keepState(id, live, `Before loading "${stateName(id, sid)}"`, true);
    },
    renameState(id: string, sid: string, rawName: unknown): { id: string } | string {
      const name = cleanName(rawName);
      if (!name) return 'Give the save state a name';
      const list = stateIndex(id), st = list.find(x => x.id === sid);
      if (!st) return 'No such save state';
      st.name = name;
      delete st.auto; // named by the DM: kept like their own
      writeIndex(id, list);
      return { id: sid };
    },
    deleteState(id: string, sid: string): { id: string } | string {
      const list = stateIndex(id), st = list.find(x => x.id === sid);
      if (!st) return sid === 'start' ? 'The Start of a campaign stays' : 'No such save state';
      fs.rmSync(path.join(statesDir(id), `${sid}.json`), { force: true });
      writeIndex(id, list.filter(x => x !== st));
      return { id: sid };
    },
  };
}
export type CampaignStore = ReturnType<typeof campaignStore>;
