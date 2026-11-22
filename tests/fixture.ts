// A small game state for tests: a 10x8 scene, two PCs (Wen, Zib), a kobold in the library.
import type { Character, GameState, Sheet } from '../shared/types.ts';

export function sheet(name: string, o: Partial<Sheet> = {}): Sheet {
  return {
    name,
    level: 1,
    abilities: { str: 10, dex: 14, con: 12, int: 10, wis: 10, cha: 10 },
    ac: 13,
    speed: 30,
    initBonus: 2,
    hp: { cur: 10, max: 10, temp: 0 },
    saves: {},
    saveProf: [],
    skills: {},
    attacks: [],
    spells: [],
    features: [],
    inventory: [],
    gold: 0,
    ...o,
  };
}

const pc = (id: string, s: Sheet): Character => ({ id, kind: 'pc', side: 'party', sheet: s, conditions: [] });

export function makeState(): GameState {
  return {
    v: 1,
    campaign: { id: 'test', name: 'Test' },
    settings: { creativeCharges: 2, aiRole: 'off', dmCalcs: false, animMs: 280 },
    activeScene: 's1',
    scenes: {
      s1: {
        id: 's1',
        name: 'Cellar',
        grid: { size: 100, offsetX: 0, offsetY: 0, feet: 5, cols: 10, rows: 8 },
        tokens: {
          tw: { id: 'tw', charId: 'wen', x: 1, y: 1, size: 1 },
          tz: { id: 'tz', charId: 'zib', x: 2, y: 1, size: 1 },
        },
      },
      s2: { id: 's2', name: 'Bakery', grid: { size: 100, offsetX: 0, offsetY: 0, feet: 5, cols: 10, rows: 8 }, tokens: {} },
    },
    characters: {
      wen: pc('wen', sheet('Wen', { speed: 25, attacks: [{ name: 'Shortsword', bonus: 5, damage: '1d6+3 piercing' }] })),
      zib: pc('zib', sheet('Zib', { hp: { cur: 7, max: 7, temp: 0 } })),
    },
    library: {
      kob: { id: 'kob', side: 'enemy', sheet: sheet('Kobold', { ac: 12, hp: { cur: 5, max: 5, temp: 0 }, attacks: [{ name: 'Dagger', bonus: 4, damage: '1d4+2 piercing' }] }), secrets: 'Wants the fire-stone' },
    },
    players: { p1: { id: 'p1', name: 'Chris' } },
    combat: null,
    log: [],
    queue: [],
    logN: 0,
  };
}
