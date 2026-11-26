// Verge for Windows: Electron's main process opens a launcher (client/launcher.html: pick a campaign, Start
// table) and sits in the tray. Start runs the Verge server itself (server/app.ts via desktop/table.ts) and
// opens the DM screen already signed in (the DM cookie is set in the window's session, no key in a URL).
// Closing the DM screen keeps the table running; Stop table saves, stops the server and shows the launcher
// again; Quit saves and stops it. No server (and no open port) until the DM presses Start.
// The launcher is served from the app files over verge://app/ (dist/ and assets/, so the UI kit's /assets/
// URLs work as in the game) and talks to this process only through desktop/preload.ts.
// Bundled by desktop/build.ts into desktop/dist/main.mjs. Test flags: --data <dir> (skips the first-start
// questions) and --port <n>.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, net, protocol, screen, session, shell, Tray, type IpcMainInvokeEvent, type MenuItemConstructorOptions } from 'electron';
import { COOKIE } from '../server/auth.ts';
import { installCrashGuards } from '../server/crash.ts';
import { connectSteps } from '../shared/connect.ts';
import { setLang, t } from '../shared/i18n/index.ts';
import { dataPaths, defaultDataDir, fromTable, importTable, onScreen, prepareDataDir, readBounds, readLocation, writeBounds, writeLocation, type DataPaths } from './data.ts';
import { tableControl, type TableControl } from './table.ts';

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
const LAUNCHER = 'verge://app/launcher.html';
protocol.registerSchemesAsPrivileged([{ scheme: 'verge', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

let table: TableControl | null = null;
let data: DataPaths;
let win: BrowserWindow | null = null; // the DM screen (only while a table runs)
let launcher: BrowserWindow | null = null;
let tray: Tray | null = null;
let quitting = false;
let hintShown = false;

// errors nothing caught: logged and the game saved; an uncaught exception then says so and quits (server/crash.ts)
installCrashGuards(
  () => table?.verge?.flush(),
  (code, err) => {
    dialog.showErrorBox(t('desk.fail.title'), String((err as Error)?.stack || err));
    app.exit(code);
  },
);

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => void showFront());
  app.on('window-all-closed', () => {}); // a table keeps running in the tray; closing the launcher quits itself
  app.on('before-quit', e => {
    if (quitting) return;
    e.preventDefault();
    void quit();
  });
  app.whenReady().then(boot, fail);
}

async function boot() {
  setLang(app.getLocale().slice(0, 2));
  protocol.handle('verge', serveAppFile);
  listenLauncher();
  const dir = arg('--data') ? path.resolve(arg('--data')!) : readLocation(locationFile) || (await firstStart());
  if (!dir) return quit();
  data = prepareDataDir(dir);
  table = tableControl({ data, resources, port: arg('--port') ? Number(arg('--port')) : undefined });
  makeTray();
  await showLauncher();
}

function fail(err: unknown) {
  dialog.showErrorBox(t('desk.fail.title'), String((err as Error)?.stack || err));
  void quit();
}

/** The table if it runs, else the launcher (tray click, Verge started a second time). */
async function showFront() {
  if (table?.verge) await showWindow();
  else if (table) await showLauncher();
}

/* ----------------------------------------------------------------------- launcher */

/** verge://app/<path>: the built client (dist/) and the UI art (assets/), nothing else from the app files. */
function serveAppFile(req: Request): Response | Promise<Response> {
  const u = new URL(req.url);
  const rel = path.normalize(decodeURIComponent(u.pathname)).replace(/^[\\/]+/, '');
  const dist = path.join(resources, 'dist');
  const assets = path.join(resources, 'assets');
  const tries = [path.join(dist, rel)];
  if (rel.startsWith('assets' + path.sep)) tries.push(path.join(assets, rel.slice('assets'.length + 1)));
  if (u.host === 'app')
    for (const f of tries)
      if ([dist, assets].some(base => f.startsWith(base + path.sep)) && fs.statSync(f, { throwIfNoEntry: false })?.isFile()) return net.fetch(pathToFileURL(f).href);
  return new Response('Not found', { status: 404 });
}

async function showLauncher() {
  if (launcher) {
    if (launcher.isMinimized()) launcher.restore();
    launcher.show();
    launcher.focus();
    return;
  }
  const w = (launcher = new BrowserWindow({
    width: 520,
    height: 720,
    minWidth: 420,
    minHeight: 560,
    title: 'Verge',
    icon: iconFile,
    backgroundColor: '#0c0b0f',
    autoHideMenuBar: true,
    // a sandboxed page with only the calls in desktop/preload.ts
    webPreferences: { contextIsolation: true, sandbox: true, preload: path.join(app.getAppPath(), 'desktop/dist/preload.cjs') },
  }));
  w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  w.webContents.on('will-navigate', e => e.preventDefault());
  // the DM closed it without starting a table: nothing to keep running (after Start it's destroyed, no close event)
  w.on('close', () => {
    if (!table?.verge) void quit();
  });
  w.on('closed', () => {
    if (launcher === w) launcher = null;
  });
  await w.loadURL(LAUNCHER);
}

function listenLauncher() {
  const ok = (e: IpcMainInvokeEvent) => !!launcher && e.sender === launcher.webContents && e.senderFrame?.url.startsWith('verge://app/');
  ipcMain.handle('launcher:info', e => (ok(e) && table ? table.info() : null));
  ipcMain.handle('launcher:start', (e, id: unknown, port: unknown, prepare: unknown) => (ok(e) ? startTable(String(id), Number(port), prepare === true) : null));
  ipcMain.handle('launcher:create', (e, name: unknown) => (ok(e) && table ? table.create(name) : null));
  ipcMain.handle('launcher:open', (e, what: unknown) => {
    if (!ok(e)) return;
    const dir = what === 'campaigns' ? data.customCampaignsDir : what === 'saves' ? data.savesDir : what === 'data' ? data.dir : '';
    if (dir) void shell.openPath(dir);
  });
  ipcMain.handle('launcher:quit', e => void (ok(e) && quit()));
  // the DM screen's own controls (desktop/preload.ts vergeDesk): only from the DM window on the table's address
  const dm = (e: IpcMainInvokeEvent) => !!win && e.sender === win.webContents && !!table?.verge && fromTable(e.senderFrame?.url, table.verge.url);
  ipcMain.handle('dm:openPlayers', e => (dm(e) ? openToPlayers().then(() => true) : false));
  ipcMain.handle('dm:stop', e => (dm(e) ? stopTable().then(() => true) : false));
}

/** Saves the port if the DM changed it, starts the server with this campaign (prepare: this PC only, curtain
 *  up), then the DM screen replaces the launcher. An error goes back to it. */
async function startTable(campaign: string, port: number, prepare: boolean) {
  if (!table) return null;
  if (!table.verge && port !== table.info().port) {
    const err = table.setPort(port);
    if (err) return { ok: false, title: t('desk.launch.port'), error: err, code: 'port' as const };
  }
  const r = await table.start(campaign, prepare);
  if (!r.ok) return r;
  refreshTray();
  await showWindow();
  launcher?.destroy();
  if (prepare) tray?.displayBalloon({ iconType: 'info', title: t('desk.titlePrep'), content: t('desk.prepHint') });
  return r;
}

/** Preparing -> open to players: saves, restarts the server for the network without the curtain, reopens the DM screen. */
async function openToPlayers() {
  if (table?.mode() !== 'prep') return;
  saveBounds();
  const w = win;
  win = null;
  w?.destroy();
  const r = await table.openToPlayers();
  refreshTray();
  if (r.ok) return showWindow();
  dialog.showErrorBox(r.title, r.error);
  await showLauncher();
}

/** Saves and stops the server, closes the DM screen and shows the launcher again. */
async function stopTable() {
  if (!table?.verge) return;
  saveBounds();
  const w = win;
  win = null;
  w?.destroy();
  try {
    await table.stop();
  } catch (e) {
    console.error('[stop]', e);
  }
  refreshTray();
  await showLauncher();
}

/* ------------------------------------------------------------------- first start */

const ask = (o: Electron.MessageBoxOptions) => dialog.showMessageBox({ noLink: true, title: 'Verge', ...o });

/** Asks where the data lives (and offers to copy an existing table in); null = the DM quit. */
async function firstStart(): Promise<string | null> {
  const std = defaultDataDir(process.env, app.getPath('home'));
  for (;;) {
    const r = await ask({ type: 'question', message: t('desk.first.title'), detail: `${t('desk.first.text')}\n\n${t('desk.first.detail', { dir: std })}`, buttons: [t('desk.first.standard'), t('desk.first.choose'), t('desk.quit')], defaultId: 0, cancelId: 2 });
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
  const verge = table?.verge;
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
    title: verge.localOnly ? t('desk.titlePrep') : 'Verge',
    icon: iconFile,
    backgroundColor: '#0b0a0d',
    autoHideMenuBar: true,
    // the same sandboxed preload as the launcher: its vergeDesk calls give the DM screen Open to players / Stop table
    webPreferences: { contextIsolation: true, sandbox: true, preload: path.join(app.getAppPath(), 'desktop/dist/preload.cjs') },
  });
  if (b?.maximized) win.maximize();
  // preparing: the title says so (the page's own title would replace it)
  if (verge.localOnly) win.on('page-title-updated', e => e.preventDefault());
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
  // closing keeps the table running in the tray (Stop table / Quit destroy it, no close event); the first close
  // of a run asks whether to keep it running or stop it, later ones just hide the window
  w.on('close', e => {
    saveBounds();
    if (quitting) return;
    e.preventDefault();
    if (hintShown) return w.hide();
    hintShown = true;
    void dialog
      .showMessageBox(w, { type: 'question', noLink: true, title: 'Verge', message: t('desk.closeAsk'), detail: t('desk.closeAskDetail'), buttons: [t('desk.keepRunning'), t('desk.stop')], defaultId: 0, cancelId: 0 })
      .then(r => {
        if (r.response === 1) return stopTable();
        w.hide();
        tray?.displayBalloon({ iconType: 'info', title: t('desk.keptTitle'), content: t('desk.hidden') });
      });
  });
  w.on('closed', () => {
    if (win === w) win = null;
  });
  w.on('session-end', () => void table?.verge?.stop()); // Windows logs off: the save is written first thing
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
  const verge = table?.verge;
  if (!verge) return '';
  return verge.publicUrl() || verge.lanUrl() || verge.url; // server/lan.ts; localhost only without a network
}

