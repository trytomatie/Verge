// Verge for Windows: Electron's main process runs the Verge server itself (server/app.ts), opens the DM
// screen already signed in (the DM cookie is set in the window's session, no key in a URL) and sits in the
// tray. Closing the window keeps the table running; Quit saves and stops it.
// Bundled by desktop/build.ts into desktop/dist/main.mjs. Test flags: --data <dir> (skips the first-start
// questions) and --port <n>.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { app, BrowserWindow, clipboard, dialog, Menu, screen, session, shell, Tray, type MenuItemConstructorOptions } from 'electron';
import { startServer, type Verge } from '../server/app.ts';
import { COOKIE } from '../server/auth.ts';
import { installCrashGuards } from '../server/crash.ts';
import { connectSteps } from '../shared/connect.ts';
import { setLang, t } from '../shared/i18n/index.ts';
import { dataPaths, defaultDataDir, importTable, onScreen, prepareDataDir, readBounds, readLocation, writeBounds, writeLocation, type DataPaths } from './data.ts';

const argv = process.argv;
const arg = (f: string) => (argv.includes(f) ? argv[argv.indexOf(f) + 1] : undefined);

// Electron's own files (cache, window size, where the data folder is) go to %LOCALAPPDATA%\Verge, so the
// data folder (%APPDATA%\Verge by default) holds only the DM's files.
app.setPath('userData', path.join(process.env.LOCALAPPDATA || app.getPath('appData'), 'Verge'));
const locationFile = path.join(app.getPath('userData'), 'location.json');
const boundsFile = path.join(app.getPath('userData'), 'window.json');
/** dist/, assets/, campaigns/ and the icon: next to the app when installed, the repo in `npm run app`. */
const resources = app.isPackaged ? path.join(process.resourcesPath, 'app-files') : app.getAppPath();
const builtInDir = path.join(resources, 'campaigns');
const iconFile = app.isPackaged ? path.join(resources, 'icon.ico') : path.join(resources, 'desktop/build/icon.ico');

let verge: Verge | null = null;
let data: DataPaths;
let win: BrowserWindow | null = null;
let tray: Tray | null = null;
let quitting = false;
let hintShown = false;

// errors nothing caught: logged and the game saved; an uncaught exception then says so and quits (server/crash.ts)
installCrashGuards(
  () => verge?.flush(),
  (code, err) => {
    dialog.showErrorBox(t('desk.fail.title'), String((err as Error)?.stack || err));
    app.exit(code);
  },
);

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => void showWindow());
  app.on('window-all-closed', () => {}); // the table keeps running in the tray
  app.on('before-quit', e => {
    if (quitting) return;
    e.preventDefault();
    void quit();
  });
  app.whenReady().then(boot, fail);
}

async function boot() {
  setLang(app.getLocale().slice(0, 2));
  const dir = arg('--data') ? path.resolve(arg('--data')!) : readLocation(locationFile) || (await firstStart());
  if (!dir) return quit();
  data = prepareDataDir(dir);
  try {
    verge = await startServer({
      root: resources,
      configFile: data.configFile,
      savesDir: data.savesDir,
      campaignsDir: builtInDir, // shipped with the app, read-only
      customCampaignsDir: data.customCampaignsDir,
      distDir: path.join(resources, 'dist'),
      assetsDir: path.join(resources, 'assets'),
      port: arg('--port') ? Number(arg('--port')) : undefined,
    });
  } catch (err) {
    const e = err as NodeJS.ErrnoException & { port?: number };
    if (e.code === 'EADDRINUSE') dialog.showErrorBox(t('desk.port.title', { port: e.port ?? '' }), t('desk.port.text', { port: e.port ?? '', file: data.configFile }));
    else dialog.showErrorBox(t('desk.fail.title'), String(e?.stack || e));
    return quit();
  }
  makeTray();
  await showWindow();
}

function fail(err: unknown) {
  dialog.showErrorBox(t('desk.fail.title'), String((err as Error)?.stack || err));
  void quit();
}

/* ------------------------------------------------------------------- first start */

const ask = (o: Electron.MessageBoxOptions) => dialog.showMessageBox({ noLink: true, title: 'Verge', ...o });

