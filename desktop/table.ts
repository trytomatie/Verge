// The Windows app's table: what the launcher shows before a game (campaigns, port, folders) and starting/stopping
// the server (server/app.ts) when the DM wants to play, or to prepare (this PC only, curtain down, no players).
// No Electron in here, so tests run it under plain Node.
import fs from 'node:fs';
import path from 'node:path';
import { startServer, type Verge } from '../server/app.ts';
import { writeConfig } from '../server/auth.ts';
import { campaignStore } from '../server/campaigns.ts';
import { getLang, t } from '../shared/i18n/index.ts';
import type { DataPaths } from './data.ts';

export interface TableOptions {
  data: DataPaths;
  resources: string; // dist/, assets/ and campaigns/ (the built-in seeds)
  port?: number; // --port: wins over the config until the DM saves a port in the launcher
}

/** What the launcher page gets: no passwords, keys or tokens. */
export interface LauncherInfo {
  lang: string;
  campaigns: { id: string; name: string }[];
  active: string;
  port: number;
  mode: Mode;
  dataDir: string;
  configFile: string;
}

/** off: the launcher waits; prep: preparing (127.0.0.1 only, curtain down); live: open to players. */
export type Mode = 'off' | 'prep' | 'live';
/** code 'port': the port is taken or not allowed (the launcher opens its Advanced box at the Port field). */
export type StartResult = { ok: true; url: string } | { ok: false; title: string; error: string; code?: 'port' };
export type CreateResult = { ok: true; id: string } | { ok: false; error: string };

const DEFAULT_PORT = 8090; // server/auth.ts loadConfig

function readConfig(configFile: string): Record<string, unknown> {
  try {
    const c = JSON.parse(fs.readFileSync(configFile, 'utf8'));
    return c && typeof c === 'object' && !Array.isArray(c) ? c : {};
  } catch {
    return {};
  }
}

/** The campaign the config file names (the last one played), without creating or rewriting the file. */
export function configuredCampaign(configFile: string): string {
  const c = readConfig(configFile).campaign;
  return typeof c === 'string' && c ? c : 'guild-of-last-resort';
}

/** The port the config file names (8090 when it names none). */
export function configuredPort(configFile: string): number {
  const p = readConfig(configFile).port;
  return typeof p === 'number' && Number.isInteger(p) ? p : DEFAULT_PORT;
}

/** A port the DM may type: a whole number 1024-65535 (lower ones need admin rights on many systems). */
export const validPort = (p: unknown): p is number => typeof p === 'number' && Number.isInteger(p) && p >= 1024 && p <= 65535;

export function tableControl(o: TableOptions) {
  const builtInDir = path.join(o.resources, 'campaigns');
  const store = () => campaignStore(o.data.savesDir, builtInDir, o.data.customCampaignsDir);
  let verge: Verge | null = null;
  let portFlag = o.port;
  let busy: Promise<unknown> | null = null; // a start or stop in progress

  const mode = (): Mode => (!verge ? 'off' : verge.localOnly ? 'prep' : 'live');
  const port = () => portFlag ?? configuredPort(o.data.configFile);

  function info(): LauncherInfo {
    const campaigns = store().list().map(c => ({ id: c.id, name: c.name }));
    const want = verge ? verge.campaigns.active() : configuredCampaign(o.data.configFile);
    const active = campaigns.some(c => c.id === want) ? want : campaigns[0]?.id || want;
    return { lang: getLang(), campaigns, active, port: verge ? verge.port : port(), mode: mode(), dataDir: o.data.dir, configFile: o.data.configFile };
  }

  /** Saves the port in verge.config.json (atomic write); the next Start uses it. Returns an error text to refuse. */
  function setPort(p: unknown): string | null {
    if (!validPort(p)) return t('desk.launch.portBad');
    try {
      // a patch of what is there (passwords and keys stay); no file yet: just the port, the first start adds the rest
      writeConfig(o.data.configFile, { port: p }, fs.existsSync(o.data.configFile));
    } catch (e) {
      return String((e as Error)?.message || e);
    }
    portFlag = undefined;
    return null;
  }

  /** prepare: this PC only with the curtain down; otherwise the table opens to players with the curtain up (a
   *  Prepare session that was stopped without opening must not leave the next Start table behind a curtain). */
  async function doStart(campaign: string | undefined, prepare: boolean): Promise<StartResult> {
    if (verge) return { ok: true, url: verge.url };
    if (campaign && !store().exists(campaign)) return { ok: false, title: t('desk.fail.title'), error: `No campaign "${campaign}"` };
    try {
      verge = await startServer({
        root: o.resources,
        configFile: o.data.configFile,
        savesDir: o.data.savesDir,
        campaignsDir: builtInDir, // shipped with the app, read-only
        customCampaignsDir: o.data.customCampaignsDir,
        distDir: path.join(o.resources, 'dist'),
        assetsDir: path.join(o.resources, 'assets'),
        port: port(),
        campaign,
        localOnly: prepare,
        prep: prepare,
      });
    } catch (err) {
      const e = err as NodeJS.ErrnoException & { port?: number };
      if (e?.code === 'EADDRINUSE') return { ok: false, title: t('desk.port.title', { port: e.port ?? '' }), error: t('desk.port.text', { port: e.port ?? '' }), code: 'port' };
      return { ok: false, title: t('desk.fail.title'), error: String(e?.message || e) };
    }
    // the next launch preselects it (a switch inside the game writes it the same way)
    if (campaign)
      try {
        writeConfig(o.data.configFile, { campaign }, true);
      } catch (e) {
        console.error('[launcher] could not save the campaign:', e);
      }
    return { ok: true, url: verge.url };
  }

  async function doStop() {
    const v = verge;
    verge = null;
    await v?.stop(); // saves first
  }

  /** Preparing -> open to players: saves, stops and starts again on every network card, curtain up. */
  async function doOpen(): Promise<StartResult> {
    if (!verge) return { ok: false, title: t('desk.fail.title'), error: 'No table' };
    if (!verge.localOnly) return { ok: true, url: verge.url };
    const campaign = verge.campaigns.active();
    await doStop();
    return doStart(campaign, false);
  }

  /** One start or stop at a time: a second click waits for the first one. */
  const serial = <T>(f: () => Promise<T>): Promise<T> => {
    const next = (busy || Promise.resolve()).catch(() => {}).then(f);
    busy = next;
    return next;
  };

  /** "New campaign" in the launcher: an empty campaign (one blank scene) made by the campaign store, the same as
   *  the DM screen's Campaigns tab makes; the launcher then selects it. Works while no table runs. */
  function create(rawName: unknown): CreateResult {
    const name = String(rawName ?? '').trim();
    if (!name) return { ok: false, error: t('setup.launch.nameNeeded') };
    try {
      const r = store().create(name);
      return typeof r === 'string' ? { ok: false, error: r } : { ok: true, id: r.id };
    } catch (e) {
      return { ok: false, error: String((e as Error)?.message || e) };
    }
  }

  return {
    info,
    mode,
    setPort,
    create,
    /** The running server, or null while the launcher waits. */
    get verge() {
      return verge;
    },
    /** Starts the table for the players (prepare: false) or for preparing only (this PC, curtain down, no logins). */
    start: (campaign?: string, prepare = false) => serial(() => doStart(campaign, prepare)),
    openToPlayers: () => serial(doOpen),
    /** Saves the game and closes the port (nothing when no table runs). */
    stop: () => serial(doStop),
  };
}

export type TableControl = ReturnType<typeof tableControl>;
