// The DM's flow around the table: a new campaign's first scene, inviting over the internet link (join approval),
// the "Saved" signal (DM only), the DM link page, and the desktop app's DM-screen bridge check.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import WebSocket from 'ws';
import { startServer } from '../server/app.ts';
import { COOKIE, resetFailures } from '../server/auth.ts';
import { emptyState } from '../server/campaigns.ts';
import { dmKeyPage, pageLang } from '../server/dmpage.ts';
import { makeSaver } from '../server/store.ts';
import { fromTable } from '../desktop/data.ts';
import { blankScene, onlyBlankScene } from '../shared/scenes.ts';
import type { GameState } from '../shared/types.ts';
import { makeState } from './fixture.ts';

const root = path.resolve(import.meta.dirname, '..');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'verge-flow-'));
const until = async (ok: () => boolean, ms = 5000) => {
  for (const end = Date.now() + ms; !ok(); ) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise(r => setTimeout(r, 25));
  }
};

function server() {
  const dir = tmp();
  fs.mkdirSync(path.join(dir, 'dist'));
  fs.writeFileSync(path.join(dir, 'dist', 'index.html'), '<!doctype html><title>Verge test</title>');
  return startServer({ configFile: path.join(dir, 'verge.config.json'), savesDir: path.join(dir, 'saves'), campaignsDir: path.join(root, 'campaigns'), customCampaignsDir: path.join(dir, 'custom'), distDir: path.join(dir, 'dist'), assetsDir: path.join(root, 'assets'), port: 0, noTwitch: true });
}

/** A websocket for a cookie that keeps every message; state() is the latest state. */
async function client(url: string, cookie: string) {
  const ws = new WebSocket(url.replace('http', 'ws') + '/ws', { headers: { cookie } });
  const got: { t: string; s?: GameState; ok?: boolean }[] = [];
  ws.on('message', raw => got.push(JSON.parse(String(raw))));
  await new Promise(res => ws.on('open', res));
  let n = 0;
  return {
    got,
    state: () => got.findLast(m => m.t === 'state')?.s,
    act: (a: object) => ws.send(JSON.stringify({ t: 'act', id: ++n, a })),
    close: () => ws.close(),
  };
}

test('a new campaign: only the blank Start scene, so the first scene made opens by default', () => {
  const s = emptyState('', 'New');
  assert.equal(onlyBlankScene(s), true);
  assert.equal(blankScene(Object.values(s.scenes)[0]), true);
  const start = Object.values(s.scenes)[0];
  // a map picture or a tile kit: not blank any more
  assert.equal(onlyBlankScene({ scenes: { a: { ...start, map: { url: '/c/maps/a.png', w: 10, h: 10 } } } }), false);
  assert.equal(onlyBlankScene({ scenes: { a: { ...start, kit: { id: 'k', tiles: [] } } } }), false);
  // two scenes: the DM picks
  assert.equal(onlyBlankScene(makeState()), false);
  assert.equal(blankScene(undefined), false);
});

test('makeSaver tells onWrite about each write: ok, and a failed one (retried)', async () => {
  const dir = tmp();
  const heard: boolean[] = [];
  const saver = makeSaver('camp', dir, 10, 60_000, ok => heard.push(ok));
  saver.save(makeState());
  await until(() => heard.length === 1);
  assert.deepEqual(heard, [true]);
  assert.equal(saver.flush(), true);
  assert.deepEqual(heard, [true], 'nothing pending: no second signal');
  // the save folder is a file: the write fails, stays pending and says so
  const blocked = path.join(dir, 'blocked');
  fs.writeFileSync(blocked, 'x');
  const bad = makeSaver('camp', blocked, 10, 60_000, ok => heard.push(ok));
  bad.save(makeState());
  assert.equal(bad.flush(), false);
  assert.deepEqual(heard, [true, false]);
  assert.equal(bad.pending(), true);
  fs.rmSync(blocked);
  assert.equal(bad.flush(), true);
  assert.deepEqual(heard, [true, false, true]);
});

