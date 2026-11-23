// Shared test helper for the class tests (tests/classes/<id>.test.ts): a character of any class at any
// level, built from the class data, in a small fight. Dice come from `q` in order (the middle of the die
// when it's empty). See docs/classes.md.
import type { ClassId } from '../../shared/classes/types.ts';
import { CLASSES, maxHpAt } from '../../shared/classes/index.ts';
import { mod } from '../../shared/classes/common.ts';
import type { GameEvent } from '../../shared/protocol.ts';
import type { Ability, Attack, Character, GameState, Sheet } from '../../shared/types.ts';
import { createTable } from '../../server/table.ts';
import { makeState, sheet } from '../fixture.ts';

export const DM = { role: 'dm' } as const;
export const P1 = { role: 'player', id: 'p1' } as const;

export interface HeroOpts {
  subclass?: string;
  choices?: Sheet['choices'];
  abilities?: Partial<Record<Ability, number>>;
  attacks?: Attack[];
  spells?: string[];
  features?: string[];
}

/** A sheet of class `cls` at `level`: 16 in the primary ability, 14 CON, 10 elsewhere, HP from the hit die,
 *  the class's save proficiencies, a weapon fitting the class (override with opts). */
export function heroSheet(cls: ClassId, level: number, o: HeroOpts = {}): Sheet {
  const def = CLASSES[cls];
  const abilities = { str: 10, dex: 10, con: 14, int: 10, wis: 10, cha: 10, [def.primary[0]]: 16, ...o.abilities } as Record<Ability, number>;
  const hp = maxHpAt(cls, level, mod(abilities.con), o.subclass);
  const prof = 2 + Math.floor((level - 1) / 4);
  const finesse = def.primary[0] === 'dex';
  const atk = mod(finesse ? abilities.dex : abilities.str);
  const sub = def.subclasses.find(s => s.id === o.subclass);
  return sheet(def.name, {
    cls: `${def.name} ${level}${sub ? ` (${sub.name})` : ''}`,
    classId: cls,
    level,
    subclass: o.subclass,
    choices: o.choices,
    abilities,
    hp: { cur: hp, max: hp, temp: 0 },
    saveProf: [...def.saves],
    attacks: o.attacks || [{ name: finesse ? 'Shortsword' : 'Longsword', bonus: prof + atk, damage: `${finesse ? '1d6' : '1d8'}${atk >= 0 ? '+' : ''}${atk} ${finesse ? 'piercing' : 'slashing'}` }],
    spells: o.spells || [],
    features: o.features || [],
  });
}

/** A fight: the hero (id 'hero', token 'th', played by p1) at 1,1 with Zib (party) at 1,2, a kobold
 *  (30 HP, AC 12) next to the hero at 2,1. The hero acts first. `mut` changes the state before the start. */
export function fight(cls: ClassId, level: number, o: HeroOpts & { mut?: (s: GameState) => void; noFight?: boolean } = {}) {
  const s = makeState();
  delete s.scenes.s1.tokens.tw;
  delete s.characters.wen;
  s.characters.hero = { id: 'hero', kind: 'pc', side: 'party', sheet: heroSheet(cls, level, o), conditions: [], player: 'p1' } as Character;
  s.players.p1.charId = 'hero';
  s.scenes.s1.tokens.th = { id: 'th', charId: 'hero', x: 1, y: 1, size: 1 };
  s.scenes.s1.tokens.tz = { id: 'tz', charId: 'zib', x: 1, y: 2, size: 1 };
  s.library.kob.sheet.hp = { cur: 30, max: 30, temp: 0 };
  o.mut?.(s);
  const q: number[] = [];
  const events: GameEvent[] = [];
  const table = createTable(s, { rng: sides => (q.length ? q.shift()! : Math.ceil(sides / 2)), onEvent: e => events.push(e) });
  const foe = table.act(DM, { type: 'placeToken', libraryId: 'kob', x: 2, y: 1 }).data as { token: string; char: string };
  const ch = (id: string) => table.state.characters[id];
  if (!o.noFight) {
    q.push(20, 1, 5); // initiative in token order: hero, Zib, kobold
    table.act(DM, { type: 'startCombat', tokens: ['th', 'tz', foe.token] });
  }
  /** `use` a hotbar entry as the player ('feat:rage', 'w:0', 'spell:bless'), targets = token ids. */
  const use = (action: string, targets: string[] = [], extra: Record<string, unknown> = {}) => table.act(P1, { type: 'use', char: 'hero', action, targets, ...extra });
  return { table, q, events, ch, hero: () => ch('hero'), foe, use };
}
