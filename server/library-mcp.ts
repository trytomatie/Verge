// The AI's library tools (spread into server/mcp.ts): create_npc from a stat block and/or fields,
// ai_request_done to answer a DM request it can't (or did otherwise) fulfil.
import { z } from 'zod';
import { avgHp, blankTemplate, parseCreature, SIZES } from '../shared/statblock.ts';
import type { Character, GameState, NpcTemplate } from '../shared/types.ts';
import { cleanSpriteId, LOOK_HELP } from '../shared/look.ts';

type Run = (type: string, args?: Record<string, unknown>) => string;
type Pick = <T>(items: T[], query: string, id: (x: T) => string, name: (x: T) => string, what: string) => T | string;
type Tool = { name: string; description: string; shape: z.ZodRawShape; fn: (a: any) => string };

// Relationship traits (shared/romance.ts): kept on the NPC's memory (memoryTraits), shown in its memory block.
const TRAIT_KEYS = ['romance', 'likes', 'dislikes', 'boundaries'];
const TRAIT_SHAPE = {
  romance: z.enum(['no', 'slow', 'open', 'fast', '']).optional().describe('How they take to romance: no (never past friend), slow (default), open, fast; "" = not set (slow). Fit it to who they are'),
  likes: z.string().optional().describe('What wins their approval, a short list ("honesty, music")'),
  dislikes: z.string().optional().describe('What loses it ("flattery, cruelty")'),
  boundaries: z.string().optional().describe('Lines they won\'t cross ("won\'t court a thief")'),
};
const hasTraits = (a: Record<string, unknown>) => TRAIT_KEYS.some(k => a[k] !== undefined);
const traitsOf = (a: Record<string, unknown>) => Object.fromEntries(TRAIT_KEYS.filter(k => a[k] !== undefined).map(k => [k, a[k]]));
const traitsSay = (a: Record<string, unknown>) => TRAIT_KEYS.filter(k => a[k] !== undefined).map(k => `${k}: ${a[k] || '(cleared)'}`).join(', ');

const SHEET_KEYS =['name', 'ac', 'speed', 'abilities', 'attacks', 'features', 'skills', 'saves', 'spells', 'inventory', 'sprite', 'portrait', 'role', 'notes', 'resist', 'immune', 'vulnerable', 'speeds'];

