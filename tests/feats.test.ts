// Feats (optional rule): data and texts, prerequisites, taking one at an ASI level (shared/feat-rules.ts via
// shared/create.ts), feat spells on the bar, the engine side (server/rules/feats.ts) and the MCP tools.
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { autoLevel, starterBuild } from '../shared/builds.ts';
import { FEATURES } from '../shared/classes/index.ts';
import { applyLevel, buildSheet, levelOffer, validateLevel, type LevelInput } from '../shared/create.ts';
import { featOptions, featsOpen, preOk } from '../shared/feat-rules.ts';
import { FEAT_ACTIONS, FEATS, featOf } from '../shared/feats.ts';
import { buildEntries } from '../shared/hotbar.ts';
import { de } from '../shared/i18n/de.ts';
import { en } from '../shared/i18n/en.ts';
import { english } from '../shared/i18n/index.ts';
import type { ClassId } from '../shared/classes/types.ts';
import type { Character, Sheet } from '../shared/types.ts';
import { createHub } from '../server/events.ts';
import { createMcp } from '../server/mcp.ts';
import { createTable } from '../server/table.ts';
import { makeState } from './fixture.ts';
import { DM, fight } from './classes/helper.ts';

/** A real sheet from the class's starter build, levelled with the default picks up to `level`. */
function pc(cls: ClassId, level: number, given: Record<string, unknown> = {}): Sheet {
  const sh = buildSheet(starterBuild(cls, given));
  while (sh.level < level) applyLevel(sh, autoLevel(sh), levelOffer(sh)!.avgHp);
  return sh;
}
const asChar = (sheet: Sheet): Character => ({ id: 'x', kind: 'pc', side: 'party', sheet, conditions: [] });

test('feats: every official feat, unique ids, English and German texts, bar entries named', () => {
  assert.equal(FEATS.filter(f => f.src === 'phb').length, 42);
  assert.equal(FEATS.filter(f => f.src === 'xge').length, 15);
  assert.equal(FEATS.filter(f => f.src === 'tce').length, 15);
  assert.equal(new Set(FEATS.map(f => f.id)).size, FEATS.length);
  for (const f of FEATS) for (const k of [`feat.${f.id}`, `feat.${f.id}.text`]) assert.ok(en[k] && de[k], `text ${k}`);
  for (const f of FEATS) for (const c of f.choices || []) assert.ok(en[`featc.${c.id}`] && de[`featc.${c.id}`], `choice ${c.id}`);
  for (const a of FEAT_ACTIONS) {
    assert.ok(en[`hb.${a.id}`] && en[`hb.${a.id}.text`] && de[`hb.${a.id}`], a.id);
    assert.ok(!FEATURES.some(f => f.id === a.id), `${a.id} clashes with a class feature`);
    assert.ok(featOf(a.feat), a.feat);
  }
});

test('feats: prerequisites (ability, armor, spellcasting, race)', () => {
  const fighter = pc('fighter', 3); // human fighter of the starter build, heavy armor
  const wizard = pc('wizard', 3);
  assert.ok(preOk(featOf('heavy-armor-master')!, fighter));
  assert.ok(!preOk(featOf('heavy-armor-master')!, wizard));
  assert.ok(preOk(featOf('war-caster')!, wizard));
  assert.ok(!preOk(featOf('war-caster')!, fighter));
  assert.ok(!preOk(featOf('metamagic-adept')!, fighter));
  wizard.abilities.cha = 12;
  assert.ok(!preOk(featOf('inspiring-leader')!, wizard));
  wizard.abilities.cha = 13;
  assert.ok(preOk(featOf('inspiring-leader')!, wizard));
  const race = (raceId: string, subrace?: string) => ({ ...fighter, raceId, subrace });
  assert.ok(preOk(featOf('elven-accuracy')!, race('elf', 'high-elf')));
  assert.ok(preOk(featOf('fey-teleportation')!, race('elf', 'high-elf')));
  assert.ok(!preOk(featOf('fey-teleportation')!, race('elf', 'wood-elf')));
  assert.ok(preOk(featOf('squat-nimbleness')!, race('gnome')), 'a Small race');
  assert.ok(!preOk(featOf('squat-nimbleness')!, race('human')));
  assert.ok(!featsOpen(race('human')).some(f => f.id === 'orcish-fury'));
});