/** Asks where the data lives (and offers to copy an existing table in); null = the DM quit. */
async function firstStart(): Promise<string | null> {
  const std = defaultDataDir(process.env, app.getPath('home'));
  for (;;) {
    const r = await ask({ type: 'question', message: t('desk.first.text'), detail: t('desk.first.detail', { dir: std }), buttons: [t('desk.first.standard'), t('desk.first.choose'), t('desk.quit')], defaultId: 0, cancelId: 2 });
    if (r.response === 2) return null;
    let dir = std;
    if (r.response === 1) {
      const p = await dialog.showOpenDialog({ title: t('desk.first.pick'), defaultPath: path.dirname(std), properties: ['openDirectory', 'createDirectory'] });
      if (p.canceled || !p.filePaths[0]) continue;
      dir = p.filePaths[0];
    }
    fs.mkdirSync(dir, { recursive: true });
    if (!fs.existsSync(dataPaths(dir).configFile)) await offerImport(dir);
    writeLocation(locationFile, dir);
    return dir;
  }
}

async function offerImport(dir: string) {
  for (;;) {
    const r = await ask({ type: 'question', message: t('desk.import.text'), detail: t('desk.import.detail'), buttons: [t('desk.import.copy'), t('desk.import.new')], defaultId: 1, cancelId: 1 });
    if (r.response !== 0) return;
    const p = await dialog.showOpenDialog({ title: t('desk.import.pick'), properties: ['openDirectory'] });
    if (p.canceled || !p.filePaths[0]) continue;
    let done: ReturnType<typeof importTable>;
    try {
      done = importTable(p.filePaths[0], dir, fs.existsSync(builtInDir) ? fs.readdirSync(builtInDir) : []);
    } catch (e) {
      await ask({ type: 'warning', message: t('desk.import.fail', { error: String((e as Error).message || e) }) });
      continue;
    }
    if (done === 'same' || done === 'empty') {
      await ask({ type: 'warning', message: t(`desk.import.${done}`, { dir: p.filePaths[0] }) });
      continue;
    }
    await ask({ type: 'info', message: t('desk.import.done', { list: done.join(', ') || '-' }) });
    return;
  }
}

/* ------------------------------------------------------------------------- window */

async function showWindow() {
  if (!verge) return;
  if (win) {
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
    return;
  }
  // signed in as DM: the same signed cookie /dm?key= would set, put straight into the window's session
  await session.defaultSession.cookies.set({ url: verge.url, name: COOKIE, value: verge.dmCookie(), httpOnly: true, sameSite: 'lax', expirationDate: Date.now() / 1000 + 30 * 86400 });
  const b = readBounds(boundsFile);
  const placed = b && onScreen(b, screen.getAllDisplays().map(d => d.workArea));
  win = new BrowserWindow({
    width: b?.width || 1440,
    height: b?.height || 900,
    ...(placed ? { x: b!.x, y: b!.y } : {}),
    minWidth: 800,
    minHeight: 500,
    title: 'Verge',
    icon: iconFile,
    backgroundColor: '#0b0a0d',
    autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, sandbox: true },
  });
  if (b?.maximized) win.maximize();
  const w = win;
  const base = verge.url;
  // links to other sites open in the browser, not in the DM window
  w.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith(base + '/')) return { action: 'allow' };
    if (/^https?:/.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  w.webContents.on('will-navigate', (e, url) => {
    if (url.startsWith(base + '/') || url === base) return;
    e.preventDefault();
    if (/^https?:/.test(url)) void shell.openExternal(url);
  });
  w.on('close', e => {
    saveBounds();
    if (quitting) return;
    e.preventDefault();
    w.hide();
    if (!hintShown && tray) tray.displayBalloon({ iconType: 'info', title: 'Verge', content: t('desk.hidden') });
    hintShown = true;
  });
  w.on('session-end', () => void verge?.stop()); // Windows logs off: the save is written first thing
  await w.loadURL(base + '/');
}

function saveBounds() {
  if (!win || win.isDestroyed()) return;
  try {
    writeBounds(boundsFile, { ...win.getNormalBounds(), maximized: win.isMaximized() });
  } catch {}
}

