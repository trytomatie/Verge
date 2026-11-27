// Battle QA: engine-run creatures and sides. Monster turns around walls and creatures, targets, tactics words,
// sides (allies, neutrals, charmed, switching), creatures with nobody to reach, big and fine-grid creatures, and
// fights that must never stall with nobody acting.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Character, GameState, NpcTemplate } from '../shared/types.ts';
import type { GameEvent } from '../shared/protocol.ts';
import { createTable } from '../server/table.ts';
import { parseTactics } from '../server/rules/monster.ts';
import { cleanTemplate } from '../shared/statblock.ts';
import { convertScene } from '../shared/grid.ts';
import { makeState, sheet } from './fixture.ts';

const DM = { role: 'dm' } as const;

function tpl(name: string, o: Record<string, unknown> = {}, side: 'enemy' | 'party' | 'neutral' = 'enemy'): NpcTemplate {
  const t = cleanTemplate({ side, cr: '1', sheet: { ...sheet(name, { hp: { cur: 30, max: 30, temp: 0 }, attacks: [{ name: 'Club', bonus: 4, damage: '1d6+2 bludgeoning' }] }), ...o } });
  assert.ok(typeof t !== 'string', String(t));
  return t;
}

/** A room (cols x rows) with Wen (1,1) and Zib (2,1); every die rolls half its sides (d20 = 10). */
function setup(lib: Record<string, NpcTemplate> = {}, mut?: (s: GameState) => void, cols = 10, rows = 8) {
  const s = makeState();
  Object.assign(s.scenes.s1.grid, { cols, rows });
  for (const [id, t] of Object.entries(lib)) s.library[id] = { ...t, id };
  for (const c of Object.values(s.characters)) c.sheet.hp = { cur: 40, max: 40, temp: 0 };
  mut?.(s);
  const events: GameEvent[] = [];
  const table = createTable(s, { rng: sides => Math.ceil(sides / 2), onEvent: e => void events.push(e) });
  const place = (id: string, x: number, y: number) => {
    const r = table.act(DM, { type: 'placeToken', libraryId: id, x, y });
    assert.ok(r.ok, String(r.error));
    return r.data as { token: string; char: string };
  };
  const ch = (id: string): Character => table.state.characters[id];
  const tok = (id: string) => table.state.scenes[table.state.activeScene].tokens[id];
  const turn = (token: string) => {
    const r = table.act(DM, { type: 'monsterTurn', token });
    assert.ok(r.ok, String(r.error));
    return r.data as Record<string, any>;
  };
  /** Starts a fight and makes it this token's turn with a fresh economy. */
  const fight = () => assert.ok(table.act(DM, { type: 'startCombat' }).ok);
  const turnOf = (token: string) => {
    const cb = table.state.combat!;
    cb.turn = cb.order.findIndex(o => o.tokenId === token);
    assert.ok(cb.turn >= 0, 'in the order');
    const c = table.state.characters[tok(token).charId!];
    table.act(DM, { type: 'restoreEconomy', char: c.id });
  };
  const walks = (from = 0) => events.slice(from).filter(e => e.type === 'walk') as { token: string; path: number[][] }[];
  return { table, place, ch, tok, turn, fight, turnOf, events, walks, s: table.state };
}

/** Every cell a walk path passes through (straight segments sampled). */
function cellsOn(path: number[][]) {
  const out: string[] = [];
  for (let i = 1; i < path.length; i++) {
    const [ax, ay] = path[i - 1], [bx, by] = path[i];
    const n = Math.max(1, Math.ceil(Math.max(Math.abs(bx - ax), Math.abs(by - ay)) * 4));
    for (let k = 0; k <= n; k++) out.push(`${Math.round(ax + ((bx - ax) * k) / n)},${Math.round(ay + ((by - ay) * k) / n)}`);
  }
  return out;
}

/* ------------------------------------------------------------------ pathing */

