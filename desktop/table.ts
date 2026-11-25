// The Windows app's table: what the launcher shows before a game (campaigns, folders) and starting/stopping
// the server (server/app.ts) when the DM wants to play. No Electron in here, so tests run it under plain Node.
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
  port?: number;
}

/** What the launcher page gets: no passwords, keys or tokens. */
export interface LauncherInfo {
  lang: string;
  campaigns: { id: string; name: string }[];
  active: string;
  running: boolean;
  dataDir: string;
  configFile: string;
}

export type StartResult = { ok: true; url: string } | { ok: false; title: string; error: string };

/** The campaign the config file names (the last one played), without creating or rewriting the file. */
export function configuredCampaign(configFile: string): string {
  try {
    const c = JSON.parse(fs.readFileSync(configFile, 'utf8')).campaign;
    if (typeof c === 'string' && c) return c;
  } catch {}
  return 'guild-of-last-resort';
}

export function tableControl(o: TableOptions) {
  const builtInDir = path.join(o.resources, 'campaigns');
  const store = () => campaignStore(o.data.savesDir, builtInDir, o.data.customCampaignsDir);
  let verge: Verge | null = null;
  let busy: Promise<unknown> | null = null; // a start or stop in progress

  function info(): LauncherInfo {
    const campaigns = store().list().map(c => ({ id: c.id, name: c.name }));
    const want = verge ? verge.campaigns.active() : configuredCampaign(o.data.configFile);
    const active = campaigns.some(c => c.id === want) ? want : campaigns[0]?.id || want;
    return { lang: getLang(), campaigns, active, running: !!verge, dataDir: o.data.dir, configFile: o.data.configFile };
  }

  async function doStart(campaign?: string): Promise<StartResult> {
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
        port: o.port,
        campaign,
      });
    } catch (err) {
      const e = err as NodeJS.ErrnoException & { port?: number };
      if (e?.code === 'EADDRINUSE') return { ok: false, title: t('desk.port.title', { port: e.port ?? '' }), error: t('desk.port.text', { port: e.port ?? '', file: o.data.configFile }) };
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

  /** One start or stop at a time: a second click waits for the first one. */
  const serial = <T>(f: () => Promise<T>): Promise<T> => {
    const next = (busy || Promise.resolve()).catch(() => {}).then(f);
    busy = next;
    return next;
  };

  return {
    info,
    /** The running server, or null while the launcher waits. */
    get verge() {
      return verge;
    },
    start: (campaign?: string) => serial(() => doStart(campaign)),
    /** Saves the game and closes the port (nothing when no table runs). */
    stop: () => serial(doStop),
  };
}

export type TableControl = ReturnType<typeof tableControl>;
