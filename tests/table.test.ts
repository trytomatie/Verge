import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { GameEvent } from '../shared/protocol.ts';
import { fixedRng, roll } from '../server/dice.ts';
import { createTable } from '../server/table.ts';
import { viewFor } from '../server/view.ts';
import { makeState } from './fixture.ts';

const DM = { role: 'dm' } as const;
const P1 = { role: 'player', id: 'p1' } as const;

function setup() {
  const events: GameEvent[] = [];
  let changes = 0;
  const table = createTable(makeState(), { rng: fixedRng([4, 17, 3]), onEvent: e => events.push(e), onChange: () => changes++ });
  return { table, events, changes: () => changes };
}

test('dice: expressions, advantage, crits, junk', () => {
  assert.deepEqual(roll('2d6+3', fixedRng([2, 5]))?.total, 10);
  assert.equal(roll('d20-1', fixedRng([12]))?.total, 11);
  const adv = roll('1d20+5', fixedRng([4, 17]), { adv: 1 })!;
  assert.deepEqual([adv.dice, adv.kept, adv.total], [[4, 17], 17, 22]);
  assert.equal(roll('1d20', fixedRng([4, 17]), { adv: -1 })?.total, 4);
  assert.equal(roll('1d6+2', fixedRng([3, 4]), { crit: true })?.total, 9);
  assert.equal(roll('rm -rf'), null);
  assert.equal(roll('1000d6'), null);
});

test('players move only their own token, within the map', () => {
  const { table, events } = setup();
  table.act(DM, { type: 'claim', char: 'wen' }); // DM can't claim
  assert.equal(table.act(P1, { type: 'claim', char: 'wen' }).ok, true);
  assert.equal(table.state.characters.wen.player, 'p1');
  assert.equal(table.act(P1, { type: 'move', token: 'tz', x: 3, y: 3 }).error, 'Not your token');
  assert.equal(table.act(P1, { type: 'move', token: 'tw', x: 99, y: 0 }).error, 'Off the map');
  assert.equal(table.act(P1, { type: 'move', token: 'tw', x: 3, y: 2 }).ok, true);
  assert.deepEqual([table.state.scenes.s1.tokens.tw.x, table.state.scenes.s1.tokens.tw.facing], [3, 'right']);
  assert.deepEqual(events.at(-1), { type: 'walk', token: 'tw', path: [[1, 1], [3, 2]] });
});

test('refused actions change nothing; unknown actions are refused', () => {
  const { table, changes } = setup();
  const before = JSON.stringify(table.state);
  assert.equal(table.act(P1, { type: 'narrate', text: 'hi' }).ok, false);
  assert.equal(table.act(P1, { type: '__proto__' }).ok, false);
  assert.equal(table.act(DM, { type: 'nope' }).error, 'Unknown action "nope"');
  assert.equal(JSON.stringify(table.state), before);
  assert.equal(changes(), 0);
});

test('placing library NPCs makes numbered copies with their own HP; undo restores', () => {
  const { table } = setup();
  const a = table.act(DM, { type: 'placeToken', libraryId: 'kob', x: 5, y: 5 }).data as { char: string; token: string };
  const b = table.act(DM, { type: 'placeToken', libraryId: 'kob', x: 6, y: 5 }).data as { char: string };
  assert.equal(table.state.characters[b.char].sheet.name, 'Kobold 2');
  table.act(DM, { type: 'setHp', char: a.char, delta: -5 });
  assert.equal(table.state.characters[a.char].sheet.hp.cur, 0);
  assert.ok(table.state.characters[a.char].conditions.includes('dead'));
  assert.equal(table.state.characters[b.char].sheet.hp.cur, 5);
  assert.equal(table.act(P1, { type: 'undo' }).ok, false);
  table.act(DM, { type: 'undo' });
  assert.equal(table.state.characters[a.char].sheet.hp.cur, 5);
});