test('pathing: a monster walks around a wall to reach its target, never through it', () => {
  // a wall down column 4 (rows 0..5), open at rows 6 and 7
  const t = setup({ brute: tpl('Brute', { speed: 40 }) }, s => {
    s.scenes.s1.walls = [0, 1, 2, 3, 4, 5].map(y => `4,${y}`);
    s.characters.zib.sheet.hp = { cur: 40, max: 40, temp: 0 };
  });
  const b = t.place('brute', 6, 1);
  t.fight();
  t.turnOf(b.token);
  const from = t.events.length;
  t.turn(b.token);
  for (const w of t.walks(from)) for (const c of cellsOn(w.path)) assert.ok(!t.s.scenes.s1.walls!.includes(c), `walked through wall ${c}: ${JSON.stringify(w.path)}`);
  assert.ok(t.tok(b.token).y >= 4 || t.tok(b.token).x < 4, `went toward the gap: ${t.tok(b.token).x},${t.tok(b.token).y}`);
});

test('pathing: a monster never walks through an enemy\'s square (5e: only through allies)', () => {
  // a 1-wide corridor on row 1: brute (6,1), Wen blocks at (3,1), Zib behind her at (2,1)... wait, Zib is the
  // weak one; the brute must not pass through Wen to reach anything behind her
  const t = setup({ brute: tpl('Brute', { speed: 40 }) }, s => {
    s.scenes.s1.walls = [...Array.from({ length: 10 }, (_, x) => `${x},0`), ...Array.from({ length: 10 }, (_, x) => `${x},2`)];
    Object.assign(s.scenes.s1.tokens.tw, { x: 3, y: 1 });
    Object.assign(s.scenes.s1.tokens.tz, { x: 0, y: 1 });
    s.characters.zib.sheet.hp = { cur: 2, max: 40, temp: 0 }; // wounded: the juicier target
  }, 10, 3);
  const b = t.place('brute', 8, 1);
  t.fight();
  t.turnOf(b.token);
  t.table.act(DM, { type: 'tactics', text: 'weakest first' });
  const from = t.events.length;
  const r = t.turn(b.token);
  // Zib can't be reached past Wen: rather than standing next to Wen doing nothing, it hits Wen
  assert.equal(r.attack?.target, 'Wen', JSON.stringify(r));
  for (const w of t.walks(from).filter(w => w.token === b.token)) assert.ok(!cellsOn(w.path).includes('3,1'), `walked through Wen: ${JSON.stringify(w.path)}`);
  assert.ok(t.tok(b.token).x > 3, `stays on its side of Wen: ${t.tok(b.token).x}`);
});

test('pathing: a monster walled in on all sides ends its turn without error and the fight goes on', () => {
  const t = setup({ brute: tpl('Brute') }, s => {
    s.scenes.s1.walls = ['5,4', '6,4', '7,4', '5,5', '7,5', '5,6', '6,6', '7,6'];
  });
  const b = t.place('brute', 6, 5);
  t.fight();
  t.turnOf(b.token);
  const r = t.table.act(DM, { type: 'monsterTurn', token: b.token, next: true });
  assert.ok(r.ok, String(r.error));
  assert.notEqual(t.s.combat!.order[t.s.combat!.turn].tokenId, b.token, 'the turn moved on');
});

test('pathing: a closed door keeps a monster in; it does not walk through it', () => {
  // a room x 5..9 closed by a wall down column 4 with a door at (4,1)
  const t = setup({ brute: tpl('Brute') }, s => {
    s.scenes.s1.walls = [0, 2, 3, 4, 5, 6, 7].map(y => `4,${y}`);
    s.scenes.s1.doors = [{ id: 'd1', cells: ['4,1'], open: false }];
  });
  const b = t.place('brute', 6, 1);
  t.fight();
  t.turnOf(b.token);
  const from = t.events.length;
  t.turn(b.token);
  for (const w of t.walks(from)) for (const c of cellsOn(w.path)) assert.ok(c !== '4,1' && !t.s.scenes.s1.walls!.includes(c), `walked through ${c}`);
});

