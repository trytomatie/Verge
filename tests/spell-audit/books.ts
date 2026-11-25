// The spells in the data that aren't in the 2014 PHB: an explicit list, written from the books (Xanathar's Guide
// to Everything, Tasha's Cauldron of Everything; Booming Blade and Green-Flame Blade as Tasha's prints them).
// The group files check that each level holds exactly the PHB spells plus these; xge-tce.test.ts checks these
// rows against the data. Row: "lvl school time range components duration classes" (time A/B/R/1m, "+r" ritual;
// range in ft, self, touch; duration "C" = concentration; classes B C D P R S K(warlock) W, the artificer apart).
import { SPELLS } from '../../shared/spells.ts';

export type BookRow = [string, Record<string, unknown>?];

/** Xanathar's cantrips that were in the data before the artificer: audited in group a with the PHB cantrips. */
export const XGE_OLD = ['toll the dead', 'word of radiance', 'thunderclap'];

export const XGE_TCE: Record<string, BookRow> = {
  'booming blade': ['0 evo A 5 SM 1r KSW', { type: 'thunder' }], // range: self (5-foot radius)
  'create bonfire': ['0 con A 60 VS C1m DKSW', { save: 'dex', dmg: '1d8', type: 'fire', shape: 'cube', size: 5 }],
  'frostbite': ['0 evo A 60 VS inst DKSW', { save: 'con', dmg: '1d6', type: 'cold' }],
  'green-flame blade': ['0 evo A 5 SM inst KSW', { type: 'fire' }], // range: self (5-foot radius)
  'lightning lure': ['0 evo A 15 V inst KSW', { save: 'str', dmg: '1d8', type: 'lightning' }], // range: self (15-foot radius)
  'magic stone': ['0 tra B 60 VS 1m DK', { dmg: '1d6', type: 'bludgeoning' }], // book: touch; the data keeps the 60 ft throw
  'sword burst': ['0 con A self V inst KSW', { save: 'dex', dmg: '1d6', type: 'force', shape: 'circle', size: 5 }],
  'absorb elements': ['1 abj R self S 1r DRSW', { dice: '1d6', up: { dmg: '1d6' } }],
  'catapult': ['1 tra A 60 S inst SW', { save: 'dex', dmg: '3d8', type: 'bludgeoning', up: { dmg: '1d8' } }],
  'snare': ['1 abj 1m touch SM 8h DRW', { save: 'dex', cond: 'restrained' }],
  "tasha's caustic brew": ['1 evo A self VSM C1m SW', { save: 'dex', type: 'acid', turnDmg: '2d4', shape: 'line', size: 30, up: { dmg: '2d4' } }],
  'pyrotechnics': ['2 tra A 60 VS inst BSW', { save: 'con', cond: 'blinded', shape: 'circle', size: 10 }],
  'skywrite': ['2 tra A+r self VS C1h BDW'], // range: sight
  'warding wind': ['2 evo A self V C10m BDSW', { shape: 'circle', size: 10 }],
  'catnap': ['3 enc A 30 SM 10m BSW', { count: 3, up: { count: 1 } }],
  'flame arrows': ['3 tra A touch VS C1h DRSW', { dice: '1d6', type: 'fire', shots: 12, up: { count: 2 } }],
  'intellect fortress': ['3 abj A 30 V C1h BKSW', { count: 1, up: { count: 1 } }],
  'tiny servant': ['3 tra 1m touch VS 8h W'],
  'elemental bane': ['4 tra A 90 VS C1m DKW', { save: 'con', count: 1, up: { count: 1 } }],
  'summon construct': ['4 con A 90 VSM C1h W'],
  'skill empowerment': ['5 tra A touch VS C1h BSW'],
  'transmute rock': ['5 tra A 120 VSM perm DW'], // until dispelled
};

const EXTRA = new Set([...XGE_OLD, ...Object.keys(XGE_TCE)]);

/** The data's spells of this level that come from the PHB (everything but the listed extras). */
export const phbOf = (lvl: number) => Object.keys(SPELLS).filter(k => SPELLS[k].lvl === lvl && !EXTRA.has(k)).sort();
