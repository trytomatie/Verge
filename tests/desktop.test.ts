// The Windows app: where the data folder is, importing an existing table, and the server started the way
// the app starts it (from source, and bundled by esbuild like desktop/dist/main.mjs).
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { build } from 'esbuild';
import { bundleOptions } from '../desktop/build.ts';
import { configProblems, customNames, packagedProblems, SEEDS } from '../desktop/check-package.ts';
import { dataPaths, defaultDataDir, importTable, isVergeFolder, onScreen, prepareDataDir, readBounds, readLocation, writeBounds, writeLocation } from '../desktop/data.ts';
import { startServer } from '../server/app.ts';
import { COOKIE } from '../server/auth.ts';
import { emptyState } from '../server/campaigns.ts';
import { lanAddress } from '../server/lan.ts';
import { configuredCampaign, configuredPort, tableControl } from '../desktop/table.ts';
import { t } from '../shared/i18n/index.ts';

const root = path.resolve(import.meta.dirname, '..');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'verge-desk-'));
const write = (file: string, text: string) => (fs.mkdirSync(path.dirname(file), { recursive: true }), fs.writeFileSync(file, text));

test('desktop data folder: %APPDATA%\\Verge by default, a picked folder is remembered', () => {
  assert.equal(defaultDataDir({ APPDATA: 'C:\\Users\\x\\AppData\\Roaming' }), path.join('C:\\Users\\x\\AppData\\Roaming', 'Verge'));
  assert.equal(defaultDataDir({}, 'C:\\Users\\x'), path.join('C:\\Users\\x', 'AppData', 'Roaming', 'Verge'));
  const dir = tmp();
  const loc = path.join(dir, 'electron', 'location.json');
  assert.equal(readLocation(loc), null, 'first start: nothing remembered');
  const data = path.join(dir, 'my-table');
  fs.mkdirSync(data);
  writeLocation(loc, data);
  assert.equal(readLocation(loc), data);
  fs.rmSync(data, { recursive: true });
  assert.equal(readLocation(loc), null, 'a folder that is gone asks again');
  write(loc, 'not json');
  assert.equal(readLocation(loc), null);
  assert.deepEqual(dataPaths(dir), { dir, configFile: path.join(dir, 'verge.config.json'), customCampaignsDir: path.join(dir, 'campaigns'), savesDir: path.join(dir, 'saves') });
  fs.mkdirSync(path.join(dir, 'campaigns-custom'));
  assert.equal(dataPaths(dir).customCampaignsDir, path.join(dir, 'campaigns-custom'), 'a Verge checkout: campaigns/ are the built-in ones there');
});

