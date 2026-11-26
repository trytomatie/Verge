// The AI's shop, loot and item tools (spread into server/mcp.ts). Names resolve loosely (characters, shops,
// loot piles); the keeper talks through the usual say/talk tools.
import { z } from 'zod';
import { ITEM_LIST, coinText, defOf, parseLine, type ItemDef } from '../shared/items.ts';
import { RARITIES } from '../shared/magic/data.ts';
import { activeItems, chargesLeft } from '../shared/magic.ts';
import { en } from '../shared/i18n/en.ts';
import { equipOf } from '../shared/equip.ts';
import type { Character, GameState, Shop, Token } from '../shared/types.ts';

type Run = (type: string, args?: Record<string, unknown>) => string;
type Tool = { name: string; description: string; shape: z.ZodRawShape; fn: (a: any) => string };
type Find = (q: string) => Character | string;
type Pick = <T>(items: T[], query: string, id: (x: T) => string, name: (x: T) => string, what: string) => T | string;

const RARITY = z.enum(RARITIES as [string, ...string[]]);
/** One line about an item for the AI: type, rarity, attunement, price, numbers, charges, what it casts. */
export function itemLine(d: ItemDef, full = false) {
  const bits = [d.mtype || d.type, d.rarity, d.attune && (typeof d.attune === 'string' ? `attunement (${d.attune})` : 'attunement'), coinText(d.cost), d.dmg, d.plus && `+${d.plus}`, d.ac && `AC ${d.ac}`, d.heal && `heals ${d.heal}`,
    d.charges && `${d.charges.max} charges${d.charges.regain ? ` (+${d.charges.regain} at dawn)` : ''}`, d.spells?.length && `casts ${d.spells.map(s => s.key + (s.per ? ' 1/day' : s.cost === 0 ? ' at will' : '')).join(', ')}`].filter(Boolean);
  const text = full && en[`item.${d.key}.text`];
  return `${d.name}: ${bits.join(', ')}${text ? ` - ${text}` : ''}`;
}

const SLOT = z.enum(['head', 'cloak', 'body', 'hands', 'feet', 'amulet', 'ring1', 'ring2', 'main', 'off', 'ranged']);

