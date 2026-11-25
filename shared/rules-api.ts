// The contract between the rules engine (server/rules, shared/hotbar.ts), the action bar (client) and
// the AI tools (server/mcp.ts).
import type { PickOption } from './classes/types.ts';
//
// Rules actions (send with table.act / the websocket, `type` = the name; the checked argument types are the
// schemas in shared/actions):
//   startCombat  { tokens?: Id[] }             roll initiative (sheet bonus) for the listed tokens or every visible one; round 1
//   setInitiative{ order: {token, init}[] }    DM edits the order
//   nextTurn     {}                             end the current turn (players: only their own); skips the dead
//   endCombat    {}
//   use          { char, action, targets?, at?, dir?, item?, slot?, ritual? }  run a hotbar entry (HotbarEntry.id);
//                                               targets = token ids (rays/darts: one per pick, repeats allowed);
//                                               item = a Throwable id (or name) for 'act:throw'; slot = the spell
//                                               slot level (upcasting, default the lowest); ritual = no slot (out of a fight)
//   react        { char, use }                  answer a reaction offer (Character.ask: Shield, Hellish Rebuke)
//   creative     { char, text }                 a creative action: spends a charge, queues a ruling for the DM
//   rule         { queue, allow, check?: {skill|ability, dc}, damage?, text? }  DM/AI rules on a queued creative action
//   deathSave    { char }
//   rest         { kind: 'short' | 'long', chars?: Id[] }   a short one may open GameState.rest (server/rules/hitdice.ts)
//   spendHitDice { char?, n? }                  spend hit dice (players: own creature, inside the short rest; DM: any, out of a fight)
//   restDone     { char? }                      done spending in the short rest
//   restEnd      {}                             DM ends the short rest's hit dice moment
//   tactics      { text }                       AI/DM sets this fight's monster tactics
//   monsterTurn  { token? }                     the engine plays the current NPC's turn from the tactics (in a fight a given token must be the current one)
//   talk         { npc, token?, line, to?, options: {text, skill?, dc?}[] }   start/continue a conversation line
//   talkReply    { choice?: number, text?: string }   a player answers (option index or own words)
//   talkEnd      {}
import type { Ability, Economy, Id } from './types.ts';

export interface HotbarEntry {
  id: string; // passed back as `action` in { type: 'use' }
  name: string;
  // nameMsg / textMsg / disabledMsg: the same as name / text / disabled as a shared/i18n message (the
  // client shows tm(x)); name, text and disabled stay English for the AI.
  nameMsg?: string;
  textMsg?: string;
  disabledMsg?: string;
  kind: 'weapon' | 'spell' | 'action' | 'feature';
  cost: 'action' | 'bonus' | 'reaction' | 'free';
  target: 'none' | 'self' | 'token' | 'area';
  count?: number; // tokens to pick (Magic Missile 3, Bless 3)
  ally?: boolean; // meant for allies (healing, Bless)
  rangeFt?: number;
  area?: { shape: 'circle' | 'cone' | 'line' | 'cube' | 'wall'; sizeFt: number; widthFt?: number }; // widthFt: a line's width (default 5)
  hit?: number; // attack bonus, for the hit chance shown while aiming
  save?: { ability: Ability; dc: number };
  damage?: string; // "1d6+3 piercing"
  slot?: number; // spell level it uses (0 = cantrip, or a spell that repeats for free)
  upcast?: number[]; // slot levels it can be cast with now (only when a higher slot does more)
  ritual?: boolean; // can be cast as a ritual: no slot, out of a fight
  conc?: boolean; // concentration
  uses?: { left: number; max: number }; // feature uses (Rage 2/2), a creature's innate spell per day
  innate?: boolean; // a creature's innate spell: no slot (at will, or `uses` per day)
  disabled?: string; // why it can't be used right now (no slot left, action spent, not your turn)
  text?: string; // one-line description for the tooltip
  icon?: string; // a chosen pixel icon id (a creature attack's Attack.icon), shown before the name-based one
  options?: Throwable[]; // Throw: what can be thrown (send the id as `item`)
  picks?: PickOption[]; // a feature's "which one?" menu (Wild Shape forms): send the id as `item`
}

/** One thing to throw: a thrown-capable weapon (id "w:<i>"), an inventory item ("inv:<i>") or "nearby". */
export interface Throwable {
  id: string;
  name: string; // campaign content (weapon or inventory text); nameMsg for "something nearby"
  nameMsg?: string;
  rangeFt: number; // normal range
  longFt: number; // long range (disadvantage beyond rangeFt)
  hit: number;
  dmg: string; // "1d6+2 piercing"
  icon?: string; // a name client/src/icons.ts knows (dagger, spear, flask, rock, torch)
  fx: string; // the projectile ('fx' event name)
  undeadOnly?: boolean; // holy water: harms only fiends and undead
  consumed?: boolean; // removed from the inventory when thrown
}

export interface Hotbar {
  char: Id;
  entries: HotbarEntry[];
  slots: { level: number; left: number; max: number }[];
  economy?: Economy; // only in combat
  myTurn: boolean;
  down?: { ok: number; fail: number }; // at 0 HP: only death saves
}