test('doors: a monster shut in a room heads for the door, opens it and comes out (it never waits there forever)', () => {
  // the room x 5..9 behind a wall down column 4; its only way out is the door at (4,6)
  const t = setup({ brute: tpl('Brute') }, s => {
    s.scenes.s1.walls = [0, 1, 2, 3, 4, 5, 7].map(y => `4,${y}`);
    s.scenes.s1.doors = [{ id: 'd1', cells: ['4,6'], open: false }];
  });
  const b = t.place('brute', 7, 1);
  t.fight();
  for (let i = 0; i < 3; i++) {
    t.turnOf(b.token);
    t.turn(b.token);
  }
  assert.equal(t.s.scenes.s1.doors![0].open, true, 'opened the door');
  assert.ok(t.tok(b.token).x < 4 || t.s.combat!.economy[b.char].action === false, `came out: ${t.tok(b.token).x},${t.tok(b.token).y}`);
  // a locked door stays shut: it tries no more than that, and the turn still ends
  const u = setup({ brute: tpl('Brute') }, s => {
    s.scenes.s1.walls = [0, 1, 2, 3, 4, 5, 7].map(y => `4,${y}`);
    s.scenes.s1.doors = [{ id: 'd1', cells: ['4,6'], open: false, locked: true }];
  });
  const c = u.place('brute', 5, 6);
  u.fight();
  u.turnOf(c.token);
  assert.ok(u.table.act(DM, { type: 'monsterTurn', token: c.token, next: true }).ok);
  assert.ok(!u.s.scenes.s1.doors![0].open, 'locked stays shut');
});

/* ------------------------------------------------------------------- sides */

test('sides: a party-side NPC ally fights the enemies on its own turn', () => {
  const t = setup({ guard: tpl('Guard', {}, 'party'), kob: tpl('Bandit') });
  const g = t.place('guard', 5, 3);
  t.place('kob', 6, 3);
  t.fight();
  t.turnOf(g.token);
  const r = t.turn(g.token);
  assert.equal(r.attack?.target, 'Bandit');
});

test('sides: a charmed monster never attacks the one who charmed it', () => {
  const t = setup({ kob: tpl('Bandit') });
  const k = t.place('kob', 2, 2); // next to Wen (1,1) and Zib (2,1)
  t.fight();
  // Zib charmed it (a Charm Person effect on Zib's side)
  const kc = t.ch(k.char);
  kc.conditions.push('charmed');
  t.ch('zib').effects = [{ spell: 'charm person', targets: [kc.id], conds: ['charmed'], slot: 1 } as never];
  t.ch('wen').sheet.hp = { cur: 40, max: 40, temp: 0 };
  t.ch('zib').sheet.hp = { cur: 5, max: 40, temp: 0 }; // the juicier target
  t.turnOf(k.token);
  const r = t.turn(k.token);
  assert.notEqual(r.attack?.target, 'Zib', JSON.stringify(r));
});

test('sides: a neutral creature hurt by a party member\'s area spell turns hostile', () => {
  const t = setup({ kob: tpl('Bandit'), n: tpl('Farmer', {}, 'neutral') }, s => {
    Object.assign(s.characters.zib.sheet, { classId: 'wizard', level: 5, abilities: { str: 8, dex: 14, con: 12, int: 18, wis: 10, cha: 10 }, spells: ['burning hands'] });
  });
  const k = t.place('kob', 3, 1);
  const n = t.place('n', 3, 2);
  t.fight();
  t.turnOf('tz');
  const r = t.table.act(DM, { type: 'use', char: 'zib', action: 'spell:burning hands', at: [4, 1] });
  assert.ok(r.ok, String(r.error));
  assert.ok(t.ch(n.char).sheet.hp.cur < 30, 'the farmer was in the cone');
  assert.equal(t.ch(n.char).side, 'enemy');
  assert.ok(k);
});

test('sides: a neutral creature the party puts a hostile condition on (Hold Person) turns hostile', () => {
  const t = setup({ kob: tpl('Bandit'), n: tpl('Thug', {}, 'neutral') }, s => {
    Object.assign(s.characters.zib.sheet, { classId: 'wizard', level: 5, abilities: { str: 8, dex: 14, con: 12, int: 18, wis: 10, cha: 10 }, spells: ['hold person'] });
  });
  t.place('kob', 8, 6);
  const n = t.place('n', 4, 1);
  t.fight();
  t.turnOf('tz');
  const r = t.table.act(DM, { type: 'use', char: 'zib', action: 'spell:hold person', targets: [n.token] });
  assert.ok(r.ok, String(r.error));
  assert.ok(t.ch(n.char).conditions.includes('paralyzed'), 'held');
  assert.equal(t.ch(n.char).side, 'enemy');
});

