import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fixedRng } from '../server/dice.ts';
import { createTable } from '../server/table.ts';
import { COMMON, FEATURES } from '../shared/hotbar.ts';
import { CLASSES } from '../shared/classes/index.ts';
import { CLASS_IDS } from '../shared/classes/types.ts';
import { de } from '../shared/i18n/de.ts';
import { en } from '../shared/i18n/en.ts';
import { english, errorText, msg, setLang, t, tm, tr } from '../shared/i18n/index.ts';
import { SKILLS } from '../shared/spells.ts';
import { ABILITIES } from '../shared/types.ts';
import { makeState } from './fixture.ts';
import { isCue } from '../client/src/audio/cues.ts'; // sound cue names (dice.roll, ui.click) are no text keys

const root = join(import.meta.dirname, '..');
const holes = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort();

test('i18n: German has every English key (and no others) with the same placeholders', () => {
  const missing = Object.keys(en).filter(k => !Object.hasOwn(de, k));
  const extra = Object.keys(de).filter(k => !Object.hasOwn(en, k));
  assert.deepEqual(missing, [], `missing in de.ts: ${missing.join(', ')}`);
  assert.deepEqual(extra, [], `not in en.ts: ${extra.join(', ')}`);
  const differ = Object.keys(en).filter(k => holes(en[k]).join() !== holes(de[k]).join());
  assert.deepEqual(differ, [], `placeholders differ: ${differ.join(', ')}`);
});

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap(f => {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) return f === 'node_modules' || f === 'i18n' ? [] : sources(p);
    return /\.tsx?$/.test(f) ? [p] : [];
  });
}

test('i18n: every key used in client/, server/ and shared/ exists in en.ts', () => {
  const spaces = new Set(Object.keys(en).map(k => k.split('.')[0]));
  const unknown: string[] = [];
  for (const file of ['client', 'server', 'shared'].flatMap(d => sources(join(root, d)))) {
    const src = readFileSync(file, 'utf8');
    // t('key'), msg('key'), refuse('key'), and any 'ns.key' literal (ternaries, "_" params)
    for (const m of src.matchAll(/\b(?:t|tr|msg|refuse)\(\s*['"]([^'"]+)['"]/g)) if (!Object.hasOwn(en, m[1])) unknown.push(`${file}: ${m[1]}`);
    for (const m of src.matchAll(/['"]([a-z]+\.[\w.\- ]+)['"]/g)) {
      if (spaces.has(m[1].split('.')[0]) && !/\.(tsx?|json|css|png)$/.test(m[1]) && !isCue(m[1]) && !Object.hasOwn(en, m[1])) unknown.push(`${file}: ${m[1]}`);
    }
  }
  assert.deepEqual(unknown, []);
  // keys built at run time
  const built = [
    ...COMMON.flatMap(a => [`hb.${a.id}`, `hb.${a.id}.text`, `log.${a.id}`].filter(k => k !== 'log.hide' && k !== 'log.help' && k !== 'log.shove' && k !== 'log.talk')),
    ...FEATURES.map(f => `hb.${f.id}`),
    ...FEATURES.flatMap(f => (f.choices ? f.choices.options.map(o => `${f.choices!.key}.${o}`) : [])),
    ...CLASS_IDS.flatMap(id => [`cls.${id}`, ...CLASSES[id].subclasses.map(s => `sub.${s.id}`), ...[...CLASSES[id].armor, ...CLASSES[id].weapons, ...CLASSES[id].tools].map(p => `prof.${p}`)]),
    ...Object.keys(SKILLS).map(k => `skill.${k}`),
    ...ABILITIES.map(a => `ab.${a}`),
  ];
  assert.deepEqual(built.filter(k => !Object.hasOwn(en, k)), []);
});

test('i18n: t() interpolates, nests "_" keys, falls back to English and to the key', () => {
  setLang('de');
  assert.equal(t('err.isDown', { name: 'Wen' }), 'Wen ist am Boden');
  assert.equal(t('log.isCond', { name: 'Wen', _cond: 'cond.prone' }), 'Wen ist liegend');
  assert.equal(t('log.isCond', { name: 'Wen', _cond: 'cond.glowing' }), 'Wen ist glowing'); // unknown piece: its last part
  assert.equal(t('no.such.key'), 'no.such.key');
  setLang('xx');
  assert.equal(t('err.isDown', { name: 'Wen' }), 'Wen is down');
  assert.equal(tr('de', 'log.attack', { atk: 'Dolch', target: 'Kobold', total: 17, ac: 0, dmg: 4, type: ' piercing', _adv: 'frag.adv', _why: 'why.helped,why.unseen', _ac: '', _res: 'frag.hit', _dmg: 'frag.for', _extra: '' }),
    'Dolch -> Kobold: 17 (Vorteil: unterstützt, ungesehen), Treffer für 4 piercing');
  const m = msg('err.tooFarLeft', { ft: 10 });
  assert.equal(english(m), 'Too far: 10 ft left');
  assert.equal(english('plain text'), 'plain text');
  setLang('de');
  assert.equal(tm(m), 'Zu weit: noch 3 m'); // German shows metres unless the browser chose feet (shared/units.ts)
  assert.equal(errorText({ error: 'Too far', errorKey: 'err.tooFarLeft', errorParams: { ft: 10 } }), 'Zu weit: noch 3 m');
  assert.equal(errorText({ error: 'Only the DM rules' }), 'Only the DM rules');
  setLang('en');
});

test('i18n: log lines carry key + params next to the English text; refusals carry errorKey', () => {
  const table = createTable(makeState(), { rng: fixedRng([10]) });
  const P1 = { role: 'player', id: 'p1' } as const;
  const r = table.act(P1, { type: 'move', token: 'tz', x: 3, y: 3 });
  assert.deepEqual(r, { ok: false, error: 'Not your token', errorKey: 'err.notYourToken' });
  table.act({ role: 'dm' }, { type: 'roll', expr: '1d20', label: 'Test' });
  const e = table.state.log.at(-1)!;
  assert.equal(e.text, 'Test: 10 (10)');
  assert.equal(e.key, 'log.roll');
  assert.deepEqual(e.params, { label: 'Test', total: 10, dice: '10' });
  assert.equal(tr('de', e.key!, e.params), 'Test: 10 (10)');
  table.act({ role: 'dm' }, { type: 'say', text: 'Hello' });
  assert.equal(table.state.log.at(-1)!.key, undefined); // what people type is not translated
});
