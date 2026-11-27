// Shops, loot and items: the DM (or the AI) sets up shops and opens them to players, who buy and sell in
// the trade window; loot piles are chest/bag markers on the map that players next to them take from; items
// and gold move between creatures; equipment goes on and off (shared/equip.ts); potions are drunk
// (server/rules/items.ts, through `use`). Every change is an ordinary action, so the DM can undo it.
import { msg } from '../shared/i18n/index.ts';
import { addItem, cp, coinText, defOf, findItem, findLine, ITEM_LIST, ITEMS, matchItem, parseLine, takeItem, valueOf, SLOTS, type Rarity, type Slot } from '../shared/items.ts';
import { chargesLeft } from '../shared/magic.ts';
import { attune } from './rules/items.ts';
import { dropMissing, equipItem, equipOf, slotFor } from '../shared/equip.ts';
import type { Character, GameState, Id, Shop, Token } from '../shared/types.ts';
import { controls, isDmSide, newId, refuse, scene, tokenOf, tokenOfChar, type Ctx, type Handler } from './table.ts';
import { adjFt, gap } from './rules/core.ts';
import { isFine, sizeCells } from '../shared/grid.ts';
import { freeSpot } from '../shared/scenes.ts';
import { blockingWalls } from '../shared/collision.ts';
import { pileMarker } from '../shared/markers.ts';

/** Something that holds items and gold: a character or a loot pile (a marker token with `loot`). */
interface Holder {
  name: string;
  inv: string[];
  gold(): number;
  setGold(gp: number): void;
  char?: Character;
  pile?: Token;
}

function holderOf(s: GameState, id: unknown): Holder | undefined {
  const key = String(id ?? '');
  const tok = tokenOf(s, key);
  const c = s.characters[key] || (tok?.charId ? s.characters[tok.charId] : undefined);
  if (c) return { name: c.sheet.name, inv: c.sheet.inventory, gold: () => c.sheet.gold || 0, setGold: g => void (c.sheet.gold = cp(g)), char: c };
  if (tok?.loot) {
    const l = tok.loot;
    return { name: tok.name || 'Loot', inv: l.items, gold: () => l.gold || 0, setGold: g => void (l.gold = cp(g)), pile: tok };
  }
}

/** A loot pile with nothing left (the last item or coin taken) leaves the map; a character never does. */
function clearIfEmpty(s: GameState, h: Holder | undefined) {
  const p = h?.pile;
  if (!p?.loot || p.prop || p.loot.items.length || p.loot.gold > 0) return; // a container object stays, empty
  for (const sc of Object.values(s.scenes)) if (sc.tokens[p.id] === p) delete sc.tokens[p.id];
}

const qtyOf = (q: unknown) => (q === undefined ? 1 : Math.floor(Number(q)));
const shopOf = (s: GameState, id: unknown) => s.shops?.[String(id ?? '')];
const tokOf = (s: GameState, h: Holder) => h.pile || (h.char && tokenOfChar(s, h.char.id));
/** Within 5 ft of each other on the map (loot piles are taken from next to them). */
function near(s: GameState, a: Holder, b: Holder) {
  const ta = tokOf(s, a), tb = tokOf(s, b);
  return !!ta && !!tb && gap(s, ta, tb) <= adjFt(s);
}
/** Is this shop open to this character? */
export const shopOpenTo = (sh: Shop, charId: Id) => sh.open && (!sh.for?.length || sh.for.includes(charId));
/** Price of one stock row in gp (the shop's multiplier applied, whole copper, at least 1 cp). */
export const buyPrice = (sh: Shop, row: Shop['stock'][number]) => Math.max(0.01, cp((row.price ?? valueOf(row.item)) * (sh.mult || 1)));
/** What the shop pays for one of an inventory line (0 = it won't buy it). */
export const sellPrice = (sh: Shop, line: string) => cp((valueOf(line) * (sh.buyPct ?? 50)) / 100);