test('sides: a creature that joins a fight with no enemies left, as a neutral, turns on the party', () => {
  const t = setup({ kob: tpl('Bandit'), n: tpl('Thug', {}, 'neutral') });
  t.place('kob', 8, 6);
  t.fight();
  const kob = Object.values(t.s.characters).find(c => c.sheet.name === 'Bandit')!;
  t.table.act(DM, { type: 'setHp', char: kob.id, hp: 0 });
  const n = t.place('n', 5, 5);
  assert.ok(t.s.combat!.order.some(o => o.tokenId === n.token));
  assert.equal(t.ch(n.char).side, 'enemy');
});

test('sides: switched to the party mid-fight, a monster turns on its old friends', () => {
  const t = setup({ kob: tpl('Bandit') });
  const a = t.place('kob', 5, 3);
  const b = t.place('kob', 6, 3);
  t.fight();
  t.table.act(DM, { type: 'setSide', char: a.char, side: 'party' });
  t.turnOf(a.token);
  const r = t.turn(a.token);
  assert.match(String(r.attack?.target), /^Bandit/);
  assert.equal(t.tok(b.token).charId, b.char);
});

/* --------------------------------------------------------------- no target */

test('no target: a melee monster far from everyone dashes closer instead of standing still', () => {
  const t = setup({ kob: tpl('Bandit') }, undefined, 30, 8);
  const k = t.place('kob', 28, 6);
  t.fight();
  t.turnOf(k.token);
  const r = t.turn(k.token);
  assert.ok(r.dashed, JSON.stringify(r));
  assert.ok(t.tok(k.token).x <= 28 - 10, `moved 60 ft: ${t.tok(k.token).x}`);
});

test('no target: a monster with no attacks at all does not crash the turn', () => {
  const t = setup({ c: tpl('Commoner', { attacks: [] }) });
  const k = t.place('c', 5, 5);
  t.fight();
  t.turnOf(k.token);
  const r = t.table.act(DM, { type: 'monsterTurn', token: k.token, next: true });
  assert.ok(r.ok, String(r.error));
});

test('no target: an archer with no line of sight moves to see its target', () => {
  const t = setup({ arch: tpl('Archer', { attacks: [{ name: 'Shortbow', bonus: 4, damage: '1d6+2 piercing', range: '80/320 ft' }] }) }, s => {
    s.scenes.s1.walls = [1, 2, 3, 4].map(y => `5,${y}`); // a short wall between
  });
  const a = t.place('arch', 7, 2);
  Object.assign(t.s.scenes.s1.tokens.tw, { x: 3, y: 2 });
  Object.assign(t.s.scenes.s1.tokens.tz, { x: 3, y: 3 });
  t.fight();
  t.turnOf(a.token);
  const r = t.turn(a.token);
  assert.ok(r.attack, JSON.stringify(r));
});

/* --------------------------------------------------------------- down, end */

test('down: an engine-played PC at 0 HP (no player) does not stall the fight on an Auto turn', () => {
  const t = setup({ kob: tpl('Bandit') }, s => {
    s.characters.zib.ai = true;
  });
  t.place('kob', 8, 6);
  t.fight();
  t.ch('zib').sheet.hp.cur = 0;
  t.ch('zib').conditions.push('down');
  t.turnOf('tz');
  const r = t.table.act(DM, { type: 'monsterTurn', token: 'tz', next: true });
  assert.ok(r.ok || t.s.combat!.order[t.s.combat!.turn].tokenId !== 'tz', `stuck: ${r.error}`);
});

/* ---------------------------------------------------------------- tactics */

test('tactics: natural wording for fleeing and holding', () => {
  assert.deepEqual(parseTactics('flees at half HP').flee, { pct: 50 });
  assert.deepEqual(parseTactics('retreats below 25%').flee, { pct: 25 });
  assert.deepEqual(parseTactics('flee when bloodied').flee, { pct: 50 });
  assert.equal(parseTactics("don't hold back, all-out").hold, false);
  assert.equal(parseTactics('hold the line').hold, true);
  assert.equal(parseTactics('kill the healer first').casters, true);
});

/* ------------------------------------------------------------ performance */

