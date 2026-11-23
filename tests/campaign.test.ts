import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { campaignDir, load } from '../server/store.ts';

const ID = 'guild-of-last-resort';
const state = load(ID, fs.mkdtempSync(path.join(os.tmpdir(), 'verge-saves-')));

test('seed: five PCs with sane sheets', () => {
  const pcs = Object.values(state.characters).filter(c => c.kind === 'pc');
  assert.equal(pcs.length, 5);
  for (const c of pcs) {
    assert.equal(c.side, 'party');
    assert.equal(c.player, undefined);
    const s = c.sheet;
    assert.ok(s.hp.cur > 0 && s.hp.cur <= s.hp.max, s.name);
    assert.ok(s.ac >= 10 && s.level >= 1 && s.attacks.length > 0, s.name);
    for (const v of Object.values(s.abilities)) assert.ok(v >= 3 && v <= 20, s.name);
  }
  const wen = state.characters.wen.sheet;
  assert.equal(wen.abilities.dex, 16);
  assert.equal(wen.skills.sleight_of_hand, 7);
  assert.deepEqual(wen.attacks[0], { name: 'Shortsword', bonus: 5, damage: '1d6+3 piercing' });
  assert.ok(state.characters.ostric.sheet.spells.includes('Cure Wounds'));
  assert.deepEqual(state.characters.zib.sheet.slots, [2]);
});

test('seed: 15 library NPCs, NPC copies link to them', () => {
  assert.equal(Object.keys(state.library).length, 15);
  for (const c of Object.values(state.characters)) if (c.kind === 'npc') assert.ok(state.library[c.libraryId!], c.id);
  assert.equal(state.scenes[state.activeScene].name, "3 - Hobb's Rat Cellar");
  assert.equal(state.combat, null);
});

test('seed: tokens sit inside their grid and point at existing characters', () => {
  for (const sc of Object.values(state.scenes)) {
    const seen = new Set<string>();
    for (const t of Object.values(sc.tokens)) {
      assert.ok(t.x >= 0 && t.y >= 0 && t.x + t.size <= sc.grid.cols && t.y + t.size <= sc.grid.rows, `${sc.id}/${t.id}`);
      assert.ok(t.charId && state.characters[t.charId], `${sc.id}/${t.id}`);
      assert.ok(!seen.has(t.charId), `${t.charId} twice in ${sc.id}`);
      seen.add(t.charId);
    }
  }
});

test('load: tokens left between squares (an older walk into range) go to the nearest square', () => {
  const s = structuredClone(state);
  const sc = s.scenes[s.activeScene];
  const t = Object.values(sc.tokens)[0];
  Object.assign(t, { x: 8.04, y: 8.68 });
  const saves = fs.mkdtempSync(path.join(os.tmpdir(), 'verge-saves-'));
  fs.mkdirSync(path.join(saves, ID));
  fs.writeFileSync(path.join(saves, ID, 'state.json'), JSON.stringify(s));
  const back = load(ID, saves).scenes[s.activeScene].tokens[t.id];
  assert.deepEqual([back.x, back.y], [8, 9]);
});

test('seed: every map and portrait url points to a file', () => {
  const urls = [
    ...Object.values(state.scenes).map(s => s.map?.url),
    ...Object.values(state.characters).map(c => c.sheet.portrait),
    ...Object.values(state.library).map(n => n.sheet.portrait),
  ].filter(u => u !== undefined);
  assert.ok(urls.length > 20);
  for (const u of urls) {
    assert.match(u, /^\/c\/(maps|portraits)\//);
    assert.ok(fs.existsSync(path.join(campaignDir(ID), u.slice(3))), u);
  }
});