test('rolls: crypto-free with a fixed rng, secret only for the DM side, logged', () => {
  const { table, events } = setup();
  const r = table.act(DM, { type: 'roll', expr: '1d20+2', label: 'Perception', secret: true });
  assert.equal((r.data as { total: number }).total, 6);
  assert.equal(table.state.log.at(-1)?.secret, true);
  assert.equal(events.at(-1)?.type === 'roll' && events.at(-1)?.type, 'roll');
  table.act(P1, { type: 'roll', expr: '1d20', secret: true });
  assert.equal(table.state.log.at(-1)?.secret, false);
});

test('player view hides DM things', () => {
  const { table } = setup();
  table.act(DM, { type: 'placeToken', libraryId: 'kob', x: 5, y: 5 });
  table.act(DM, { type: 'placeToken', libraryId: 'kob', x: 6, y: 5, hidden: true });
  table.act(DM, { type: 'roll', expr: '1d20', secret: true });
  table.act(DM, { type: 'notes', text: 'the baker did it' });
  const v = viewFor(table.state, { role: 'player', id: 'p1' });
  assert.equal(Object.keys(v.scenes).length, 1);
  assert.equal(Object.keys(v.scenes.s1.tokens).length, 3); // 2 PCs + the visible kobold
  assert.deepEqual(v.library, {});
  assert.equal(v.notes, undefined);
  assert.equal(v.log.some(e => e.secret), false);
  const kob = Object.values(v.characters).find(c => c.kind === 'npc')!;
  assert.deepEqual([kob.sheet.ac, kob.sheet.attacks.length, kob.sheet.hp.max, kob.sheet.abilities.dex], [12, 0, 100, 0]);
  // the DM still sees everything
  assert.equal(Object.keys(viewFor(table.state, { role: 'dm' }).scenes).length, 2);
});

test('preparing the scene: players get no map, tokens or map events; the AI may toggle it, players not', async () => {
  const { eventFor } = await import('../server/view.ts');
  const { table } = setup();
  assert.ok(table.act({ role: 'player', id: 'p1' }, { type: 'settings', patch: { prep: true } }).error);
  assert.ok(table.act({ role: 'ai' }, { type: 'settings', patch: { aiRole: 'off' } }).error); // only the curtain
  assert.equal(table.act({ role: 'ai' }, { type: 'settings', patch: { prep: true } }).ok, true);
  const v = viewFor(table.state, { role: 'player', id: 'p1' });
  assert.deepEqual(v.scenes, {});
  assert.equal(eventFor(table.state, { type: 'walk', token: 'tw', path: [[1, 1], [2, 1]] }), null);
  assert.equal(Object.keys(viewFor(table.state, { role: 'dm' }).scenes).length, 2); // the DM keeps working
  table.act(DM, { type: 'settings', patch: { prep: false } });
  assert.equal(Object.keys(viewFor(table.state, { role: 'player', id: 'p1' }).scenes).length, 1);
});

test('players get no events about unseen tokens, and no secret rolls', async () => {
  const { eventFor } = await import('../server/view.ts');
  const { table } = setup();
  const hid = table.act(DM, { type: 'placeToken', libraryId: 'kob', x: 6, y: 5, hidden: true }).data as { token: string };
  const s = table.state;
  assert.equal(eventFor(s, { type: 'walk', token: hid.token, path: [[6, 5], [5, 5]] }), null);
  assert.equal(eventFor(s, { type: 'fx', fx: 'arrow', from: hid.token, to: 'tw' }), null);
  assert.deepEqual(eventFor(s, { type: 'say', token: hid.token, who: 'Kobold', text: 'hss', ms: 1 }), { type: 'say', token: undefined, who: 'Kobold', text: 'hss', ms: 1 });
  assert.equal(eventFor(s, { type: 'roll', who: 'DM', label: 'x', expr: '1d20', dice: [3], total: 3, secret: true }), null);
  assert.ok(eventFor(s, { type: 'damage', token: 'tw', amount: 3 }));
});