test('performance: 30 monsters against 2 PCs play their turns quickly', () => {
  const t = setup({ kob: tpl('Bandit', { speed: 30 }) }, undefined, 40, 40);
  for (let i = 0; i < 30; i++) t.place('kob', 10 + (i % 10) * 3, 10 + Math.floor(i / 10) * 8);
  t.fight();
  const t0 = performance.now();
  let n = 0;
  for (let i = 0; i < 40 && t.s.combat; i++) {
    const cur = t.s.combat.order[t.s.combat.turn];
    const c = t.s.characters[t.tok(cur.tokenId).charId!];
    if (c.kind === 'npc') { t.table.act(DM, { type: 'monsterTurn', token: cur.tokenId, next: true }); n++; }
    else t.table.act(DM, { type: 'nextTurn' });
  }
  const ms = performance.now() - t0;
  assert.ok(n >= 25);
  assert.ok(ms / n < 400, `${(ms / n).toFixed(0)} ms per monster turn`);
});

test('performance: a whole fight of 12 monsters against 2 PCs played by the engine always ends, no stall', () => {
  const t = setup({ kob: tpl('Bandit', { hp: { cur: 4, max: 4, temp: 0 } }) }, s => {
    for (const c of Object.values(s.characters)) { c.ai = true; c.sheet.hp = { cur: 60, max: 60, temp: 0 }; c.sheet.attacks = [{ name: 'Longsword', bonus: 8, damage: '1d8+4 slashing' }]; }
    s.characters.zib.sheet.speed = 30;
  }, 20, 12);
  for (let i = 0; i < 12; i++) t.place('kob', 8 + (i % 6) * 2, 2 + Math.floor(i / 6) * 6);
  t.fight();
  let steps = 0, stall = 0, last = '';
  while (steps++ < 400) {
    const living = Object.values(t.s.characters).filter(c => c.kind === 'npc' && !c.conditions.includes('dead'));
    const pcs = Object.values(t.s.characters).filter(c => c.kind === 'pc' && !c.conditions.includes('dead') && !c.conditions.includes('down'));
    if (!living.length || !pcs.length) break;
    const r = t.table.act(DM, { type: 'monsterTurn', next: true });
    assert.ok(r.ok, `step ${steps}: ${r.error}`);
    const key = JSON.stringify(Object.values(t.s.scenes.s1.tokens).map(k => [k.x, k.y])) + JSON.stringify(Object.values(t.s.characters).map(c => c.sheet.hp.cur));
    stall = key === last ? stall + 1 : 0;
    last = key;
    assert.ok(stall < 30, 'nothing changed for 30 turns: the fight stalls');
  }
  assert.ok(steps < 400, 'the fight ended');
});

/* --------------------------------------------------------- conditions, fear */

test('frightened: a monster never walks closer to the one who frightened it', () => {
  const t = setup({ kob: tpl('Bandit') }, undefined, 14, 8);
  const k = t.place('kob', 6, 1);
  t.fight();
  const kc = t.ch(k.char);
  kc.conditions.push('frightened');
  t.ch('wen').effects = [{ spell: 'fear', targets: [kc.id], conds: ['frightened'], slot: 3 } as never];
  const before = Math.max(Math.abs(6 - 1), 0);
  t.turnOf(k.token);
  t.turn(k.token);
  const kt = t.tok(k.token);
  assert.ok(Math.max(Math.abs(kt.x - 1), Math.abs(kt.y - 1)) >= before, `walked closer to Wen: ${kt.x},${kt.y}`);
});

test('invisible: a monster still goes for an invisible PC it can\'t see (it hears it), with disadvantage', () => {
  const t = setup({ kob: tpl('Bandit') });
  Object.assign(t.s.scenes.s1.tokens.tz, { x: 9, y: 7 });
  const k = t.place('kob', 3, 2);
  t.fight();
  t.ch('wen').conditions.push('invisible');
  t.turnOf(k.token);
  const r = t.turn(k.token);
  assert.ok(r.attack || r.at, JSON.stringify(r));
});

test('hidden: with every foe hidden out of reach the monster searches (and finds nobody), and the turn still ends', () => {
  const t = setup({ kob: tpl('Bandit') });
  const k = t.place('kob', 8, 6);
  t.fight();
  t.ch('wen').conditions.push('hidden');
  t.ch('zib').conditions.push('hidden');
  t.turnOf(k.token);
  const r = t.table.act(DM, { type: 'monsterTurn', token: k.token, next: true });
  assert.ok(r.ok && Array.isArray((r.data as any).searched), JSON.stringify(r)); // Perception 10 vs 10 + Stealth 2
  assert.ok(t.ch('wen').conditions.includes('hidden'));
  assert.notEqual(t.s.combat!.order[t.s.combat!.turn].tokenId, k.token);
});