/* --------------------------------------------------------------------------- tray */

/** The link to hand players: the internet link while it runs, else this PC's address in the home network. */
function playerLink() {
  if (!verge) return '';
  if (verge.publicUrl()) return verge.publicUrl();
  const lan = Object.values(os.networkInterfaces())
    .flat()
    .find(a => a && a.family === 'IPv4' && !a.internal);
  return `http://${lan?.address || 'localhost'}:${verge.port}`;
}

function makeTray() {
  tray = new Tray(iconFile);
  const refresh = () => {
    if (!tray || !verge) return;
    const camp = verge.campaigns.list().find(c => c.id === verge!.campaigns.active());
    tray.setToolTip(t('desk.tip', { campaign: camp?.name || verge.campaigns.active() }));
  };
  refresh();
  tray.on('click', () => void showWindow());
  tray.on('right-click', () => {
    refresh();
    tray?.popUpContextMenu(Menu.buildFromTemplate(menu(refresh)));
  });
}

function menu(refresh: () => void): MenuItemConstructorOptions[] {
  const v = verge!;
  const running = v.tunnel.running();
  const tunnelItems: MenuItemConstructorOptions[] = !running
    ? [{ label: t('desk.tunnelStart'), click: openTunnel }]
    : [...(v.publicUrl() ? [] : [{ label: t('desk.tunnelStarting'), enabled: false }]), { label: t('desk.tunnelStop'), click: () => v.tunnel.close() }];
  return [
    { label: t('desk.open'), click: () => void showWindow() },
    { type: 'separator' },
    { label: t('desk.copyLink'), click: copyLink },
    ...tunnelItems,
    {
      label: t('desk.campaign'),
      submenu: v.campaigns.list().map(c => ({
        label: c.name,
        type: 'radio' as const,
        checked: c.id === v.campaigns.active(),
        click: () => {
          const r = v.campaigns.switchTo(c.id);
          if (typeof r === 'string') void ask({ type: 'warning', message: r });
          refresh();
        },
      })),
    },
    { type: 'separator' },
    { label: t('desk.campaignsFolder'), click: () => void shell.openPath(data.customCampaignsDir) },
    { label: t('desk.savesFolder'), click: () => void shell.openPath(data.savesDir) },
    { label: t('desk.connectAi'), click: () => void connectAi() },
    { type: 'separator' },
    { label: t('desk.quit'), click: () => void quit() },
  ];
}

function copyLink() {
  const url = playerLink();
  clipboard.writeText(url);
  tray?.displayBalloon({ iconType: 'info', title: t('desk.copied'), content: t('desk.copiedText', { url, password: verge!.cfg.password }) });
}

function openTunnel() {
  verge?.tunnel.open(
    url => tray?.displayBalloon({ iconType: 'info', title: 'Verge', content: url }),
    () => void ask({ type: 'warning', message: t('desk.missing.title'), detail: t('desk.missing.text') }),
  );
}

/** The MCP URL and token, with buttons to copy them (the dialog comes back until Close). */
async function connectAi() {
  const v = verge!;
  const url = `${v.url}/mcp`;
  const token = v.cfg.mcpToken;
  const copies = [url, token, connectSteps(url, token)[0].copy!];
  for (;;) {
    const r = await ask({
      type: 'info',
      title: t('desk.ai.title'),
      message: t('desk.ai.text', { url, token }),
      detail: t('desk.ai.detail', { dir: data.dir }),
      buttons: [t('desk.ai.copyUrl'), t('desk.ai.copyToken'), t('desk.ai.copyCmd'), t('desk.close')],
      defaultId: 3,
      cancelId: 3,
    });
    if (r.response === 3) return;
    clipboard.writeText(copies[r.response]);
  }
}

/* --------------------------------------------------------------------------- quit */

/** Saves the game, stops the server, then exits. */
async function quit() {
  if (quitting) return;
  quitting = true;
  saveBounds();
  try {
    await verge?.stop();
  } catch (e) {
    console.error('[quit]', e);
  }
  tray?.destroy();
  app.exit(0);
}