test('feats: taken instead of the ASI at level 4; checks', () => {
  const sh = pc('fighter', 3);
  const base: LevelInput = autoLevel(sh);
  assert.equal(validateLevel(sh, { ...base, asi: undefined, feat: { id: 'tough' } }), null);
  assert.match(english(validateLevel(sh, { ...base, feat: { id: 'tough' } })!), /not both/);
  assert.match(english(validateLevel(sh, { ...base, asi: undefined, feat: { id: 'tough' } }, { noFeats: true })!), /switched off/);
  assert.match(english(validateLevel(sh, { ...base, asi: undefined, feat: { id: 'war-caster' } })!), /prerequisite/);
  assert.match(english(validateLevel(sh, { ...base, asi: undefined, feat: { id: 'athlete' } })!), /ability score/);
  const low = pc('fighter', 2);
  assert.match(english(validateLevel(low, { ...autoLevel(low), feat: { id: 'tough' } })!), /No Ability Score Improvement/);

  // Tough: twice the level now, +2 every level after
  const hp = sh.hp.max, avg = levelOffer(sh)!.avgHp;
  applyLevel(sh, { ...base, asi: undefined, feat: { id: 'tough' } }, avg);
  assert.equal(sh.hp.max, hp + avg + 8);
  assert.deepEqual(sh.feats, [{ id: 'tough' }]);
  assert.match(english(validateLevel(sh, { ...autoLevel(sh), feat: { id: 'tough' } })!), /No Ability|already taken/);
  const avg5 = levelOffer(sh)!.avgHp;
  const st = pc('fighter', 4);
  assert.equal(avg5, levelOffer(st)!.avgHp + 2);
});

test('feats: half-feats and proficiencies (Resilient, Skill Expert, Weapon Master, armor)', () => {
  const sh = pc('rogue', 3);
  const wis = sh.abilities.wis;
  applyLevel(sh, { ...autoLevel(sh), asi: undefined, feat: { id: 'resilient', ab: 'wis' } }, 5);
  assert.equal(sh.abilities.wis, wis + 1);
  assert.ok(sh.saveProf.includes('wis'));
  assert.equal(sh.saves.wis, Math.floor((wis + 1 - 10) / 2) + 2);

  const w = pc('wizard', 3);
  const skill = featOptions(featOf('skill-expert')!.choices![0], w)[0];
  const f = { id: 'skill-expert', ab: 'int' as const, picks: { skill: [skill], expertise: [skill] } };
  assert.equal(validateLevel(w, autoLevel(w, { feat: f })), null);
  assert.match(english(validateLevel(w, autoLevel(w, { feat: { ...f, picks: { skill: [skill], expertise: ['athletics'] } } }))!), /athletics|Athletics/);
  applyLevel(w, autoLevel(w, { feat: f }), 4);
  assert.ok(w.profs!.skills.includes(skill) && w.profs!.expertise!.includes(skill));

  const m = pc('wizard', 3);
  applyLevel(m, autoLevel(m, { feat: { id: 'moderately-armored', ab: 'dex' } }), 4);
  assert.ok(m.profs!.armor.includes('medium') && m.profs!.armor.includes('shields'));
});

test('feats: Magic Initiate spells on the bar without slots (cantrips at will, the spell once a day)', () => {
  const sh = pc('fighter', 3);
  const feat = { id: 'magic-initiate', picks: { class: ['wizard'], cantrips: ['fire bolt', 'light'], spell: ['magic missile'] } };
  assert.equal(validateLevel(sh, { ...autoLevel(sh), asi: undefined, feat }), null);
  assert.match(english(validateLevel(sh, { ...autoLevel(sh), asi: undefined, feat: { ...feat, picks: { ...feat.picks, spell: ['cure wounds'] } } })!), /cure wounds/);
  applyLevel(sh, { ...autoLevel(sh), asi: undefined, feat }, 6);
  const bar = buildEntries(asChar(sh));
  const mm = bar.find(e => e.id === 'spell:magic missile')!;
  assert.ok(mm.innate && !mm.disabled);
  assert.deepEqual(mm.uses, { left: 1, max: 1 });
  assert.ok(bar.find(e => e.id === 'spell:fire bolt')?.innate);
});

test('feats engine: Alert adds 5 to initiative; Great Weapon Master toggles -5 / +10', () => {
  const t = fight('fighter', 4, { noFight: true, attacks: [{ name: 'Greatsword', bonus: 5, damage: '2d6+3 slashing' }] });
  t.hero().sheet.feats = [{ id: 'alert' }, { id: 'great-weapon-master' }];
  t.q.push(10, 1, 1);
  t.table.act(DM, { type: 'startCombat', tokens: ['th', 'tz', t.foe.token] });
  const init = t.events.find(e => e.type === 'roll' && (e as any).label === 'Initiative' && (e as any).who === t.hero().sheet.name) as any;
  assert.match(init.expr, /\+5/);
  assert.equal(t.table.state.combat!.order[0].tokenId, 'th');
  const t2 = fight('fighter', 4, { attacks: [{ name: 'Greatsword', bonus: 5, damage: '2d6+3 slashing' }] });
  t2.hero().sheet.feats = [{ id: 'great-weapon-master' }];
  const r = t2.use('feat:feat-gwm');
  assert.ok(!('error' in r) || !r.error, JSON.stringify(r));
  assert.ok(t2.hero().conditions.includes('power'));
  t2.q.push(15, 3, 3);
  t2.use('w:0', [t2.foe.token]);
  const rolls = t2.events.filter(e => e.type === 'roll') as any[];
  assert.match(rolls.at(-2).expr, /-5/);
  assert.match(rolls.at(-1).expr, /\+10/);
});