test('flee: at half HP "flee at half" runs away and uses its action, never toward the party', () => {
  const t = setup({ kob: tpl('Bandit') }, s => void (s.library.kob.tactics = 'flees when bloodied'), 16, 8);
  const k = t.place('kob', 3, 2);
  t.fight();
  t.ch(k.char).sheet.hp.cur = 10;
  t.turnOf(k.token);
  const r = t.turn(k.token);
  assert.ok(r.fled, JSON.stringify(r));
  assert.ok(t.tok(k.token).x > 3);
  assert.equal(t.s.combat!.economy[k.char].action, false);
});

test('speed 0 (grappled) melee monster with nobody in reach: ends its turn, no dash, no error', () => {
  const t = setup({ kob: tpl('Bandit') });
  const k = t.place('kob', 8, 6);
  t.fight();
  t.ch(k.char).conditions.push('grappled');
  t.turnOf(k.token);
  const r = t.table.act(DM, { type: 'monsterTurn', token: k.token, next: true });
  assert.ok(r.ok, String(r.error));
  assert.deepEqual([t.tok(k.token).x, t.tok(k.token).y], [8, 6]);
});

test('reach: a reach-10 monster hits from 10 ft', () => {
  const t = setup({ ogre: tpl('Pikeman', { attacks: [{ name: 'Pike', bonus: 5, damage: '1d10+3 piercing', range: 'reach 10 ft' }] }) });
  const k = t.place('ogre', 3, 3); // 10 ft from Zib (2,1)
  t.fight();
  t.turnOf(k.token);
  const r = t.turn(k.token);
  assert.ok(r.attack, JSON.stringify(r));
});

/* --------------------------------------------------------------- big, fine */

test('large creature: a 2x2 ogre does not squeeze through a 1-wide gap or walls', () => {
  const t = setup({ ogre: tpl('Ogre', { speed: 40 }) }, s => {
    s.scenes.s1.walls = [0, 1, 2, 4, 5, 6, 7].map(y => `5,${y}`); // a 1-square gap at (5,3)
  }, 12, 8);
  const o = t.place('ogre', 8, 3);
  t.table.act(DM, { type: 'updateToken', token: o.token, size: 2 });
  t.fight();
  t.turnOf(o.token);
  const from = t.events.length;
  t.turn(o.token);
  assert.ok(t.tok(o.token).x >= 6, `went through the gap: ${t.tok(o.token).x}`);
  for (const w of t.walks(from)) for (const [x, y] of w.path) for (const dx of [0, 1]) for (const dy of [0, 1]) assert.ok(!t.s.scenes.s1.walls!.includes(`${x + dx},${y + dy}`), JSON.stringify(w.path));
});

test('huge creature: a 3x3 giant may walk through medium foes (two sizes apart), not stop on them', () => {
  const t = setup({ g: tpl('Giant', { speed: 40 }) }, s => {
    s.scenes.s1.walls = [...Array.from({ length: 14 }, (_, x) => `${x},4`)];
  }, 14, 8);
  const g = t.place('g', 9, 1);
  t.table.act(DM, { type: 'updateToken', token: g.token, size: 3 });
  t.fight();
  t.turnOf(g.token);
  t.turn(g.token);
  const gt = t.tok(g.token);
  for (const id of ['tw', 'tz']) { const p = t.tok(id); assert.ok(!(p.x >= gt.x && p.x < gt.x + 3 && p.y >= gt.y && p.y < gt.y + 3), `stands on ${id}`); }
});

