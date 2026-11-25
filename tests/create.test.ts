// Character creation and level-up: shared/create.ts (rules from the data) and server/rules/create.ts.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createTable } from '../server/table.ts';
import { buildSheet, gainedFeatures, levelOffer, pickedBefore, spellCounts, spellPlan, validateCreate, validateLevel, type CreateInput } from '../shared/create.ts';
import { CLASSES } from '../shared/classes/index.ts';
import { CLASS_IDS } from '../shared/classes/types.ts';
import { english, hasKey } from '../shared/i18n/index.ts';
import { ALL_SPELLS } from '../shared/spells/index.ts';
import { BACKGROUNDS } from '../shared/backgrounds.ts';
import { RACES } from '../shared/races.ts';
import { makeState } from './fixture.ts';
import { heroSheet } from './classes/helper.ts';

const DM = { role: 'dm' } as const;
const P1 = { role: 'player', id: 'p1' } as const;
const err = (m: string | null) => (m ? english(m) : null);

/** A valid level-1 Hill Dwarf Fighter (Soldier) with the standard array. */
const fighter = (o: Partial<CreateInput> = {}): CreateInput => ({
  name: 'Brom', race: 'dwarf', subrace: 'hill-dwarf', raceChoices: { 'dwarf-tool': ['smiths-tools'] },
  cls: 'fighter', choices: { 'fighting-style': 'defense' }, skills: ['perception', 'survival'], equipment: [0, 0, 0, 0],
  background: 'soldier', bgTools: ['dice-set'], bgLanguages: [],
  method: 'array', base: { str: 15, dex: 10, con: 14, int: 8, wis: 13, cha: 12 }, ...o,
});

/** A valid High Elf Wizard (Sage) with point buy. */
function wizard(): CreateInput {
  const plan = spellPlan(CLASSES.wizard, undefined, 1, { str: 8, dex: 14, con: 14, int: 16, wis: 12, cha: 8 })!;
  return {
    name: 'Ilse', race: 'elf', subrace: 'high-elf', raceChoices: { 'high-elf-cantrip': ['prestidigitation'], 'high-elf-tongue': ['draconic'] },
    cls: 'wizard', skills: ['investigation', 'insight'], equipment: CLASSES.wizard.equipment.map(() => 0),
    background: 'sage', bgLanguages: ['dwarvish', 'giant'],
    method: 'pointbuy', base: { str: 8, dex: 13, con: 14, int: 15, wis: 12, cha: 8 },
    // the wizard's Cantrips and Spellbook features are its spell picks (choices with key 'sp')
    choices: { 'wizard-cantrips': plan.cantripList.filter(k => k !== 'prestidigitation').slice(0, plan.cantrips), spellbook: plan.spellList.slice(0, plan.known) },
    prepared: plan.spellList.slice(0, plan.prepared),
  };
}

test('create: a valid fighter builds a full sheet from race, class and background', () => {
  assert.equal(validateCreate(fighter()), null);
  const sh = buildSheet(fighter());
  assert.deepEqual(sh.abilities, { str: 15, dex: 10, con: 16, int: 8, wis: 14, cha: 12 }); // CON +2, WIS +1
  assert.equal(sh.hp.max, 10 + 3 + 1); // d10 + CON + Dwarven Toughness
  assert.equal(sh.speed, 25);
  assert.equal(sh.ac, 16 + 2); // chain mail + shield (the "martial weapon and a shield" row)
  assert.equal(sh.cls, 'Fighter 1');
  assert.deepEqual(sh.saves, { str: 4, con: 5 });
  assert.equal(sh.skills.perception, 4); // WIS +2, proficiency +2
  assert.equal(sh.skills.athletics, 4); // Soldier
  assert.ok(sh.profs!.tools.includes('smiths-tools') && sh.profs!.tools.includes('dice-set'));
  assert.ok(sh.profs!.weapons.includes('warhammer')); // Dwarven Combat Training
  assert.ok(sh.features.includes('Fighting Style: Defense'));
  assert.ok(sh.features.includes('Darkvision 60 ft') && sh.features.includes('Military Rank'));
  assert.deepEqual(sh.resist, ['poison']);
  assert.ok(sh.attacks.some(a => a.name === 'Light Crossbow' && a.bonus === 2), JSON.stringify(sh.attacks)); // DEX +0 + proficiency
  assert.equal(sh.gold, 10);
  // "a martial weapon" is a real weapon with an attack
  assert.ok(sh.inventory.includes('Longsword') && !sh.inventory.some(i => /martial/i.test(i)), sh.inventory.join(', '));
  assert.ok(sh.attacks.some(a => a.name === 'Longsword'), JSON.stringify(sh.attacks));
});