test('desktop import: copies config, custom campaigns and saves of an existing table, never overwrites', () => {
  const from = tmp(), to = path.join(tmp(), 'data');
  write(path.join(from, 'verge.config.json'), JSON.stringify({ password: 'old-pass', mcpToken: 'tok' }));
  write(path.join(from, 'campaigns', 'guild', 'campaign.json'), '{}'); // built-in: ships with the app, not copied
  write(path.join(from, 'campaigns', 'mine', 'campaign.json'), '{}');
  write(path.join(from, 'campaigns-custom', 'grim', 'campaign.json'), '{}');
  write(path.join(from, 'saves', 'mine', 'state.json'), '{"a":1}');
  write(path.join(from, 'saves', 'mine', 'maps', 'm.png'), 'png');
  write(path.join(from, 'saves', 'other', 'state.json'), '{"from":true}');
  write(path.join(to, 'saves', 'other', 'state.json'), '{"kept":true}'); // already there: stays

  assert.equal(isVergeFolder(from), true);
  assert.deepEqual(importTable(from, to, ['guild']), ['verge.config.json', 'campaigns/grim', 'campaigns/mine', 'saves/mine']);
  assert.ok(fs.existsSync(path.join(to, 'campaigns', 'grim', 'campaign.json')), 'custom campaigns land in <data>/campaigns');
  assert.ok(!fs.existsSync(path.join(to, 'campaigns', 'guild')));
  assert.equal(JSON.parse(fs.readFileSync(path.join(to, 'verge.config.json'), 'utf8')).password, 'old-pass', 'passwords and the AI token stay');
  assert.equal(fs.readFileSync(path.join(to, 'saves', 'mine', 'maps', 'm.png'), 'utf8'), 'png', 'uploads come along');
  assert.equal(fs.readFileSync(path.join(to, 'saves', 'other', 'state.json'), 'utf8'), '{"kept":true}');
  assert.deepEqual(importTable(from, to, ['guild']), [], 'a second import copies nothing');
  assert.equal(fs.readFileSync(path.join(from, 'saves', 'mine', 'state.json'), 'utf8'), '{"a":1}', 'the source stays as it was');

  assert.equal(importTable(to, to), 'same');
  assert.equal(importTable(tmp(), to), 'empty');
  const broken = tmp();
  write(path.join(broken, 'verge.config.json'), '{oops');
  assert.throws(() => importTable(broken, path.join(tmp(), 'd')), 'a broken config is refused, not copied');
  const p = prepareDataDir(path.join(tmp(), 'new'));
  assert.ok(fs.existsSync(p.savesDir) && fs.existsSync(p.customCampaignsDir));
});

test('desktop window: size and position are remembered, off-screen positions are dropped', () => {
  const f = path.join(tmp(), 'window.json');
  assert.equal(readBounds(f), null);
  writeBounds(f, { x: 10, y: 20, width: 1200, height: 800, maximized: true });
  assert.deepEqual(readBounds(f), { x: 10, y: 20, width: 1200, height: 800, maximized: true });
  writeBounds(f, { width: 50, height: 50 });
  assert.equal(readBounds(f), null, 'too small to use');
  const screens = [{ x: 0, y: 0, width: 1920, height: 1040 }];
  assert.equal(onScreen({ x: 100, y: 100, width: 800, height: 600 }, screens), true);
  assert.equal(onScreen({ x: 3000, y: 100, width: 800, height: 600 }, screens), false, 'a screen that was unplugged');
  assert.equal(onScreen({ width: 800, height: 600 }, screens), false);
});

test('installer ships only the allowlisted campaign seeds, no saves or config', () => {
  const cfg = JSON.parse(fs.readFileSync(path.join(root, 'desktop/electron-builder.json'), 'utf8'));
  assert.deepEqual(configProblems(cfg), []);
  const shipped = cfg.extraResources.filter((e: { from: string }) => e.from.startsWith('campaigns')).map((e: { from: string }) => e.from);
  assert.deepEqual(shipped, SEEDS.map(id => `campaigns/${id}`));
  for (const id of SEEDS) assert.ok(fs.existsSync(path.join(root, 'campaigns', id, 'campaign.json')), id);
  // what the check refuses
  assert.equal(configProblems({ extraResources: [{ from: 'campaigns', to: 'app-files/campaigns' }] }).length, 1, 'the whole campaigns folder');
  assert.equal(configProblems({ extraResources: [{ from: 'campaigns/grimgar', to: 'app-files/campaigns/grimgar' }] }).length, 1);
  assert.ok(configProblems({ extraResources: [{ from: 'campaigns/**', to: 'x' }] }).length >= 1);
  assert.equal(configProblems({ extraResources: [{ from: 'saves', to: 'app-files/saves' }] }).length, 1);
  assert.equal(configProblems({ files: ['desktop/dist/main.mjs', 'campaigns/**/*'] }).length, 1);
  // and on a built resources folder
  const res = tmp();
  write(path.join(res, 'app-files', 'campaigns', SEEDS[0], 'campaign.json'), '{}');
  assert.deepEqual(packagedProblems(res), []);
  write(path.join(res, 'app-files', 'campaigns', 'grimgar', 'campaign.json'), '{}');
  write(path.join(res, 'app-files', 'saves', 'x', 'state.json'), '{}');
  write(path.join(res, 'verge.config.json'), '{}');
  assert.equal(packagedProblems(res).length, 3);
  // custom campaigns and their sprites never ship, wherever they would sit
  const custom = tmp();
  write(path.join(custom, 'grim', 'campaign.json'), '{}');
  write(path.join(custom, 'grim', 'sprites', 'index.json'), JSON.stringify([{ id: 'grim-hero' }]));
  assert.deepEqual(customNames(custom), ['grim', 'grim-hero']);
  const res2 = tmp();
  write(path.join(res2, 'app-files', 'assets', 'sprites', 'grim-hero.png'), 'png');
  write(path.join(res2, 'app-files', 'campaigns-custom', 'x', 'campaign.json'), '{}');
  assert.equal(packagedProblems(res2, customNames(custom)).length, 2);
  assert.equal(configProblems({ extraResources: [{ from: 'campaigns-custom/grim', to: 'app-files/campaigns/grim' }] }).length, 1);
});