test('claims: switch characters, take over an offline claim, never an online one; assign keeps both sides in sync', () => {
  const { table } = setup();
  const s = () => table.state;
  s().players.p2 = { id: 'p2', name: 'Mia', online: true };
  const P2 = { role: 'player', id: 'p2' } as const;
  table.act(P2, { type: 'claim', char: 'wen' });
  assert.equal(table.act(P1, { type: 'claim', char: 'wen' }).error, 'Wen is taken'); // Mia is online
  s().players.p2.online = false;
  assert.equal(table.act(P1, { type: 'claim', char: 'wen' }).ok, true); // stale claim taken over
  assert.deepEqual([s().characters.wen.player, s().players.p2.charId, s().players.p1.charId], ['p1', undefined, 'wen']);
  table.act(P1, { type: 'release' });
  assert.deepEqual([s().characters.wen.player, s().players.p1.charId], [undefined, undefined]);
  table.act(DM, { type: 'assign', player: 'p2', char: 'zib' });
  table.act(DM, { type: 'assign', player: 'p1', char: 'zib' });
  assert.deepEqual([s().characters.zib.player, s().players.p2.charId, s().players.p1.charId], ['p1', undefined, 'zib']);
  // the DM's assignment lasts: nobody else takes it while its player is offline
  s().players.p1.online = false;
  assert.equal(table.act(P2, { type: 'claim', char: 'zib' }).error, 'Zib belongs to Chris (the DM gave it to them)');
  assert.equal(s().characters.zib.player, 'p1');
  table.act(DM, { type: 'assign', player: 'p1' }); // the DM lets it go: free again
  assert.equal(s().characters.zib.kept, undefined);
  assert.equal(table.act(P2, { type: 'claim', char: 'zib' }).ok, true);
});

test('players roll only as their own character', () => {
  const { table } = setup();
  table.act(P1, { type: 'claim', char: 'zib' });
  table.act(P1, { type: 'roll', expr: '1d20', as: 'Wen' });
  assert.equal(table.state.log.at(-1)?.who, 'Zib');
  table.act(DM, { type: 'roll', expr: '1d20', as: 'Kobold' });
  assert.equal(table.state.log.at(-1)?.who, 'Kobold');
});

test('free (WASD) moves: positions between squares, true distance in feet against combat movement', () => {
  const { table } = setup();
  table.act(P1, { type: 'claim', char: 'wen' });
  assert.equal(table.act(P1, { type: 'move', token: 'tw', x: 1.5367, y: 1.25, free: true }).ok, true);
  assert.deepEqual([table.state.scenes.s1.tokens.tw.x, table.state.scenes.s1.tokens.tw.y], [1.54, 1.25]);
  assert.equal(table.act(P1, { type: 'move', token: 'tw', x: 2.4, y: 1.25 }).ok, true); // grid moves still snap
  assert.equal(table.state.scenes.s1.tokens.tw.x, 2);
  // in combat: 3 squares diagonal = 3 * 1.414 * 5 = 21.2 ft of Wen's 25
  const s = table.state;
  s.combat = { round: 1, turn: 0, order: [{ tokenId: 'tw', init: 15 }], economy: { wen: { action: true, bonus: true, reaction: true, moved: 0, creative: 2 } } };
  assert.equal(table.act(P1, { type: 'move', token: 'tw', x: 5, y: 4, free: true }).errorKey, 'err.noWasdInCombat'); // no WASD in a fight
  assert.equal(table.act(P1, { type: 'move', token: 'tw', x: 4, y: 1 }).ok, true); // clicking a square still walks
});

// a wall down column 3 from y=0 to y=5; the way round is through y=6..7
const WALL = ['3,0', '3,1', '3,2', '3,3', '3,4', '3,5'];