test('fine grid: a monster walks around a PC (not through) and attacks, quickly', () => {
  const t = setup({ brute: tpl('Brute', { speed: 40 }) }, s => {
    convertScene(s.scenes.s1, 'fine');
    const sc = s.scenes.s1;
    // a 5 ft wide corridor (rows 5..9) between walls; Wen blocks it at x 15, Zib (wounded) behind her at x 0
    sc.walls = [];
    for (let x = 0; x < sc.grid.cols; x++) { for (let y = 0; y < 5; y++) sc.walls.push(`${x},${y}`); for (let y = 10; y < 15; y++) sc.walls.push(`${x},${y}`); }
    Object.assign(sc.tokens.tw, { x: 15, y: 5 });
    Object.assign(sc.tokens.tz, { x: 0, y: 5 });
    s.characters.zib.sheet.hp.cur = 2;
  });
  const b = t.place('brute', 40, 5);
  t.fight();
  t.table.act(DM, { type: 'tactics', text: 'weakest first' });
  t.turnOf(b.token);
  const t0 = performance.now();
  t.turn(b.token);
  assert.ok(performance.now() - t0 < 2000);
  assert.ok(t.tok(b.token).x >= 20, `passed Wen: ${t.tok(b.token).x}`);
});

/* ---------------------------------------------------------- fight's end */

test('fight\'s end: with nobody hostile left, a monster turn says so (the DM ends the fight), and turns go on', () => {
  const t = setup({ kob: tpl('Bandit'), guard: tpl('Guard', {}, 'party') });
  const k = t.place('kob', 8, 6);
  const g = t.place('guard', 5, 5);
  t.fight();
  t.table.act(DM, { type: 'setHp', char: k.char, hp: 0 });
  t.turnOf(g.token);
  const r = t.table.act(DM, { type: 'monsterTurn', token: g.token, next: true });
  assert.ok(r.ok, String(r.error));
  assert.equal((r.data as any).noFoes, true);
  assert.ok((r.data as any).next);
});

test('out of turn and odd tokens: refused cleanly, nothing moves', () => {
  const t = setup({ kob: tpl('Bandit') });
  const a = t.place('kob', 8, 6);
  const b = t.place('kob', 8, 4);
  t.fight();
  t.turnOf(a.token);
  assert.equal(t.table.act(DM, { type: 'monsterTurn', token: b.token }).ok, false);
  assert.deepEqual([t.tok(b.token).x, t.tok(b.token).y], [8, 4]);
  assert.equal(t.table.act({ role: 'player', id: 'p1' }, { type: 'monsterTurn', token: a.token }).ok, false);
  assert.equal(t.table.act(DM, { type: 'monsterTurn', token: 'nope' }).ok, false);
});

test('outside a fight: a monster turn plays without an initiative order', () => {
  const t = setup({ kob: tpl('Bandit') });
  const k = t.place('kob', 3, 2);
  const r = t.turn(k.token);
  assert.ok(r.attack, JSON.stringify(r));
});

/* ----------------------------------------------------------- casters, AoE */

const mage = (o: Record<string, unknown> = {}) => tpl('Mage', {
  abilities: { str: 8, dex: 12, con: 12, int: 18, wis: 12, cha: 10 },
  spells: ['fire bolt', 'fireball', 'burning hands', 'magic missile', 'hold person', 'thunderwave', 'shatter', 'web'], slots: [4, 3, 3],
  spellcasting: { ability: 'int', dc: 15, atk: 7, fixed: true }, ...o,
});

// shortcut: with two PCs and one ally in the blast it still fireballs (friendly fire counts 1.5x: monster-spells.ts);
// that's a design call, listed in the QA report
test('caster AoE: a mage doesn\'t fireball one PC when its own ally stands in the blast', () => {
  const t = setup({ mage: mage({ spells: ['fireball', 'fire bolt'] }), kob: tpl('Bandit') }, s => void Object.assign(s.scenes.s1.tokens.tz, { x: 18, y: 9 }), 20, 10);
  const m = t.place('mage', 15, 1);
  const k = t.place('kob', 2, 1); // next to Wen (1,1): a fireball at her burns the bandit too
  t.ch(k.char).sheet.hp = { cur: 8, max: 8, temp: 0 };
  t.fight();
  t.turnOf(m.token);
  const r = t.turn(m.token);
  assert.ok(t.ch(k.char).sheet.hp.cur === 8, `burned its ally: ${JSON.stringify(r)}`);
});