/** A throwaway table: config, saves, a client build with an index.html. */
function table() {
  const dir = tmp();
  write(path.join(dir, 'dist', 'index.html'), '<!doctype html><title>Verge test</title>');
  return { configFile: path.join(dir, 'verge.config.json'), savesDir: path.join(dir, 'saves'), campaignsDir: path.join(root, 'campaigns'), customCampaignsDir: path.join(dir, 'custom'), distDir: path.join(dir, 'dist'), assetsDir: path.join(root, 'assets') };
}

test('startServer: answers HTTP, the DM cookie signs in, stop() saves and closes the port', async () => {
  const opts = table();
  const v = await startServer({ ...opts, port: 0 });
  try {
    assert.match(v.url, /^http:\/\/localhost:\d+$/);
    const anon = await fetch(`${v.url}/api/session`);
    assert.equal(anon.status, 401);
    assert.ok((await anon.json()).campaign, 'the campaign name');
    const dm = await fetch(`${v.url}/api/session`, { headers: { cookie: `${COOKIE}=${v.dmCookie()}` } });
    assert.equal((await dm.json()).role, 'dm', 'the window opens signed in as DM');
    assert.match(await (await fetch(`${v.url}/`)).text(), /Verge test/, 'the built client');
    assert.equal((await fetch(`${v.url}/assets/icons/key.png`)).status, 200);
    assert.ok(fs.existsSync(opts.configFile), 'first start writes the config');
    assert.equal(v.campaigns.active(), v.cfg.campaign);
    assert.equal(v.tunnel.running(), false);
  } finally {
    await v.stop();
  }
  await assert.rejects(fetch(`${v.url}/api/session`), 'the port is closed');
  await v.stop(); // twice is fine
});