test('walls: clicks walk around them (full path, counted in feet); sealed or walled targets are refused', () => {
  const { table, events } = setup();
  table.act(P1, { type: 'claim', char: 'wen' });
  table.state.scenes.s1.walls = [...WALL];
  const s = table.state;
  s.combat = { round: 1, turn: 0, order: [{ tokenId: 'tw', init: 15 }], economy: { wen: { action: true, bonus: true, reaction: true, moved: 0, creative: 2 } } };
  assert.equal(table.act(P1, { type: 'move', token: 'tw', x: 5, y: 1 }).errorKey, 'err.tooFarLeft'); // 60 ft round the wall
  table.state.combat = null;
  assert.equal(table.act(P1, { type: 'move', token: 'tw', x: 5, y: 1 }).ok, true);
  const walk = events.at(-1) as { type: 'walk'; path: [number, number][] };
  assert.equal(walk.type, 'walk');
  assert.deepEqual([walk.path[0], walk.path.at(-1)], [[1, 1], [5, 1]]);
  assert.ok(walk.path.length > 2 && walk.path.every(([x, y]) => !WALL.includes(`${x},${y}`)));
  assert.ok(walk.path.some(([, y]) => y >= 6));
  assert.equal(table.act(P1, { type: 'move', token: 'tw', x: 3, y: 2 }).errorKey, 'err.blocked');
  table.state.scenes.s1.walls!.push('3,6', '3,7');
  assert.equal(table.act(P1, { type: 'move', token: 'tw', x: 1, y: 1 }).errorKey, 'err.blocked');
  assert.deepEqual([table.state.scenes.s1.tokens.tw.x, table.state.scenes.s1.tokens.tw.y], [5, 1]);
  assert.equal(table.act(DM, { type: 'move', token: 'tw', x: 1, y: 1 }).ok, true); // the DM may still drag it anywhere
});

test('walls: a free (WASD) move into a wall is refused, sliding along it is fine', () => {
  const { table } = setup();
  table.act(P1, { type: 'claim', char: 'wen' });
  table.state.scenes.s1.walls = [...WALL];
  assert.equal(table.act(P1, { type: 'move', token: 'tw', x: 1.9, y: 1, free: true }).ok, true);
  assert.equal(table.act(P1, { type: 'move', token: 'tw', x: 2.3, y: 1, free: true }).errorKey, 'err.blocked');
  assert.equal(table.state.scenes.s1.tokens.tw.x, 1.9);
  assert.equal(table.act(P1, { type: 'move', token: 'tw', x: 1.9, y: 1.4, free: true }).ok, true);
});

test('fog action: DM side only, hide all / reveal squares / hide squares / lift; players lose NPCs under it', () => {
  const { table } = setup();
  const kob = (table.act(DM, { type: 'placeToken', libraryId: 'kob', x: 6, y: 5 }).data as { token: string }).token;
  assert.equal(table.act(P1, { type: 'fog', all: 'hide' }).errorKey, 'err.notAllowed');
  assert.equal(table.act(DM, { type: 'fog', reveal: ['1,1'] }).ok, true); // no fog yet: nothing to reveal
  assert.equal(table.state.scenes.s1.fog, undefined);
  assert.deepEqual(table.act(DM, { type: 'fog', all: 'hide', reveal: ['0,0', '1,0'] }).data, { fogged: 78 });
  assert.equal(viewFor(table.state, { role: 'player', id: 'p1' }).scenes.s1.tokens[kob], undefined);
  assert.deepEqual(table.act({ role: 'ai' }, { type: 'fog', reveal: ['6,5'] }).data, { fogged: 77 });
  assert.ok(viewFor(table.state, { role: 'player', id: 'p1' }).scenes.s1.tokens[kob]);
  const before = JSON.stringify(table.state);
  assert.equal(table.act(DM, { type: 'fog', reveal: ['2,2', '10,0'] }).ok, false); // off the grid: nothing changes
  assert.equal(table.act(DM, { type: 'fog', all: 'maybe' }).ok, false);
  assert.equal(JSON.stringify(table.state), before);
  table.act(DM, { type: 'fog', all: 'reveal' });
  assert.deepEqual(table.act(DM, { type: 'fog', hide: ['6,5'] }).data, { fogged: 1 }); // hiding starts a fog with the rest open
  assert.equal(viewFor(table.state, { role: 'player', id: 'p1' }).scenes.s1.tokens[kob], undefined);
});