/** A stock list from loose input: [{item, qty?, price?}] or ["Rope", "Potion of healing x3"]; names resolve to catalog names. */
function cleanStock(list: unknown): Shop['stock'] | string {
  if (!Array.isArray(list)) return 'stock is a list of {item, qty, price}';
  const out: Shop['stock'] = [];
  for (const x of list) {
    const o = typeof x === 'string' ? { item: parseLine(x).name, qty: parseLine(x).name === x.trim() ? undefined : parseLine(x).n } : (x as { item?: unknown; qty?: unknown; price?: unknown });
    const name = String(o?.item ?? '').trim();
    if (!name) return 'Every stock row needs an item';
    const d = ITEMS[name] || defOf(name);
    const row: Shop['stock'][number] = { item: d && (ITEMS[name] || d.name.toLowerCase() === name.toLowerCase()) ? d.name : name, qty: o.qty === undefined ? -1 : Math.floor(Number(o.qty)) };
    if (!Number.isFinite(row.qty)) return `Bad quantity for ${name}`;
    if (o.price !== undefined && o.price !== null && o.price !== '') {
      const p = Number(o.price);
      if (!(p >= 0)) return `Bad price for ${name}`;
      row.price = cp(p);
    } else if (!d) return `"${name}" is not in the item list: give it a price`;
    out.push(row);
  }
  return out;
}

function shopPatch(sh: Shop, a: Record<string, unknown>): string | void {
  if (a.name !== undefined) sh.name = String(a.name).trim().slice(0, 60) || sh.name;
  if (a.keeper !== undefined) sh.keeper = String(a.keeper).trim().slice(0, 60) || undefined;
  if (a.mult !== undefined) {
    if (!(Number(a.mult) > 0 && Number(a.mult) <= 10)) return 'mult is between 0 and 10';
    sh.mult = Number(a.mult);
  }
  if (a.buyPct !== undefined) {
    if (!(Number(a.buyPct) >= 0 && Number(a.buyPct) <= 100)) return 'buyPct is 0 to 100';
    sh.buyPct = Number(a.buyPct);
  }
  if (a.stock !== undefined) {
    const st = cleanStock(a.stock);
    if (typeof st === 'string') return st;
    sh.stock = st;
  }
  if (a.for !== undefined) sh.for = Array.isArray(a.for) && a.for.length ? a.for.map(String) : undefined;
}

/** Stocks a shop with n random magic items of a rarity (`addMagic: {rarity, n}`); spell scrolls need a spell, so
 *  they are left out (stock "Spell scroll: Fireball" by name). */
function addMagic(ctx: Ctx, sh: Shop, x: unknown): string | void {
  if (x === undefined || x === null) return;
  const { rarity, n } = x as { rarity?: Rarity; n?: number };
  const pool = ITEM_LIST.filter(d => d.rarity === rarity && d.scroll === undefined && !d.key.startsWith('experimental-elixir') && !sh.stock.some(r => r.item === d.name)); // an Alchemist's elixirs aren't for sale
  if (!rarity || !pool.length) return 'addMagic: rarity is common, uncommon, rare, very rare, legendary or artifact';
  const k = Math.max(1, Math.min(20, Math.floor(Number(n) || 1)));
  for (let i = 0; i < k && pool.length; i++) sh.stock.push({ item: pool.splice(ctx.rng(pool.length) - 1, 1)[0].name, qty: 1 });
}

/** The shop and character of a buy/sell, checked: the player controls the character, the shop is open to it. */
function trade(ctx: Ctx, a: { shop: Id; char: Id }): { sh: Shop; c: Character } | string {
  const sh = shopOf(ctx.state, a.shop);
  if (!sh) return refuse('err.noShop');
  const c = ctx.state.characters[a.char];
  if (!c) return refuse('err.noChar');
  if (!controls(ctx, c.id)) return refuse('err.notYourChar');
  if (!isDmSide(ctx.actor) && !shopOpenTo(sh, c.id)) return refuse('err.shopClosed', { shop: sh.name });
  return { sh, c };
}