test('startServer: custom campaigns are listed, opened and served like built-in ones, with their own sprites', async () => {
  const opts = table();
  const c = path.join(opts.customCampaignsDir, 'grim');
  const s = emptyState('grim', 'Grim Tales');
  s.scenes.s1.map = { url: '/c/maps/m.png', w: 100, h: 100 } as never;
  write(path.join(c, 'campaign.json'), JSON.stringify(s));
  write(path.join(c, 'maps', 'm.png'), 'png!');
  write(path.join(c, 'sprites', 'index.json'), JSON.stringify([{ id: 'grim-hero', name: 'Hero', w: 8, h: 8, anims: {} }, { id: 'john', name: 'not this' }]));
  write(path.join(c, 'sprites', 'grim-hero.png'), 'sprite!');
  const v = await startServer({ ...opts, port: 0, campaign: 'grim' });
  try {
    const dm = { headers: { cookie: `${COOKIE}=${v.dmCookie()}` } };
    const camps = await (await fetch(`${v.url}/api/campaigns`, dm)).json();
    assert.deepEqual(camps.list.map((x: { id: string; builtIn: boolean }) => [x.id, x.builtIn]), [['grim', false], ['guild-of-last-resort', true]]);
    assert.equal(camps.active, 'grim');
    assert.equal(await (await fetch(`${v.url}/c/maps/m.png`, dm)).text(), 'png!', 'its files under /c/');
    write(path.join(c, 'dm-notes.md'), 'the twist');
    for (const f of ['dm-notes.md', 'campaign.json', 'state.json']) assert.equal((await fetch(`${v.url}/c/${f}`, dm)).status, 404, `${f} is not served`);
    const sprites = await (await fetch(`${v.url}/assets/sprites/index.json`)).json();
    assert.equal(sprites.filter((x: { id: string }) => x.id === 'john').length, 1, 'a built-in sprite id wins');
    assert.equal(sprites.find((x: { id: string }) => x.id === 'john').name, 'Dwarf');
    assert.ok(sprites.some((x: { id: string }) => x.id === 'grim-hero'));
    assert.equal(await (await fetch(`${v.url}/assets/sprites/grim-hero.png`)).text(), 'sprite!');
    assert.equal((await fetch(`${v.url}/assets/sprites/john.png`)).status, 200);
    // every sheet carries its PNG's version, and the versioned URL serves the same file (cache busting)
    const john = sprites.find((x: { id: string }) => x.id === 'john'), hero = sprites.find((x: { id: string }) => x.id === 'grim-hero');
    assert.match(john.v, /^[0-9a-z]+$/);
    assert.match(hero.v, /^[0-9a-z]+$/);
    assert.equal(await (await fetch(`${v.url}/assets/sprites/grim-hero.png?v=${hero.v}`)).text(), 'sprite!');
    // a copy keeps the sprites in its save folder (saves/<copy>/sprites/) and still shows them
    const post = (body: object) => fetch(`${v.url}/api/campaigns`, { method: 'POST', headers: { ...dm.headers, 'content-type': 'application/json', origin: v.url }, body: JSON.stringify(body) }).then(r => r.json());
    const copy = await post({ op: 'duplicate', id: 'grim' });
    assert.ok(copy.id, JSON.stringify(copy));
    await post({ op: 'switch', id: copy.id });
    const copied = await (await fetch(`${v.url}/assets/sprites/index.json`)).json();
    assert.ok(copied.some((x: { id: string }) => x.id === 'grim-hero'), 'the copy lists the sprite');
    assert.equal(await (await fetch(`${v.url}/assets/sprites/grim-hero.png`)).text(), 'sprite!', 'and serves it');
  } finally {
    await v.stop();
  }
});

test('startServer: a busy port rejects with EADDRINUSE (the app shows a message)', async () => {
  const a = await startServer({ ...table(), port: 0 });
  try {
    await assert.rejects(startServer({ ...table(), port: a.port }), (e: NodeJS.ErrnoException) => e.code === 'EADDRINUSE');
  } finally {
    await a.stop();
  }
});

