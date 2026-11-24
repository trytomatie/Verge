// The AI's library tools (spread into server/mcp.ts): create_npc from a stat block and/or fields,
// ai_request_done to answer a DM request it can't (or did otherwise) fulfil.
import { z } from 'zod';
import { avgHp, blankTemplate, parseCreature, SIZES } from '../shared/statblock.ts';
import type { Character, GameState, NpcTemplate } from '../shared/types.ts';
import { cleanSpriteId, LOOK_HELP } from '../shared/look.ts';

type Run = (type: string, args?: Record<string, unknown>) => string;
type Pick = <T>(items: T[], query: string, id: (x: T) => string, name: (x: T) => string, what: string) => T | string;
type Tool = { name: string; description: string; shape: z.ZodRawShape; fn: (a: any) => string };

const SHEET_KEYS = ['name', 'ac', 'speed', 'abilities', 'attacks', 'features', 'skills', 'saves', 'spells', 'inventory', 'sprite', 'portrait', 'role', 'notes', 'resist', 'immune', 'vulnerable'];

export function libraryTools({ run, st, pick, findChar }: { run: Run; st: () => GameState; pick: Pick; findChar?: (q: string) => Character | string }): Tool[] {
  return [
    {
      name: 'create_npc',
      description:
        'Add a creature to the NPC library (then place_token it). Give a 5e stat block as text (or library JSON) in statblock, and/or fields; fields win over the stat block. ' +
        'attacks: [{name, bonus, damage: "1d6+2 slashing" (riders: "1d8+3 slashing plus 1d6 necrotic"), range?: "80/320 ft" | "reach 10 ft"}]; features: ["Name. text", ...] for traits and "Multiattack. The X makes two attacks: one with its bite and one with its claws." (monster_turn uses it); ' +
        'tactics: monster_turn keywords (aggressive, caster, skirmisher, boss, casters first, weakest, keep distance, hold, finish the downed, flee at half / below 30%, spells first, heal allies); barks: {taunt|hurt|death: [lines]}. ' +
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
        request: z.string().optional().describe('The DM request id this answers ("r-3")'),
      },
      fn: a => {
        const base = a.statblock ? parseCreature(a.statblock) : blankTemplate(a.name || '');
        if (typeof base === 'string') return `Refused: ${base}`;
        const top: Record<string, unknown> = { ...base };
        const sheet: Record<string, unknown> = { ...base.sheet };
        for (const [k, v] of Object.entries(a)) {
          if (v === undefined || k === 'statblock' || k === 'request') continue;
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
        return t ? `Created ${t.sheet.name} (${t.id}): ${t.side} AC${t.sheet.ac} HP${t.sheet.hp.max}, ${t.sheet.attacks.length} attacks${a.request ? `; request ${a.request} done` : ''}` : r;
      },
    },
    {
      name: 'update_npc',
      description:
        'Change a library NPC; placed copies follow for voice, description and secrets (they read their template), new copies for everything. ' +
        'voice = how they talk, one short line ("gruff, short sentences", "uses big words", "stutters when nervous"): it comes back whenever they speak (say, talk, look_at_table), so they sound the same every session. "" clears a field.',
      shape: {
        npc: z.string().describe('Library id or name, or a placed copy (token or character)'),
        voice: z.string().optional(),
        description: z.string().optional(),
        secrets: z.string().optional(),
        tactics: z.string().optional(),
        side: z.enum(['enemy', 'neutral', 'ally']).optional(),
      },
      fn: a => {
        const s = st();
        let tpl: NpcTemplate | string = pick(Object.values(s.library), a.npc, t => t.id, t => t.sheet.name, 'library NPC');
        if (typeof tpl === 'string' && findChar) {
          const c = findChar(a.npc);
          if (typeof c !== 'string' && c.libraryId && s.library[c.libraryId]) tpl = s.library[c.libraryId];
        }
        if (typeof tpl === 'string') return tpl;
        const patch = Object.fromEntries(Object.entries(a).filter(([k, v]) => k !== 'npc' && v !== undefined));
        if (!Object.keys(patch).length) return 'Give voice, description, secrets, tactics or side';
        const r = run('libraryUpdate', { id: tpl.id, npc: { ...tpl, ...patch } });
        if (r.startsWith('Refused')) return r;
        const t = st().library[tpl.id];
        return `Updated ${t.sheet.name} (${t.id})${t.voice ? `; talks: ${t.voice}` : ''}`;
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
