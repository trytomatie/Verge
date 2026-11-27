// Summoning spells place real library creatures under the caster's command (server/rules/control.ts summon).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { GameState, Sheet } from '../shared/types.ts';
import { createTable } from '../server/table.ts';
import { hotbarOf } from '../shared/hotbar.ts';
import { makeState } from './fixture.ts';
import { viewFor } from '../server/view.ts';
import { summonable } from '../shared/summons.ts';
import fs from 'node:fs';

const DM = { role: 'dm' } as const;
const P1 = { role: 'player', id: 'p1' } as const;

/** Zib the caster (WIS/INT 16, the given class) at 2,1, Wen at 1,1 on a 30x20 map; kobolds in the library. */
function setup(zib: Partial<Sheet>, mut?: (s: GameState) => void) {
  const s = makeState();
  Object.assign(s.scenes.s1.grid, { cols: 30, rows: 20 });
  Object.assign(s.characters.zib.sheet, { abilities: { ...s.characters.zib.sheet.abilities, int: 16, wis: 16 }, hp: { cur: 40, max: 40, temp: 0 }, ...zib });
  mut?.(s);
  const q: number[] = [];
  const table = createTable(s, { rng: sides => (q.length ? q.shift()! : Math.ceil(sides / 2)) });
  const cast = (spell: string, o: Record<string, unknown> = {}) => table.act(DM, { type: 'use', char: 'zib', action: `spell:${spell}`, ...o });
  const mine = () => Object.values(table.state.characters).filter(c => c.owner === 'zib');
  return { table, q, cast, mine, s: () => table.state };
}

test('conjure animals: eight CR 1/4 beasts (the pick), on the caster\'s side and under its command; gone when concentration ends', () => {
  const { cast, mine, s, table } = setup({ cls: 'Druid 5', level: 5, spells: ['Conjure Animals', 'Moonbeam'] });
  const bar = hotbarOf(s(), 'zib').entries.find(e => e.id === 'spell:conjure animals')!;
  assert.equal(bar.target, 'area');
  assert.ok(bar.picks!.some(p => p.id === 'wolf') && !bar.picks!.some(p => p.id === 'elephant'));
  assert.equal(cast('conjure animals', { item: 'wolf', at: [8, 5] }).ok, true);
  assert.equal(mine().length, 8);
  assert.ok(mine().every(c => c.side === 'party' && c.libraryId === 'summon-wolf'));
  assert.ok(s().library['summon-wolf'], 'a library entry for the summon');
  const toks = Object.values(s().scenes.s1.tokens).filter(t => mine().some(c => c.id === t.charId));
  assert.equal(toks.length, 8);
  cast('moonbeam', { at: [20, 15] }); // another concentration spell
  assert.equal(mine().length, 0);
  assert.equal(Object.values(table.state.scenes.s1.tokens).length, 2);
});

test('conjure animals: the default is the strongest beast; a 5th-level slot brings twice as many; out of range is refused', () => {
  const { cast, mine } = setup({ cls: 'Druid 9', level: 9, spells: ['Conjure Animals'] });
  cast('conjure animals');
  assert.equal(mine().length, 1);
  assert.equal(mine()[0].sheet.name, 'Saber-Toothed Tiger');
  cast('conjure animals', { item: 'giant spider', slot: 5 }); // CR 1: two, twice
  assert.equal(mine().length, 4);
  assert.equal(cast('conjure animals', { item: 'wolf', at: [29, 19] }).errorKey, 'err.tooFarFor');
  assert.equal(cast('conjure animals', { item: 'elephant' }).errorKey, 'err.noSummon');
});

