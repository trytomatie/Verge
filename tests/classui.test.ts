// Class chores between fights: Prepare spells (prepareSpells), copying into a wizard's spellbook (copySpell),
// replacing a known spell on a level-up (LevelInput.swap), Arcane / Natural Recovery slot menus.
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { autoLevel } from '../shared/builds.ts';
import { recoveryPicks } from '../shared/classes/common.ts';
import { levelOffer, swappable, validateLevel } from '../shared/create.ts';
import { buildEntries } from '../shared/hotbar.ts';
import { copyCost, copyOffer, prepOffer, validatePrepare } from '../shared/prepare.ts';
import { tm } from '../shared/i18n/index.ts';
import { createHub } from '../server/events.ts';
import { createMcp } from '../server/mcp.ts';
import { prepText } from '../server/rules/classui.ts';
import { createTable } from '../server/table.ts';
import { makeState } from './fixture.ts';
import { DM, fight, heroSheet, P1 } from './classes/helper.ts';

const bar = (t: ReturnType<typeof fight>) => buildEntries(t.hero(), t.table.state).map(e => e.id);

test('prepare: a cleric picks a new list from the class list; domain spells locked, cantrips kept, the bar follows', () => {
  const t = fight('cleric', 3, { subclass: 'life', noFight: true, spells: ['sacred flame', 'guiding bolt', 'bless', 'healing word'] });
  const o = prepOffer(t.hero().sheet)!;
  assert.equal(o.max, 6, 'WIS +3 + level 3');
  assert.equal(o.book, false);
  assert.ok(o.always.includes('bless') && o.always.includes('spiritual weapon') && !o.options.includes('bless'));
  assert.ok(o.options.includes('aid') && !o.options.includes('spirit guardians'), 'levels with slots only');
  assert.deepEqual(o.prepared, ['guiding bolt', 'healing word']);

  const r = t.table.act(P1, { type: 'prepareSpells', char: 'hero', spells: ['Command', 'shield of faith', 'aid', 'bless'] });
  assert.ok(r.ok, String(r.error));
  const sh = t.hero().sheet;
  assert.ok(sh.spells.includes('sacred flame'), 'cantrips stay');
  assert.ok(sh.spells.includes('Command') && sh.spells.some(s => s.toLowerCase() === 'aid'));
  assert.ok(!sh.spells.some(s => /guiding bolt|healing word/i.test(s)), 'unticked spells leave the list');
  const ids = bar(t);
  assert.ok(ids.includes('spell:command') && ids.includes('spell:bless') && !ids.includes('spell:guiding bolt'));
  assert.deepEqual(prepOffer(t.hero().sheet)!.prepared, ['command', 'shield of faith', 'aid']);
  assert.match(t.table.state.log.at(-1)!.text, /prepares 3 spells/);
});

test('prepare: refusals: too many, off the list, too high, someone else, in a fight; the DM may prepare for any PC', () => {
  const t = fight('cleric', 3, { subclass: 'life', noFight: true });
  const prep = (spells: string[], who: typeof P1 | typeof DM | { role: 'player'; id: string } = P1) => t.table.act(who, { type: 'prepareSpells', char: 'hero', spells });
  assert.equal(prep(['command', 'aid', 'sanctuary', 'bane', 'shield of faith', 'detect magic', 'guiding bolt']).errorKey, 'err.prep.tooMany');
  assert.equal(prep(['fireball']).errorKey, 'err.prep.notOnList');
  assert.equal(prep(['spirit guardians']).errorKey, 'err.prep.notOnList', 'no 3rd-level slots yet');
  assert.equal(prep(['nope nope']).errorKey, 'err.prep.unknown');
  t.table.state.players.p2 = { id: 'p2', name: 'Other' };
  assert.equal(prep(['command'], { role: 'player', id: 'p2' }).ok, false, 'only the own PC');
  assert.ok(prep(['command'], DM).ok, 'the DM prepares for any PC');
  t.q.push(20, 1);
  t.table.act(DM, { type: 'startCombat', tokens: ['th', 'tz'] });
  assert.equal(prep(['aid']).errorKey, 'err.prep.fight');
  // validatePrepare for classes that don't prepare
  assert.equal(tm(validatePrepare(heroSheet('sorcerer', 3), [])!), tm('\u0001err.prep.none'));
});

test('prepare: table rule "only after a long rest": once per long rest for players, any time for the DM', () => {
  const t = fight('druid', 2, { noFight: true });
  t.table.act(DM, { type: 'settings', patch: { prepRest: true } });
  assert.ok(t.table.act(P1, { type: 'prepareSpells', char: 'hero', spells: ['goodberry', 'entangle'] }).ok);
  assert.equal(t.table.act(P1, { type: 'prepareSpells', char: 'hero', spells: ['goodberry'] }).errorKey, 'err.prep.afterRest');
  assert.ok(t.table.act(DM, { type: 'prepareSpells', char: 'hero', spells: ['goodberry'] }).ok);
  assert.match(prepText(t.hero(), t.table.state), /Already changed since the last long rest/);
  t.table.act(DM, { type: 'rest', kind: 'long' });
  assert.ok(t.table.act(P1, { type: 'prepareSpells', char: 'hero', spells: ['thunderwave'] }).ok, 'again after a long rest');
});

