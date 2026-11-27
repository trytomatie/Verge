// Battle decisions after the QA pass: an offline player's PC is run by the AI in a fight, familiars can be
// dismissed, the fight's tactics drive only the enemies, the AI DM's move_token keeps to the movement budget
// (force + reason to go further), a hidden attacker shows itself, "a creature you can see" spells need sight,
// and the smaller gaps (rewards skip the dead, spell resistance doesn't stack on the sheet's, the ki pool on the
// bar, Second Wind at full HP, a gambit ruled late, a held hit at the end of the fight, typed extra damage).
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { GameState, NpcTemplate, Sheet } from '../shared/types.ts';
import { createTable } from '../server/table.ts';
import { createHub } from '../server/events.ts';
import { createMcp } from '../server/mcp.ts';
import { aiTurn } from '../server/aidm.ts';
import { hotbarOf, humanHolder } from '../shared/hotbar.ts';
import { SPELLS } from '../shared/spells.ts';
import { SIGHT_SPELLS } from '../shared/spells/sight.ts';
import { cleanTemplate } from '../shared/statblock.ts';
import { makeState, sheet } from './fixture.ts';

const DM = { role: 'dm' } as const;
const AI = { role: 'ai' } as const;
const P1 = { role: 'player', id: 'p1' } as const;

/** Wen (p1, offline unless `online`) at 1,1, Zib unclaimed at 2,1 (a wizard with slots), a 30 HP kobold at 6,1.
 *  Dice from `q`, else the middle. */
function setup(o: { zib?: Partial<Sheet>; online?: boolean; mut?: (s: GameState) => void } = {}) {
  const s = makeState();
  Object.assign(s.scenes.s1.grid, { cols: 20, rows: 10 });
  s.characters.wen.player = 'p1';
  Object.assign(s.players.p1, { charId: 'wen', online: !!o.online });
  s.settings.aiRole = 'full';
  Object.assign(s.characters.zib.sheet, { cls: 'Wizard 9', level: 9, slots: [4, 3, 3, 3, 1], hp: { cur: 30, max: 30, temp: 0 }, ...o.zib });
  s.library.kob.sheet.hp = { cur: 30, max: 30, temp: 0 };
  o.mut?.(s);
  const q: number[] = [];
  const table = createTable(s, { rng: sides => (q.length ? q.shift()! : Math.ceil(sides / 2)) });
  const place = (x: number, y: number, lib = 'kob', hidden?: boolean) => table.act(DM, { type: 'placeToken', libraryId: lib, x, y, hidden }).data as { token: string; char: string };
  const ch = (id: string) => table.state.characters[id];
  const log = () => table.state.log.map(e => e.text).join('\n');
  const cur = () => { const cb = table.state.combat!; return table.state.scenes.s1.tokens[cb.order[cb.turn].tokenId]; };
  const turnTo = (tok: string) => {
    for (let i = 0; i < 40 && cur().id !== tok; i++) table.act(DM, { type: 'nextTurn' });
  };
  return { table, q, place, ch, log, cur, turnTo };
}

