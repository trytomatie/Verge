// Action schemas for the fight handlers: server/rules/combat.ts (initiative, turns, the hotbar's `use`, death
// saves, rests, gambits and rulings) and server/rules/spells.ts (`react`).
import { z } from 'zod';
import { act, arr, bool, id, ID, line, NAME, num, pt, str, TEXT } from './base.ts';

const ids = (max = 500) => arr(id(), max);

export const combatActions = [
  act('startCombat', { tokens: ids().optional(), surprised: ids().optional() }), // surprised: tokens surprised (server/rules/bactions.ts surprisedAt)
  // what: all, action, bonus, reaction, move, gambit (the handler logs anything else as is and restores nothing)
  act('restoreEconomy', { char: id(), what: str(ID).optional() }),
  act('joinFight', { token: id() }),
  act('rollInitiative', { char: id().optional() }),
  // order optional: the handler refuses a missing or empty one itself ("Give the order")
  act('setInitiative', { order: arr(z.object({ token: id(), init: num().nullish() }), 500).optional() }),
  act('nextTurn', { stuck: str(300).optional() }), // stuck: the app-run AI DM ends a turn it couldn't finish (why; '' = unknown)
  act('endCombat', {}),
  act('tactics', { text: str(TEXT).optional() }), // the handler keeps 500
  act('use', {
    char: id(),
    action: str(NAME), // a HotbarEntry id ("w:0", "spell:fireball", "item:potion|...")
    targets: ids(100).optional(), // rays/darts: one per pick, repeats allowed
    at: pt().optional(),
    dir: z.union([str(ID), pt()]).optional(), // "up"/"down"/"left"/"right", or the client's aim vector [dx, dy]
    item: str(NAME).optional(), // a Throwable id or name, a feature's pick (Wild Shape form), a spell's option
    slot: num().optional(),
    ritual: bool().optional(),
    meta: arr(str(ID), 20).optional(), // Metamagic options
    note: line(TEXT).optional(), // what an open-ended spell makes or does (cleanNote keeps 200)
  }),
  act('deathSave', { char: id().optional() }),
  // kind optional: the handler refuses anything but short / long itself ("Short or long rest?")
  act('rest', { kind: str(ID).optional(), chars: ids(100).optional() }),
  act('creative', { char: id().optional(), text: line(TEXT).optional() }), // the handler keeps 300
  act('rule', {
    queue: id(),
    allow: bool().optional(),
    // dc: the DM screen sends Number(input), which is NaN (null over JSON) when the box is empty; the handler refuses it
    check: z.object({ skill: str(NAME).optional(), ability: str(NAME).optional(), dc: num().nullish() }).optional(),
    damage: z.union([str(NAME), num()]).optional(), // dice ("2d6 fire"), or a number overriding a ruling's damage
    targets: ids(100).optional(),
    text: str(TEXT).optional(),
    cost: z.enum(['action', 'bonus', 'reaction', 'free']).optional(),
    conds: arr(str(ID), 50).optional(),
    selfConds: arr(str(ID), 50).optional(),
  }),
  act('react', { char: id(), use: bool().optional() }),
  // server/rules/bactions.ts: Ready (trigger reach / range / attacks / acts / other), the DM fires a readied action, exhaustion
  act('ready', { char: id(), action: str(NAME), trigger: str(ID), who: id().optional(), text: line(TEXT).optional(), item: str(NAME).optional(), slot: num().optional() }),
  act('readyFire', { char: id(), target: id().optional() }),
  act('setExhaustion', { char: id(), level: num().optional(), delta: num().optional() }),
] as const;