test('summons in a fight act right after the caster; its player commands them, the AI or the engine when the player is away', () => {
  const { cast, mine, s, table, q } = setup({ cls: 'Druid 5', level: 5, spells: ['Conjure Animals'] }, st => {
    st.players.p1 = { id: 'p1', name: 'Chris', charId: 'zib', online: true };
    st.characters.zib.player = 'p1';
  });
  const k = table.act(DM, { type: 'placeToken', libraryId: 'kob', x: 12, y: 1 }).data as { token: string; char: string };
  q.push(5, 15, 1);
  table.act(DM, { type: 'startCombat' });
  cast('conjure animals', { item: 'brown bear', at: [10, 1] });
  const bear = mine()[0], order = s().combat!.order.map(o => s().scenes.s1.tokens[o.tokenId]?.charId);
  assert.equal(order[order.indexOf('zib') + 1], bear.id);
  table.act(DM, { type: 'nextTurn' }); // the bear's turn
  assert.match(String(table.act(DM, { type: 'monsterTurn' }).error), /played by a player/);
  q.push(15, 4, 4);
  assert.equal(table.act(P1, { type: 'use', char: bear.id, action: 'w:0', targets: [k.token] }).ok, true);
  assert.ok(viewFor(s(), { role: 'player', id: 'p1' }).characters[bear.id].sheet.attacks.length > 0, 'its player sees its sheet');
  assert.equal(viewFor(s(), { role: 'player', id: 'p1' }).characters[k.char].sheet.attacks.length, 0);
  table.state.players.p1.online = false;
  q.push(15, 4, 4);
  assert.equal(table.act(DM, { type: 'monsterTurn' }).ok, true); // player away: the engine plays it for its side
});

test('animate dead: undead that stay; when control ends they turn on everyone; a long rest doesn\'t end it; more with a higher slot', () => {
  const { cast, mine, s, table } = setup({ cls: 'Cleric 7', level: 7, spells: ['Animate Dead'] });
  cast('animate dead', { item: 'skeleton' });
  assert.equal(mine().length, 1);
  table.act(DM, { type: 'rest', kind: 'long' });
  assert.equal(mine().length, 1);
  cast('animate dead', { item: 'zombie', slot: 4 });
  assert.equal(mine().length, 4);
  const e = s().characters.zib.effects!.find(x => x.spell === 'animate dead')!;
  table.state.characters.zib.effects = s().characters.zib.effects!.filter(x => x !== e);
  // the end of control, as when its 24 hours run out
  e.left = 1;
  table.state.characters.zib.effects!.push(e);
  table.act(DM, { type: 'startCombat' });
  for (let i = 0; i < 10 && s().characters.zib.effects?.includes(e); i++) table.act(DM, { type: 'nextTurn' });
  const freed = Object.values(s().characters).filter(c => c.libraryId === 'summon-skeleton');
  assert.ok(freed.length && freed.every(c => c.side === 'enemy' && !c.owner));
});

test('conjure elemental and find familiar: elementals of CR 5 (6 from a 6th-level slot); a familiar stays through rests', () => {
  const { cast, mine, table } = setup({ cls: 'Wizard 11', level: 11, spells: ['Conjure Elemental', 'Find Familiar'] });
  cast('conjure elemental', { item: 'fire elemental' });
  assert.equal(mine()[0].sheet.name, 'Fire Elemental');
  cast('find familiar', { item: 'owl' });
  assert.ok(mine().some(c => c.sheet.name === 'Owl'));
  table.act(DM, { type: 'rest', kind: 'long' });
  assert.ok(mine().some(c => c.sheet.name === 'Owl'));
});

test('a familiar comes along with its PC when the DM switches scenes (it used to stay behind); others stay', () => {
  const { cast, mine, table, s } = setup({ cls: 'Wizard 3', level: 3, spells: ['Find Familiar'] });
  assert.ok(cast('find familiar', { item: 'raven' }).ok);
  const kob = table.act(DM, { type: 'placeToken', libraryId: 'kob', x: 9, y: 9 }).data as { token: string };
  assert.ok(table.act(DM, { type: 'scene', id: 's2' }).ok);
  const on = (sc: string) => Object.values(s().scenes[sc].tokens).map(t => s().characters[t.charId!]?.sheet.name);
  assert.deepEqual(on('s2').sort(), ['Raven', 'Wen', 'Zib']);
  assert.deepEqual(on('s1'), ['Kobold']);
  assert.ok(s().scenes.s1.tokens[kob.token]);
  // the familiar still answers to Zib on the new scene, and a new casting there replaces it (one familiar)
  assert.equal(mine()[0].owner, 'zib');
  assert.ok(cast('find familiar', { item: 'owl' }).ok);
  assert.deepEqual(mine().map(c => c.sheet.name), ['Owl']);
  assert.deepEqual(on('s2').sort(), ['Owl', 'Wen', 'Zib']);
  // without the party (party: false) nobody moves, the familiar neither
  assert.ok(table.act(DM, { type: 'scene', id: 's1', party: false }).ok);
  assert.deepEqual(on('s2').sort(), ['Owl', 'Wen', 'Zib']);
});