test('prepare: a wizard prepares from the spellbook (Sheet.prepared); a paladin from level 2 with half its level', () => {
  const book = ['fire bolt', 'magic missile', 'shield', 'sleep', 'burning hands', 'detect magic', 'mage armor'];
  const t = fight('wizard', 1, { noFight: true, spells: book });
  const o = prepOffer(t.hero().sheet)!;
  assert.equal(o.book, true);
  assert.equal(o.max, 4);
  assert.deepEqual(o.options, ['burning hands', 'detect magic', 'mage armor', 'magic missile', 'shield', 'sleep']);
  assert.equal(t.table.act(P1, { type: 'prepareSpells', char: 'hero', spells: ['magic missile', 'grease'] }).errorKey, 'err.prep.notInBook');
  assert.ok(t.table.act(P1, { type: 'prepareSpells', char: 'hero', spells: ['magic missile', 'shield', 'sleep'] }).ok);
  assert.deepEqual(t.hero().sheet.prepared, ['Magic Missile', 'Shield', 'Sleep']);
  assert.equal(t.hero().sheet.spells.length, book.length, 'the book stays whole');
  const ids = bar(t);
  assert.ok(ids.includes('spell:sleep') && !ids.includes('spell:burning hands') && ids.includes('spell:detect magic'), 'unprepared off the bar, rituals stay');

  assert.equal(prepOffer(heroSheet('paladin', 1)), null, 'a paladin prepares from level 2');
  const p = prepOffer(heroSheet('paladin', 3, { subclass: 'devotion', abilities: { cha: 16 } }))!;
  assert.equal(p.max, 4, 'CHA +3 + half of 3');
  assert.equal(p.half, true);
  assert.ok(p.always.includes('sanctuary') && p.options.includes('bless') && !p.options.includes('aid'));
  assert.equal(prepOffer(heroSheet('artificer', 1))!.max, 3, 'INT +3 + half of 1');
});

test('copy into spellbook: a scroll in the bag, 50 gp and 2 hours a level, half for the Savant; refusals', () => {
  const t = fight('wizard', 3, { noFight: true, spells: ['magic missile', 'shield'] });
  const sh = t.hero().sheet;
  sh.inventory.push('Spell scroll: Misty Step', 'Spell scroll: Fireball', 'Spell scroll: Shield', 'Spell scroll: Cure Wounds');
  sh.gold = 120;
  assert.deepEqual(copyOffer(sh).map(x => [x.spell, x.gold, x.hours]), [['misty step', 100, 4]], 'too high, already in the book and other lists left out');
  const copy = (spell: string, who: typeof P1 | typeof DM = P1, free?: boolean) => t.table.act(who, { type: 'copySpell', char: 'hero', spell, free });
  assert.equal(copy('fireball').errorKey, 'err.copy.tooHigh');
  assert.equal(copy('shield').errorKey, 'err.copy.have');
  assert.equal(copy('cure wounds').errorKey, 'err.copy.notWizardSpell');
  assert.equal(copy('web').errorKey, 'err.copy.noScroll');
  assert.ok(copy('misty step').ok);
  assert.equal(t.hero().sheet.gold, 20);
  assert.ok(t.hero().sheet.spells.includes('Misty Step'));
  assert.ok(!t.hero().sheet.inventory.some(l => /misty step/i.test(l)), 'the scroll is used up');
  assert.match(t.table.state.log.at(-1)!.text, /Misty Step into the spellbook \(100 gp, 4 hours\)/);
  t.hero().sheet.inventory.push('Spell scroll: Web');
  assert.equal(copy('web').errorKey, 'err.copy.gold');
  assert.equal(copy('hold person', P1, true).errorKey, 'err.copy.noScroll', 'free is for the DM side only');
  assert.ok(copy('hold person', DM, true).ok, 'the DM: a found spellbook');
  assert.equal(t.hero().sheet.gold, 20);

  assert.deepEqual(copyCost(heroSheet('wizard', 3, { subclass: 'evocation' }), 'scorching ray'), { gold: 50, hours: 2, savant: true });
  assert.equal(t.table.act(P1, { type: 'copySpell', char: 'zib', spell: 'web' }).ok, false, 'not your character');
});

