// Fight flow and rules fixes from the second battle QA pass: out-of-turn monster turns, re-placing a fighter, temp HP
// and massive damage, Gnome Cunning on every spell save, race words, Stand up at speed 0, gambits while waiting,
// nobody left to act, prone after a fight, moving through creatures, duplicate order entries, the shown speed, Help.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { GameEvent } from '../shared/protocol.ts';
import type { GameState } from '../shared/types.ts';
import { createTable, type Ctx } from '../server/table.ts';
import { damage, rollMods } from '../server/rules/core.ts';
import { hasRaceTrait } from '../shared/races.ts';
import { moveSpeed } from '../shared/spells.ts';
import { crowd, sizeRank } from '../shared/collision.ts';
import { makeState } from './fixture.ts';

const DM = { role: 'dm' } as const;
const P1 = { role: 'player', id: 'p1' } as const;

/** Wen (fighter, p1) at 1,1 and Zib (wizard, p2) at 2,1, both online; a 20 HP kobold. Dice from `q`. */
function setup(mut?: (s: GameState) => void) {
  const s = makeState();
  Object.assign(s.characters.wen.sheet, { cls: 'Fighter 1' });
  s.characters.wen.player = 'p1';
  Object.assign(s.players.p1, { charId: 'wen', online: true });
  s.players.p2 = { id: 'p2', name: 'Bo', charId: 'zib', online: true };
  s.characters.zib.player = 'p2';
  Object.assign(s.characters.zib.sheet, { cls: 'Wizard 1' });
  s.library.kob.sheet.hp = { cur: 20, max: 20, temp: 0 };
  mut?.(s);
  const q: number[] = [];
  const events: GameEvent[] = [];
  const table = createTable(s, { rng: sides => (q.length ? q.shift()! : Math.ceil(sides / 2)), onEvent: e => events.push(e) });
  const place = (lib: string, x: number, y: number) => table.act(DM, { type: 'placeToken', libraryId: lib, x, y }).data as { token: string; char: string };
  const ch = (id: string) => table.state.characters[id];
  const fight = (...inits: number[]) => (q.push(...inits), table.act(DM, { type: 'startCombat' }));
  const cb = () => table.state.combat!;
  const cur = () => table.state.scenes.s1.tokens[cb().order[cb().turn]?.tokenId]?.charId;
  const tok = (id: string) => table.state.scenes.s1.tokens[id];
  const ctx = (rng = () => 10) => ({ state: table.state, actor: DM, rng, emit: (e: GameEvent) => void events.push(e), log() {} }) as unknown as Ctx;
  return { table, q, events, place, ch, fight, cb, cur, tok, ctx };
}
const rollsOf = (events: GameEvent[], from: number, re: RegExp) => events.slice(from).filter(e => e.type === 'roll' && re.test(e.label)) as { dice: number[]; who: string }[];

/* --------------------------------------------------------------- turns */