export function shopTools({ run, st, findChar, pick }: { run: Run; st: () => GameState; findChar: Find; pick: Pick }): Tool[] {
  const piles = () => Object.values(st().scenes[st().activeScene]?.tokens || {}).filter(t => t.loot);
  const findShop = (q: string) => pick<Shop>(Object.values(st().shops || {}), q, s => s.id, s => s.name, 'shop');
  /** A character or a loot pile: its id for the actions. */
  const holder = (q: string): string | { id: string } => {
    const p = pick<Token>(piles(), q, t => t.id, t => t.name || 'Chest', 'loot pile');
    if (typeof p !== 'string') return { id: p.id };
    const c = findChar(q);
    return typeof c === 'string' ? `${c}; ${p}` : { id: c.id };
  };
  const ids = (names?: string[]) => {
    const out: string[] = [];
    for (const n of names || []) {
      const c = findChar(n);
      if (typeof c === 'string') return c;
      out.push(c.id);
    }
    return out;
  };
  const shopLine = (s: Shop) => `${s.name} (${s.id})${s.keeper ? `, keeper ${s.keeper}` : ''}, ${s.open ? 'OPEN' + (s.for?.length ? ` to ${s.for.map(id => st().characters[id]?.sheet.name).join(', ')}` : ' to all') : 'closed'}, prices x${s.mult}, buys at ${s.buyPct}%: ${s.stock.map(r => `${r.item}${r.qty >= 0 ? ` x${r.qty}` : ''}${r.price !== undefined ? ` @${r.price}gp` : ''}`).join(', ') || 'no stock'}`;

  /** grant_item: runs grantItem, then says what landed (the item line, slot, attunement, charges, what didn't work). */
  const grantSummary = (a: { char: string; item: string; qty?: number; equip?: boolean; attune?: boolean; charges?: number }) => {
    const c = findChar(a.char);
    if (typeof c === 'string') return c;
    const r = run('grantItem', { char: c.id, item: a.item, qty: a.qty, equip: a.equip, attune: a.attune, charges: a.charges });
    if (r.startsWith('Refused')) return r;
    let data: { item: string; catalog: boolean; notes: string[] } = { item: a.item, catalog: false, notes: [] };
    try {
      data = JSON.parse(r.split('\n').find(l => l.startsWith('{"item"')) || ''); // run(): log lines, then the action's data
    } catch {
      /* plain ok */
    }
    const ch = st().characters[c.id], def = data.catalog ? defOf(data.item) : undefined;
    const parts = [`${ch.sheet.name} gets ${a.qty || 1} x ${data.item}${data.catalog ? '' : ' (custom item, not in the list: the DM decides what it does)'}`];
    if (def) parts.push(itemLine(def));
    const eq = Object.entries(equipOf(ch.sheet)).find(([, v]) => v === data.item);
    if (eq) parts.push(`worn: ${eq[0]}, AC ${ch.sheet.ac}`);
    if (ch.sheet.attuned?.includes(data.item)) parts.push(`attuned (${ch.sheet.attuned.length}/3)`);
    if (def?.charges) parts.push(`${chargesLeft(ch, def)}/${def.charges.max} charges`);
    if (data.notes?.length) parts.push(data.notes.join(', '));
    return parts.join('; ');
  };

  return [
    {
      name: 'shop',
      description:
        'Create or edit a shop (matched by name; a new name makes a new one). stock: ["Potion of healing x3", "Torch"] or [{item, qty?: -1 = endless, price?: gp}] (item names from list_items; others need a price). ' +
        'mult = price multiplier (1 = PHB prices), buy_pct = what it pays when players sell (default 50). open=true opens the trade window for all PCs, or only for_chars; open=false closes it. ' +
        'The keeper is an NPC name; speak for them with say/talk. No arguments but name: shows the shop.',
      shape: {
        name: z.string(), keeper: z.string().optional(),
        stock: z.array(z.union([z.string(), z.object({ item: z.string(), qty: z.number().int().optional(), price: z.number().optional() })])).optional(),
        mult: z.number().optional(), buy_pct: z.number().optional(), open: z.boolean().optional(), for_chars: z.array(z.string()).optional(),
        add_magic: z.object({ rarity: RARITY, n: z.number().int().min(1).max(20).optional() }).optional().describe('stock n random magic items of a rarity (spell scrolls: stock "Spell scroll: <spell>" by name)'),
      },
      fn: a => {
        const f = ids(a.for_chars);
        if (typeof f === 'string') return f;
        const patch: Record<string, unknown> = { keeper: a.keeper, stock: a.stock, mult: a.mult, buyPct: a.buy_pct, addMagic: a.add_magic, ...(a.for_chars ? { for: f } : {}) };
        for (const k of Object.keys(patch)) if (patch[k] === undefined) delete patch[k];
        const found = Object.values(st().shops || {}).find(s => s.name.toLowerCase() === String(a.name).trim().toLowerCase());
        let id = found?.id, out: string[] = [];
        if (!found) {
          const r = run('shopCreate', { name: a.name, ...patch });
          if (r.startsWith('Refused')) return r;
          id = Object.values(st().shops || {}).find(s => s.name === String(a.name).trim().slice(0, 60))?.id;
        } else if (Object.keys(patch).length) {
          const r = run('shopUpdate', { shop: id, ...patch });
          if (r.startsWith('Refused')) return r;
        }
        if (a.open === true) out.push(run('shopOpen', { shop: id }));
        if (a.open === false) out.push(run('shopClose', { shop: id }));
        const sh = st().shops?.[id!];
        return [...out.filter(x => x !== 'ok'), sh ? shopLine(sh) : 'ok'].join('\n');
      },
    },
    {
      name: 'list_shops',
      description: 'Every shop with its stock, prices and whether it is open.',
      shape: {},
      fn: () => Object.values(st().shops || {}).map(shopLine).join('\n') || 'No shops (make one with shop).',
    },
    {
      name: 'list_items',
      description: "Search the item list: PHB weapons, armor, gear, tools, potions, ammo, and every DMG magic item plus Xanathar's common ones (rarity, attunement, charges, spells it casts). magic=true: magic items only; rarity filters; details=true adds the rules text (use it on a short list).",
      shape: {
        query: z.string().optional().describe('part of a name (English or German) or a type: weapon, armor, potion, tool, gear, ammo, ring, rod, staff, wand, wondrous, scroll'),
        magic: z.boolean().optional(), rarity: RARITY.optional(), details: z.boolean().optional(),
      },
      fn: a => {
        const q = String(a.query || '').toLowerCase();
        const list = ITEM_LIST.filter(d => (!q || d.name.toLowerCase().includes(q) || d.de.toLowerCase().includes(q) || d.type === q || d.mtype === q) && (!a.magic || d.rarity) && (!a.rarity || d.rarity === a.rarity));
        if (a.magic || a.rarity || a.details) return list.slice(0, 80).map(d => itemLine(d, a.details)).join('\n') + (list.length > 80 ? `\n... ${list.length - 80} more` : '') || 'No such item';
        return list.slice(0, 80).map(d => `${d.name}: ${d.type}, ${coinText(d.cost)}, ${d.wt} lb${d.dmg ? `, ${d.dmg}` : ''}${d.ac ? `, AC ${d.ac}` : ''}${d.heal ? `, heals ${d.heal}` : ''}${d.props?.length ? ` (${d.props.join(', ')})` : ''}`).join('\n') + (list.length > 80 ? `\n... ${list.length - 80} more` : '') || 'No such item';
      },
    },
    {
      name: 'give_item',
      description: 'Give items: to a character or loot pile (name), from nowhere (loot, rewards; any item name, catalog names get prices/icons) or from a character (from=name). take=true removes them instead (from `to`).',
      shape: { to: z.string(), item: z.string(), qty: z.number().int().optional(), from: z.string().optional(), take: z.boolean().optional() },
      fn: a => {
        const to = holder(a.to);
        if (typeof to === 'string') return to;
        if (a.take) return run('takeItem', { from: to.id, item: a.item, qty: a.qty });
        const from = a.from ? holder(a.from) : undefined;
        if (typeof from === 'string') return from;
        return run('giveItem', { to: to.id, item: a.item, qty: a.qty, ...(from ? { from: from.id } : {}) });
      },
    },
    {
      name: 'grant_item',
      description: 'Give a character ANY item from nowhere (rewards, loot, a quest item): catalog or magic item by key or name, matched loosely ("flame tongue", "wand of fireball"), or a custom name kept as written. qty (default 1); equip=true puts it on / in hand; attune=true attunes it (max 3, class limits); charges = charges left (wands, staffs, rings). Replies what landed. Take it back with ungrant_item.',
      shape: { char: z.string().describe('character id or name, or its token'), item: z.string(), qty: z.number().int().min(1).max(9999).optional(), equip: z.boolean().optional(), attune: z.boolean().optional(), charges: z.number().int().min(0).optional() },
      fn: a => grantSummary(a),
    },
    {
      name: 'ungrant_item',
      description: 'Take items away from a character again (qty, default 1): the item vanishes (to move it somewhere, use give_item).',
      shape: { char: z.string(), item: z.string(), qty: z.number().int().min(1).optional() },
      fn: a => {
        const c = findChar(a.char);
        if (typeof c === 'string') return c;
        const r = run('ungrantItem', { char: c.id, item: a.item, qty: a.qty });
        return r.startsWith('Refused') ? r : `${c.sheet.name} has: ${st().characters[c.id].sheet.inventory.join(', ') || 'nothing'}`;
      },
    },
    {
      name: 'attune',
      description: 'Attune a character to a magic item in its bag (end=true ends it). Max 3 attuned items; out of a fight. Most rings, cloaks, staffs and wands only work attuned.',
      shape: { char: z.string(), item: z.string(), end: z.boolean().optional() },
      fn: a => {
        const c = findChar(a.char);
        if (typeof c === 'string') return c;
        const r = run('attune', { char: c.id, item: a.item, on: !a.end });
        return r.startsWith('Refused') ? r : `${c.sheet.name} is attuned to: ${st().characters[c.id].sheet.attuned?.join(', ') || 'nothing'}`;
      },
    },
    {
      name: 'give_gold',
      description: 'Gold in gp (decimals = silver/copper: 0.5 = 5 sp) to a character or loot pile, from nowhere or from=character; a negative amount takes it away. split=true splits the amount evenly among the party PCs instead (`to` is then ignored; from=pile splits that pile\'s gold).',
      shape: { to: z.string().optional(), amount: z.number().optional(), from: z.string().optional(), split: z.boolean().optional() },
      fn: a => {
        const from = a.from ? holder(a.from) : undefined;
        if (typeof from === 'string') return from;
        if (a.split) return run('splitGold', { amount: a.amount, ...(from ? { from: from.id } : {}) });
        if (!a.to || !a.amount) return 'Give to and amount';
        const to = holder(a.to);
        if (typeof to === 'string') return to;
        if (a.amount < 0) return run('takeGold', { from: to.id, amount: -a.amount });
        return run('giveGold', { to: to.id, amount: a.amount, ...(from ? { from: from.id } : {}) });
      },
    },
    {
      name: 'loot_pile',
      description: 'Put a loot pile (chest, bag, corpse...) at square x,y (a 1 ft cell on a fine-grid scene) with items and gold; players next to it open it and take things. On the square of a container object (a crate or barrel from place_object, see list_objects) the loot goes into it instead. hidden=true until revealed (reveal tool). Without x/y: lists the piles and their contents.',
      shape: { x: z.number().int().optional(), y: z.number().int().optional(), name: z.string().optional(), items: z.array(z.string()).optional(), gold: z.number().optional(), hidden: z.boolean().optional() },
      fn: a => {
        if (a.x === undefined || a.y === undefined) return piles().map(p => `${p.name} (${p.id}) at (${p.x},${p.y})${p.hidden ? ' HIDDEN' : ''}: ${p.loot!.items.join(', ') || 'no items'}; ${coinText(p.loot!.gold)}`).join('\n') || 'No loot piles';
        return run('lootPile', { x: a.x, y: a.y, name: a.name, items: a.items, gold: a.gold, hidden: a.hidden });
      },
    },
    {
      name: 'equip',
      description: "Put an item from a character's bag on (slot optional: head, cloak, body, hands, feet, amulet, ring1, ring2, main, off, ranged), or take a slot off (unequip=true). Recomputes AC and the weapon attacks. No item: shows what the character wears.",
      shape: { char: z.string(), item: z.string().optional(), slot: SLOT.optional(), unequip: z.boolean().optional() },
      fn: a => {
        const c = findChar(a.char);
        if (typeof c === 'string') return c;
        if (a.unequip) {
          const slot = a.slot || Object.entries(equipOf(c.sheet)).find(([, v]) => a.item && v && defOf(v)?.key === defOf(a.item)?.key)?.[0];
          if (!slot) return 'Which slot?';
          return run('unequip', { char: c.id, slot });
        }
        if (!a.item) {
          const magic = activeItems(c.sheet).map(([n, d]) => `${n}${d.charges ? ` (${chargesLeft(c, d)}/${d.charges.max} charges)` : ''}`);
          return `${c.sheet.name} wears: ${Object.entries(equipOf(c.sheet)).map(([k, v]) => `${k}: ${v}`).join(', ') || 'nothing'}; AC ${c.sheet.ac}; attuned (${c.sheet.attuned?.length || 0}/3): ${c.sheet.attuned?.join(', ') || 'nothing'}; magic items working: ${magic.join(', ') || 'none'}; bag: ${c.sheet.inventory.join(', ')}; ${coinText(c.sheet.gold || 0)}`;
        }
        return run('equip', { char: c.id, item: a.item, slot: a.slot });
      },
    },
  ];
}