test('level-up: a sorcerer replaces one known spell; refused for prepared casters and spells it does not know', () => {
  const t = fight('sorcerer', 3, { noFight: true, spells: ['fire bolt', 'light', 'prestidigitation', 'ray of frost', 'magic missile', 'shield', 'sleep', 'blur'] });
  const sh = t.hero().sheet;
  const plan = levelOffer(sh)!.plan;
  assert.deepEqual(swappable(sh, plan).sort(), ['blur', 'magic missile', 'shield', 'sleep']);
  const inp = autoLevel(sh, { swap: { from: 'sleep', to: 'mirror image' } });
  if (inp.spells?.includes('mirror image')) inp.spells = plan!.spellList.filter(k => !sh.spells.map(s => s.toLowerCase()).includes(k) && k !== 'mirror image').slice(0, inp.spells.length);
  assert.equal(validateLevel(sh, { ...inp, swap: { from: 'fireball', to: 'mirror image' } }), '\u0001err.cc.swap');
  assert.equal(validateLevel(sh, { ...inp, swap: { from: 'sleep', to: 'shield' } }), '\u0001err.cc.swap', 'already known');
  t.table.act(DM, { type: 'grantLevel', char: 'hero' });
  const r = t.table.act(P1, { type: 'levelUp', char: 'hero', input: inp });
  assert.ok(r.ok, String(r.error));
  const keys = t.hero().sheet.spells.map(s => s.toLowerCase());
  assert.ok(keys.includes('mirror image') && !keys.includes('sleep'));

  const cl = heroSheet('cleric', 3, { subclass: 'life' });
  assert.deepEqual(swappable(cl, levelOffer(cl)!.plan), []);
  assert.equal(validateLevel(cl, { ...autoLevel(cl), swap: { from: 'bless', to: 'aid' } }), '\u0001err.cc.swapNone');
});

test('Arcane Recovery / Natural Recovery: a menu of slot combinations within the budget; the druid takes its pick', () => {
  const picks = recoveryPicks({ sheet: heroSheet('wizard', 4), resources: { slot1: 2, slot2: 1 } }, 2);
  assert.deepEqual(picks.map(p => p.id), ['2', '1,1', '1']);
  const t = fight('druid', 6, { subclass: 'land', noFight: true, choices: { 'circle-spells': 'forest', 'land-cantrip': 'guidance' } });
  t.hero().resources = { slot1: 2, slot3: 1 };
  const e = buildEntries(t.hero(), t.table.state).find(x => x.id === 'feat:natural-recovery')!;
  assert.deepEqual(e.picks?.map(p => p.id), ['3', '1,1', '1']);
  assert.equal(t.use('feat:natural-recovery', [], { item: '3,1' }).errorKey, 'err.druid.badSlots', 'over the budget of 3');
  assert.ok(t.use('feat:natural-recovery', [], { item: '1,1' }).ok);
  assert.deepEqual([t.hero().resources?.slot1, t.hero().resources?.slot3], [0, 1]);
});

test('MCP: prepare_spells shows and sets a PC\'s list; copy_spell for a wizard', async () => {
  const hub = createHub();
  const table = createTable(makeState(), { rng: () => 4, onEvent: e => hub.push('event', { event: e }) });
  table.act(DM, { type: 'settings', patch: { aiRole: 'full' } });
  const mcp = createMcp({ table, hub, auth: { checkMcp: tk => tk === 'tok' } });
  const server = http.createServer((req, res) => void mcp(req, res));
  await new Promise<void>(res => server.listen(0, '127.0.0.1', res));
  const client = new Client({ name: 'test', version: '1' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`), { requestInit: { headers: { authorization: 'Bearer tok' } } }));
  const call = async (name: string, args: Record<string, unknown>) => ((await client.callTool({ name, arguments: args })) as any).content.map((c: any) => c.text).join('\n') as string;
  const find = (n: string) => Object.values(table.state.characters).find(c => c.sheet.name === n)!;
  try {
    await call('create_pc', { cls: 'cleric', name: 'Priest', level: 3 });
    let out = await call('prepare_spells', { char: 'Priest' });
    assert.match(out, /Priest has \d+ of \d+ spells prepared/);
    assert.match(out, /Level 2: /);
    out = await call('prepare_spells', { char: 'Priest', spells: ['Command', 'Aid'] });
    assert.match(out, /prepares 2 spells/);
    assert.deepEqual(prepOffer(find('Priest').sheet)!.prepared, ['command', 'aid']);
    out = await call('prepare_spells', { char: 'Priest', spells: ['Fireball'] });
    assert.match(out, /^Refused/);

    await call('create_pc', { cls: 'wizard', name: 'Mage', level: 3 });
    find('Mage').sheet.inventory.push('Spell scroll: Knock');
    find('Mage').sheet.gold = 500;
    assert.match(await call('prepare_spells', { char: 'Mage' }), /could copy into the spellbook .*Knock \(100 gp, 4 h\)/);
    out = await call('copy_spell', { char: 'Mage', spell: 'knock' });
    assert.match(out, /copies Knock into the spellbook/);
    assert.equal(find('Mage').sheet.gold, 400);
  } finally {
    await client.close();
    server.close();
  }
});