test('desktop launcher: lists campaigns with no server, Start listens, Stop saves and closes, Start again', async () => {
  const res = tmp();
  write(path.join(res, 'dist', 'index.html'), '<!doctype html><title>Verge test</title>');
  write(path.join(res, 'campaigns', 'seed-a', 'campaign.json'), JSON.stringify(emptyState('seed-a', 'Seed A')));
  fs.mkdirSync(path.join(res, 'assets'));
  const data = prepareDataDir(path.join(tmp(), 'data'));
  write(path.join(data.customCampaignsDir, 'mine', 'campaign.json'), JSON.stringify(emptyState('mine', 'My Own')));
  const ctl = tableControl({ data, resources: res, port: 0 });

  const info = ctl.info();
  assert.deepEqual(info.campaigns, [{ id: 'mine', name: 'My Own' }, { id: 'seed-a', name: 'Seed A' }]);
  assert.equal(info.active, 'mine', 'no config yet: the first campaign');
  assert.equal(info.mode, 'off');
  assert.equal(info.port, 0, 'the --port flag wins over the config');
  assert.ok(!fs.existsSync(data.configFile), 'the launcher writes nothing');
  assert.equal(ctl.verge, null, 'no server until Start');
  assert.doesNotMatch(JSON.stringify(info), /password|token|key|secret/i, 'no secrets in the launcher');

  assert.deepEqual(await ctl.start('nope'), { ok: false, title: t('desk.fail.title'), error: 'No campaign "nope"' });
  const [r, again] = await Promise.all([ctl.start('seed-a'), ctl.start('seed-a')]);
  assert.ok(r.ok && again.ok && r.url === again.url, 'a double click starts one server');
  const v = ctl.verge!;
  try {
    assert.equal((await fetch(`${v.url}/api/session`)).status, 401, 'listening');
    assert.equal(v.campaigns.active(), 'seed-a');
    assert.equal(ctl.info().mode, 'live');
    assert.equal(configuredCampaign(data.configFile), 'seed-a', 'the next launch preselects it');
    assert.deepEqual(v.campaigns.switchTo('mine'), { id: 'mine' });
  } finally {
    await ctl.stop();
  }
  assert.equal(ctl.verge, null);
  await assert.rejects(fetch(`${v.url}/api/session`), 'Stop closes the port');
  assert.ok(fs.existsSync(path.join(data.savesDir, 'mine', 'state.json')), 'Stop saved the game');
  assert.equal(ctl.info().active, 'mine', 'a switch in the game is the next preselection');
  await ctl.stop(); // no table: nothing

  // the port is taken: the launcher gets the message, and Start works once it is free
  const busy = await startServer({ ...table(), port: 0 });
  const ctl2 = tableControl({ data, resources: res, port: busy.port });
  try {
    const fail = await ctl2.start('seed-a');
    assert.ok(!fail.ok && fail.title === t('desk.port.title', { port: busy.port }) && fail.error === t('desk.port.text', { port: busy.port }), JSON.stringify(fail));
    assert.equal(!fail.ok && fail.code, 'port', 'the launcher opens Advanced at the Port field');
    assert.equal(ctl2.verge, null);
  } finally {
    await busy.stop();
  }
  try {
    const back = await ctl2.start();
    assert.ok(back.ok && back.url.endsWith(`:${busy.port}`), 'starts after a failed start');
    assert.equal(ctl2.verge!.campaigns.active(), 'mine', 'no pick: the configured campaign');
  } finally {
    await ctl2.stop();
  }
});

test('desktop launcher: New campaign makes an empty campaign through the store, no server needed', async () => {
  const res = tmp();
  write(path.join(res, 'dist', 'index.html'), '<!doctype html><title>Verge test</title>');
  fs.mkdirSync(path.join(res, 'campaigns'));
  fs.mkdirSync(path.join(res, 'assets'));
  const data = prepareDataDir(path.join(tmp(), 'data'));
  const ctl = tableControl({ data, resources: res, port: 0 });
  assert.deepEqual(ctl.info().campaigns, [], 'nothing yet: the launcher offers New campaign');
  assert.deepEqual(ctl.create('   '), { ok: false, error: t('setup.launch.nameNeeded') });
  const r = ctl.create('The Sunken Keep');
  assert.ok(r.ok, JSON.stringify(r));
  assert.equal(r.id, 'the-sunken-keep');
  assert.deepEqual(ctl.info().campaigns, [{ id: 'the-sunken-keep', name: 'The Sunken Keep' }]);
  assert.equal(ctl.verge, null, 'still no server');
  const again = ctl.create('The Sunken Keep');
  assert.ok(again.ok && again.id === 'the-sunken-keep-2', 'a second one of the same name gets its own id');
  const s = await ctl.start(r.id);
  try {
    assert.ok(s.ok, JSON.stringify(s));
    assert.equal(ctl.verge!.campaigns.active(), 'the-sunken-keep');
  } finally {
    await ctl.stop();
  }
});