test('sfx action: DM side only, known sounds, an event for every client, no undo step', () => {
  const { table, events } = setup();
  assert.equal(table.act(P1, { type: 'sfx', name: 'bell' }).errorKey, 'err.notAllowed');
  assert.match(table.act(DM, { type: 'sfx', name: 'kazoo' }).error!, /^Sounds: door, thunder/);
  assert.equal(table.act({ role: 'ai' }, { type: 'sfx', name: 'thunder' }).ok, true);
  assert.deepEqual(events.at(-1), { type: 'sfx', name: 'thunder' });
  assert.equal(table.act(DM, { type: 'undo' }).ok, false); // nothing to undo
});

test('walls action: DM side only, set/add/remove, junk rolls back', () => {
  const { table } = setup();
  assert.equal(table.act(P1, { type: 'walls', add: ['3,3'] }).errorKey, 'err.notAllowed');
  assert.equal(table.act(DM, { type: 'walls', set: WALL, add: ['5, 5'], remove: ['3,0'] }).ok, true);
  assert.equal(table.state.scenes.s1.walls!.length, 6);
  assert.ok(table.state.scenes.s1.walls!.includes('5,5') && !table.state.scenes.s1.walls!.includes('3,0'));
  const before = JSON.stringify(table.state);
  assert.equal(table.act({ role: 'ai' }, { type: 'walls', add: ['4,4', '99,1'] }).ok, false);
  assert.equal(table.act(DM, { type: 'walls', scene: 'nope', add: ['4,4'] }).ok, false);
  assert.equal(JSON.stringify(table.state), before);
  assert.equal(table.act({ role: 'ai' }, { type: 'walls', set: [] }).ok, true);
  assert.equal(table.state.scenes.s1.walls, undefined);
});

test('setSide: DM side only, three sides, junk refused', () => {
  const { table } = setup();
  const r = table.act(DM, { type: 'placeToken', libraryId: 'kob', x: 4, y: 4 });
  const kob = (r.data as { char: string }).char;
  assert.equal(table.state.characters[kob].side, 'enemy');
  assert.equal(table.act(P1, { type: 'setSide', char: kob, side: 'party' }).ok, false);
  assert.equal(table.act(DM, { type: 'setSide', char: kob, side: 'villain' }).ok, false);
  assert.equal(table.act(DM, { type: 'setSide', char: 'nope', side: 'party' }).ok, false);
  assert.equal(table.act({ role: 'ai' }, { type: 'setSide', char: kob, side: 'neutral' }).ok, true);
  assert.equal(table.state.characters[kob].side, 'neutral');
});

