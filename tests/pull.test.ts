import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { campaignStore } from '../server/campaigns.ts';
import { pullCount, pullNew } from '../server/pull.ts';
import type { Character, Side } from '../shared/types.ts';
import { makeState, sheet } from './fixture.ts';

const npc = (id: string, name: string, side: Side = 'neutral'): Character => ({ id, kind: 'npc', side, sheet: sheet(name), conditions: [] });

test("pull: a seed's new scenes, characters, library, quests, handouts and shops come in; nothing in the game changes", () => {
  const live = makeState();
  live.characters.gob = npc('gob', 'Goblin', 'enemy');
  live.characters.gob.sheet.hp.cur = 1; // the game's own changes stay
  live.characters.suri2 = { ...npc('suri2', 'Suri', 'party'), kind: 'pc' }; // a companion who became a PC
  live.journal = { quests: [{ id: 'q1', title: 'Old', status: 'completed', updates: [], t: 1, changed: 1, objectives: [] }] as never, notes: [], entries: [] };
  const seed = makeState();
  delete seed.characters.zib; // not in the seed: stays in the game
  seed.characters.gob = npc('gob', 'Goblin', 'enemy');
  seed.characters.renna = npc('renna', 'Renna');
  seed.characters.ama = { ...npc('ama', 'Ama', 'party'), kind: 'pc' };
  seed.characters.suri = npc('suri', 'Suri', 'party');
  seed.characters.ghost = npc('ghost', 'Ghost', 'enemy'); // on no new scene: stays out
  seed.scenes.act2 = {
    id: 'act2', name: 'Wilds', grid: { size: 40, offsetX: 0, offsetY: 0, feet: 5, cols: 24, rows: 16 },
    tokens: {
      t1: { id: 't1', charId: 'wen', x: 1, y: 1, size: 1 }, // a PC the game has: keeps its starting spot
      t0: { id: 't0', charId: 'ama', x: 0, y: 1, size: 1 }, // a seed PC the game doesn't have: dropped
      t2: { id: 't2', charId: 'renna', x: 2, y: 1, size: 1 },
      t3: { id: 't3', charId: 'suri', x: 3, y: 1, size: 1 }, // same name as the game's Suri: points at hers
      t4: { id: 't4', charId: 'gob', x: 4, y: 1, size: 1 },
    },
  };
  seed.library.sandviper = { id: 'sandviper', sheet: sheet('Sandviper') } as never;
  seed.shops = { lantern: { id: 'lantern', name: 'Lantern stores', stock: [] } as never };
  seed.handouts = [{ id: 'h2', title: 'Map of the Wilds', t: 2 } as never];
  seed.journal = { quests: [
    { id: 'q1', title: 'Old (changed)', status: 'active', updates: [], t: 1, changed: 2, objectives: [] },
    { id: 'q2', title: 'Shelter', status: 'active', hidden: true, updates: [], t: 2, changed: 2, objectives: [] },
    { id: 'q3', title: 'old', status: 'active', updates: [], t: 3, changed: 3, objectives: [] }, // the game has it under its own id
  ] as never, notes: [], entries: [] };

  const preview = pullNew(structuredClone(live), seed);
  const before = JSON.stringify(live);
  const added = pullNew(live, seed);
  assert.deepEqual(added, preview, 'the preview says exactly what happens');
  assert.ok(JSON.stringify(live) !== before);
  assert.deepEqual(added, { scenes: ['Wilds'], characters: ['Renna'], library: ['Sandviper'], quests: ['Shelter'], handouts: ['Map of the Wilds'], shops: ['Lantern stores'] });
  assert.deepEqual(Object.values(live.scenes.act2.tokens).map(t => t.charId), ['wen', 'renna', 'suri2', 'gob']);
  assert.equal(live.characters.gob.sheet.hp.cur, 1);
  assert.ok(live.characters.zib && !live.characters.ghost && !live.characters.suri);
  assert.equal(live.journal!.quests.find(q => q.id === 'q1')!.title, 'Old');
  assert.equal(live.journal!.quests.find(q => q.id === 'q2')!.hidden, true);
  assert.equal(pullCount(pullNew(live, seed)), 0, 'a second pull adds nothing');
});

test('pull files: new and changed seed files reach the save; the old copy is backed up, the sprite list merged', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'verge-pull-'));
  const seeds = path.join(root, 'seeds'), saves = path.join(root, 'saves');
  const src = path.join(seeds, 'saga'), dst = path.join(saves, 'saga-copy');
  for (const d of [path.join(src, 'maps'), path.join(src, 'sprites'), path.join(dst, 'maps'), path.join(dst, 'sprites')]) fs.mkdirSync(d, { recursive: true });
  const put = (f: string, s: string, t: number) => (fs.writeFileSync(f, s), fs.utimesSync(f, t, t));
  fs.writeFileSync(path.join(src, 'campaign.json'), JSON.stringify(makeState()));
  put(path.join(dst, 'state.json'), JSON.stringify(makeState()), 2000);
  put(path.join(src, 'maps', 'old.png'), 'old', 1000); // copied before: the save's copy is newer
  put(path.join(dst, 'maps', 'old.png'), 'old', 2000);
  put(path.join(src, 'maps', 'new.png'), 'new', 3000);
  put(path.join(src, 'bible.md'), 'act 2', 3000);
  put(path.join(dst, 'bible.md'), 'act 1', 2000);
  put(path.join(src, 'my-notes.md'), 'x', 3000); // not one of the campaign docs: stays out
  put(path.join(src, 'sprites', 'index.json'), JSON.stringify([{ id: 'a', v: 2 }, { id: 'b' }]), 3000);
  put(path.join(dst, 'sprites', 'index.json'), JSON.stringify([{ id: 'a', v: 1 }, { id: 'mine' }]), 2000);
  const c = campaignStore(saves, seeds);
  assert.deepEqual(c.pullFiles('saga', 'saga-copy', true).sort(), ['bible.md', 'maps/new.png', 'sprites/index.json']);
  assert.ok(!fs.existsSync(path.join(dst, 'maps', 'new.png')), 'a dry run copies nothing');
  c.pullFiles('saga', 'saga-copy');
  assert.equal(fs.readFileSync(path.join(dst, 'maps', 'new.png'), 'utf8'), 'new');
  assert.equal(fs.readFileSync(path.join(dst, 'bible.md'), 'utf8'), 'act 2');
  const bak = fs.readdirSync(path.join(saves, '.backups', 'saga-copy'));
  assert.equal(fs.readFileSync(path.join(saves, '.backups', 'saga-copy', bak[0], 'bible.md'), 'utf8'), 'act 1');
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dst, 'sprites', 'index.json'), 'utf8')), [{ id: 'a', v: 2 }, { id: 'b' }, { id: 'mine' }]);
  assert.deepEqual(c.pullFiles('saga', 'saga-copy', true), [], 'nothing left to copy');
  assert.deepEqual(c.pullFiles('saga', 'saga'), [], 'from its own seed: served from the seed already');
  assert.ok(typeof c.seedGame('saga') !== 'string' && typeof c.seedGame('saga-copy') === 'string');
});