/** A free port (>= 1024: the OS hands those out). */
async function freePort(): Promise<number> {
  const s = net.createServer().listen(0);
  await new Promise(ok => s.once('listening', ok));
  const p = (s.address() as net.AddressInfo).port;
  await new Promise(ok => s.close(ok));
  return p;
}

test('desktop launcher: the port field is checked, saved to the config and used by Start', async () => {
  const res = tmp();
  write(path.join(res, 'dist', 'index.html'), '<!doctype html><title>Verge test</title>');
  write(path.join(res, 'campaigns', 'seed-a', 'campaign.json'), JSON.stringify(emptyState('seed-a', 'Seed A')));
  const data = prepareDataDir(path.join(tmp(), 'data'));
  const ctl = tableControl({ data, resources: res });
  assert.equal(ctl.info().port, 8090, 'no config: the default');
  for (const bad of [80, 1023, 65536, 8091.5, Number.NaN, '8091', null]) assert.equal(ctl.setPort(bad), t('desk.launch.portBad'), String(bad));
  assert.ok(!fs.existsSync(data.configFile), 'a refused port writes nothing');
  const port = await freePort();
  assert.equal(ctl.setPort(port), null);
  assert.equal(configuredPort(data.configFile), port);
  assert.equal(ctl.info().port, port);
  const r = await ctl.start('seed-a');
  try {
    assert.ok(r.ok && r.url === `http://localhost:${port}`, JSON.stringify(r));
    const cfg = JSON.parse(fs.readFileSync(data.configFile, 'utf8'));
    assert.equal(cfg.port, port);
    assert.ok(cfg.password && cfg.dmKey, 'the first start filled in the rest');
  } finally {
    await ctl.stop();
  }
  // a later change patches the file: passwords and keys stay
  const before = JSON.parse(fs.readFileSync(data.configFile, 'utf8'));
  assert.equal(ctl.setPort(port === 65535 ? port - 1 : port + 1), null);
  const after = JSON.parse(fs.readFileSync(data.configFile, 'utf8'));
  assert.notEqual(after.port, before.port);
  assert.deepEqual({ ...after, port: before.port }, before);
  // --port wins until the DM saves one
  const flagged = tableControl({ data, resources: res, port: 0 });
  assert.equal(flagged.info().port, 0);
  assert.equal(flagged.setPort(port), null);
  assert.equal(flagged.info().port, port);
});