function refreshTray() {
  const v = table?.verge;
  if (!tray) return;
  if (!v) return tray.setToolTip(t('desk.tipIdle'));
  const camp = v.campaigns.list().find(c => c.id === v.campaigns.active());
  tray.setToolTip(t(v.localOnly ? 'desk.tipPrep' : 'desk.tip', { campaign: camp?.name || v.campaigns.active() }));
}

function makeTray() {
  tray = new Tray(iconFile);
  refreshTray();
  tray.on('click', () => void showFront());
  tray.on('right-click', () => {
    refreshTray();
    tray?.popUpContextMenu(Menu.buildFromTemplate(menu()));
  });
}

function menu(): MenuItemConstructorOptions[] {
  const folders: MenuItemConstructorOptions[] = [
    { label: t('desk.campaignsFolder'), click: () => void shell.openPath(data.customCampaignsDir) },
    { label: t('desk.savesFolder'), click: () => void shell.openPath(data.savesDir) },
  ];
  const quitItem: MenuItemConstructorOptions = { label: t('desk.quit'), click: () => void quit() };
  const v = table?.verge;
  // no table: only what works without the server
  if (!v) return [{ label: t('desk.launcher'), click: () => void showLauncher() }, { type: 'separator' }, ...folders, { type: 'separator' }, quitItem];
  const running = v.tunnel.running();
  const tunnelItems: MenuItemConstructorOptions[] = !running
    ? [{ label: t('desk.tunnelStart'), click: openTunnel }]
    : [...(v.publicUrl() ? [] : [{ label: t('desk.tunnelStarting'), enabled: false }]), { label: t('desk.tunnelStop'), click: () => v.tunnel.close() }];
  return [
    { label: t('desk.open'), click: () => void showWindow() },
    { label: t('desk.copyDmLink'), click: copyDmLink },
    { type: 'separator' },
    // preparing: nothing for players yet, only the way to open the table
    ...(v.localOnly ? [{ label: t('desk.openPlayers'), click: () => void openToPlayers() }] : [{ label: t('desk.copyLink'), click: copyLink }, ...tunnelItems]),
    {
      label: t('desk.campaign'),
      submenu: v.campaigns.list().map(c => ({
        label: c.name,
        type: 'radio' as const,
        checked: c.id === v.campaigns.active(),
        click: () => {
          const r = v.campaigns.switchTo(c.id);
          if (typeof r === 'string') void ask({ type: 'warning', message: r });
          refreshTray();
        },
      })),
    },
    { type: 'separator' },
    ...folders,
    { label: t('desk.connectAi'), click: () => void connectAi() },
    { type: 'separator' },
    { label: t('desk.stop'), click: () => void stopTable() },
    quitItem,
  ];
}