test('library: add / update / remove, DM side only, validated, refusals change nothing, undoable', () => {
  const { table } = setup();
  const ogre = { side: 'enemy', size: 'large', cr: '2', sheet: { name: 'Ogre', ac: 11, hp: { max: 59 }, abilities: { str: 19 }, attacks: [{ name: 'Club', bonus: 6, damage: '2d8+4 bludgeoning' }] }, tactics: 'hold' };
  assert.equal(table.act(P1, { type: 'libraryAdd', npc: ogre }).ok, false);
  assert.equal(table.act(DM, { type: 'libraryAdd', npc: { sheet: { name: '' } } }).error, 'The creature needs a name');
  const r = table.act(DM, { type: 'libraryAdd', npc: ogre });
  const id = (r.data as { id: string }).id;
  assert.equal(id, 'ogre');
  const t = table.state.library.ogre;
  assert.deepEqual([t.sheet.hp, t.sheet.abilities.str, t.sheet.abilities.dex, t.size, t.cr, t.tactics], [{ cur: 59, max: 59, temp: 0 }, 19, 10, 'large', '2', 'hold']);
  assert.equal((table.act({ role: 'ai' }, { type: 'libraryAdd', npc: ogre }).data as { id: string }).id, 'ogre-2');
  // placing a large creature makes a 2x2 token
  const placed = table.act(DM, { type: 'placeToken', libraryId: 'ogre', x: 5, y: 5 }).data as { token: string };
  assert.equal(table.state.scenes.s1.tokens[placed.token].size, 2);
  assert.equal(table.act(DM, { type: 'libraryUpdate', id: 'nope', npc: ogre }).ok, false);
  assert.equal(table.act(DM, { type: 'libraryUpdate', id: 'ogre', npc: { ...ogre, sheet: { ...ogre.sheet, name: 'Ogre Chief', ac: 13 } } }).ok, true);
  assert.deepEqual([table.state.library.ogre.id, table.state.library.ogre.sheet.name, table.state.library.ogre.sheet.ac], ['ogre', 'Ogre Chief', 13]);
  assert.equal(table.act(DM, { type: 'libraryUpdate', id: 'ogre', npc: { sheet: { name: ' ' } } }).ok, false);
  assert.equal(table.state.library.ogre.sheet.name, 'Ogre Chief');
  assert.equal(table.act(P1, { type: 'libraryRemove', id: 'ogre' }).ok, false);
  assert.equal(table.act(DM, { type: 'libraryRemove', id: 'ogre' }).ok, true);
  assert.equal(table.state.library.ogre, undefined);
  table.act(DM, { type: 'undo' });
  const lib = () => table.state.library; // (a fresh read: TS narrowed the entry to undefined above)
  assert.equal(lib().ogre.sheet.name, 'Ogre Chief');
  assert.equal(viewFor(table.state, { role: 'player', id: 'p1' }).library.ogre, undefined);
});

test('AI requests: the DM asks, the log tells the AI (secretly), create_npc / aiRequestDone answer once', () => {
  const { table } = setup();
  const AI = { role: 'ai' } as const;
  assert.equal(table.act(P1, { type: 'aiRequest', kind: 'creature', text: 'a frog' }).ok, false);
  assert.equal(table.act(AI, { type: 'aiRequest', kind: 'creature', text: 'a frog' }).ok, false); // the human DM asks
  assert.equal(table.act(DM, { type: 'aiRequest', kind: 'creature', text: '  ' }).ok, false);
  assert.equal(table.act(DM, { type: 'aiRequest', kind: 'two words', text: 'x' }).ok, false);
  const r = table.act(DM, { type: 'aiRequest', kind: 'creature', text: 'a bloated frog, CR 2' });
  assert.deepEqual(r.data, { id: 'r-1' });
  const line = table.state.log.at(-1)!;
  assert.deepEqual([line.kind, line.secret, line.key, line.text], ['sys', true, 'log.aiAsk', 'DM asks the AI: make a creature: a bloated frog, CR 2 (request r-1)']);
  assert.deepEqual(table.state.requests?.map(x => [x.id, x.status]), [['r-1', 'open']]);
  // a refused answer (bad request id) adds nothing
  assert.equal(table.act(AI, { type: 'libraryAdd', npc: { sheet: { name: 'Frog' } }, request: 'r-9' }).error, 'No request "r-9"');
  assert.equal(table.state.library.frog, undefined);
  assert.equal(table.act(AI, { type: 'libraryAdd', npc: { sheet: { name: 'Frog' } }, request: 'r-1' }).ok, true);
  assert.deepEqual([table.state.requests![0].status, table.state.requests![0].result], ['done', 'frog']);
  assert.match(table.act(AI, { type: 'aiRequestDone', id: 'r-1', ok: false }).error!, /already done/);
  table.act(DM, { type: 'aiRequest', kind: 'scene', text: 'a ruined chapel' });
  assert.equal(table.act(AI, { type: 'aiRequestDone', id: 'r-2', ok: false, reason: 'no map tool' }).ok, true);
  assert.deepEqual([table.state.requests![1].status, table.state.requests![1].reason], ['failed', 'no map tool']);
  const pv = viewFor(table.state, { role: 'player', id: 'p1' });
  assert.equal(pv.requests, undefined);
  assert.equal(pv.log.some(e => e.key === 'log.aiAsk'), false);
});
