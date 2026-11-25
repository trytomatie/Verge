// Crash safety of what Verge keeps on disk: the saver survives a failed write and tries again, a broken state.json
// falls back to history/, a broken config or seats file stops the start instead of being replaced, config writes
// are atomic, and the last-resort crash handlers save first (server/store.ts, auth.ts, seats.ts, crash.ts).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { load, makeSaver, writeAtomic } from '../server/store.ts';
import { loadConfig, writeConfig } from '../server/auth.ts';
import { createSeatStore } from '../server/seats.ts';
import { crashGuards } from '../server/crash.ts';
import { makeState } from './fixture.ts';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'verge-persist-'));
/** Runs f with console.error silenced; returns what was logged. */
function quiet<T>(f: () => T): { out: T; logged: string[] } {
  const err = console.error, logged: string[] = [];
  console.error = (...a: unknown[]) => void logged.push(a.map(String).join(' '));
  try {
    return { out: f(), logged };
  } finally {
    console.error = err;
  }
}
const until = async (ok: () => boolean, ms = 3000) => {
  for (const end = Date.now() + ms; Date.now() < end; ) {
    if (ok()) return;
    await new Promise(r => setTimeout(r, 10));
  }
  assert.fail('timed out');
};

test('a failed save is logged, kept and written on the retry', async () => {
  const dir = tmp(), file = path.join(dir, 'g', 'state.json');
  fs.mkdirSync(file, { recursive: true }); // a folder where the file goes: the rename fails
  const saver = makeSaver('g', dir, 1000, 30);
  const s = makeState();
  s.notes = 'keep me';
  saver.save(s);
  const { out, logged } = quiet(() => saver.flush());
  assert.equal(out, false);
  assert.ok(saver.pending());
  assert.ok(logged.some(l => l.includes('could not write')));
  fs.rmSync(file, { recursive: true });
  const err = console.error;
  console.error = () => {};
  try {
    await until(() => fs.existsSync(file) && fs.statSync(file).isFile());
  } finally {
    console.error = err;
  }
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).notes, 'keep me');
  assert.equal(saver.pending(), false);
  assert.ok(!fs.existsSync(file + '.tmp'));
});

test('writeAtomic replaces the file whole and leaves no temp file, also when it fails', () => {
  const dir = tmp(), f = path.join(dir, 'a.json');
  writeAtomic(f, '{"a":1}');
  writeAtomic(f, '{"a":2}');
  assert.equal(fs.readFileSync(f, 'utf8'), '{"a":2}');
  const d = path.join(dir, 'folder');
  fs.mkdirSync(d);
  assert.throws(() => writeAtomic(d, 'x', 2));
  assert.ok(!fs.existsSync(d + '.tmp'));
  assert.deepEqual(fs.readdirSync(dir).sort(), ['a.json', 'folder']);
});

test('a broken state.json falls back to the newest good history copy, loudly, and is kept aside', () => {
  const dir = tmp(), g = path.join(dir, 'g'), hist = path.join(g, 'history');
  fs.mkdirSync(hist, { recursive: true });
  const old = makeState(), newer = makeState();
  old.notes = 'old';
  newer.notes = 'newer';
  fs.writeFileSync(path.join(hist, '2026-01-01T00-00-00-000Z.json'), JSON.stringify(old));
  fs.writeFileSync(path.join(hist, '2026-01-02T00-00-00-000Z.json'), JSON.stringify(newer));
  fs.writeFileSync(path.join(hist, '2026-01-03T00-00-00-000Z.json'), '{"half": '); // the newest is broken too
  fs.writeFileSync(path.join(g, 'state.json'), '{"v":1,"scen');
  const { out, logged } = quiet(() => load('g', dir));
  assert.equal(out.notes, 'newer');
  assert.ok(logged.some(l => l.includes('could not be read') && l.includes('2026-01-02')));
  assert.ok(!fs.existsSync(path.join(g, 'state.json')));
  assert.equal(fs.readdirSync(g).filter(f => f.startsWith('state.json.broken-')).length, 1);
});

test('a broken state.json with no good copy refuses to load (no silent restart from the seed)', () => {
  const dir = tmp(), g = path.join(dir, 'g');
  fs.mkdirSync(g, { recursive: true });
  fs.writeFileSync(path.join(g, 'state.json'), 'not json');
  assert.throws(() => load('g', dir), /could not be read/);
  assert.equal(fs.readFileSync(path.join(g, 'state.json'), 'utf8'), 'not json');
});

test('a broken config refuses to start and is left alone; a missing one is made', () => {
  const dir = tmp(), f = path.join(dir, 'verge.config.json');
  const made = loadConfig(f);
  assert.ok(made.password && made.mcpToken && made.secret);
  assert.deepEqual(loadConfig(f), made); // read back the same
  fs.writeFileSync(f, '{"password": "abc", ');
  assert.throws(() => loadConfig(f), /could not be read/);
  assert.equal(fs.readFileSync(f, 'utf8'), '{"password": "abc", ');
  fs.writeFileSync(f, '[1, 2]');
  assert.throws(() => loadConfig(f), /could not be read/);
});

test('writeConfig patches the file on disk atomically, keeping the other fields', () => {
  const dir = tmp(), f = path.join(dir, 'verge.config.json');
  const cfg = loadConfig(f);
  writeConfig(f, { campaign: 'other' }, true);
  const back = JSON.parse(fs.readFileSync(f, 'utf8'));
  assert.equal(back.campaign, 'other');
  assert.equal(back.password, cfg.password);
  assert.equal(back.secret, cfg.secret);
  assert.deepEqual(fs.readdirSync(dir), ['verge.config.json']);
});

test('a broken AI seats file stops the start and is not overwritten', () => {
  const dir = tmp(), f = path.join(dir, 'ai-seats.json');
  fs.writeFileSync(f, '{"campaigns": {"x": [');
  assert.throws(() => createSeatStore(f), /could not be read/);
  assert.equal(fs.readFileSync(f, 'utf8'), '{"campaigns": {"x": [');
  const fresh = path.join(dir, 'none.json'); // no file yet: starts empty
  assert.deepEqual(createSeatStore(fresh).list('c'), []);
});

test('crash guards: an uncaught exception saves, then exits 1; a rejection saves and keeps running', () => {
  const calls: string[] = [];
  const g = crashGuards(
    () => void calls.push('flush'),
    code => void calls.push(`exit ${code}`),
  );
  quiet(() => g.rejection(new Error('lost promise')));
  assert.deepEqual(calls, ['flush']);
  quiet(() => g.exception(new Error('boom')));
  assert.deepEqual(calls, ['flush', 'flush', 'exit 1']);
  quiet(() => g.exception(new Error('again'))); // while stopping: nothing more
  assert.equal(calls.length, 3);
  // a flush that throws still exits
  const c2: string[] = [];
  const g2 = crashGuards(
    () => {
      throw new Error('disk gone');
    },
    code => void c2.push(`exit ${code}`),
  );
  quiet(() => g2.exception(new Error('boom')));
  assert.deepEqual(c2, ['exit 1']);
});
