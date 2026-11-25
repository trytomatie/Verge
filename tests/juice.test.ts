import { test } from 'node:test';
import assert from 'node:assert/strict';
import { juiceLevel, onJuice, resetJuiceCache, setJuiceLevel } from '../client/src/juice.ts';

type G = { localStorage?: unknown; matchMedia?: unknown };
const g = globalThis as G;

function withEnv(store: Record<string, string> | 'throw' | null, reduced: boolean | null, f: () => void) {
  const was = { ls: g.localStorage, mm: g.matchMedia };
  g.localStorage = store === 'throw'
    ? { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); } }
    : store && { getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => void (store[k] = v) };
  g.matchMedia = reduced === null ? undefined : () => ({ matches: reduced });
  resetJuiceCache();
  try {
    f();
  } finally {
    g.localStorage = was.ls;
    g.matchMedia = was.mm;
    resetJuiceCache();
  }
}

test('juice: full by default, reduced when the system asks for less motion', () => {
  withEnv({}, null, () => assert.equal(juiceLevel(), 'full'));
  withEnv({}, false, () => assert.equal(juiceLevel(), 'full'));
  withEnv({}, true, () => assert.equal(juiceLevel(), 'reduced'));
});

test('juice: a saved choice wins over the system; storage errors fall back quietly', () => {
  withEnv({ 'verge.juice': 'full' }, true, () => assert.equal(juiceLevel(), 'full'));
  withEnv({ 'verge.juice': 'reduced' }, false, () => assert.equal(juiceLevel(), 'reduced'));
  withEnv({ 'verge.juice': 'nonsense' }, true, () => assert.equal(juiceLevel(), 'reduced'));
  withEnv('throw', true, () => {
    assert.equal(juiceLevel(), 'reduced');
    setJuiceLevel('full'); // can't save: still this page
    assert.equal(juiceLevel(), 'full');
  });
});

test('juice: setting it saves, caches and tells the listeners', () => {
  const store: Record<string, string> = {};
  withEnv(store, null, () => {
    const heard: string[] = [];
    const off = onJuice(l => heard.push(l));
    setJuiceLevel('reduced');
    assert.equal(store['verge.juice'], 'reduced');
    assert.equal(juiceLevel(), 'reduced');
    off();
    setJuiceLevel('full');
    assert.deepEqual(heard, ['reduced']);
  });
});