test('a library creature of that name wins over the built-in one', () => {
  const { cast, mine } = setup({ cls: 'Druid 5', level: 5, spells: ['Conjure Animals'] }, st => {
    st.library.wolf = { id: 'wolf', side: 'enemy', cr: '1/4', type: 'beast', sheet: { ...structuredClone(st.library.kob.sheet), name: 'Wolf' } };
  });
  cast('conjure animals', { item: 'Wolf' });
  assert.ok(mine().length === 8 && mine().every(c => c.libraryId === 'wolf' && c.side === 'party'));
});

test('every familiar has a sprite in assets/sprites; a summoned familiar gets it, an older summon entry too', () => {
  const index = JSON.parse(fs.readFileSync(new URL('../assets/sprites/index.json', import.meta.url), 'utf8')) as { id: string; kind: string }[];
  const fams = summonable('familiar');
  // every PHB Find Familiar form (p. 240), each with a sprite
  assert.deepEqual(fams.map(f => f.id).sort(), ['bat', 'cat', 'crab', 'frog', 'hawk', 'lizard', 'octopus', 'owl', 'poisonous-snake', 'quipper', 'rat', 'raven', 'sea-horse', 'spider', 'weasel']);
  // the Pact of the Chain adds the imp, pseudodragon, quasit and sprite (PHB p. 107), drawn too
  const chain = summonable('chain');
  assert.deepEqual(chain.map(f => f.id).filter(id => !fams.some(f => f.id === id)).sort(), ['imp', 'pseudodragon', 'quasit', 'sprite']);
  for (const f of chain) assert.ok(index.some(e => e.id === f.sprite && e.kind === 'npc'), `${f.id}: sprite ${f.sprite}`);
  const { cast, mine, s } = setup({ cls: 'Wizard 3', level: 3, spells: ['Find Familiar'] }, st => {
    // a summon entry saved before familiars had sprites
    st.library['summon-raven'] = { id: 'summon-raven', side: 'party', cr: '0', type: 'beast', sheet: { ...structuredClone(st.library.kob.sheet), name: 'Raven', sprite: undefined } };
  });
  cast('find familiar', { item: 'owl' });
  assert.equal(mine()[0].sheet.sprite, 'fam-owl');
  assert.equal(s().library['summon-owl'].sheet.sprite, 'fam-owl');
  cast('find familiar', { item: 'raven' });
  assert.ok(mine().some(c => c.sheet.name === 'Raven' && c.sheet.sprite === 'fam-raven'));
  // the CR 1/8 poisonous snake and the weasel (kept with the Bag of Tricks) are Find Familiar forms too
  cast('find familiar', { item: 'poisonous snake' });
  assert.ok(mine().some(c => c.sheet.name === 'Poisonous Snake' && c.sheet.sprite === 'fam-poisonous-snake'));
  cast('find familiar', { item: 'weasel' });
  assert.ok(mine().some(c => c.sheet.name === 'Weasel' && c.sheet.sprite === 'fam-weasel'));
});

test('a campaign\'s own library creature keeps its own sprite when summoned', () => {
  const { cast, mine } = setup({ cls: 'Wizard 3', level: 3, spells: ['Find Familiar'] }, st => {
    st.library.owl = { id: 'owl', side: 'party', cr: '0', type: 'beast', sheet: { ...structuredClone(st.library.kob.sheet), name: 'Owl', sprite: 'villager' } };
  });
  cast('find familiar', { item: 'Owl' });
  assert.equal(mine()[0].sheet.sprite, 'villager');
});