test('create: the background tool picked replaces "Artisan\'s tools" in the bag', () => {
  const sh = buildSheet(fighter({ background: 'folk-hero', bgTools: ['smiths-tools'], skills: ['perception', 'athletics'] }));
  assert.ok(sh.inventory.includes("Smith's tools") && !sh.inventory.includes("Artisan's tools"), sh.inventory.join(', '));
});

test('create: refusals name what is wrong', () => {
  assert.match(err(validateCreate(fighter({ name: '' })))!, /name/);
  assert.match(err(validateCreate(fighter({ subrace: undefined })))!, /subrace/);
  assert.match(err(validateCreate(fighter({ skills: ['perception'] })))!, /Pick 2: skills/);
  assert.match(err(validateCreate(fighter({ skills: ['perception', 'athletics'] })))!, /Athletics is already given/); // the Soldier has it
  assert.match(err(validateCreate(fighter({ choices: {} })))!, /Fighting Style/);
  assert.match(err(validateCreate(fighter({ base: { str: 15, dex: 15, con: 14, int: 8, wis: 13, cha: 12 } })))!, /standard array/);
  assert.match(err(validateCreate(fighter({ method: 'pointbuy', base: { str: 15, dex: 15, con: 15, int: 15, wis: 8, cha: 8 } })))!, /27 points/);
  assert.match(err(validateCreate(fighter({ method: 'roll' }), [3, 3, 3, 3, 3, 3]))!, /rolled/);
  assert.equal(validateCreate(fighter({ method: 'roll' }), [15, 10, 14, 8, 13, 12]), null);
  assert.match(err(validateCreate(fighter({ cantrips: ['fire bolt'] })))!, /No spells/);
});

test('create: a wizard picks cantrips, a spellbook and prepared spells; the high elf cantrip comes on top', () => {
  const inp = wizard();
  assert.equal(validateCreate(inp), null);
  const sh = buildSheet(inp);
  assert.equal(sh.abilities.int, 16);
  assert.ok(sh.spells.includes('Prestidigitation'));
  assert.equal(sh.prepared!.length, inp.prepared!.length);
  assert.match(err(validateCreate({ ...inp, choices: { ...inp.choices, spellbook: (inp.choices!.spellbook as string[]).slice(1) } }))!, /Spellbook/);
  assert.match(err(validateCreate({ ...inp, prepared: ['fireball'] }))!, /prepared/);
});

test('create: every race, class and background combination of the data validates with simple picks', () => {
  for (const cls of CLASS_IDS) {
    const def = CLASSES[cls];
    const race = RACES.find(r => r.id === 'human')!;
    const bg = BACKGROUNDS.find(b => b.id === 'acolyte')!;
    const sub = def.subclassLevel <= 1 ? def.subclasses[0] : undefined;
    const base = { str: 15, dex: 14, con: 13, int: 12, wis: 10, cha: 8 };
    const plan = spellPlan(def, sub, 1, { str: 16, dex: 15, con: 14, int: 13, wis: 11, cha: 9 });
    const choices: Record<string, string | string[]> = {};
    const skills = def.skills.from.filter(s => !bg.skills.includes(s)).slice(0, def.skills.count);
    for (const f of [...def.features, ...(sub?.features || [])].filter(f => f.level <= 1 && f.choices)) {
      const opts = f.id.startsWith('expertise') ? f.choices!.options.filter(o => skills.includes(o) || bg.skills.includes(o)) : f.choices!.options.filter(o => !skills.includes(o) && !bg.skills.includes(o));
      choices[f.id] = f.choices!.count === 1 ? opts[0] : opts.slice(0, f.choices!.count);
    }
    const counts = plan && spellCounts(plan, null, gainedFeatures(def, { level: 0 }, { level: 1, subclass: sub?.id, choices }));
    const inp: CreateInput = {
      name: `Test ${cls}`, race: race.id, raceChoices: { 'human-tongue': ['elvish'] }, cls, subclass: sub?.id, choices, skills,
      classTools: def.tools.filter(t => t === 'instrument' || t === 'artisan-or-instrument' || t === 'artisan').map(t => (t === 'artisan' ? 'smiths-tools' : 'lute')),
      equipment: def.equipment.map(() => 0), background: bg.id, bgLanguages: ['dwarvish', 'giant'], method: 'array', base,
      cantrips: plan?.cantripList.filter(k => !Object.values(choices).flat().includes(k)).slice(0, counts?.cantrips), spells: plan?.spellList.filter(k => !Object.values(choices).flat().includes(k)).slice(0, counts?.known),
      prepared: plan?.prepared ? (plan.book ? Object.values(choices).flat().filter(k => plan.spellList.includes(k)) : plan.spellList).filter(k => !plan.always.includes(k)).slice(0, plan.prepared) : undefined,
    };
    assert.equal(err(validateCreate(inp)), null, cls);
    const sh = buildSheet(inp);
    assert.equal(sh.classId, cls);
    assert.ok(sh.hp.max >= 1);
  }
});