export function libraryTools({ run, st, pick, findChar }: { run: Run; st: () => GameState; pick: Pick; findChar?: (q: string) => Character | string }): Tool[] {
  return [
    {
      name: 'create_npc',
      description:
        'Add a creature to the NPC library (then place_token it). Give a 5e stat block as text (or library JSON) in statblock, and/or fields; fields win over the stat block. ' +
        'attacks: [{name, bonus, damage: "1d6+2 slashing" (riders: "1d8+3 slashing plus 1d6 necrotic"), range?: "80/320 ft" | "reach 10 ft"}]; features: ["Name. text", ...] for traits and "Multiattack. The X makes two attacks: one with its bite and one with its claws." (monster_turn uses it); ' +
        'tactics: monster_turn keywords (aggressive, caster, skirmisher, boss, casters first, weakest, keep distance, hold, finish the downed, flee at half / below 30%, spells first, heal allies); barks: {taunt|hurt|death: [lines]}. Recharge, x/Day, legendary and lair actions stay in features as in the book ("Fire Breath (Recharge 5-6). ...", "Tail Attack (legendary actions). ..."): the engine uses them. knockOut=true for named NPCs (knocked out at 0 HP, not killed). ' +
        'Pass request=<id> when answering a DM request (look_at_table lists them).',
      shape: {
        statblock: z.string().optional().describe('A 5e stat block as text, or JSON in the library format'),
        name: z.string().optional(),
        side: z.enum(['enemy', 'neutral', 'ally']).optional(),
        size: z.enum(SIZES).optional(),
        type: z.string().optional().describe('"humanoid (goblinoid)"'),
        cr: z.string().optional().describe('"1/4", "3"'),
        ac: z.number().int().optional(),
        hp: z.number().int().optional().describe('Hit point maximum (default: the average of hpDice)'),
        hpDice: z.string().optional().describe('"2d6+2"'),
        speed: z.number().int().optional(),
        speeds: z.object({ fly: z.number(), swim: z.number(), climb: z.number(), burrow: z.number(), hover: z.boolean() }).partial().optional().describe('Other speeds in ft; flyers path over low obstacles'),
        knockOut: z.boolean().optional().describe('Named NPCs: knocked out at 0 HP instead of dying'),
        abilities: z.object({ str: z.number(), dex: z.number(), con: z.number(), int: z.number(), wis: z.number(), cha: z.number() }).partial().optional(),
        attacks: z.array(z.object({ name: z.string(), bonus: z.number(), damage: z.string(), range: z.string().optional(), icon: z.string().optional().describe("pixel icon id from assets/ui/elements.json, e.g. icon_lib_weapon_katana") })).optional(),
        features: z.array(z.string()).optional(),
        senses: z.string().optional(),
        languages: z.string().optional(),
        resist: z.array(z.string()).optional(),
        immune: z.array(z.string()).optional(),
        tactics: z.string().optional(),
        barks: z.record(z.string(), z.array(z.string())).optional(),
        description: z.string().optional(),
        voice: z.string().optional().describe('How they talk, one short line ("gruff, short sentences"); shown whenever they speak'),
        secrets: z.string().optional(),
        sprite: z.string().optional().describe(`Sprite id from assets/sprites (e.g. "guard", "archer"), or ${LOOK_HELP}; optional`),
        ...TRAIT_SHAPE,
        request: z.string().optional().describe('The DM request id this answers ("r-3")'),
      },
      fn: a => {
        const base = a.statblock ? parseCreature(a.statblock) : blankTemplate(a.name || '');
        if (typeof base === 'string') return `Refused: ${base}`;
        const top: Record<string, unknown> = { ...base };
        const sheet: Record<string, unknown> = { ...base.sheet };
        for (const [k, v] of Object.entries(a)) {
          if (v === undefined || k === 'statblock' || k === 'request' || TRAIT_KEYS.includes(k)) continue;
          if (k === 'abilities') sheet.abilities = { ...base.sheet.abilities, ...(v as object) };
          else if (k === 'hp') sheet.hp = { max: v };
          else if (k === 'sprite') sheet.sprite = cleanSpriteId(v);
          else if (SHEET_KEYS.includes(k)) sheet[k] = v;
          else top[k] = v;
        }
        if (a.hpDice && a.hp === undefined) sheet.hp = { max: avgHp(a.hpDice) };
        const r = run('libraryAdd', { npc: { ...top, sheet }, request: a.request });
        if (r.startsWith('Refused')) return r;
        const id = /"id":"([^"]+)"/.exec(r)?.[1];
        const t = id ? st().library[id] : undefined;
        const tr = t && hasTraits(a) ? run('memoryTraits', { char: t.id, ...traitsOf(a) }) : '';
        if (tr.startsWith('Refused')) return `Created ${t?.sheet.name} (${t?.id}), but the relationship traits were ${tr}`;
        return t ? `Created ${t.sheet.name} (${t.id}): ${t.side} AC${t.sheet.ac} HP${t.sheet.hp.max}, ${t.sheet.attacks.length} attacks${a.request ? `; request ${a.request} done` : ''}${tr ? `; ${traitsSay(a)}` : ''}` : r;
      },
    },
    {
      name: 'update_npc',
      description:
        'Change a library NPC; placed copies follow for voice, description and secrets (they read their template), new copies for everything. ' +
        'voice = how they talk, one short line ("gruff, short sentences", "uses big words", "stutters when nervous"): it comes back whenever they speak (say, talk, look_at_table), so they sound the same every session. "" clears a field. ' +
        'romance / likes / dislikes / boundaries also work for an NPC or companion without a library entry.',
      shape: {
        npc: z.string().describe('Library id or name, or a placed copy (token or character)'),
        voice: z.string().optional(),
        description: z.string().optional(),
        secrets: z.string().optional(),
        tactics: z.string().optional(),
        side: z.enum(['enemy', 'neutral', 'ally']).optional(),
        ...TRAIT_SHAPE,
      },
      fn: a => {
        const s = st();
        let tpl: NpcTemplate | string = pick(Object.values(s.library), a.npc, t => t.id, t => t.sheet.name, 'library NPC');
        let own: Character | undefined; // a character without a template: only its traits can change here
        if (typeof tpl === 'string' && findChar) {
          const c = findChar(a.npc);
          if (typeof c !== 'string' && c.libraryId && s.library[c.libraryId]) tpl = s.library[c.libraryId];
          else if (typeof c !== 'string') own = c;
        }
        const patch = Object.fromEntries(Object.entries(a).filter(([k, v]) => k !== 'npc' && !TRAIT_KEYS.includes(k) && v !== undefined));
        if (typeof tpl === 'string' && !(own && hasTraits(a) && !Object.keys(patch).length)) return own ? `${own.sheet.name} has no library entry: only romance, likes, dislikes and boundaries can change` : tpl;
        if (!Object.keys(patch).length && !hasTraits(a)) return 'Give voice, description, secrets, tactics, side, romance, likes, dislikes or boundaries';
        const id = typeof tpl === 'string' ? own!.id : tpl.id;
        if (typeof tpl !== 'string' && Object.keys(patch).length) {
          const r = run('libraryUpdate', { id: tpl.id, npc: { ...tpl, ...patch } });
          if (r.startsWith('Refused')) return r;
        }
        if (hasTraits(a)) {
          const r = run('memoryTraits', { char: id, ...traitsOf(a) });
          if (r.startsWith('Refused')) return r;
        }
        const t = typeof tpl === 'string' ? undefined : st().library[tpl.id];
        const name = t ? `${t.sheet.name} (${t.id})` : own!.sheet.name;
        return `Updated ${name}${t?.voice ? `; talks: ${t.voice}` : ''}${hasTraits(a) ? `; ${traitsSay(a)}` : ''}`;
      },
    },
    {
      name: 'ai_request_done',
      description: 'Answer a DM request (look_at_table lists open ones): ok=false with a reason when you can\'t, or ok=true with result = the id of what you made (create_npc does this itself with request=).',
      shape: { request: z.string(), ok: z.boolean().optional(), result: z.string().optional(), reason: z.string().optional() },
      fn: a => run('aiRequestDone', { id: a.request, ok: a.ok, result: a.result, reason: a.reason }),
    },
  ];
}