test('monster turn in a fight: only for the creature whose turn it is (never ends someone else\'s turn)', () => {
  const t = setup();
  const k = t.place('kob', 8, 7);
  t.fight(15, 10, 1); // Wen, Zib, kobold
  const r = t.table.act(DM, { type: 'monsterTurn', token: k.token, next: true });
  assert.equal(r.ok, false);
  assert.match(String(r.error), /not Kobold's turn/);
  assert.equal(t.cur(), 'wen');
  assert.equal(t.cb().economy[k.char].action, true);
  // on its own turn it plays
  t.table.act(DM, { type: 'nextTurn' });
  t.table.act(DM, { type: 'nextTurn' });
  assert.equal(t.table.act(DM, { type: 'monsterTurn', token: k.token, next: true }).ok, true);
  assert.equal(t.cur(), 'wen');
});

test('placing a fighter that is already on the map moves its token: same place in the order, its turn goes on', () => {
  const t = setup(s => (s.scenes.s1.tokens.tw.size = 2));
  t.place('kob', 8, 7);
  t.fight(15, 10, 1);
  const order = JSON.stringify(t.cb().order);
  const r = t.table.act(DM, { type: 'placeToken', charId: 'wen', x: 5, y: 5 }).data as { token: string };
  assert.equal(r.token, 'tw');
  assert.deepEqual([t.tok('tw').x, t.tok('tw').y, t.tok('tw').size], [5, 5, 2]);
  assert.equal(JSON.stringify(t.cb().order), order);
  assert.equal(t.cur(), 'wen');
  assert.equal(t.table.act(P1, { type: 'use', char: 'wen', action: 'act:dodge' }).ok, true);
  // out of a fight a re-placed character still gets one token only
  t.table.act(DM, { type: 'endCombat' });
  t.table.act(DM, { type: 'placeToken', charId: 'zib', x: 0, y: 0 });
  assert.equal(Object.values(t.table.state.scenes.s1.tokens).filter(x => x.charId === 'zib').length, 1);
});

test('removing the creature whose turn it is while everyone else is dead: no turn for the dead, no rounds counting up', () => {
  const t = setup();
  const k = t.place('kob', 8, 7);
  t.fight(15, 10, 1);
  t.ch('zib').conditions = ['dead'];
  t.ch(k.char).conditions = ['dead'];
  const from = t.events.length, round = t.cb().round;
  assert.equal(t.table.act(DM, { type: 'removeToken', token: 'tw' }).ok, true);
  assert.deepEqual(t.events.slice(from).filter(e => e.type === 'turn'), []);
  const r = t.table.act(DM, { type: 'nextTurn' });
  assert.equal(r.errorKey, 'err.nobodyToAct');
  assert.equal(t.cb().round, round);
  // one creature left alive: it gets its turn again next round
  const u = setup();
  const k2 = u.place('kob', 8, 7);
  u.fight(15, 10, 1);
  u.ch('zib').conditions = ['dead'];
  u.ch(k2.char).conditions = ['dead'];
  assert.deepEqual(u.table.act(DM, { type: 'nextTurn' }).data, { token: 'tw', name: 'Wen', kind: 'pc', player: 'p1', round: 2 });
});

test('the order: a token listed twice gets one turn; props take no turns', () => {
  const t = setup();
  const k = t.place('kob', 8, 7);
  t.table.act(DM, { type: 'startCombat', tokens: ['tw', 'tw', k.token] });
  assert.deepEqual(t.cb().order.map(o => o.tokenId).sort(), ['tw', k.token].sort());
  t.table.act(DM, { type: 'endCombat' });
  t.fight(15, 10, 1);
  t.table.act(DM, { type: 'setInitiative', order: [{ token: 'tw', init: 5 }, { token: 'tw', init: 9 }, { token: 'tz', init: 3 }] });
  assert.deepEqual(t.cb().order.map(o => [o.tokenId, o.init]), [['tw', 5], ['tz', 3]]);
  t.table.state.scenes.s1.tokens.crate = { id: 'crate', name: 'Crate', x: 6, y: 6, size: 1 };
  assert.equal(t.table.act(DM, { type: 'setInitiative', order: [{ token: 'tw', init: 5 }, { token: 'crate', init: 20 }] }).error, 'Only creatures take turns');
});

test('a PC waiting to roll initiative can\'t spend a gambit yet', () => {
  const t = setup(s => (s.settings.playersRollInit = true));
  t.place('kob', 8, 7);
  t.fight(10); // the kobold; Wen and Zib wait
  t.table.act(DM, { type: 'nextTurn' }); // Wen's place, not rolled yet
  const r = t.table.act(P1, { type: 'creative', text: 'I throw sand' });
  assert.equal(r.errorKey, 'err.rollInitFirst');
  assert.equal(t.cb().economy.wen.creative, t.table.state.settings.creativeCharges);
  t.q.push(15);
  t.table.act(P1, { type: 'rollInitiative' });
  assert.equal(t.table.act(P1, { type: 'creative', text: 'I throw sand' }).ok, true);
});

/* --------------------------------------------------------------- damage, saves, races */

test('massive damage on a downed PC: temp HP soak first, only the rest counts against the HP maximum', () => {
  const t = setup();
  const wen = t.ch('wen');
  const down = (temp: number) => {
    wen.sheet.hp = { cur: 0, max: 10, temp };
    wen.conditions = ['down'];
    wen.deathSaves = { ok: 0, fail: 0 };
  };
  down(5);
  damage(t.ctx(), wen, 12); // 7 gets through: a failed death save
  assert.deepEqual([wen.conditions, wen.sheet.hp.temp, wen.deathSaves], [['down'], 0, { ok: 0, fail: 1 }]);
  down(5);
  damage(t.ctx(), wen, 15); // 10 gets through: dead
  assert.ok(wen.conditions.includes('dead'));
  down(5);
  damage(t.ctx(), wen, 3); // all soaked: no failure
  assert.deepEqual([wen.sheet.hp.temp, wen.deathSaves], [2, { ok: 0, fail: 0 }]);
});

test('Gnome Cunning: Sanctuary\'s save, repeat saves, Eyebite and magic items count as magic', () => {
  const t = setup(s => {
    s.characters.wen.sheet.race = 'Rock Gnome';
    Object.assign(s.characters.zib.sheet, { cls: 'Cleric 1', spells: ['Sanctuary'] });
    s.characters.zib.side = 'enemy';
  });
  t.place('kob', 8, 7);
  t.fight(10, 15, 1); // Zib first
  assert.equal(t.table.act(DM, { type: 'use', char: 'zib', action: 'spell:sanctuary', targets: ['tz'] }).ok, true);
  t.table.act(DM, { type: 'nextTurn' });
  const from = t.events.length;
  t.table.act(P1, { type: 'use', char: 'wen', action: 'w:0', targets: ['tz'] });
  assert.equal(rollsOf(t.events, from, /WIS save/)[0]?.dice.length, 2, 'advantage on the WIS save against Sanctuary');
  // the hook itself: a spell key or a magic item's power is magic; a save without one isn't
  const adv = (spell?: string) => rollMods(t.ctx(), t.ch('wen'), 'save', 'wis', undefined, spell ? { spell } : undefined).adv;
  assert.deepEqual([adv('eyebite'), adv("tasha's hideous laughter"), adv('item:wand-of-fear'), adv()], [1, 1, 1, 0]);
  // the call sites pass the spell along
  const spells = readFileSync(new URL('../server/rules/spells.ts', import.meta.url), 'utf8');
  const control = readFileSync(new URL('../server/rules/control.ts', import.meta.url), 'utf8');
  assert.match(spells, /saveRoll\(ctx, att, 'wis', undefined, dc, 0, \{ spell: 'sanctuary'/);
  assert.match(spells, /total = saveRoll\(ctx, c, 'wis', h\.e\.conds, dc, 0, \{ spell: h\.e\.spell/); // Otto's
  assert.match(spells, /const from = \{ spell: e\.spell, by: x\.id \};/); // repeat saves when damaged
  assert.match(control, /\['sickened'\], dc, 0, \{ spell: 'eyebite'/);
});

test('race words: Elven, Eladrin, Shadar-kai are elves; Svirfneblin and deep gnomes are gnomes; the text wins over a stale race id', () => {
  const fey = (race: string, raceId?: string) => hasRaceTrait({ race, raceId }, 'fey_ancestry');
  const gnome = (race: string) => hasRaceTrait({ race }, 'gnome_cunning');
  for (const r of ['Elf', 'Elven', 'Wood Elf', 'Half-Elf', 'half elf', 'Drow', 'Medium humanoid (elf)', 'Eladrin', 'Shadar-kai']) assert.ok(fey(r), r);
  for (const r of ['Human', 'Self-made', 'Half-Orc', 'Gnome', 'humanoid']) assert.ok(!fey(r), r);
  for (const r of ['Gnome', 'Rock Gnome', 'Svirfneblin', 'Deep Gnome', 'Gnomish tinker']) assert.ok(gnome(r), r);
  for (const r of ['Elf', 'Human', 'Half-Orc']) assert.ok(!gnome(r), r);
  assert.ok(fey('Wood Elf', 'human'), 'a sheet left on human whose race text names an elf');
  assert.ok(!fey('Human', 'elf'), 'the text names another race: the text wins');
  assert.ok(fey('', 'elf') && fey('Moon-touched', 'elf'), 'text naming no race: the id');
  assert.ok(hasRaceTrait({ raceId: 'elf', subrace: 'high-elf', race: 'High Elf' }, 'elf_weapon_training'));
});

/* --------------------------------------------------------------- prone, standing */

test('Stand up at speed 0 (grappled) says why, not "needs 0 ft"', () => {
  const t = setup();
  t.place('kob', 8, 7);
  t.fight(15, 10, 1);
  t.ch('wen').conditions.push('prone', 'grappled');
  const r = t.table.act(P1, { type: 'use', char: 'wen', action: 'act:stand' });
  assert.equal(r.errorKey, 'err.cantStandSpeed0');
  assert.equal(r.error, "Wen can't stand up while their speed is 0");
});

test('prone ends with the fight, also for a PC who lay down at 0 HP and is healed afterwards', () => {
  const t = setup();
  t.place('kob', 8, 7);
  t.fight(15, 10, 1);
  t.table.act(DM, { type: 'setHp', char: 'wen', hp: 0 });
  t.table.act(DM, { type: 'setConditions', char: 'wen', conditions: [...t.ch('wen').conditions, 'prone'] });
  assert.deepEqual(t.ch('wen').conditions.sort(), ['down', 'prone']);
  t.table.act(DM, { type: 'endCombat' });
  t.table.act(DM, { type: 'setHp', char: 'wen', hp: 12 });
  t.fight(15, 10, 1);
  assert.deepEqual(t.ch('wen').conditions, []);
});

/* --------------------------------------------------------------- moving among creatures */

test('player moves in a fight: never end on a creature, through allies yes, around enemies (2 sizes apart: through)', () => {
  const t = setup(s => Object.assign(s.scenes.s1.tokens.tz, { x: 2, y: 1 }));
  t.place('kob', 1, 3);
  t.fight(15, 10, 1); // Wen's turn
  assert.equal(t.table.act(P1, { type: 'move', token: 'tw', x: 2, y: 1 }).errorKey, 'err.occupied'); // on Zib
  assert.equal(t.table.act(P1, { type: 'move', token: 'tw', x: 1, y: 3 }).errorKey, 'err.occupied'); // on the kobold
  // through Zib's square (an ally) in a straight line
  let from = t.events.length;
  assert.equal(t.table.act(P1, { type: 'move', token: 'tw', x: 3, y: 1 }).ok, true);
  const walk1 = t.events.slice(from).find(e => e.type === 'walk') as { path: number[][] };
  assert.deepEqual(walk1.path, [[1, 1], [3, 1]]);
  assert.equal(t.cb().economy.wen.moved, 10);
  // the kobold's square is in the way: the walk goes around it
  t.table.act(DM, { type: 'move', token: 'tw', x: 1, y: 2 });
  t.cb().economy.wen.moved = 0;
  from = t.events.length;
  assert.equal(t.table.act(P1, { type: 'move', token: 'tw', x: 1, y: 4 }).ok, true);
  const walk2 = t.events.slice(from).filter(e => e.type === 'walk').flatMap(e => (e as { path: number[][] }).path);
  assert.ok(!walk2.some(([x, y]) => x === 1 && y === 3), JSON.stringify(walk2));
  assert.deepEqual([t.tok('tw').x, t.tok('tw').y], [1, 4]);
  // a huge foe (2+ sizes bigger): straight through
  const u = setup(s => Object.assign(s.scenes.s1.tokens.tz, { x: 9, y: 7 }));
  const big = u.place('kob', 2, 0);
  u.table.act(DM, { type: 'updateToken', token: big.token, size: 3 });
  u.fight(15, 10, 1);
  from = u.events.length;
  assert.equal(u.table.act(P1, { type: 'move', token: 'tw', x: 5, y: 1 }).ok, true);
  assert.deepEqual((u.events.slice(from).find(e => e.type === 'walk') as { path: number[][] }).path[0], [1, 1]);
  assert.equal(u.cb().economy.wen.moved, 20);
  // the DM's hand stays free
  assert.equal(u.table.act(DM, { type: 'move', token: 'tz', x: 3, y: 1 }).ok, true);
});

test('crowd: size steps and who blocks', () => {
  assert.deepEqual([0.5, 1, 2, 3, 4, 6].map(sizeRank), [0, 2, 3, 4, 5, 5]);
  const me = { x: 0, y: 0, size: 1, side: 'party' };
  const c = crowd(me, [{ x: 1, y: 0, size: 1, side: 'enemy' }, { x: 0, y: 1, size: 1, side: 'party' }, { x: 2, y: 2, size: 1, side: 'neutral' }]);
  assert.deepEqual([c.occupied!(1, 0), c.occupied!(0, 1), c.occupied!(2, 2)], [true, false, false]);
  assert.deepEqual([c.taken(1, 0), c.taken(0, 1), c.taken(2, 2), c.taken(3, 3)], [true, true, true, false]);
  assert.equal(crowd(me, [{ x: 0, y: 1, size: 1, side: 'party' }]).occupied, undefined);
});

/* --------------------------------------------------------------- speed shown, Help */

test('the movement budget is the server\'s speed (Haste, Dash, grappled), and the clients show the same', () => {
  const t = setup();
  const wen = t.ch('wen');
  const base = wen.sheet.speed;
  wen.conditions = ['hasted'];
  assert.equal(moveSpeed(wen), base * 2);
  wen.conditions = ['hasted', 'dashing'];
  assert.equal(moveSpeed(wen), base * 4);
  wen.conditions = ['grappled', 'dashing'];
  assert.equal(moveSpeed(wen), 0);
  const src = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8');
  assert.match(src('../client/src/player/bar.tsx'), /moveSpeed\(mine\) - eco\.moved/);
  assert.match(src('../client/src/tokenmenu.tsx'), /const speed = moveSpeed\(mine\)/);
  const stage = src('../client/src/map/stage.ts');
  assert.match(stage, /left = moveSpeed\(c\) - \(eco\?\.moved \|\| 0\)/);
  assert.match(stage, /const speed = c \? moveSpeed\(c\) : 30/);
  assert.match(stage, /reachable\(sc, t, size, left, near\.occupied, crawlCost\(c!\) > 1\)/); // crawling while prone: one more foot per foot (shared/collision.ts)
  for (const f of ['../client/src/player/bar.tsx', '../client/src/tokenmenu.tsx', '../client/src/map/stage.ts']) assert.doesNotMatch(src(f), /sheet\.speed \* \(/, f);
});

test('Help lasts until the start of the helper\'s next turn', () => {
  const t = setup();
  t.place('kob', 1, 2);
  t.fight(15, 10, 1); // Wen, Zib, kobold
  assert.equal(t.table.act(P1, { type: 'use', char: 'wen', action: 'act:help', targets: ['tz'] }).ok, true);
  t.table.act(DM, { type: 'nextTurn' }); // Zib's turn: still helped
  assert.ok(t.ch('zib').conditions.includes('helped'));
  t.table.act(DM, { type: 'nextTurn' }); // the kobold
  assert.ok(t.ch('zib').conditions.includes('helped'));
  t.table.act(DM, { type: 'nextTurn' }); // Wen again: the help is gone
  assert.equal(t.cur(), 'wen');
  assert.ok(!t.ch('zib').conditions.includes('helped'));
});
