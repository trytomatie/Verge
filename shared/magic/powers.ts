// What magic items with charges but no spell do when used (server/rules/item-powers.ts resolves them, shared/hotbar.ts
// itemEntries puts them on the bar). One Power per bar entry: `item:<key>`, or `item:<key>@<mode>` for an item with
// several (Gem of Brightness: beam and cone). Names: `hb.itemUse` (one power) or `pw.<mode>`; log lines `pw.<key>...`
// in shared/i18n/magic.*.ts. The Ring of Evasion's charge is spent by the save hook instead (items.ts saved).
// Items without charges have daily uses (`per`: Staff of Thunder and Lightning, Javelin of Lightning, Boots of Speed)
// or cost nothing (`cost: 0`: Staff of Adornment, Staff of the Python).
import type { Ability } from '../types.ts';

export interface Power {
  mode?: string; // one of several: the entry id gets `@<mode>`
  cost?: number; // charges (default 1)
  picks?: string[]; // a "which one?" menu (sent as `item`)
  pickCost?: boolean; // the pick is the number of charges ('off' = none): Ring of the Ram, Cube of Force
  time?: 'action' | 'bonus' | 'free'; // default an action
  target?: 'self' | 'token' | 'area'; // default self; 'area' without `area` = a square (Bag of Tricks)
  range?: number; // ft
  area?: { shape: 'circle' | 'cone' | 'line'; size: number };
  hit?: number; // attack bonus
  save?: { ab: Ability; dc: number };
  damage?: string; // per charge for pickCost / arm
  arm?: number; // an on-hit toggle: the next hit with the weapon spends up to this many charges (no action)
  per?: number; // uses per dawn instead of charges (`iday:<key>[@<mode>]`; an arm spends it on the hit)
  toggle?: boolean; // a second use while it lasts turns it off, for free (Boots of Speed)
  out?: boolean; // only while the item's creature is out, and the other uses only while it isn't (Staff of the Python)
}

const con15 = { ab: 'con', dc: 15 } as const;

export const POWERS: Record<string, Power[]> = {
  // a plain use: spend a charge, the log says what happens
  'staff-of-birdcalls': [{}],
  'staff-of-flowers': [{}],
  'wand-of-conducting': [{}],
  'wand-of-pyrotechnics': [{}],
  'hewards-handy-spice-pouch': [{}],
  'horn-of-silent-alarm': [{ target: 'token', range: 600 }],
  'hat-of-vermin': [{ picks: ['bat', 'frog', 'rat'] }],
  // attacks, saves and conditions
  'ring-of-the-ram': [{ picks: ['1', '2', '3'], pickCost: true, target: 'token', range: 60, hit: 7, damage: '2d10 force' }],
  'wand-of-paralysis': [{ target: 'token', range: 60, save: con15 }],
  'staff-of-withering': [{ arm: 1, time: 'free', damage: '2d10 necrotic' }],
  'staff-of-striking': [{ arm: 3, picks: ['1', '2', '3', 'off'], time: 'free', damage: '1d6 force' }],
  'gem-of-brightness': [
    { mode: 'beam', target: 'token', range: 60, save: con15 },
    { mode: 'cone', cost: 5, target: 'area', area: { shape: 'cone', size: 30 }, save: con15 },
  ],
  'pipes-of-haunting': [{ area: { shape: 'circle', size: 30 }, save: { ab: 'wis', dc: 15 } }],
  'robe-of-scintillating-colors': [{ save: { ab: 'wis', dc: 15 } }],
  'talisman-of-pure-good': [{ target: 'token', range: 120, save: { ab: 'dex', dc: 20 } }],
  'talisman-of-ultimate-evil': [{ target: 'token', range: 120, save: { ab: 'dex', dc: 20 } }],
  'wand-of-scowls': [{ target: 'token', range: 30, save: { ab: 'cha', dc: 10 } }],
  'wand-of-smiles': [{ target: 'token', range: 30, save: { ab: 'cha', dc: 10 } }],
  'gem-of-seeing': [{}],
  'cube-of-force': [{ picks: ['1', '2', '3', '4', '5', 'off'], pickCost: true }],
  // the map knows
  'wand-of-enemy-detection': [{}],
  'wand-of-secrets': [{}],
  'chime-of-opening': [{}],
  // once a dawn, no charges
  'staff-of-thunder-and-lightning': [
    { mode: 'lightning', per: 1, arm: 1, time: 'free', damage: '2d6 lightning' },
    { mode: 'thunder', per: 1, arm: 1, time: 'free', save: { ab: 'con', dc: 17 } },
    { mode: 'both', per: 1, arm: 1, time: 'free', damage: '2d6 lightning', save: { ab: 'con', dc: 17 } },
    { mode: 'strike', per: 1, target: 'area', area: { shape: 'line', size: 120 }, save: { ab: 'dex', dc: 17 }, damage: '9d6 lightning' },
    { mode: 'clap', per: 1, area: { shape: 'circle', size: 60 }, save: { ab: 'con', dc: 17 }, damage: '2d6 thunder' },
  ],
  'javelin-of-lightning': [{ per: 1, target: 'token', range: 120, save: { ab: 'dex', dc: 13 }, damage: '4d6 lightning' }],
  'boots-of-speed': [{ per: 1, time: 'bonus', toggle: true }],
  'staff-of-adornment': [{ cost: 0 }],
  // creatures
  'staff-of-the-python': [{ mode: 'throw', cost: 0, target: 'area', range: 10 }, { mode: 'back', cost: 0, time: 'bonus', out: true }],
  'bag-of-tricks': [{ target: 'area', range: 20 }],
  'pipes-of-the-sewers': [{}],
  // random, or beyond what the engine does
  'wand-of-wonder': [{ target: 'token', range: 120 }],
  'ring-of-three-wishes': [{}],
  'helm-of-teleportation': [{}],
  'cubic-gate': [{ picks: ['gate', 'plane shift'] }],
};

/** The power behind a bar id's `<key>@<mode>` part. */
export const powerOf = (key: string, mode?: string) => POWERS[key]?.find(p => (p.mode || '') === (mode || ''));

/** Charges a use costs (a pick of '2' = 2 for Ring of the Ram; 'off' = 0; a daily use = none). */
export const powerCost = (p: Power, pick?: string) => (p.pickCost ? Math.max(0, Math.floor(Number(pick ?? p.picks?.[0])) || 0) : p.arm || p.per ? 0 : (p.cost ?? 1));

/** The resource key of a power's daily uses, and of its on-hit toggle. */
export const perKey = (key: string, p: Power) => `iday:${key}${p.mode ? `@${p.mode}` : ''}`;
export const armKey = (key: string, p: Power) => `arm:${key}${p.mode ? `@${p.mode}` : ''}`;
