// The AI's party tools (spread into server/mcp.ts): create_pc (a PC from the class's suggested build,
// shared/builds.ts), grant_level (level a PC up with sensible picks or the given ones), encounter (the 5e
// XP budget for the party and a rating of a planned or placed group, shared/encounter.ts), assign_battle (a PC
// for a player for this fight only: Combat.extra).
import { z } from 'zod';
import { autoLevel, starterBuild, STARTERS } from '../shared/builds.ts';
import { CLASSES } from '../shared/classes/index.ts';
import { CLASS_IDS, type ClassId } from '../shared/classes/types.ts';
import { levelOffer, type LevelInput } from '../shared/create.ts';
import { autoFeat, preOk, preText } from '../shared/feat-rules.ts';
import { FEATS } from '../shared/feats.ts';
import { english } from '../shared/i18n/index.ts';
import { SPELLS, statsOf, title } from '../shared/spells.ts';
import { assess, DIFFICULTIES, multiplier, partyBudget, xpOfCr } from '../shared/encounter.ts';
import { bandName, difficultyOf, SETTING_NAME, suggestion, targetOf } from '../shared/difficulty.ts';
import type { Character, GameState } from '../shared/types.ts';
import { prepText } from './rules/classui.ts';

type Run = (type: string, args?: Record<string, unknown>) => string;
type FeatArg = { id: string; ab?: string; picks?: Record<string, string[]> };
type Tool = { name: string; description: string; shape: z.ZodRawShape; fn: (a: any) => string };
type Pick = <T>(items: T[], query: string, id: (x: T) => string, name: (x: T) => string, what: string) => T | string;
const err = (r: unknown): r is string => typeof r === 'string';
const refused = (r: string) => r.startsWith('Refused') || r.startsWith('Unknown');

/** One line about what a level-up picked. */
function levelLine(c: Character, inp: LevelInput): string {
  const sh = c.sheet;
  const bits = [`${sh.name} is now ${sh.cls} (${sh.hp.max} HP)`];
  if (inp.choices && Object.keys(inp.choices).length) bits.push(`picks ${Object.entries(inp.choices).map(([k, v]) => `${k}=${[v].flat().join('/')}`).join(', ')}`);
  if (inp.feat) bits.push(`feat ${FEATS.find(f => f.id === inp.feat!.id)?.name}${inp.feat.ab ? ` (${inp.feat.ab.toUpperCase()}+1)` : ''}${inp.feat.picks ? ` ${JSON.stringify(inp.feat.picks)}` : ''}`);
  if (inp.asi) bits.push(`ASI ${Object.entries(inp.asi).map(([a, n]) => `${a.toUpperCase()}+${n}`).join(' ')}`);
  const sp = [...(inp.cantrips || []), ...(inp.spells || [])];
  if (sp.length) bits.push(`learned ${sp.join(', ')}`);
  return bits.join('; ');
}