test('createCharacter: players need the setting; the PC is bound to them and gets a token', () => {
  const table = createTable(makeState(), { rng: () => 3 });
  assert.equal(table.act(P1, { type: 'createCharacter', input: fighter() }).errorKey, 'err.cc.notAllowed');
  table.act(DM, { type: 'settings', patch: { allowCreate: true } });
  const r = table.act(P1, { type: 'createCharacter', input: fighter() });
  assert.ok(r.ok, String(r.error));
  const { char, token } = r.data as { char: string; token: string };
  const c = table.state.characters[char];
  assert.equal(c.player, 'p1');
  assert.equal(table.state.players.p1.charId, char);
  assert.equal(table.state.scenes.s1.tokens[token].charId, char);
  assert.match(table.state.log.at(-1)!.text, /Brom joins the party: Hill Dwarf Fighter 1/);
  // an invalid one is refused
  assert.equal(table.act(P1, { type: 'createCharacter', input: fighter({ skills: [] }) }).errorKey, 'err.cc.pickN');
  // the DM may override the checks
  assert.ok(table.act(DM, { type: 'createCharacter', input: fighter({ skills: [] }), override: true }).ok);
});

test('createCharacter: the new PC stands at the party entry, next to whoever is there already', () => {
  const s = makeState();
  s.scenes.s1.entry = '8,6'; // the middle (5,4) is free too: the PC must not land there
  const table = createTable(s, { rng: () => 3 });
  const spot = (r: { data?: unknown }) => { const tk = table.state.scenes.s1.tokens[(r.data as { token: string }).token]; return [tk.x, tk.y]; };
  assert.deepEqual(spot(table.act(DM, { type: 'createCharacter', input: fighter(), override: true })), [8, 6], 'on the entry square');
  const second = spot(table.act(DM, { type: 'createCharacter', input: fighter({ name: 'Brom 2' }), override: true }));
  assert.notDeepEqual(second, [8, 6], 'not on top of the first');
  assert.ok(Math.max(Math.abs(second[0] - 8), Math.abs(second[1] - 6)) <= 1, `next to the entry: ${second}`);
  // no entry: the middle, as before
  delete table.state.scenes.s1.entry;
  assert.deepEqual(spot(table.act(DM, { type: 'createCharacter', input: fighter({ name: 'Brom 3' }), override: true })), [5, 4]);
});

test('rollAbilities: 4d6 drop lowest on the server, once, logged; the creation must use those values', () => {
  const q = [6, 5, 4, 1, 3, 3, 3, 3, 2, 2, 2, 2, 6, 6, 6, 6, 1, 1, 1, 1, 4, 4, 4, 4];
  const table = createTable(makeState(), { rng: () => q.shift() ?? 1 });
  table.act(DM, { type: 'settings', patch: { allowCreate: true } });
  const r = table.act(P1, { type: 'rollAbilities' });
  assert.deepEqual((r.data as { rolls: number[] }).rolls, [15, 9, 6, 18, 3, 12]);
  assert.match(table.state.log.at(-1)!.text, /4d6, drop lowest\): 15, 9, 6, 18, 3, 12/);
  assert.equal(table.act(P1, { type: 'rollAbilities' }).errorKey, 'err.cc.rolled');
  assert.equal(table.act(P1, { type: 'createCharacter', input: fighter({ method: 'roll' }) }).errorKey, 'err.cc.rolls');
  const ok = table.act(P1, { type: 'createCharacter', input: fighter({ method: 'roll', base: { str: 18, dex: 15, con: 12, int: 3, wis: 9, cha: 6 } }) });
  assert.ok(ok.ok, String(ok.error));
  assert.equal(table.state.players.p1.rolls, undefined);
});