function copyLink() {
  const v = table?.verge;
  if (!v) return;
  const url = playerLink();
  clipboard.writeText(url);
  tray?.displayBalloon({ iconType: 'info', title: t('desk.copied'), content: t('desk.copiedText', { url, password: v.cfg.password }) });
}

/** The DM link for a browser on this PC (the DM screen outside the app); it holds the DM key, so only to the clipboard. */
function copyDmLink() {
  const v = table?.verge;
  if (!v) return;
  clipboard.writeText(`${v.url}/dm?key=${v.cfg.dmKey}`);
  tray?.displayBalloon({ iconType: 'info', title: t('desk.dmLinkCopied'), content: t('desk.dmLinkCopiedText') });
}

function openTunnel() {
  table?.verge?.tunnel.open(
    url => tray?.displayBalloon({ iconType: 'info', title: 'Verge', content: url }),
    () => void ask({ type: 'warning', message: t('desk.missing.title'), detail: t('desk.missing.text') }),
  );
}

/** The MCP URL and token, with buttons to copy them (the dialog comes back until Close). */
async function connectAi() {
  const v = table?.verge;
  if (!v) return;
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
    await table?.stop();
  } catch (e) {
    console.error('[quit]', e);
  }
  tray?.destroy();
  app.exit(0);
}