export function partyTools({ run, st, findChar, pick }: { run: Run; st: () => GameState; findChar: (q: string) => Character | string; pick: Pick }): Tool[] {
  const pcs = () => Object.values(st().characters).filter(c => c.kind === 'pc');

  /** Levels `id` up once per entry; returns the lines (stops at the first refusal). `feat` is taken at the
   *  first Ability Score Improvement level on the way. */
  const levelUp = (id: string, n: number, given: Partial<LevelInput>, feat?: FeatArg) => {
    const out: string[] = [];
    let featLeft = feat;
    for (let i = 0; i < n; i++) {
      const c = st().characters[id];
      const g: Partial<LevelInput> = i === 0 ? { ...given } : { hp: given.hp, cls: given.cls };
      if (featLeft && levelOffer(c.sheet, undefined, undefined, c.sheet.abilities, given.cls)?.asi) (g.feat = autoFeat(c.sheet, featLeft.id, featLeft.ab, featLeft.picks)), (featLeft = undefined);
      const inp = autoLevel(c.sheet, g);
      const r = run('levelUp', { char: id, input: inp });
      if (refused(r)) return [...out, r];
      out.push(levelLine(st().characters[id], inp));
    }
    if (featLeft) out.push(`No Ability Score Improvement level reached: ${FEATS.find(f => f.id === featLeft!.id)?.name} not taken`);
    return out;
  };

  /** The feat arguments of grant_level / create_pc, matched loosely; a string = refused. */
  const featArg = (a: { feat?: string; feat_ability?: string; feat_picks?: Record<string, string[]> }, c?: Character): FeatArg | string | undefined => {
    if (!a.feat) return;
    if (st().settings.feats === false) return 'Feats are switched off at this table (table rules)';
    const f = pick(FEATS, a.feat, x => x.id, x => x.name, 'feat');
    if (err(f)) return f;
    if (c && !preOk(f, c.sheet)) return `${c.sheet.name} doesn't meet the prerequisite of ${f.name}: ${english(preText(f))}`;
    return { id: f.id, ab: a.feat_ability?.toLowerCase(), picks: a.feat_picks };
  };
  const featShape = {
    feat: z.string().optional().describe('A feat instead of the Ability Score Improvement, taken at the first ASI level on the way (4, 8, 12, 16, 19; fighters also 6/14, rogues 10). Id or name: "great-weapon-master", "Lucky", "Fey Touched"'),
    feat_ability: z.string().optional().describe('The ability a half-feat raises (str/dex/con/int/wis/cha); default: the highest allowed under 20'),
    feat_picks: z.record(z.string(), z.array(z.string())).optional().describe('The feat\'s picks by choice id, e.g. {"element":["fire"]}, Magic Initiate {"class":["wizard"],"cantrips":["fire bolt","light"],"spell":["shield"]}; missing picks take the first options'),
  };

  return [
    {
      name: 'create_pc',
      description: `Make a new level-1 PC (or level n) from the class's suggested starter build: race, background, standard array, skills, equipment, spells all picked. Override race/subrace/background/name if you like. Classes: ${CLASS_IDS.join(', ')}. preview=true only describes the build. It lands on the active scene unclaimed (you play it until a player claims it).`,
      shape: {
        cls: z.enum(CLASS_IDS as [ClassId, ...ClassId[]]).describe('Class id'),
        name: z.string().optional(), race: z.string().optional(), subrace: z.string().optional(), background: z.string().optional(),
        level: z.number().int().min(1).max(20).optional().describe('Level it starts at (default 1); higher levels are picked like grant_level'),
        preview: z.boolean().optional(),
        ...featShape,
      },
      fn: a => {
        const inp = starterBuild(a.cls, { name: a.name, race: a.race, subrace: a.subrace, background: a.background });
        const sum = `${inp.name}: ${inp.race}${inp.subrace ? `/${inp.subrace}` : ''} ${a.cls}${inp.subclass ? ` (${inp.subclass})` : ''}, ${inp.background}; ${STARTERS[a.cls as ClassId].why} Skills ${inp.skills.join(', ')}${inp.cantrips?.length ? `; cantrips ${inp.cantrips.join(', ')}` : ''}${inp.spells?.length ? `; spells ${inp.spells.join(', ')}` : ''}${inp.prepared?.length ? `; prepared ${inp.prepared.join(', ')}` : ''}${inp.choices && Object.keys(inp.choices).length ? `; picks ${JSON.stringify(inp.choices)}` : ''}`;
        const feat = featArg(a);
        if (err(feat)) return feat;
        if (feat && (a.level ?? 1) < 4) return 'A feat comes at an Ability Score Improvement level (4 or higher): give level too';
        if (a.preview) return sum;
        const r = run('createCharacter', { input: inp });
        if (refused(r)) return r;
        const id = Object.values(st().characters).filter(c => c.kind === 'pc' && c.sheet.name === inp.name.trim() && c.sheet.level === 1).pop()?.id; // the newest
        const more = id && a.level > 1 ? levelUp(id, a.level - 1, { hp: 'avg' }, feat) : [];
        return [r, sum, ...more].join('\n');
      },
    },
    {
      name: 'grant_level',
      description: 'Level a PC up n times (default 1). A PC a human plays gets the levels granted and picks them on their level-up screen (auto=true levels it now instead). Others level up right away with sensible picks from the class\'s suggested build: subclass, feature picks, ASI to the main ability, new spells, average HP. Give subclass/choices/asi/cantrips/spells/prepared/hp to decide yourself (they apply to the first of the n levels). cls = multiclassing: the class that gains the levels (another class needs 13 in its main abilities and in those of the PC classes).',
      shape: {
        char: z.string().describe('PC id or name, or its token'),
        n: z.number().int().min(1).max(19).optional(),
        auto: z.boolean().optional().describe('Level a human-played PC now with the default picks'),
        cls: z.string().optional().describe('Multiclassing: the class that gains the levels (fighter, wizard...); default the first class of the PC'),
        hp: z.enum(['avg', 'roll']).optional(),
        subclass: z.string().optional(),
        choices: z.record(z.string(), z.union([z.string(), z.array(z.string())])).optional().describe('feature id -> pick(s), e.g. {"fighting-style":"defense"}'),
        asi: z.record(z.string(), z.number().int()).optional().describe('{"str":2} or {"dex":1,"con":1}'),
        cantrips: z.array(z.string()).optional(), spells: z.array(z.string()).optional(), prepared: z.array(z.string()).optional(),
        swap_from: z.string().optional().describe('Bards, rangers, sorcerers, warlocks, Eldritch Knights, Arcane Tricksters: a known spell to forget on this level ...'),
        swap_to: z.string().optional().describe('... and the spell of the class list learned instead'),
        ...featShape,
      },
      fn: a => {
        const c = findChar(a.char);
        if (err(c)) return c;
        if (c.kind !== 'pc') return `${c.sheet.name} is not a PC (only PCs level up)`;
        const n = a.n ?? 1;
        const s = st();
        const feat = featArg(a, c);
        if (err(feat)) return feat;
        const human = c.player && s.players[c.player];
        if (human && !a.auto) {
          const r = run('grantLevel', { char: c.id, n });
          return refused(r) ? r : `${r}\n${human.name} picks on their level-up screen${feat ? ' (the feat too)' : ''} (auto=true would level ${c.sheet.name} now).`;
        }
        let cls: ClassId | undefined;
        if (a.cls) {
          const p = pick(CLASS_IDS, a.cls, x => x, x => CLASSES[x].name, 'class');
          if (err(p)) return p;
          cls = p;
        }
        let sub: string | undefined;
        if (a.subclass) {
          const subs = cls || c.sheet.classId ? CLASSES[(cls || c.sheet.classId)!].subclasses : [];
          const p = pick(subs, a.subclass, x => x.id, x => x.name, 'subclass');
          if (err(p)) return p;
          sub = p.id;
        }
        const given: Partial<LevelInput> = { hp: a.hp, cls, subclass: sub, choices: a.choices, asi: a.asi, cantrips: a.cantrips, spells: a.spells, prepared: a.prepared, ...(a.swap_from && a.swap_to ? { swap: { from: a.swap_from, to: a.swap_to } } : {}) };
        return levelUp(c.id, n, given, feat).join('\n');
      },
    },
    {
      name: 'prepare_spells',
      description: 'A cleric, druid, paladin (level 2+), wizard or artificer PC\'s prepared spells. Without spells: what it prepares now and can prepare, by level, and the most it may prepare. spells = the whole new list of leveled spells (names) to prepare it. Only outside a fight. Players change their own on the character sheet; do this for PCs nobody plays or when asked.',
      shape: {
        char: z.string().describe('PC id or name, or its token'),
        spells: z.array(z.string()).optional().describe('The whole new prepared list'),
        cls: z.string().optional().describe('Multiclassed PCs: which class prepares (cleric, wizard...); default the first'),
      },
      fn: a => {
        const c = findChar(a.char);
        if (err(c)) return c;
        if (c.kind !== 'pc') return `${c.sheet.name} is not a PC`;
        const cls = a.cls?.trim().toLowerCase() as ClassId | undefined;
        if (!a.spells) return prepText(c, st(), cls);
        const r = run('prepareSpells', { char: c.id, spells: a.spells, cls });
        return refused(r) ? `${r}\n${prepText(st().characters[c.id], st(), cls)}` : r;
      },
    },
    {
      name: 'copy_spell',
      description: 'A wizard PC copies a spell into its spellbook from a spell scroll it carries: 50 gp and 2 hours per spell level (half for its school\'s Savant), the scroll is used up. free=true: from a found spellbook or a teacher, no scroll and no gold. Only outside a fight; the spell must be a wizard spell of a level it has slots for.',
      shape: {
        char: z.string().describe('PC id or name, or its token'),
        spell: z.string().describe('Spell name'),
        free: z.boolean().optional(),
      },
      fn: a => {
        const c = findChar(a.char);
        if (err(c)) return c;
        const sp = pick(Object.entries(SPELLS), a.spell, ([k]) => k, ([k]) => title(k), 'spell');
        if (err(sp)) return sp;
        return run('copySpell', { char: c.id, spell: sp[0], free: a.free });
      },
    },
    {
      name: 'grant_spell',
      description: 'Give a PC any spell (a scroll learned, a god\'s gift, a guild secret), outside its class list too. A cantrip, or a spell the PC has slots for, is learned for good: always prepared, cast with its own slots, kept on level-ups. per = uses per long rest without a slot instead (0 = at will); a leveled spell the PC has no slots for gets per=1 unless you give per. The spell uses the class\'s casting ability (non-casters: their best of INT/WIS/CHA). Granting it again replaces the old grant.',
      shape: {
        char: z.string().describe('PC id or name, or its token'),
        spell: z.string().describe('Spell name, e.g. "Fireball"'),
        per: z.number().int().min(0).max(9).optional().describe('Innate: uses per long rest, 0 = at will'),
      },
      fn: a => {
        const c = findChar(a.char);
        if (err(c)) return c;
        if (c.kind !== 'pc') return `${c.sheet.name} is not a PC (give creatures spells in their stat block)`;
        const sp = pick(Object.entries(SPELLS), a.spell, ([k]) => k, ([k]) => title(k), 'spell');
        if (err(sp)) return sp;
        const [key, def] = sp;
        const per = a.per ?? (def.lvl > 0 && statsOf(c).slotsMax.length < def.lvl ? 1 : undefined);
        const r = run('grantSpell', { char: c.id, spell: key, per });
        if (refused(r)) return r;
        const how = per === undefined ? (def.lvl ? `cast with level ${def.lvl}+ slots, always prepared` : 'a cantrip') : per ? `${per}x per long rest, no slot` : 'at will';
        return `${r}\n${c.sheet.name} has ${title(key)} (${how}).`;
      },
    },
    {
      name: 'encounter',
      description: 'Encounter difficulty (5e DMG XP rules) for the party: the easy/medium/hard/deadly XP budget, and a rating of creatures: library names/ids with a count ("Goblin x3", "2 Wolf") or a bare CR ("CR 1/2 x4"). Without creatures it rates the enemies on the active scene. party = PCs to count (default every PC). Also says what the table\'s difficulty setting aims for and, when the group is below it, what to add from the library. Check before every fight: too easy bores a big party, level-1 parties die fast.',
      shape: {
        creatures: z.array(z.string()).optional(),
        party: z.array(z.string()).optional().describe('PC ids or names (default: all PCs)'),
      },
      fn: a => {
        const s = st();
        let party = pcs();
        if (a.party?.length) {
          party = [];
          for (const q of a.party) {
            const c = findChar(q);
            if (err(c)) return c;
            party.push(c);
          }
        }
        if (!party.length) return 'No PCs to measure against (give party, or create PCs first)';
        const levels = party.map(c => c.sheet.level || 1);
        const group: { name: string; cr?: string; libraryId?: string }[] = [];
        if (a.creatures?.length) {
          for (const raw of a.creatures) {
            const m = /^\s*(?:(\d+)\s*x?\s+)?(.+?)(?:\s*[x*]\s*(\d+))?\s*$/i.exec(String(raw))!;
            const count = Math.min(50, Number(m[1] || m[3] || 1));
            const what = m[2].trim();
            const cr = /^cr\s*(\S+)$/i.exec(what)?.[1];
            if (cr) {
              if (xpOfCr(cr) === undefined) return `Unknown CR "${cr}" (0, 1/8, 1/4, 1/2, 1-30)`;
              for (let i = 0; i < count; i++) group.push({ name: `CR ${cr}`, cr });
              continue;
            }
            const t = pick(Object.values(s.library), what, x => x.id, x => x.sheet.name, 'library creature');
            if (err(t)) return t;
            for (let i = 0; i < count; i++) group.push({ name: t.sheet.name, cr: t.cr, libraryId: t.id });
          }
        } else {
          const sc = s.scenes[s.activeScene];
          for (const tk of Object.values(sc?.tokens || {})) {
            const c = tk.charId ? s.characters[tk.charId] : undefined;
            if (!c || c.kind !== 'npc' || c.side !== 'enemy' || c.sheet.hp.cur <= 0) continue;
            group.push({ name: c.sheet.name, cr: c.libraryId ? s.library[c.libraryId]?.cr : undefined, libraryId: c.libraryId });
          }
        }
        const b = partyBudget(levels), tg = targetOf(b, difficultyOf(s));
        const L = [`Party: ${party.length} PCs, levels ${levels.join(', ')}. Budget (adjusted XP): ${DIFFICULTIES.map(d => `${d} ${b[d]}`).join(', ')}.`];
        L.push(`Table difficulty: ${SETTING_NAME[tg.setting]} = aim for ${bandName(tg)}, ${tg.lo}-${tg.hi} adjusted XP.`);
        L.push(`Multiplier for that party: 1 monster x${multiplier(1, party.length)}, 2 x${multiplier(2, party.length)}, 3-6 x${multiplier(3, party.length)}, 7-10 x${multiplier(7, party.length)}.`);
        if (!group.length) {
          L.push(a.creatures?.length ? 'No creatures given.' : 'No living enemies on the active scene (give creatures to rate a plan).');
          return L.join('\n');
        }
        const r = assess(levels, group);
        const counts = new Map<string, number>();
        for (const g of group) counts.set(g.name, (counts.get(g.name) || 0) + 1);
        L.push(`Creatures: ${[...counts].map(([nm, k]) => `${nm}${k > 1 ? ` x${k}` : ''}`).join(', ')}.`);
        L.push(`XP ${r.xp} x${r.mult} = ${r.adjusted} adjusted -> ${r.rating.toUpperCase()}${r.rating === 'trivial' ? ' (below easy)' : ''}.`);
        if (r.adjusted < tg.lo) {
          const tip = suggestion(levels, group, Object.values(s.library), tg.setting);
          L.push(`Below the target${tip ? `: ${tip}` : ''} (scale_fight does it for placed enemies or a prepared fight).`);
        } else L.push(r.adjusted > tg.hi ? 'Above the target: fine for a boss or a fight they can flee or parley.' : 'On target.');
        if (r.unknown.length) L.push(`No CR (not counted; set one in the creature editor): ${[...new Set(r.unknown)].join(', ')}.`);
        for (const w of r.warnings) L.push(`Warning: ${w}.`);
        return L.join('\n');
      },
    },
    {
      name: 'assign_battle',
      description: 'During a fight, hand a PC to a player for this fight only (a battle extra), so a small group can play the full party: they get its turns, reactions and sight, and keep their own PC. Leave out player to take it back. Extras go back by themselves when the fight ends (to their own player, or to you); while the player is offline you play it.',
      shape: { char: z.string().describe('PC id or name'), player: z.string().optional().describe('Player name or id; leave out to take the PC back') },
      fn: a => {
        const c = findChar(a.char);
        if (err(c)) return c;
        if (!a.player) return run('assignBattle', { char: c.id });
        const all = Object.values(st().players).filter(p => !p.lobby);
        const q = norm(a.player);
        const p = all.find(x => x.id === a.player) || all.find(x => norm(x.name) === q) || all.find(x => norm(x.name).startsWith(q));
        if (!p) return `No player "${a.player}" (at the table: ${all.map(x => x.name).join(', ') || 'nobody'})`;
        return run('assignBattle', { char: c.id, player: p.id });
      },
    },
  ];
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