test('grantLevel + levelUp: HP by roll or average, new features with picks, subclass at its level, proficiency', () => {
  const table = createTable(makeState(), { rng: () => 7 });
  const id = (table.act(DM, { type: 'createCharacter', input: fighter() }).data as { char: string }).char;
  table.act(DM, { type: 'assign', player: 'p1', char: id });
  const c = () => table.state.characters[id];
  assert.equal(table.act(P1, { type: 'levelUp', char: id, input: { hp: 'avg' } }).errorKey, 'err.cc.noLevel');
  assert.ok(table.act(DM, { type: 'grantLevel', char: id, n: 2 }).ok);
  assert.equal(c().levelUps, 2);
  // level 2: Action Surge, no picks; the average is d10/2+1 + CON 3 + 1 (dwarf)
  assert.ok(table.act(P1, { type: 'levelUp', char: id, input: { hp: 'avg' } }).ok);
  assert.equal(c().sheet.level, 2);
  assert.equal(c().sheet.hp.max, 14 + 10);
  assert.ok(c().sheet.features.includes('Action Surge'));
  // level 3: the subclass is due
  assert.equal(table.act(P1, { type: 'levelUp', char: id, input: { hp: 'roll' } }).errorKey, 'err.cc.subclass');
  const o = levelOffer(c().sheet, 'champion')!;
  assert.deepEqual(o.features.map(f => f.id), ['improved-critical']);
  assert.ok(table.act(P1, { type: 'levelUp', char: id, input: { hp: 'roll', subclass: 'champion' } }).ok);
  assert.equal(c().sheet.hp.max, 24 + 7 + 4); // rolled 7 + CON 3 + 1
  assert.equal(c().sheet.cls, 'Fighter 3 (Champion)');
  assert.equal(c().levelUps, undefined);
  assert.equal(table.act(P1, { type: 'levelUp', char: id, input: { hp: 'avg' } }).errorKey, 'err.cc.noLevel');
});

test('levelUp: ASI at 4, proficiency bonus at 5, attacks follow; spells known grow for casters', () => {
  const sh = buildSheet(fighter());
  sh.level = 3;
  sh.subclass = 'champion';
  assert.equal(levelOffer(sh)!.asi, true);
  assert.match(err(validateLevel(sh, { hp: 'avg' }))!, /Ability Score Improvement/);
  assert.equal(validateLevel(sh, { hp: 'avg', asi: { str: 2 } }), null);
  assert.match(err(validateLevel(sh, { hp: 'avg', asi: { str: 1, dex: 2 } }))!, /Ability Score Improvement/);
  const w = buildSheet(wizard());
  const o = levelOffer(w)!;
  assert.equal(o.plan!.known - o.before!.known, 2); // two spells for the book
  const school = CLASSES.wizard.subclasses[0].id; // the school comes at level 2
  assert.match(err(validateLevel(w, { hp: 'avg' }))!, /subclass/);
  const o2 = levelOffer(w, school)!;
  const book = o2.features.find(f => f.choices?.key === 'sp');
  const fresh = o.plan!.spellList.filter(k => !w.spells.map(s => s.toLowerCase()).includes(k)).slice(0, 2);
  const picks = book ? { choices: { [book.id]: fresh } } : { spells: fresh };
  assert.match(err(validateLevel(w, { hp: 'avg', subclass: school }))!, /Pick 2/);
  assert.equal(err(validateLevel(w, { hp: 'avg', subclass: school, ...picks })), null);
});

test('tooltips: every pick of every class feature, every trait, background feature and spell field has a text', () => {
  // picks whose tooltip comes from data (skills, tools, spells, beast stats, items, damage type) or from the feature offering them
  const fromData = new Set(['skill', 'sp', 'bm-tool', 'beast', 'companion', 'pactweapon', 'dragon', 'enemy', 'terrain', 'familiar']);
  const ids = new Set(Object.values(CLASSES).flatMap(c => [...c.features, ...c.subclasses.flatMap(s => s.features)].map(f => f.id)));
  const missing: string[] = [];
  for (const c of Object.values(CLASSES))
    for (const f of [...c.features, ...c.subclasses.flatMap(s => s.features)]) {
      const k = f.choices?.key;
      if (!k || fromData.has(k)) continue;
      for (const o of f.choices!.options) if (!hasKey(`${k}.${o}.text`) && !ids.has(o) && !ids.has(`${k}-${o}`)) missing.push(`${k}.${o}`);
    }
  for (const r of RACES) for (const id of [...r.traits, ...r.subraces.flatMap(s => s.traits)]) if (!hasKey(`trait.${id}.text`)) missing.push(`trait.${id}`);
  for (const b of BACKGROUNDS) if (!hasKey(`bgf.${b.id}.text`)) missing.push(`bgf.${b.id}`);
  for (const [k, sp] of Object.entries(ALL_SPELLS)) {
    for (const key of [`cct.school.${sp.school}`, `cct.dur.${sp.dur}`, `cct.time.${sp.time}`, `sp.${k}.text`]) if (!hasKey(key)) missing.push(key);
  }
  assert.deepEqual([...new Set(missing)], []);
});

