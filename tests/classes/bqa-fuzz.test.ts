// Battle QA: every feature entry the bar offers as usable at a fight's start, for every class and subclass at
// levels 1, 3, 5 and 12, is used once against the kobold (or Zib for ally features). Nothing may throw, and no
// entry may be refused for a reason the bar could have shown: out of uses, "not in a fight", passive.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CLASSES } from '../../shared/classes/index.ts';
import { CLASS_IDS } from '../../shared/classes/types.ts';
import { hotbarOf } from '../../shared/hotbar.ts';
import { fight } from './helper.ts';

const err = (r: unknown) => (r as { errorKey?: string }).errorKey ?? (r as { error?: string }).error ?? '';
/** Refusals the bar knows before the click: they must show there as `disabled` instead. */
const BAR_KNOWS = /noneLeft|passive|[Ff]ight|ritual/;

test('every class: enabled feature entries on the bar work or refuse only for situational reasons (levels 1 / 3 / 5 / 12)', () => {
  const bad: string[] = [];
  let tried = 0;
  for (const cls of CLASS_IDS) {
    const def = CLASSES[cls];
    for (const L of [1, 3, 5, 12]) {
      for (const sub of L >= def.subclassLevel ? def.subclasses.map(s => s.id) : [undefined]) {
        const mk = () => fight(cls, L, { subclass: sub, mut: s => void (s.library.kob.sheet.hp = { cur: 300, max: 300, temp: 0 }) });
        for (const e of hotbarOf(mk().table.state, 'hero').entries.filter(x => x.kind === 'feature' && !x.disabled)) {
          const f = mk();
          const extra: Record<string, unknown> = {};
          if (e.picks?.length) extra.item = e.picks[0].id;
          if (e.target === 'area') extra.at = [3, 1];
          const where = `${cls} ${L} ${sub ?? '-'} ${e.id}`;
          tried++;
          try {
            const k = err(f.use(e.id, e.target === 'token' ? [e.ally ? 'tz' : f.foe.token] : [], extra));
            if (BAR_KNOWS.test(k)) bad.push(`${where}: ${k}`);
          } catch (x) {
            bad.push(`${where} threw ${(x as Error).message}`);
          }
        }
      }
    }
  }
  assert.ok(tried > 300, `${tried} entries tried`);
  assert.deepEqual(bad, []);
});

test('bar: out-of-fight features are greyed during a fight with their own reason, usable after it', () => {
  const f = fight('barbarian', 3, { subclass: 'totem-warrior' });
  const entry = () => hotbarOf(f.table.state, 'hero').entries.find(e => e.id === 'feat:ritual-speak-animals')!;
  assert.match(entry().disabledMsg!, /err.ritualFight/);
  f.table.act({ role: 'dm' }, { type: 'endCombat' });
  assert.equal(entry().disabled, undefined);
  assert.equal(err(f.use('feat:ritual-speak-animals')), '');
});