/** Moves n of inventory line i from one holder to another; the item's name, or a refusal. */
function move(from: Holder, to: Holder, item: unknown, n: number): string | { item: string } {
  if (!(n >= 1)) return refuse('err.badQty');
  const i = findLine(from.inv, item);
  if (i < 0) return refuse('err.noItem', { item: String(item ?? '') });
  const name = parseLine(from.inv[i]).name;
  if (!takeItem(from.inv, i, n)) return refuse('err.notEnough', { item: name });
  addItem(to.inv, name, n);
  if (from.char) dropMissing(from.char);
  return { item: name };
}

function moveGold(from: Holder | undefined, to: Holder | undefined, amount: unknown): string | number {
  const g = cp(Number(amount));
  if (!(g > 0)) return refuse('err.badQty');
  if (from) {
    if (from.gold() < g - 1e-9) return refuse('err.noGold', { need: coinText(g), have: coinText(from.gold()) });
    from.setGold(from.gold() - g);
  }
  to?.setGold(to.gold() + g);
  return g;
}

/** The first free square next to a token (no wall, no other token), else its own square. */
export function besides(s: GameState, t: Token): [number, number] {
  const sc = scene(s), walls = new Set(blockingWalls(sc)); // walls and closed doors
  if (isFine(sc.grid)) {
    const p = freeSpot(sc, t.x + t.size, t.y, sizeCells(1, sc.grid), 0, t.id);
    return p ? [p.x, p.y] : [Math.round(t.x), Math.round(t.y)];
  }
  const taken = new Set(Object.values(sc.tokens).map(k => `${Math.round(k.x)},${Math.round(k.y)}`));
  for (const [dx, dy] of [[1, 0], [0, 1], [-1, 0], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1]]) {
    const x = Math.round(t.x) + dx, y = Math.round(t.y) + dy, k = `${x},${y}`;
    if (x >= 0 && y >= 0 && x < sc.grid.cols && y < sc.grid.rows && !walls.has(k) && !taken.has(k)) return [x, y];
  }
  return [Math.round(t.x), Math.round(t.y)];
}

/** A new loot pile token; its picture is the marker for its name (shared/markers.ts) unless `pic` is given. */
export function newPile(s: GameState, x: number, y: number, name: string, hidden?: boolean, pic = pileMarker(name)): Token {
  const id = newId('t');
  const t: Token = { id, name, x, y, size: sizeCells(1, scene(s).grid), pic, loot: { items: [], gold: 0 }, ...(hidden ? { hidden: true } : {}) };
  scene(s).tokens[id] = t;
  return t;
}