test('level-up: an option already picked through a feature with the same key is never offered and the server refuses it', () => {
  const feat = (cls: 'sorcerer' | 'warlock' | 'fighter', id: string) => [...CLASSES[cls].features, ...CLASSES[cls].subclasses.flatMap(s => s.features)].find(f => f.id === id)!;
  const refused = (r: string | null, pick: string) => assert.match(String(r), new RegExp(`badPick.*${pick}`));
  // Metamagic: two at 3, a third at 10
  const sorc = heroSheet('sorcerer', 9, { subclass: 'draconic', choices: { 'dragon-ancestor': 'red', metamagic: ['quickened', 'twinned'] } });
  assert.deepEqual([...pickedBefore(sorc, feat('sorcerer', 'metamagic-10'))].sort(), ['quickened', 'twinned']);
  refused(validateLevel(sorc, { hp: 'avg', choices: { 'metamagic-10': 'quickened' } }), 'quickened');
  assert.doesNotMatch(String(validateLevel(sorc, { hp: 'avg', choices: { 'metamagic-10': 'subtle' } })), /metamagic/);
  // this level-up's other picks with the same key count too
  assert.ok(pickedBefore(sorc, feat('sorcerer', 'metamagic'), { 'metamagic-10': 'subtle' }).has('subtle'));
  // invocations: a new one at 5
  const wl = heroSheet('warlock', 4, { subclass: 'fiend', choices: { 'eldritch-invocations': ['agonizing-blast', 'armor-of-shadows'], 'pact-boon': 'blade' } });
  refused(validateLevel(wl, { hp: 'avg', choices: { 'eldritch-invocations-5': 'agonizing-blast' } }), 'agonizing-blast');
  // maneuvers: two more at 7
  const bm = heroSheet('fighter', 6, { subclass: 'battle-master', choices: { 'fighting-style': 'defense', 'combat-superiority': ['parry', 'riposte', 'trip-attack'], 'student-of-war': 'smiths-tools' } });
  refused(validateLevel(bm, { hp: 'avg', choices: { 'maneuvers-7': ['feinting-attack', 'parry'] } }), 'parry');
  assert.equal(validateLevel(bm, { hp: 'avg', choices: { 'maneuvers-7': ['feinting-attack', 'goading-attack'] } }), null);
});

test('Arcane Trickster: schoolLimit counts picks from other schools and greys out more once the free one is used', async () => {
  const { schoolLimit } = await import('../shared/create.ts');
  const def = CLASSES.rogue, sub = def.subclasses.find(s => s.id === 'arcane-trickster')!;
  const plan = spellPlan(def, sub, 3, { str: 8, dex: 16, con: 14, int: 14, wis: 12, cha: 10 })!;
  assert.deepEqual([plan.schools, plan.anySchool], [['enc', 'ill'], 1]);
  const none = schoolLimit(plan, [], ['charm person', 'sleep'])!;
  assert.deepEqual([none.used, none.max, none.blocked('magic missile'), none.blocked('disguise self')], [0, 1, false, false]);
  const one = schoolLimit(plan, [], ['charm person', 'magic missile'])!;
  assert.equal(one.used, 1);
  assert.equal(one.blocked('shield'), true, 'a second spell from another school: greyed');
  assert.equal(one.blocked('magic missile'), false, 'the one picked stays clickable (to unpick)');
  assert.equal(one.blocked('silent image'), false);
  assert.equal(schoolLimit(spellPlan(CLASSES.wizard, undefined, 1, { str: 8, dex: 14, con: 14, int: 16, wis: 12, cha: 8 })!, [], []), null, 'no rule for a wizard');
});