async function withMcp(table: ReturnType<typeof createTable>, fn: (call: (name: string, args?: Record<string, unknown>) => Promise<string>) => Promise<void>) {
  const hub = createHub();
  const mcp = createMcp({ table, hub, auth: { checkMcp: tk => tk === 'tok' } });
  const server = http.createServer((req, res) => void mcp(req, res));
  await new Promise<void>(res => server.listen(0, '127.0.0.1', res));
  const client = new Client({ name: 'bdecide', version: '1' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`), { requestInit: { headers: { authorization: 'Bearer tok' } } }));
  try {
    await fn(async (name, args = {}) => ((await client.callTool({ name, arguments: args })) as { content: { text: string }[] }).content.map(c => c.text).join('\n'));
  } finally {
    await client.close();
    server.closeAllConnections();
    await new Promise(res => server.close(res));
  }
}

/* ------------------------------------------------------------------ 1. offline player's PC */

test('an offline player\'s PC is the AI\'s on its turn in a fight (use_action, monster_turn); online it stays theirs', async () => {
  const t = setup();
  t.place(6, 1);
  t.q.push(18, 12, 4); // Wen, Zib, kobold
  assert.ok(t.table.act(DM, { type: 'startCombat' }).ok);
  assert.equal(t.cur().charId, 'wen');
  assert.equal(humanHolder(t.table.state, t.ch('wen')), undefined);
  assert.equal(aiTurn(t.table.state)?.name, 'Wen');
  await withMcp(t.table, async call => {
    const r = await call('use_action', { char: 'Wen', action: 'act:dodge' });
    assert.doesNotMatch(r, /played by|Refused/);
    assert.ok(t.ch('wen').conditions.includes('dodging'));
    const m = await call('monster_turn', { next: true });
    assert.doesNotMatch(m, /played by/);
    assert.equal(t.cur().charId, 'zib');
    // back online: hands off again
    t.table.state.players.p1.online = true;
    t.turnTo('tw');
    assert.equal(aiTurn(t.table.state), undefined);
    assert.match(await call('use_action', { char: 'Wen', action: 'act:dash' }), /played by Chris/);
  });
  // out of a fight an offline player's PC stays theirs (no AI acting for them)
  t.table.state.players.p1.online = false;
  t.table.act(DM, { type: 'endCombat' });
  assert.equal(humanHolder(t.table.state, t.ch('wen'))?.id, 'p1');
});

/* ------------------------------------------------------------------ 2. familiars */

test('Find Familiar: its caster (and the DM) dismiss the familiar for free, any time; it leaves map and fight', () => {
  const t = setup({ zib: { spells: ['Find Familiar'] } });
  t.table.act(P1, { type: 'claim', char: 'zib' });
  assert.ok(t.table.act(DM, { type: 'use', char: 'zib', action: 'spell:find familiar', item: 'owl', ritual: true }).ok);
  const fam = () => Object.values(t.table.state.characters).find(c => c.owner === 'zib');
  assert.ok(fam());
  const e = hotbarOf(t.table.state, 'zib').entries.find(x => x.id === 'act:dismiss-familiar');
  assert.equal(e?.cost, 'free');
  assert.equal(e?.disabled, undefined);
  const r = t.table.act(P1, { type: 'use', char: 'zib', action: 'act:dismiss-familiar' });
  assert.ok(r.ok, String(r.error));
  assert.equal(fam(), undefined);
  assert.ok(!Object.values(t.table.state.scenes.s1.tokens).some(k => k.charId && !t.table.state.characters[k.charId]));
  assert.match(t.log(), /Zib dismisses Owl/);
  assert.ok(!hotbarOf(t.table.state, 'zib').entries.some(x => x.id === 'act:dismiss-familiar'));
  // the DM, in a fight, on someone else's turn
  assert.ok(t.table.act(DM, { type: 'use', char: 'zib', action: 'spell:find familiar', item: 'raven', ritual: true }).ok);
  t.place(9, 1);
  t.q.push(18, 12, 4, 3);
  t.table.act(DM, { type: 'startCombat' });
  assert.ok(t.table.state.combat!.order.some(o => t.table.state.scenes.s1.tokens[o.tokenId]?.charId === fam()?.id));
  assert.ok(t.table.act(DM, { type: 'use', char: 'zib', action: 'act:dismiss-familiar' }).ok);
  assert.equal(fam(), undefined);
  assert.ok(t.table.state.combat!.order.every(o => t.table.state.scenes.s1.tokens[o.tokenId]));
});

/* ------------------------------------------------------------------ 4. tactics: enemies only */

test('the fight\'s tactics drive the enemies only: an allied guard at low HP doesn\'t flee', () => {
  const t = setup({ mut: s => { s.library.guard = { id: 'guard', side: 'party', sheet: sheet('Guard', { hp: { cur: 30, max: 30, temp: 0 }, attacks: [{ name: 'Spear', bonus: 3, damage: '1d6+1 piercing' }] }) }; } });
  const k = t.place(6, 1), g = t.place(5, 1, 'guard');
  t.q.push(1, 1, 18, 12); // Wen, Zib, kobold, guard
  t.table.act(DM, { type: 'startCombat' });
  t.table.act(DM, { type: 'tactics', text: 'kobolds flee at half HP' });
  t.ch(k.char).sheet.hp.cur = 14; // under half, and it lives through the guard's spear
  t.ch(g.char).sheet.hp.cur = 5;
  t.turnTo(g.token);
  const rg = t.table.act(DM, { type: 'monsterTurn' }).data as { fled?: boolean };
  assert.ok(!rg.fled, 'the guard fights on');
  t.turnTo(k.token);
  const rk = t.table.act(DM, { type: 'monsterTurn' }).data as { fled?: boolean };
  assert.equal(rk.fled, true, 'the kobold flees');
});

/* ------------------------------------------------------------------ 5. AI move budget */

test('move_token in a fight: the AI DM moves a creature only on its turn and within its movement; force + reason goes further, logged for the DM only', async () => {
  const t = setup();
  const k = t.place(6, 1);
  t.q.push(1, 1, 18); // the kobold first
  t.table.act(DM, { type: 'startCombat' });
  assert.equal(t.cur().id, k.token);
  await withMcp(t.table, async call => {
    assert.match(await call('move_token', { token: k.token, x: 15, y: 1 }), /Too far: Kobold has 30 ft of movement left, that move is 45 ft/);
    assert.ok(!(await call('move_token', { token: k.token, x: 10, y: 1 })).startsWith('Refused')); // 20 ft
    assert.match(await call('move_token', { token: k.token, x: 13, y: 1 }), /10 ft of movement left/);
    assert.match(await call('move_token', { token: k.token, x: 13, y: 1, force: true }), /force needs a reason/);
    assert.ok(!(await call('move_token', { token: k.token, x: 13, y: 1, force: true, reason: 'swept along by the flood' })).startsWith('Refused'));
    const line = t.table.state.log.find(e => /past the movement limit: swept along by the flood/.test(e.text));
    assert.ok(line?.secret, 'DM-only line');
    assert.match(await call('move_token', { token: 'tz', x: 2, y: 3 }), /not Zib's turn/);
  });
  // the human DM's drags stay free
  assert.ok(t.table.act(DM, { type: 'move', token: 'tz', x: 15, y: 5 }).ok);
});

/* ------------------------------------------------------------------ 6. hidden attacker */

test('a hidden monster that attacks or casts at someone comes out: token shown, a log line first', () => {
  const t = setup();
  const k = t.place(3, 1, 'kob', true);
  assert.equal(t.table.state.scenes.s1.tokens[k.token].hidden, true);
  t.table.act(DM, { type: 'use', char: k.char, action: 'w:0', targets: ['tz'] });
  assert.equal(t.table.state.scenes.s1.tokens[k.token].hidden, undefined);
  const texts = t.table.state.log.map(e => e.text);
  const at = texts.findIndex(x => /Kobold comes out of hiding/.test(x));
  assert.ok(at >= 0);
  assert.ok(texts.slice(0, at).every(x => !/Kobold/.test(x)), 'no line names it before');
  // casting at someone too
  const t2 = setup({ mut: s => { s.library.mage = { ...(cleanTemplate({ side: 'enemy', cr: '3', sheet: { ...sheet('Mage', { abilities: { str: 8, dex: 12, con: 12, int: 16, wis: 12, cha: 10 } }), spells: ['fire bolt'] } }) as NpcTemplate), id: 'mage' }; } });
  const m = t2.place(6, 1, 'mage', true);
  assert.ok(t2.table.act(DM, { type: 'use', char: m.char, action: 'spell:fire bolt', targets: ['tz'] }).ok);
  assert.equal(t2.table.state.scenes.s1.tokens[m.token].hidden, undefined);
  assert.match(t2.log(), /Mage comes out of hiding/);
});

/* ------------------------------------------------------------------ 7. "a creature you can see" */

test('"a creature you can see": every listed spell exists and is marked; Magic Missile needs sight (darkness, invisibility)', () => {
  for (const k of SIGHT_SPELLS) assert.ok(SPELLS[k]?.sight, k);
  assert.ok(!SPELLS['fire bolt'].sight && !SPELLS.fireball.sight);
  const t = setup({ zib: { spells: ['Magic Missile', 'Fire Bolt'] } });
  t.table.act(P1, { type: 'claim', char: 'zib' }); // Zib is now p1's (Wen stays p1's too)
  t.table.state.players.p1.charId = 'zib';
  const k = t.place(6, 1);
  const mm = () => t.table.act(P1, { type: 'use', char: 'zib', action: 'spell:magic missile', targets: [k.token] });
  // invisible: no; See Invisibility: yes
  t.ch(k.char).conditions.push('invisible');
  assert.equal(mm().errorKey, 'err.cantSeeTarget');
  t.ch('zib').conditions.push('see invisibility');
  assert.ok(mm().ok);
  t.ch(k.char).conditions = [];
  // magical darkness (Wen's Darkness) over the kobold: no; Fire Bolt (no "you can see") still goes; Devil's Sight sees
  Object.assign(t.ch('wen').sheet, { cls: 'Wizard 3', level: 3, slots: [4, 2], spells: ['Darkness'] });
  assert.ok(t.table.act(DM, { type: 'use', char: 'wen', action: 'spell:darkness', at: [7, 1] }).ok);
  assert.ok(t.table.state.scenes.s1.obscured?.dark?.includes('6,1'));
  assert.equal(mm().errorKey, 'err.cantSeeTarget');
  // the AI DM is held to it too (use_action goes through the same check)
  assert.equal(t.table.act(AI, { type: 'use', char: 'zib', action: 'spell:magic missile', targets: [k.token] }).errorKey, 'err.cantSeeTarget');
  assert.notEqual(t.table.act(P1, { type: 'use', char: 'zib', action: 'spell:fire bolt', targets: [k.token] }).errorKey, 'err.cantSeeTarget');
  t.ch('zib').sheet.features.push("Devil's Sight");
  assert.ok(mm().ok);
});

test('"a creature you can see": a monster picks Hold Person only for a target it sees (not the invisible one)', () => {
  const tpl = cleanTemplate({ side: 'enemy', cr: '3', sheet: { ...sheet('Cultist Mage', { abilities: { str: 8, dex: 12, con: 12, int: 16, wis: 12, cha: 10 }, hp: { cur: 30, max: 30, temp: 0 } }), spells: ['hold person'], slots: [0, 2] } });
  assert.ok(typeof tpl !== 'string');
  const run = (invisible: boolean) => {
    const t = setup({ mut: s => { s.library.mage = { ...tpl, id: 'mage' }; } });
    const m = t.place(6, 1, 'mage');
    if (invisible) t.ch('zib').conditions.push('invisible');
    t.table.act(DM, { type: 'monsterTurn', token: m.token });
    return t.log();
  };
  assert.match(run(false), /Hold Person -> Zib/); // its first pick
  const log = run(true); // Zib invisible: Wen instead
  assert.match(log, /Hold Person -> Wen/);
  assert.doesNotMatch(log, /Hold Person -> Zib/);
});

/* ------------------------------------------------------------------ smaller gaps */

test('party rewards skip dead PCs', () => {
  const t = setup();
  t.ch('zib').conditions.push('dead');
  const before = t.ch('zib').sheet.gold;
  const r = t.table.act(DM, { type: 'reward', title: 'Loot', lines: [{ kind: 'gold', n: 10 }, { kind: 'xp', n: 50 }] });
  assert.ok(r.ok, String(r.error));
  assert.deepEqual(t.table.state.rewards!.at(-1)!.to, ['wen']);
  assert.equal(t.ch('zib').sheet.gold, before);
  assert.doesNotMatch(t.log(), /Zib.*50 XP/);
});

test('Stoneskin doesn\'t halve again on top of the sheet\'s own resistance', () => {
  const t = setup();
  const k = t.place(2, 2);
  Object.assign(t.ch('wen').sheet, { resist: ['piercing'], hp: { cur: 20, max: 20, temp: 0 } });
  t.ch('wen').conditions.push('stoneskin');
  t.q.push(15, 4); // a hit; 1d4+2 = 6 piercing
  t.table.act(DM, { type: 'use', char: k.char, action: 'w:0', targets: ['tw'] });
  assert.equal(t.ch('wen').sheet.hp.cur, 17); // 6 halved once
});

test('a monk out of ki: the ki features show the pool (0/2), greyed out', () => {
  const t = setup({ mut: s => { Object.assign(s.characters.wen.sheet, { cls: 'Monk 2', level: 2 }); s.characters.wen.resources = { ki: 2 }; } });
  const e = hotbarOf(t.table.state, 'wen').entries.find(x => x.id === 'feat:flurry-of-blows')!;
  assert.deepEqual(e.uses, { left: 0, max: 2 });
  assert.ok(e.disabled);
  t.ch('wen').resources = { ki: 1 };
  assert.deepEqual(hotbarOf(t.table.state, 'wen').entries.find(x => x.id === 'feat:flurry-of-blows')!.uses, { left: 1, max: 2 });
});

test('Second Wind at full HP: greyed out and refused (the use is kept)', () => {
  const t = setup({ mut: s => Object.assign(s.characters.wen.sheet, { cls: 'Fighter 1' }) });
  const e = () => hotbarOf(t.table.state, 'wen').entries.find(x => x.id === 'feat:second-wind')!;
  assert.match(e().disabled || '', /full HP/);
  assert.equal(t.table.act(DM, { type: 'use', char: 'wen', action: 'feat:second-wind' }).ok, false);
  assert.equal(t.ch('wen').resources?.['second-wind'], undefined);
  t.ch('wen').sheet.hp.cur = 3;
  assert.equal(e().disabled, undefined);
  assert.ok(t.table.act(DM, { type: 'use', char: 'wen', action: 'feat:second-wind' }).ok);
});

test('a gambit ruled after its turn is over doesn\'t take the new turn\'s action; ruled in its turn it does', () => {
  const t = setup();
  t.place(6, 1);
  t.q.push(18, 12, 4);
  t.table.act(DM, { type: 'startCombat' });
  const late = t.table.act(DM, { type: 'creative', char: 'wen', text: 'I kick the brazier over' }).data as { queue: string };
  t.turnTo('tz');
  t.turnTo('tw'); // a full round later
  assert.ok(t.table.act(DM, { type: 'rule', queue: late.queue, allow: true }).ok);
  assert.equal(t.table.state.combat!.economy.wen.action, true);
  const now = t.table.act(DM, { type: 'creative', char: 'wen', text: 'I swing from the chandelier' }).data as { queue: string };
  t.table.act(DM, { type: 'rule', queue: now.queue, allow: true });
  assert.equal(t.table.state.combat!.economy.wen.action, false);
});

test('ending the fight while a hit waits on a Shield answer: the hit lands (declined), not dropped', () => {
  const t = setup({ online: true, zib: { spells: ['Shield'] } });
  t.table.state.players.p2 = { id: 'p2', name: 'Bo', online: true };
  t.table.act({ role: 'player', id: 'p2' }, { type: 'claim', char: 'zib' });
  const k = t.place(3, 1);
  t.q.push(1, 1, 18);
  t.table.act(DM, { type: 'startCombat' });
  t.q.push(10, 4); // 14 vs AC 13: a hit Shield would turn; 1d4+2 = 6
  t.table.act(DM, { type: 'use', char: k.char, action: 'w:0', targets: ['tz'] });
  assert.ok(t.ch('zib').ask, 'Zib is asked about Shield');
  assert.equal(t.ch('zib').sheet.hp.cur, 30);
  assert.ok(t.table.act(DM, { type: 'endCombat' }).ok);
  assert.equal(t.ch('zib').ask, undefined);
  assert.equal(t.ch('zib').sheet.hp.cur, 24);
});

test('an attack\'s returned damage counts the extra dice of another type (Hex necrotic)', () => {
  const t = setup({ zib: { spells: ['Hex'], attacks: [{ name: 'Dagger', bonus: 4, damage: '1d4+2 piercing' }] } });
  const k = t.place(3, 1);
  assert.ok(t.table.act(DM, { type: 'use', char: 'zib', action: 'spell:hex', targets: [k.token] }).ok);
  t.q.push(15, 2, 3); // a hit; 1d4 = 2 (+2), Hex 1d6 = 3
  const r = t.table.act(DM, { type: 'use', char: 'zib', action: 'w:0', targets: [k.token] });
  assert.equal((r.data as { damage: number }).damage, 7);
});