test('desktop launcher: Prepare listens on this PC only with the curtain down; Open to players restarts it for everyone', async () => {
  const res = tmp();
  write(path.join(res, 'dist', 'index.html'), '<!doctype html><title>Verge test</title>');
  write(path.join(res, 'campaigns', 'seed-a', 'campaign.json'), JSON.stringify(emptyState('seed-a', 'Seed A')));
  const data = prepareDataDir(path.join(tmp(), 'data'));
  const port = await freePort();
  const ctl = tableControl({ data, resources: res, port });
  const lan = lanAddress();
  const saved = () => JSON.parse(fs.readFileSync(path.join(data.savesDir, 'seed-a', 'state.json'), 'utf8')).settings;
  const login = () =>
    fetch(`http://127.0.0.1:${port}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json', origin: `http://127.0.0.1:${port}` }, body: JSON.stringify({ name: 'Wen', password: ctl.verge!.cfg.password }) });
  try {
    const r = await ctl.start('seed-a', true);
    assert.ok(r.ok);
    assert.equal(ctl.mode(), 'prep');
    assert.equal(ctl.info().mode, 'prep');
    assert.equal(ctl.verge!.localOnly, true);
    assert.equal(ctl.verge!.lanUrl(), '', 'no player link for the home network while preparing');
    const dmSession = await (await fetch(`http://127.0.0.1:${port}/api/session`, { headers: { cookie: `${COOKIE}=${ctl.verge!.dmCookie()}` } })).json();
    assert.equal(dmSession.localOnly, true, 'the Settings card says preparing instead of a link');
    assert.equal(dmSession.lanUrl, '');
    assert.equal((await fetch(`http://127.0.0.1:${port}/api/session`)).status, 401, 'this PC gets in');
    if (lan) await assert.rejects(fetch(`http://${lan}:${port}/api/session`), 'nobody in the home network');
    const l = await login();
    assert.equal(l.status, 403, 'players are refused, even with the password');
    assert.equal((await l.json()).errorKey, 'err.preparing');
    ctl.verge!.tunnel.open();
    assert.equal(ctl.verge!.tunnel.running(), false, 'no internet link while preparing');
    assert.equal(ctl.verge!.flush(), true);
    assert.equal(saved().prep, true, 'the curtain is up (settings.prep, the DM toggle)');

    const o = await ctl.openToPlayers();
    assert.ok(o.ok);
    assert.equal(ctl.mode(), 'live');
    assert.equal(ctl.verge!.campaigns.active(), 'seed-a');
    assert.equal(ctl.verge!.flush(), true);
    assert.equal(saved().prep, false, 'the curtain is down');
    if (lan) assert.equal((await fetch(`http://${lan}:${port}/api/session`)).status, 401, 'the home network gets in now');
    assert.equal(ctl.verge!.lanUrl(), lan ? `http://${lan}:${port}` : '', 'the player link is the home-network address');
    assert.equal((await login()).status, 200);
    assert.deepEqual(await ctl.openToPlayers(), { ok: true, url: ctl.verge!.url }, 'already open: nothing');

    // prepared, then stopped without opening: the next Start table still lowers the curtain
    await ctl.stop();
    assert.ok((await ctl.start('seed-a', true)).ok);
    await ctl.stop();
    assert.equal(saved().prep, true);
    assert.ok((await ctl.start('seed-a')).ok);
    assert.equal(ctl.verge!.flush(), true);
    assert.equal(saved().prep, false, 'Start table: curtain down');
  } finally {
    await ctl.stop();
  }
  assert.equal(ctl.mode(), 'off');
});

test('bundled server (esbuild, as in the app) starts outside the repo and answers HTTP', { timeout: 60_000 }, async () => {
  const dir = tmp();
  const entry = path.join(dir, 'entry.ts');
  const opts = table();
  fs.writeFileSync(
    entry,
    `import { startServer } from ${JSON.stringify(path.join(root, 'server', 'app.ts').replace(/\\/g, '/'))};\n` +
      `const v = await startServer({ ...${JSON.stringify(opts)}, port: 0 });\nconsole.log('URL ' + v.url);\n`,
  );
  const out = path.join(dir, 'out', 'server.mjs');
  await build(bundleOptions(entry, out));
  // no code loads a .ts file by path at runtime: the app has only this one file (the AI DM's hotbar did that once
  // and failed in every installed app)
  assert.doesNotMatch(fs.readFileSync(out, 'utf8'), /\.ts["'`]\s*,\s*import\.meta\.url/);
  const child = spawn(process.execPath, [out], { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] });
  try {
    const url = await new Promise<string>((ok, fail) => {
      let text = '';
      const timer = setTimeout(() => fail(new Error('no URL: ' + text)), 30_000);
      const scan = (c: Buffer) => {
        text += c;
        const m = /URL (http:\/\/localhost:\d+)/.exec(text);
        if (m) clearTimeout(timer), ok(m[1]);
      };
      child.stdout.on('data', scan);
      child.stderr.on('data', scan);
      child.on('exit', code => fail(new Error(`exited ${code}: ${text}`)));
    });
    const r = await fetch(`${url}/api/session`);
    assert.equal(r.status, 401);
    assert.ok((await r.json()).campaign);
    assert.match(await (await fetch(`${url}/`)).text(), /Verge test/);
  } finally {
    child.kill();
  }
});
