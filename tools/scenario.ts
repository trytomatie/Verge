// Writes a ready-made test situation as a save, built by running real actions on the campaign seed.
//   node tools/scenario.ts <name> [--saves dir] [--campaign id]      (then start the server with the same --saves)
//   node tools/scenario.ts --list
import fs from 'node:fs';
import path from 'node:path';
import type { Action } from '../shared/protocol.ts';
import type { Actor, GameState } from '../shared/types.ts';
import { fixedRng } from '../server/dice.ts';
import { campaignDir, ROOT } from '../server/store.ts';
import { createTable } from '../server/table.ts';

const DM: Actor = { role: 'dm' };
const name = (s: GameState, n: string) => Object.values(s.characters).find(c => c.sheet.name.startsWith(n))!.id;

/** Each scenario: a description and steps. A step looks at the current state and returns an action to
 *  run, or changes the state directly (setup the table has no action for) and returns nothing. */
type Step = (s: GameState) => [Actor, Action] | void;
const SCENARIOS: Record<string, { about: string; steps: Step[] }> = {
  seed: { about: 'the campaign as ported, nobody joined', steps: [] },
  'wen-joined': {
    about: 'player "Chris" plays Wen; every other PC is played by the AI',
    steps: [
      s => (s.players.chris = { id: 'chris', name: 'Chris' }, [{ role: 'player', id: 'chris' }, { type: 'claim', char: name(s, 'Wen') }]),
      s => void ['Brother', 'Zib', 'Grunda', 'Mop'].forEach(n => (s.characters[name(s, n)].ai = true)),
    ],
  },
  'cellar-fight': {
    about: 'wen-joined, then the cellar fight started (initiative rolled with fixed dice)',
    steps: [] /* filled below: wen-joined + startCombat */,
  },
  'wen-down': {
    about: 'cellar-fight with Wen at 0 HP (death saves)',
    steps: [],
  },
};
SCENARIOS['cellar-fight'].steps = [...SCENARIOS['wen-joined'].steps, () => [DM, { type: 'startCombat' }]];
SCENARIOS['wen-down'].steps = [...SCENARIOS['cellar-fight'].steps, s => [DM, { type: 'setHp', char: name(s, 'Wen'), hp: 0 }]];

const argv = process.argv.slice(2);
const opt = (f: string) => (argv.includes(f) ? argv[argv.indexOf(f) + 1] : undefined);
if (argv.includes('--list') || !argv[0]) {
  for (const [k, v] of Object.entries(SCENARIOS)) console.log(`${k.padEnd(14)} ${v.about}`);
  process.exit(0);
}
const sc = SCENARIOS[argv[0]];
if (!sc) throw new Error(`No scenario "${argv[0]}" (try --list)`);
const campaign = opt('--campaign') || 'guild-of-last-resort';
const saves = path.resolve(opt('--saves') || path.join(ROOT, 'saves'));
const seed: GameState = JSON.parse(fs.readFileSync(path.join(campaignDir(campaign), 'campaign.json'), 'utf8'));
const table = createTable(seed, { rng: fixedRng([15, 12, 8, 17, 4, 11, 9, 14, 6, 10, 13, 3]) });
for (const step of sc.steps) {
  const st = step(table.state);
  if (!st) continue;
  const [actor, action] = st;
  const r = table.act(actor, action);
  if (!r.ok) throw new Error(`step ${action.type} failed: ${r.error}`);
}
const dir = path.join(saves, campaign);
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify(table.state));
console.log(`wrote ${path.join(dir, 'state.json')} (${argv[0]}: ${sc.about})`);