test('performance: eight mages with many spells on a big map take their turns quickly', () => {
  const t = setup({ mage: mage() }, s => { for (const c of Object.values(s.characters)) c.sheet.hp = { cur: 300, max: 300, temp: 0 }; }, 40, 30);
  for (let i = 0; i < 8; i++) t.place('mage', 15 + i * 3, 12 + (i % 3) * 4);
  t.fight();
  const t0 = performance.now();
  let n = 0;
  for (let i = 0; i < 12 && t.s.combat; i++) {
    const cur = t.s.combat.order[t.s.combat.turn];
    if (t.s.characters[t.tok(cur.tokenId).charId!].kind === 'npc') { assert.ok(t.table.act(DM, { type: 'monsterTurn', token: cur.tokenId, next: true }).ok); n++; }
    else t.table.act(DM, { type: 'nextTurn' });
  }
  const per = (performance.now() - t0) / n;
  assert.ok(per < 1500, `${per.toFixed(0)} ms per caster turn`);
});

test('sides: a party-side ally never attacks a neutral bystander next to it', () => {
  const t = setup({ guard: tpl('Guard', {}, 'party'), n: tpl('Farmer', {}, 'neutral'), kob: tpl('Bandit') }, undefined, 14, 8);
  const g = t.place('guard', 6, 4);
  const n = t.place('n', 7, 4);
  t.place('kob', 12, 6);
  t.fight();
  t.turnOf(g.token);
  const r = t.turn(g.token);
  assert.notEqual(r.attack?.target, 'Farmer');
  assert.equal(t.ch(n.char).sheet.hp.cur, 30);
});

test('sides: a neutral attacked by a party-side ally NPC (not a PC) turns hostile too', () => {
  const t = setup({ guard: tpl('Guard', {}, 'party'), n: tpl('Thug', {}, 'neutral'), kob: tpl('Bandit') });
  const g = t.place('guard', 5, 4);
  const n = t.place('n', 6, 4);
  t.place('kob', 9, 7);
  t.fight();
  t.turnOf(g.token);
  const r = t.table.act(DM, { type: 'use', char: g.char, action: 'w:0', targets: [n.token] });
  assert.ok(r.ok, String(r.error));
  assert.equal(t.ch(n.char).side, 'enemy');
});

test('sides: a neutral left out of the fight (hand-picked start) joins the order when the party attacks it', () => {
  const t = setup({ n: tpl('Thug', {}, 'neutral'), kob: tpl('Bandit') });
  const n = t.place('n', 3, 1);
  const k = t.place('kob', 9, 7);
  assert.ok(t.table.act(DM, { type: 'startCombat', tokens: ['tw', 'tz', k.token] }).ok);
  t.turnOf('tw');
  assert.ok(t.table.act(DM, { type: 'use', char: 'wen', action: 'w:0', targets: [n.token] }).ok);
  assert.equal(t.ch(n.char).side, 'enemy');
  assert.ok(t.s.combat!.order.some(o => o.tokenId === n.token), 'it gets turns');
});

test('sides: attacking one of a group of neutral thugs turns the whole group, not the farmer watching', () => {
  const t = setup({ n: tpl('Thug', {}, 'neutral'), f: tpl('Farmer', {}, 'neutral'), kob: tpl('Bandit') });
  const a = t.place('n', 3, 1);
  const b = t.place('n', 6, 5);
  const f = t.place('f', 8, 1);
  t.place('kob', 9, 7);
  t.fight();
  t.turnOf('tw');
  const hit = t.table.act(DM, { type: 'use', char: 'wen', action: 'w:0', targets: [a.token] });
  assert.ok(hit.ok, String(hit.error));
  assert.equal(t.ch(a.char).side, 'enemy');
  assert.equal(t.ch(b.char).side, 'enemy', 'its friend joins in (else it stands there watching)');
  assert.equal(t.ch(f.char).side, 'neutral');
  // and then the friend acts on its turn
  t.turnOf(b.token);
  const r = t.turn(b.token);
  assert.ok(!r.waited, JSON.stringify(r));
});

test('summons: a summoned beast keeps fighting on its turn after its caster went down', () => {
  const t = setup({ wolf: tpl('Wolf', { attacks: [{ name: 'Bite', bonus: 4, damage: '2d4+2 piercing' }] }, 'party'), kob: tpl('Bandit') });
  const w = t.place('wolf', 5, 4);
  t.ch(w.char).owner = 'zib';
  t.place('kob', 6, 4);
  t.fight();
  t.ch('zib').sheet.hp.cur = 0;
  t.ch('zib').conditions.push('down');
  t.turnOf(w.token);
  const r = t.turn(w.token);
  assert.match(String(r.attack?.target), /^Bandit/);
});
