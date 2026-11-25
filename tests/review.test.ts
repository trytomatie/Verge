// Dev review tool: the save endpoint (server/review.ts, only with --dev, never outside reviews/) and the client's
// pure helpers (client/src/review/pure.ts).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { startServer } from '../server/app.ts';
import { pngOf, REVIEW_MAX_BYTES, reviewFolderName, reviewRoute, reviewSlug, saveReview } from '../server/review.ts';
import { boxOf, excerpt, fontKey, gameContext, makeLogRing, mapTarget, pageOf, selectorPath, slugSource, type ElLike } from '../client/src/review/pure.ts';
import { makeState } from './fixture.ts';

const root = path.resolve(import.meta.dirname, '..');
// a 1x1 PNG
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const tmp = (p: string) => fs.mkdtempSync(path.join(os.tmpdir(), p));

test('slug and folder name: safe characters only, local time stamp first', () => {
  assert.equal(reviewSlug('Hotbar: overlaps the log!!'), 'hotbar-overlaps-the-log');
  assert.equal(reviewSlug('../../etc/passwd'), 'etc-passwd');
  assert.equal(reviewSlug('..\\..\\Windows'), 'windows');
  assert.equal(reviewSlug(''), '');
  assert.equal(reviewSlug(undefined), '');
  assert.ok(reviewSlug('x'.repeat(100)).length <= 40);
  const d = new Date(2026, 10, 25, 9, 5, 3);
  assert.equal(reviewFolderName(d), '2026-11-25_09-05-03');
  assert.equal(reviewFolderName(d, 'Token menu'), '2026-11-25_09-05-03-token-menu');
});

test('saveReview writes shot.png, shot-clean.png and review.json in a new folder; refuses a non-PNG', () => {
  const dir = tmp('verge-review-');
  assert.equal(saveReview(dir, { shot: 'data:image/png;base64,aGVsbG8=', review: {} }), 'shot must be a PNG data URL');
  assert.equal(saveReview(dir, { shot: PNG }), 'review must be an object');
  const now = new Date(2026, 0, 2, 3, 4, 5);
  const r = saveReview(dir, { shot: PNG, clean: PNG, slug: '../x', review: { note: 'hi', marks: [{ n: 1 }] } }, now, { server: { commit: 'abc' } });
  assert.ok(typeof r !== 'string');
  assert.equal(r.folder, '2026-01-02_03-04-05-x');
  assert.equal(path.dirname(r.path), path.resolve(dir));
  assert.deepEqual(fs.readdirSync(r.path).sort(), ['review.json', 'shot-clean.png', 'shot.png']);
  const j = JSON.parse(fs.readFileSync(path.join(r.path, 'review.json'), 'utf8'));
  assert.equal(j.note, 'hi');
  assert.equal(j.server.commit, 'abc');
  assert.deepEqual(j.files, ['shot.png', 'shot-clean.png', 'review.json']);
  // the same second again: a second folder, nothing overwritten
  const r2 = saveReview(dir, { shot: PNG, slug: '../x', review: {} }, now);
  assert.ok(typeof r2 !== 'string');
  assert.equal(r2.folder, '2026-01-02_03-04-05-x-2');
  assert.ok(!fs.existsSync(path.join(r2.path, 'shot-clean.png')));
  assert.ok(pngOf(PNG) && !pngOf(42) && !pngOf('nope'));
});

/** The route on a bare http server. */
async function withRoute(enabled: boolean, f: (url: string, dir: string) => Promise<void>) {
  const dir = path.join(tmp('verge-review-route-'), 'reviews');
  const srv = http.createServer((req, res) => void reviewRoute(req, res, { enabled, dir, originOk: r => !r.headers.origin || r.headers.origin === 'http://ok', loggedIn: r => r.headers.cookie !== 'none' }));
  await new Promise<void>(ok => srv.listen(0, '127.0.0.1', ok));
  try {
    await f(`http://127.0.0.1:${(srv.address() as { port: number }).port}/api/dev/review`, dir);
  } finally {
    srv.close();
  }
}

test('POST /api/dev/review: saves in dev, replies with the folder; refuses GET, a foreign origin, bad JSON and too big', async () => {
  await withRoute(true, async (url, dir) => {
    const post = (body: string, headers: Record<string, string> = {}) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body });
    const ok = await post(JSON.stringify({ slug: 'map edge', shot: PNG, review: { marks: [] } }));
    assert.equal(ok.status, 200);
    const r = await ok.json();
    assert.match(r.folder, /^\d{4}-\d\d-\d\d_\d\d-\d\d-\d\d-map-edge$/);
    assert.equal(r.rel, `reviews/${r.folder}`);
    assert.ok(fs.existsSync(path.join(dir, r.folder, 'shot.png')));
    assert.ok(fs.existsSync(path.join(dir, r.folder, 'review.json')));
    assert.equal((await fetch(url)).status, 405);
    assert.equal((await post('{}', { origin: 'http://evil' })).status, 403);
    assert.equal((await post(JSON.stringify({ shot: PNG, review: { marks: [] } }), { cookie: 'none' })).status, 401, 'signed in only (a --dev server behind the tunnel)');
    assert.equal((await post('{nope')).status, 400);
    assert.equal((await post(JSON.stringify({ shot: 'x', review: {} }))).status, 400);
    assert.equal((await post('"' + 'a'.repeat(REVIEW_MAX_BYTES) + '"')).status, 413);
    assert.equal(fs.readdirSync(dir).length, 1, 'only the good one was written');
  });
  await withRoute(false, async (url, dir) => {
    const res = await fetch(url, { method: 'POST', body: JSON.stringify({ shot: PNG, review: {} }) });
    assert.equal(res.status, 404);
    assert.ok(!fs.existsSync(dir), 'nothing written without --dev');
  });
});