test('"Saved" goes to the DM screen after a change, never to players', async () => {
  const v = await server();
  try {
    const pr = await fetch(`${v.url}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Ana', password: v.cfg.password }) });
    const pl = await client(v.url, (pr.headers.get('set-cookie') || '').split(';')[0]);
    const dm = await client(v.url, `${COOKIE}=${v.dmCookie()}`);
    await until(() => !!dm.state() && !!pl.state());
    dm.act({ type: 'notes', text: 'a change to save' });
    await until(() => dm.got.some(m => m.t === 'saved'));
    assert.equal(dm.got.find(m => m.t === 'saved')!.ok, true);
    await new Promise(r => setTimeout(r, 100));
    assert.ok(!pl.got.some(m => m.t === 'saved'), 'players hear nothing about saves');
    // a DM screen that opens later learns the last save at once
    const late = await client(v.url, `${COOKIE}=${v.dmCookie()}`);
    await until(() => late.got.some(m => m.t === 'saved'));
    for (const c of [pl, dm, late]) c.close();
  } finally {
    await v.stop();
  }
});

test('the internet link switches join approval on every time it opens', async () => {
  const v = await server();
  const dmc = { cookie: `${COOKIE}=${v.dmCookie()}`, 'content-type': 'application/json' };
  // node stands in for cloudflared: the tunnel "starts" (node exits at once on the unknown script) without reaching Cloudflare
  v.cfg.cloudflared = process.execPath;
  const dm = await client(v.url, dmc.cookie);
  try {
    await until(() => !!dm.state());
    const approval = () => dm.state()!.settings.approval;
    dm.act({ type: 'settings', patch: { approval: false } }); // the DM said no approval before
    await until(() => approval() === false);
    const tunnel = (op: string) => fetch(`${v.url}/api/tunnel`, { method: 'POST', headers: dmc, body: JSON.stringify({ op }) });
    assert.equal((await tunnel('open')).status, 200);
    await until(() => approval() === true);
    // switched off while it runs: stays off; closing and opening again turns it on again
    dm.act({ type: 'settings', patch: { approval: false } });
    await until(() => approval() === false);
    await tunnel('close');
    await tunnel('open');
    await until(() => approval() === true);
    await tunnel('close');
  } finally {
    dm.close();
    await v.stop();
  }
});

test('/dm without the right key: a page in the browser language on where the DM link comes from, no secrets', async () => {
  assert.equal(pageLang('de-DE,de;q=0.9,en;q=0.8'), 'de');
  assert.equal(pageLang('fr-FR,en-US;q=0.7'), 'en');
  assert.equal(pageLang('fr'), 'en');
  assert.equal(pageLang(undefined), 'en');
  assert.match(dmKeyPage('en', 'missing'), /This page needs the DM link/);
  assert.doesNotMatch(dmKeyPage('en', 'wrong'), /<script/i);
  resetFailures();
  const v = await server();
  try {
    const secrets = [v.cfg.dmKey, v.cfg.password, v.cfg.mcpToken, v.cfg.secret];
    const get = (q: string, lang = 'en-US') => fetch(`${v.url}/dm${q}`, { redirect: 'manual', headers: { 'accept-language': lang } });
    const none = await get('');
    assert.equal(none.status, 403);
    assert.match(none.headers.get('content-type') || '', /text\/html/);
    const noneText = await none.text();
    assert.match(noneText, /This page needs the DM link/);
    assert.match(noneText, /Copy DM link/);
    const wrong = await get('?key=nope', 'de-DE,de;q=0.9');
    assert.equal(wrong.status, 403);
    const wrongText = await wrong.text();
    assert.match(wrongText, /Dieser SL-Link funktioniert nicht/);
    assert.match(wrongText, /lang="de"/);
    for (const text of [noneText, wrongText]) for (const s of secrets) assert.ok(!text.includes(s), 'no secret on the page');
    // the right key still signs the DM in
    const ok = await get(`?key=${encodeURIComponent(v.cfg.dmKey)}`);
    assert.equal(ok.status, 302);
  } finally {
    resetFailures();
    await v.stop();
  }
});

test('desktop: the DM screen bridge answers only the table page itself', () => {
  const base = 'http://localhost:8090';
  assert.equal(fromTable('http://localhost:8090/', base), true);
  assert.equal(fromTable('http://localhost:8090', base), true);
  assert.equal(fromTable('http://localhost:8090/dm?x', base), true);
  assert.equal(fromTable('http://localhost:80901/', base), false, 'a lookalike port');
  assert.equal(fromTable('http://localhost:8090.evil.com/', base), false);
  assert.equal(fromTable('https://example.com/', base), false);
  assert.equal(fromTable(undefined, base), false);
  assert.equal(fromTable('http://localhost:8090/', ''), false);
});