export const shopHandlers: Record<string, Handler> = {
  shopCreate(ctx, a: { name: string; keeper?: string; stock?: unknown; mult?: number; buyPct?: number; open?: boolean; for?: Id[] }) {
    if (!isDmSide(ctx.actor)) return 'Only the DM makes shops';
    const id = newId('shop');
    const sh: Shop = { id, name: String(a.name || '').trim().slice(0, 60) || 'Shop', stock: [], mult: 1, buyPct: 50, open: false };
    const r = shopPatch(sh, { ...a, name: undefined });
    if (r) return r;
    const m = addMagic(ctx, sh, (a as { addMagic?: unknown }).addMagic);
    if (m) return m;
    (ctx.state.shops ??= {})[id] = sh;
    if (a.open) shopHandlers.shopOpen(ctx, { shop: id });
    return { data: { id } };
  },

  shopUpdate(ctx, a: { shop: Id } & Record<string, unknown>) {
    if (!isDmSide(ctx.actor)) return 'Only the DM edits shops';
    const sh = shopOf(ctx.state, a.shop);
    if (!sh) return 'No such shop';
    return shopPatch(sh, a) || addMagic(ctx, sh, a.addMagic);
  },

  /** Opens a shop to everyone, or to the listed characters (`for`). */
  shopOpen(ctx, a: { shop: Id; for?: Id[] }) {
    if (!isDmSide(ctx.actor)) return 'Only the DM opens shops';
    const sh = shopOf(ctx.state, a.shop);
    if (!sh) return 'No such shop';
    if (a.for !== undefined) shopPatch(sh, { for: a.for });
    if (sh.for?.some(id => !ctx.state.characters[id])) return 'No such character in for';
    sh.open = true;
    ctx.log('sys', msg('log.shopOpen', { shop: sh.name }));
  },

  shopClose(ctx, a: { shop: Id }) {
    if (!isDmSide(ctx.actor)) return 'Only the DM closes shops';
    const sh = shopOf(ctx.state, a.shop);
    if (!sh) return 'No such shop';
    if (!sh.open) return;
    sh.open = false;
    ctx.log('sys', msg('log.shopClose', { shop: sh.name }));
  },

  shopRemove(ctx, a: { shop: Id }) {
    if (!isDmSide(ctx.actor)) return 'Only the DM removes shops';
    if (!shopOf(ctx.state, a.shop)) return 'No such shop';
    delete ctx.state.shops![a.shop];
  },

  /** Buys `qty` of stock row `item` (index or name): gold down, stock down, bag up. */
  buy(ctx, a: { shop: Id; char: Id; item: unknown; qty?: number }) {
    const tr = trade(ctx, a);
    if (typeof tr === 'string') return tr;
    const { sh, c } = tr;
    const n = qtyOf(a.qty);
    if (!(n >= 1 && n <= 999)) return refuse('err.badQty');
    const q = String(a.item ?? '').trim().toLowerCase();
    const row = /^\d+$/.test(q) ? sh.stock[+q] : sh.stock.find(r => r.item.toLowerCase() === q) || sh.stock.find(r => r.item.toLowerCase().includes(q) || defOf(r.item)?.key === defOf(q)?.key);
    if (!q || !row) return refuse('err.notInStock', { item: String(a.item ?? '') });
    if (row.qty >= 0 && row.qty < n) return refuse('err.noStock', { item: row.item, n: row.qty });
    const price = cp(buyPrice(sh, row) * n);
    const me = holderOf(ctx.state, c.id)!;
    const paid = moveGold(me, undefined, price);
    if (typeof paid === 'string') return paid;
    if (row.qty >= 0) row.qty -= n;
    addItem(c.sheet.inventory, row.item, n);
    ctx.log('act', msg('log.buy', { name: c.sheet.name, n, item: row.item, price: coinText(price), shop: sh.name }));
    return { data: { item: row.item, n, price, gold: c.sheet.gold } };
  },

  /** Sells `qty` of inventory line `item` (index or name) for buyPct % of its value; the shop stocks it. */
  sell(ctx, a: { shop: Id; char: Id; item: unknown; qty?: number }) {
    const tr = trade(ctx, a);
    if (typeof tr === 'string') return tr;
    const { sh, c } = tr;
    const n = qtyOf(a.qty);
    const i = findLine(c.sheet.inventory, a.item);
    if (i < 0) return refuse('err.noItem', { item: String(a.item ?? '') });
    const line = c.sheet.inventory[i];
    const each = sellPrice(sh, line);
    if (!each) return refuse('err.shopWontBuy', { shop: sh.name, item: parseLine(line).name });
    const name = parseLine(line).name;
    if (!(n >= 1) || !takeItem(c.sheet.inventory, i, n)) return refuse('err.notEnough', { item: name });
    dropMissing(c);
    const price = cp(each * n);
    c.sheet.gold = cp((c.sheet.gold || 0) + price);
    const d = defOf(name);
    const stockName = d && d.name.toLowerCase() === name.toLowerCase() ? d.name : name;
    const row = sh.stock.find(r => r.item.toLowerCase() === stockName.toLowerCase());
    if (row) row.qty >= 0 && (row.qty += n);
    else sh.stock.push({ item: stockName, qty: n, ...(d ? {} : { price: valueOf(name) }) });
    ctx.log('act', msg('log.sell', { name: c.sheet.name, n, item: name, price: coinText(price), shop: sh.name }));
    return { data: { item: name, n, price, gold: c.sheet.gold } };
  },

  /** Gives `qty` of an item to a character or a loot pile (`to`: character or token id). From nowhere: the DM
   *  (any item name); `from` a character: its controller, to any PC. */
  giveItem(ctx, a: { to: Id; item: string | number; qty?: number; from?: Id }) {
    const s = ctx.state;
    const to = holderOf(s, a.to);
    if (!to) return refuse('err.noChar');
    const n = qtyOf(a.qty);
    if (a.from === undefined) {
      if (!isDmSide(ctx.actor)) return refuse('err.notAllowed');
      const name = parseLine(String(a.item ?? '')).name.trim();
      if (!name || !(n >= 1 && n <= 9999)) return refuse('err.badQty');
      const d = ITEMS[name] || (defOf(name)?.name.toLowerCase() === name.toLowerCase() ? defOf(name) : undefined);
      addItem(to.inv, d ? d.name : name, n);
      ctx.log('act', msg('log.gets', { name: to.name, n, item: d ? d.name : name }), { secret: !!to.pile?.hidden });
      return;
    }
    const from = holderOf(s, a.from);
    if (!from?.char) return refuse('err.noChar');
    if (!controls(ctx, from.char.id)) return refuse('err.notYourChar');
    if (!isDmSide(ctx.actor) && to.char?.kind !== 'pc') return refuse('err.notParty');
    if (from.char === to.char) return refuse('err.badQty');
    const r = move(from, to, a.item, n);
    if (typeof r === 'string') return r;
    ctx.log('act', msg('log.give', { from: from.name, to: to.name, n, item: r.item }));
  },

  /** Takes `qty` of an item out of a character or pile. `to` a character: into its bag (players: from a loot
   *  pile next to them); no `to`: the DM removes it. */
  takeItem(ctx, a: { from: Id; item: string | number; qty?: number; to?: Id }) {
    const s = ctx.state;
    const from = holderOf(s, a.from);
    if (!from) return refuse('err.noPile');
    const n = qtyOf(a.qty);
    if (a.to === undefined) {
      if (!isDmSide(ctx.actor)) return refuse('err.notAllowed');
      const i = findLine(from.inv, a.item);
      if (i < 0) return refuse('err.noItem', { item: String(a.item ?? '') });
      const name = parseLine(from.inv[i]).name;
      if (!(n >= 1) || !takeItem(from.inv, i, n)) return refuse('err.notEnough', { item: name });
      if (from.char) dropMissing(from.char);
      ctx.log('act', msg('log.loses', { name: from.name, n, item: name }));
      clearIfEmpty(s, from);
      return;
    }
    const to = holderOf(s, a.to);
    if (!to?.char) return refuse('err.noChar');
    if (!controls(ctx, to.char.id)) return refuse('err.notYourChar');
    if (!isDmSide(ctx.actor)) {
      if (!from.pile) return refuse('err.noPile');
      if (from.pile.hidden || !near(s, from, to)) return refuse('err.tooFarLoot', { pile: from.name });
    }
    const r = move(from, to, a.item, n);
    if (typeof r === 'string') return r;
    ctx.log('act', msg('log.loot', { name: to.name, n, item: r.item, pile: from.name }));
    // a thrown weapon picked up goes back in hand when that hand is free (shared/gear.ts)
    const d = from.pile?.loot?.thrown ? defOf(r.item) : undefined;
    const slot = d?.type === 'weapon' ? slotFor(equipOf(to.char.sheet), d) : undefined;
    if (slot && slot !== 'off' && !equipOf(to.char.sheet)[slot] && !equipItem(to.char, slot, r.item)) ctx.log('act', msg('log.equip', { name: to.name, item: r.item }));
    clearIfEmpty(s, from);
  },

  /** Gold (gp, decimals = sp/cp) to a character or pile: from nowhere (DM) or from a character (its controller). */
  giveGold(ctx, a: { to: Id; amount: number; from?: Id }) {
    const s = ctx.state;
    const to = holderOf(s, a.to);
    if (!to) return refuse('err.noChar');
    let from: Holder | undefined;
    if (a.from === undefined) {
      if (!isDmSide(ctx.actor)) return refuse('err.notAllowed');
    } else {
      from = holderOf(s, a.from);
      if (!from?.char) return refuse('err.noChar');
      if (!controls(ctx, from.char.id)) return refuse('err.notYourChar');
      if (!isDmSide(ctx.actor) && to.char?.kind !== 'pc') return refuse('err.notParty');
    }
    const g = moveGold(from, to, a.amount);
    if (typeof g === 'string') return g;
    ctx.log('act', from ? msg('log.giveGold', { from: from.name, to: to.name, amount: coinText(g) }) : msg('log.getsGold', { name: to.name, amount: coinText(g) }), { secret: !from && !!to.pile?.hidden });
  },

  /** Gold out of a character or pile: into a character's purse (players: from a pile next to them), or gone (DM).
   *  amount 'all' (or none) takes everything. */
  takeGold(ctx, a: { from: Id; amount?: number | 'all'; to?: Id }) {
    const s = ctx.state;
    const from = holderOf(s, a.from);
    if (!from) return refuse('err.noPile');
    const amount = a.amount === undefined || a.amount === 'all' ? from.gold() : a.amount;
    let to: Holder | undefined;
    if (a.to === undefined) {
      if (!isDmSide(ctx.actor)) return refuse('err.notAllowed');
    } else {
      to = holderOf(s, a.to);
      if (!to?.char) return refuse('err.noChar');
      if (!controls(ctx, to.char.id)) return refuse('err.notYourChar');
      if (!isDmSide(ctx.actor) && (!from.pile || from.pile.hidden || !near(s, from, to))) return refuse('err.tooFarLoot', { pile: from.name });
    }
    const g = moveGold(from, to, amount);
    if (typeof g === 'string') return g;
    ctx.log('act', to ? msg('log.lootGold', { name: to.name, amount: coinText(g), pile: from.name }) : msg('log.losesGold', { name: from.name, amount: coinText(g) }));
    clearIfEmpty(s, from);
  },

  /** Splits gold evenly among the party's PCs (or `chars`), in copper; the odd coppers go to the first ones.
   *  From nowhere, or `from` a loot pile / character (all of its gold when no amount). DM only. */
  splitGold(ctx, a: { amount?: number; from?: Id; chars?: Id[] }) {
    if (!isDmSide(ctx.actor)) return refuse('err.notAllowed');
    const s = ctx.state;
    const pcs = a.chars?.length ? a.chars.map(id => s.characters[id]) : Object.values(s.characters).filter(c => c.kind === 'pc' && c.side === 'party' && !c.conditions.includes('dead')); // the dead get no share
    if (!pcs.length || pcs.some(c => !c)) return 'No party to split between';
    const from = a.from === undefined ? undefined : holderOf(s, a.from);
    if (a.from !== undefined && !from) return 'No such pile or character';
    const total = cp(a.amount === undefined ? from?.gold() || 0 : Number(a.amount));
    if (!(total > 0)) return refuse('err.badQty');
    if (from) {
      if (from.gold() < total - 1e-9) return refuse('err.noGold', { need: coinText(total), have: coinText(from.gold()) });
      from.setGold(from.gold() - total);
    }
    const copper = Math.round(total * 100), each = Math.floor(copper / pcs.length);
    pcs.forEach((c, i) => (c.sheet.gold = cp((c.sheet.gold || 0) + (each + (i < copper % pcs.length ? 1 : 0)) / 100)));
    ctx.log('act', msg('log.split', { amount: coinText(total), each: coinText(each / 100), n: pcs.length }));
    clearIfEmpty(s, from);
    return { data: { each: each / 100 } };
  },

  /** A loot pile (chest/bag marker) at a square, with items and gold. Hidden piles show up on reveal. */
  lootPile(ctx, a: { x: number; y: number; name?: string; items?: string[]; gold?: number; hidden?: boolean; pic?: string }) {
    if (!isDmSide(ctx.actor)) return 'Only the DM places loot';
    const sc = scene(ctx.state);
    if (!sc) return 'No scene';
    const x = Math.round(Number(a.x)), y = Math.round(Number(a.y));
    if (!(x >= 0 && y >= 0 && x < sc.grid.cols && y < sc.grid.rows)) return refuse('err.offMap');
    // a container object on that square (a crate, a barrel) gets the loot instead of a new pile
    const box = Object.values(sc.tokens).find(k => k.prop?.container && k.x === x && k.y === y);
    if (box) box.loot ??= { items: [], gold: 0 };
    // pic: a catalog picture for a new pile (a slain monster's remains); else the marker for its name
    const pic = typeof a.pic === 'string' && /^\/assets\/objects\/[\w-]+\.png$/.test(a.pic) ? a.pic : undefined;
    const pileName = String(a.name || '').trim().slice(0, 40) || 'Chest';
    const t = box || newPile(ctx.state, x, y, pileName, a.hidden, pic || pileMarker(pileName));
    for (const it of Array.isArray(a.items) ? a.items : []) {
      const { name, n } = parseLine(String(it));
      if (name.trim()) addItem(t.loot!.items, name.trim(), n);
    }
    if (a.gold) t.loot!.gold = (box ? t.loot!.gold : 0) + Math.max(0, cp(Number(a.gold) || 0));
    if (!a.hidden) ctx.log('act', msg('log.pile', { pile: t.name! }));
    return { data: { token: t.id } };
  },

  /** Drops items from a character's bag onto a loot pile next to it (a new bag when there is none). */
  dropItem(ctx, a: { char: Id; item: string | number; qty?: number; pile?: Id }) {
    const s = ctx.state;
    const me = holderOf(s, a.char);
    if (!me?.char) return refuse('err.noChar');
    if (!controls(ctx, me.char.id)) return refuse('err.notYourChar');
    const tok = tokOf(s, me);
    if (!tok) return refuse('err.notOnMap', { name: me.name });
    let pile = a.pile ? holderOf(s, a.pile) : undefined;
    if (a.pile && (!pile?.pile || !near(s, me, pile))) return refuse('err.tooFarLoot', { pile: pile?.name || String(a.pile) });
    pile ??= Object.values(scene(s).tokens).filter(t => t.loot && !t.hidden).map(t => holderOf(s, t.id)!).find(h => near(s, me, h));
    if (!pile) {
      const [x, y] = besides(s, tok);
      pile = holderOf(s, newPile(s, x, y, 'Bag').id)!;
    }
    const r = move(me, pile, a.item, qtyOf(a.qty));
    if (typeof r === 'string') return r;
    ctx.log('act', msg('log.drop', { name: me.name, item: r.item, pile: pile.name }));
    return { data: { pile: pile.pile!.id } };
  },

  /** DM: gives a character any item (catalog or magic item matched loosely, else the name as written), and
   *  optionally puts it on, attunes it and sets its charges. What doesn't work (attunement full, no slot) is
   *  reported in `notes`; the item still lands. */
  grantItem(ctx, a: { char: Id; item: string; qty?: number; equip?: boolean; attune?: boolean; charges?: number }) {
    if (!isDmSide(ctx.actor)) return refuse('err.notAllowed');
    const c = ctx.state.characters[a.char];
    if (!c) return refuse('err.noChar');
    const typed = parseLine(String(a.item ?? '')).name.trim().slice(0, 80);
    const n = qtyOf(a.qty);
    if (!typed || !(n >= 1 && n <= 9999)) return refuse('err.badQty');
    const m = matchItem(typed), loose = findItem(typed)?.def;
    // a name that adds to a catalog name stays as typed: "Ring of resistance (fire)", "Spell scroll: Fireball"
    const d = m ?? (loose && typed.toLowerCase().includes(loose.name.toLowerCase()) ? loose : undefined);
    const nm = m ? m.name : typed;
    addItem(c.sheet.inventory, nm, n);
    ctx.log('act', msg('log.gets', { name: c.sheet.name, n, item: nm }));
    const notes: string[] = [];
    if (a.equip) {
      const r = equipItem(c, undefined, nm);
      if (r) notes.push(`not equipped (${r})`);
    }
    if (a.attune) {
      const r = attune(c, nm, true);
      if (typeof r === 'string') notes.push(`not attuned (${r})`);
      else ctx.log('act', msg('log.attune', { name: c.sheet.name, _item: d ? `item.${d.key}` : '' }));
    }
    if (a.charges !== undefined) {
      if (!d?.charges) notes.push('it has no charges');
      else {
        const left = Math.max(0, Math.min(d.charges.max, Math.round(Number(a.charges))));
        if (left === d.charges.max) delete c.resources?.[`chg:${d.key}`];
        else (c.resources ??= {})[`chg:${d.key}`] = d.charges.max - left;
      }
    }
    return { data: { item: nm, key: d?.key, n, catalog: !!d, notes, ...(d?.charges ? { charges: chargesLeft(c, d) } : {}) } };
  },

  /** DM: takes items away from a character again (the grant's undo; same as takeItem without `to`). */
  ungrantItem(ctx, a: { char: Id; item: string; qty?: number }) {
    return shopHandlers.takeItem(ctx, { from: a.char, item: a.item, qty: a.qty });
  },

  /** Attunes a creature to a magic item in its bag (on: false ends it). Out of a fight (a short rest's hour);
   *  the DM any time. At most 3 items; class / caster / race limits checked. */
  attune(ctx, a: { char: Id; item: string | number; on?: boolean }) {
    const c = ctx.state.characters[a.char];
    if (!c) return refuse('err.noChar');
    if (!controls(ctx, c.id)) return refuse('err.notYourChar');
    const on = a.on !== false;
    if (on && ctx.state.combat && !isDmSide(ctx.actor)) return refuse('err.attuneFight');
    const r = attune(c, a.item, on);
    if (typeof r === 'string') return r;
    const d = defOf(r.name);
    ctx.log('act', msg(on ? 'log.attune' : 'log.unattune', { name: c.sheet.name, _item: `item.${d?.key}` }), { secret: c.kind === 'npc' });
    return { data: { attuned: c.sheet.attuned || [] } };
  },

  /** Puts an inventory item on (slot: head, cloak, body, hands, feet, amulet, ring1, ring2, main, off, ranged;
   *  default the first that fits). Out of a fight, or on the creature's own turn (shortcut: no don/doff times). */
  equip(ctx, a: { char: Id; item: string | number; slot?: Slot }) {
    const c = ctx.state.characters[a.char];
    if (!c) return refuse('err.noChar');
    if (!controls(ctx, c.id)) return refuse('err.notYourChar');
    if (a.slot !== undefined && !SLOTS.includes(a.slot)) return refuse('err.noEquipSlot');
    const r = equipItem(c, a.slot, a.item);
    if (r) return refuse(r);
    const i = findLine(c.sheet.inventory, a.item);
    ctx.log('act', msg('log.equip', { name: c.sheet.name, item: parseLine(c.sheet.inventory[i]).name }), { secret: c.kind === 'npc' });
    return { data: { ac: c.sheet.ac, attacks: c.sheet.attacks.map(x => `${x.name} ${x.bonus >= 0 ? '+' : ''}${x.bonus} ${x.damage}${x.hand ? ' (off hand)' : ''}`) } };
  },

  unequip(ctx, a: { char: Id; slot: Slot }) {
    const c = ctx.state.characters[a.char];
    if (!c) return refuse('err.noChar');
    if (!controls(ctx, c.id)) return refuse('err.notYourChar');
    const r = equipItem(c, a.slot);
    if (r) return refuse(r);
    return { data: { ac: c.sheet.ac } };
  },
};