test('the real server without --dev has no review endpoint', async () => {
  const dir = tmp('verge-review-srv-');
  fs.mkdirSync(path.join(dir, 'dist'));
  fs.writeFileSync(path.join(dir, 'dist', 'index.html'), '<!doctype html><title>Verge test</title>');
  const reviewsDir = path.join(dir, 'reviews');
  const v = await startServer({ configFile: path.join(dir, 'verge.config.json'), savesDir: path.join(dir, 'saves'), campaignsDir: path.join(root, 'campaigns'), customCampaignsDir: path.join(dir, 'custom'), distDir: path.join(dir, 'dist'), assetsDir: path.join(root, 'assets'), reviewsDir, port: 0, noTwitch: true });
  try {
    const res = await fetch(`${v.url}/api/dev/review`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ shot: PNG, review: {} }) });
    assert.equal(res.status, 404);
    assert.ok(!fs.existsSync(reviewsDir));
    assert.equal((await fetch(`${v.url}/api/dev/flush`, { method: 'POST' })).status, 404, 'no save flush endpoint without --dev either');
  } finally {
    await v.stop();
  }
});

test('selectorPath: tags and classes up to the first id; excerpt squashes and cuts', () => {
  const el = (tagName: string, o: Partial<ElLike> = {}, parentElement: ElLike | null = null): ElLike => ({ tagName, parentElement, ...o });
  const body = el('BODY');
  const rootEl = el('DIV', { id: 'root' }, body);
  const main = el('MAIN', { className: 'dm  screen wide extra' }, rootEl);
  const btn = el('BUTTON', { className: 'btn gold' }, main);
  assert.equal(selectorPath(btn), 'div#root > main.dm.screen.wide > button.btn.gold');
  assert.equal(selectorPath(el('svg', { className: { baseVal: 'x' } }, body)), 'svg');
  assert.equal(selectorPath(btn, 2), 'main.dm.screen.wide > button.btn.gold');
  assert.equal(selectorPath(null), '');
  assert.equal(excerpt('  a \n\n b  '), 'a b');
  assert.equal(excerpt('x'.repeat(200)).length, 120);
});

test('mark helpers: box from any two corners, page names, slug source, console ring', () => {
  assert.deepEqual(boxOf(50, 40, 10, 100), { x: 10, y: 40, w: 40, h: 60 });
  assert.equal(pageOf('/stream', undefined), 'stream');
  assert.equal(pageOf('/', 'dm'), 'dm');
  assert.equal(pageOf('/', 'player'), 'player');
  assert.equal(pageOf('/', undefined), 'login');
  assert.equal(fontKey("'DotGothic16'", 'U+0000-00FF, U+0131, U+2000-206F'), fontKey('DotGothic16', 'U+0-FF, U+131, U+2000-206F'));
  assert.equal(fontKey('A', 'U+4??'), 'A|400-4ff');
  assert.equal(fontKey('A'), fontKey('A', 'U+0-10FFFF'));
  assert.notEqual(fontKey('A', 'U+0-FF'), fontKey('B', 'U+0-FF'));
  assert.equal(slugSource('  the hotbar hides the log on small screens  '), 'the hotbar hides the log');
  const ring = makeLogRing(3);
  for (let i = 0; i < 5; i++) ring.push('warn', ['line', i]);
  ring.push('error', [new Error('boom')]);
  assert.equal(ring.lines.length, 3);
  assert.equal(ring.lines[2].text, 'Error: boom');
  assert.equal(ring.lines[0].text, 'line 3');
});

test('mark -> map: the square and the token there with its character name; game context has ids and names only', () => {
  const s = makeState();
  const sc = s.scenes[s.activeScene];
  const tk = Object.values(sc.tokens).find(t => t.charId)!;
  const name = s.characters[tk.charId!].sheet.name;
  assert.deepEqual(mapTarget({ square: [3, 4], token: tk.id }, s), { square: [3, 4], token: { id: tk.id, name, charId: tk.charId, at: [tk.x, tk.y] } });
  assert.deepEqual(mapTarget({ square: [0, 0], token: null }, s), { square: [0, 0], token: null });
  assert.deepEqual(mapTarget({ square: [0, 0], token: 'gone' }, s), { square: [0, 0], token: null });
  assert.equal(mapTarget(null, s), undefined);
  const order = [{ tokenId: tk.id, init: 12 }];
  const c = gameContext({ ...s, combat: { round: 2, turn: 0, order } }, { role: 'dm' }, { selected: tk.id, myToken: null });
  assert.deepEqual(c.activeScene, { id: sc.id, name: sc.name });
  assert.equal(c.combat?.round, 2);
  assert.equal(c.combat?.current?.name, name);
  assert.equal(c.selectedToken?.id, tk.id);
  assert.equal(c.myToken, null);
  const pid = Object.keys(s.players).find(id => s.players[id].charId);
  if (pid) assert.equal(gameContext(s, { role: 'player', id: pid }, null).myChar?.id, s.players[pid].charId);
  assert.ok(JSON.stringify(c).length < 2000, 'small');
  assert.equal(gameContext(null, null, null).activeScene, null);
});