test('feats engine: Lucky gives advantage once; Heavy Armor Master takes 3 off; Elemental Adept ignores resistance', () => {
  const t = fight('fighter', 4);
  t.hero().sheet.feats = [{ id: 'lucky' }];
  t.use('feat:feat-lucky');
  assert.ok(t.hero().conditions.includes('lucky'));
  assert.equal(t.hero().resources!['feat-lucky'], 1);
  t.q.push(2, 15, 4);
  t.use('w:0', [t.foe.token]);
  assert.ok(!t.hero().conditions.includes('lucky'));
  const atk = t.events.filter(e => e.type === 'roll').at(-2) as any;
  assert.equal(atk.dice.length, 2, 'two d20s');

  // a kobold's hit on the hero in heavy armor: 3 less with Heavy Armor Master
  const hitHero = (feat: boolean) => {
    const h = fight('fighter', 4);
    if (feat) h.hero().sheet.feats = [{ id: 'heavy-armor-master', ab: 'str' }];
    h.hero().sheet.inventory = ['Chain mail'];
    h.hero().sheet.equip = { body: 'Chain mail' };
    const hp = h.hero().sheet.hp.cur;
    h.q.push(15, 4);
    h.table.act(DM, { type: 'use', char: h.foe.char, action: 'w:0', targets: ['th'] });
    return hp - h.hero().sheet.hp.cur;
  };
  const plain = hitHero(false);
  assert.ok(plain > 3, `kobold hit for ${plain}`);
  assert.equal(hitHero(true), plain - 3);

  // fire bolt on a fire-resistant kobold: halved, unless the caster is a fire Elemental Adept
  const burn = (feat: boolean, resist = true) => {
    const e = fight('wizard', 4, { spells: ['Fire Bolt'] });
    if (feat) e.hero().sheet.feats = [{ id: 'elemental-adept', picks: { element: ['fire'] } }];
    if (resist) e.ch(e.foe.char).sheet.resist = ['fire'];
    const hp = e.ch(e.foe.char).sheet.hp.cur;
    e.q.push(18, 8);
    e.use('spell:fire bolt', [e.foe.token]);
    return hp - e.ch(e.foe.char).sheet.hp.cur;
  };
  const full = burn(false, false);
  assert.ok(full >= 2);
  assert.equal(burn(false), Math.floor(full / 2));
  assert.equal(burn(true), full);
});

test('feats MCP: grant_level and create_pc take a feat', async () => {
  const hub = createHub();
  const table = createTable(makeState(), { rng: () => 4, onEvent: e => hub.push('event', { event: e }) });
  table.act(DM, { type: 'settings', patch: { aiRole: 'full' } });
  const mcp = createMcp({ table, hub, auth: { checkMcp: t => t === 'tok' } });
  const server = http.createServer((req, res) => void mcp(req, res));
  await new Promise<void>(res => server.listen(0, '127.0.0.1', res));
  const client = new Client({ name: 'test', version: '1' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`), { requestInit: { headers: { authorization: 'Bearer tok' } } }));
  const call = async (name: string, args: Record<string, unknown>) => ((await client.callTool({ name, arguments: args })) as any).content.map((c: any) => c.text).join('\n') as string;
  try {
    let out = await call('create_pc', { cls: 'fighter', name: 'Brakka', level: 4, feat: 'Great Weapon Master' });
    assert.match(out, /feat Great Weapon Master/);
    const b = Object.values(table.state.characters).find(c => c.sheet.name === 'Brakka')!;
    assert.deepEqual(b.sheet.feats?.map(f => f.id), ['great-weapon-master']);
    assert.ok(buildEntries(b).some(e => e.id === 'feat:feat-gwm'));
    out = await call('grant_level', { char: 'Brakka', n: 2, feat: 'elemental adept' });
    assert.match(out, /prerequisite/);
    out = await call('grant_level', { char: 'Brakka', n: 2, feat: 'resilient', feat_ability: 'wis' });
    assert.match(out, /feat Resilient \(WIS\+1\)/);
    assert.ok(b.sheet.saveProf.includes('wis'));
    assert.match(await call('create_pc', { cls: 'wizard', feat: 'lucky' }), /level/);
    table.act(DM, { type: 'settings', patch: { feats: false } });
    assert.match(await call('grant_level', { char: 'Brakka', feat: 'lucky' }), /switched off/);
  } finally {
    await client.close();
    server.closeAllConnections();
    await new Promise(res => server.close(res));
  }
});
