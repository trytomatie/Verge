// The player's trade window (BG3 style): the shop's stock on the left, the player's bag on the right.
// Click or drag an item across to put it on the counter (buy from the left, sell from the right); the
// counter shows the running total and the gold after; Trade sends the sells, then the buys (the server
// checks gold, stock and that the shop is open). The same window is the loot window for a pile next to
// the player: click to take, Take all, drag own items in to leave them. `TradeLayer` mounts both.
import { type DragEvent, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { t } from '../../../shared/i18n/index.ts';
import { cp, parseLine } from '../../../shared/items.ts';
import type { Character, GameState, Id, Shop, Token } from '../../../shared/types.ts';
import { send, tokenOfChar, tokensOf } from '../ui.tsx';
import { Coins, ItemTip, itemName, itemSrc, uiIcon } from './itemui.tsx';

// the same prices as server/shop.ts (buyPrice / sellPrice), for the counter
import { valueOf } from '../../../shared/items.ts';
const buyPrice = (sh: Shop, row: Shop['stock'][number]) => Math.max(0.01, cp((row.price ?? valueOf(row.item)) * (sh.mult || 1)));
const sellPrice = (sh: Shop, line: string) => cp((valueOf(line) * (sh.buyPct ?? 50)) / 100);

const near = (a: Token, b: Token) => Math.max(Math.max(0, b.x - (a.x + a.size - 1), a.x - (b.x + b.size - 1)), Math.max(0, b.y - (a.y + a.size - 1), a.y - (b.y + b.size - 1))) <= 1;

type Tip = { line: string; at: DOMRect; price?: { label: string; gp: number } } | null;
const DT = 'application/x-verge-trade';

function Grid({ items, onPick, side, onDrop, setTip, empty }: {
  items: { key: string; line: string; n: number; price?: { label: string; gp: number }; dim?: boolean }[];
  onPick: (key: string) => void; side: string; onDrop: (key: string) => void; setTip: (t: Tip) => void; empty: string;
}) {
  const cells = Math.max(24, Math.ceil(items.length / 6) * 6);
  return (
    <div className="bag-grid" onDragOver={(ev: DragEvent) => ev.preventDefault()} onDrop={ev => {
      const d = ev.dataTransfer.getData(DT).split('|');
      if (d[0] && d[0] !== side) onDrop(d.slice(1).join('|'));
    }} aria-label={empty}>
      {Array.from({ length: cells }, (_, i) => {
        const it = items[i];
        if (!it) return <span key={i} className="islot empty" />;
        const ic = itemSrc(it.line);
        return (
          <button key={it.key} className={`islot ${it.dim ? 'off' : ''}`} aria-label={itemName(it.line)} draggable
            onDragStart={ev => (ev.dataTransfer.setData(DT, `${side}|${it.key}`), setTip(null))}
            onClick={() => (setTip(null), onPick(it.key))}
            onMouseEnter={ev => setTip({ line: it.line, at: ev.currentTarget.getBoundingClientRect(), price: it.price })} onMouseLeave={() => setTip(null)}>
            <img src={ic.src} alt="" className={ic.big ? '' : 'old'} />
            {it.n > 1 && <span className="n">{it.n}</span>}
          </button>
        );
      })}
    </div>
  );
}

export function TradeWindow({ state, sh, me, onClose }: { state: GameState; sh: Shop; me: Character; onClose: () => void }) {
  const [buy, setBuy] = useState<Record<number, number>>({}); // stock row -> qty on the counter
  const [sell, setSell] = useState<Record<number, number>>({}); // inventory line -> qty
  const [tip, setTip] = useState<Tip>(null);
  const [busy, setBusy] = useState(false);
  const inv = me.sheet.inventory;
  useEffect(() => (setBuy({}), setSell({})), [sh.id, me.id]);
  const total = cp(Object.entries(buy).reduce((s, [i, n]) => s + buyPrice(sh, sh.stock[+i]) * n, 0));
  const back = cp(Object.entries(sell).reduce((s, [i, n]) => s + sellPrice(sh, inv[+i]) * n, 0));
  const after = cp((me.sheet.gold || 0) - total + back);
  const addBuy = (i: number) => {
    const r = sh.stock[i];
    if (r && (r.qty < 0 || (buy[i] || 0) < r.qty)) setBuy(b => ({ ...b, [i]: (b[i] || 0) + 1 }));
  };
  const addSell = (i: number) => {
    if (inv[i] && sellPrice(sh, inv[i]) > 0 && (sell[i] || 0) < parseLine(inv[i]).n) setSell(b => ({ ...b, [i]: (b[i] || 0) + 1 }));
  };
  const drop1 = (set: typeof setBuy, i: number) => set(b => {
    const n = { ...b };
    if (--n[i] <= 0) delete n[i];
    return n;
  });
  const deal = async () => {
    setBusy(true);
    // sell first (the gold may pay for the buys); names, not indexes: lines shift as items go
    for (const [i, n] of Object.entries(sell)) if (!(await send({ type: 'sell', shop: sh.id, char: me.id, item: parseLine(inv[+i]).name, qty: n })).ok) break;
    for (const [i, n] of Object.entries(buy)) if (!(await send({ type: 'buy', shop: sh.id, char: me.id, item: String(i), qty: n })).ok) break;
    setBuy({});
    setSell({});
    setBusy(false);
  };
  const stock = sh.stock.map((r, i) => ({ key: String(i), line: r.item, n: r.qty < 0 ? 0 : r.qty - (buy[i] || 0), price: { label: t('shop.price'), gp: buyPrice(sh, r) }, dim: r.qty === 0 })).filter(x => sh.stock[+x.key].qty !== 0);
  const mine = inv.map((l, i) => ({ key: String(i), line: l, n: parseLine(l).n - (sell[i] || 0), price: { label: t('shop.pays'), gp: sellPrice(sh, l) }, dim: !sellPrice(sh, l) }));
  const counter = [
    ...Object.entries(buy).map(([i, n]) => ({ k: `b${i}`, line: sh.stock[+i].item, n, gp: buyPrice(sh, sh.stock[+i]) * n, buy: true, i: +i })),
    ...Object.entries(sell).map(([i, n]) => ({ k: `s${i}`, line: inv[+i], n, gp: sellPrice(sh, inv[+i]) * n, buy: false, i: +i })),
  ];
  return (
    <div className="win col trade" role="dialog" aria-label={sh.name}>
      <div className="row trade-head">
        <span className="ttl grow">{sh.name}{sh.keeper ? <span className="dim"> · {sh.keeper}</span> : null}</span>
        <button className="icon-btn" onClick={onClose} aria-label={t('shop.close')}>✕</button>
      </div>
      <div className="row trade-body">
        <div className="col trade-side">
          <span className="trade-cap">{t('shop.stock')}</span>
          <Grid items={stock} side="shop" onPick={k => addBuy(+k)} onDrop={k => addSell(+k)} setTip={setTip} empty={t('shop.stock')} />
        </div>
        <div className="col trade-counter">
          <span className="trade-cap">{t('shop.counter')}</span>
          <div className="col trade-list">
            {counter.length ? counter.map(x => (
              <button key={x.k} className="row chip trade-line" onClick={() => drop1(x.buy ? setBuy : setSell, x.i)} title={t('shop.remove')}>
                <img src={itemSrc(x.line).src} alt="" className="sym" />
                <span className="grow">{x.n > 1 ? `${x.n}× ` : ''}{itemName(x.line)}</span>
                <span className={x.buy ? 'loss' : 'gain'}>{x.buy ? '−' : '+'}<Coins gp={x.gp} /></span>
              </button>
            )) : <span className="dim">{t('shop.hint')}</span>}
          </div>
          <div className="col trade-sum">
            <span className="row"><span className="grow">{t('shop.gold')}</span><Coins gp={me.sheet.gold || 0} /></span>
            {total > 0 && <span className="row"><span className="grow">{t('shop.cost')}</span><span className="loss">−<Coins gp={total} /></span></span>}
            {back > 0 && <span className="row"><span className="grow">{t('shop.get')}</span><span className="gain">+<Coins gp={back} /></span></span>}
            <span className="row trade-after"><span className="grow">{t('shop.after')}</span><span className={after < 0 ? 'loss' : ''}><Coins gp={Math.max(0, after)} /></span></span>
          </div>
          <button className="btn gold" disabled={busy || !counter.length || after < -1e-9} onClick={deal}>{after < -1e-9 ? t('shop.tooPoor') : t('shop.trade')}</button>
        </div>
        <div className="col trade-side">
          <span className="trade-cap">{me.sheet.name}</span>
          <Grid items={mine} side="me" onPick={k => addSell(+k)} onDrop={k => addBuy(+k)} setTip={setTip} empty={t('pl.inventory')} />
        </div>
      </div>
      {tip && <ItemTip line={tip.line} at={tip.at} price={tip.price} />}
    </div>
  );
}

export function LootWindow({ state, pile, me, onClose }: { state: GameState; pile: Token; me: Character; onClose: () => void }) {
  const [tip, setTip] = useState<Tip>(null);
  const items = pile.loot?.items || [];
  const take = (i: number) => items[i] && send({ type: 'takeItem', from: pile.id, to: me.id, item: parseLine(items[i]).name, qty: parseLine(items[i]).n });
  const leave = (i: number) => me.sheet.inventory[i] && send({ type: 'dropItem', char: me.id, pile: pile.id, item: parseLine(me.sheet.inventory[i]).name, qty: 1 });
  const all = async () => {
    if (pile.loot?.gold) await send({ type: 'takeGold', from: pile.id, to: me.id });
    for (const l of [...items]) if (!(await send({ type: 'takeItem', from: pile.id, to: me.id, item: parseLine(l).name, qty: parseLine(l).n })).ok) break;
  };
  return (
    <div className="win col trade loot" role="dialog" aria-label={pile.name}>
      <div className="row trade-head">
        <img className="sym" src={uiIcon('icon_item_backpack', 'backpack')} alt="" />
        <span className="ttl grow">{pile.name}</span>
        <button className="icon-btn" onClick={onClose} aria-label={t('shop.close')}>✕</button>
      </div>
      <div className="row trade-body">
        <div className="col trade-side">
          <span className="row trade-cap"><span className="grow">{t('loot.inside')}</span>{!!pile.loot?.gold && <button className="chip" onClick={() => send({ type: 'takeGold', from: pile.id, to: me.id })}><Coins gp={pile.loot.gold} /></button>}</span>
          <Grid items={items.map((l, i) => ({ key: String(i), line: l, n: parseLine(l).n }))} side="pile" onPick={k => take(+k)} onDrop={k => leave(+k)} setTip={setTip} empty={t('loot.inside')} />
          <button className="btn gold" disabled={!items.length && !pile.loot?.gold} onClick={all}>{t('loot.takeAll')}</button>
        </div>
        <div className="col trade-side">
          <span className="trade-cap">{me.sheet.name}</span>
          <Grid items={me.sheet.inventory.map((l, i) => ({ key: String(i), line: l, n: parseLine(l).n }))} side="me" onPick={k => leave(+k)} onDrop={k => take(+k)} setTip={setTip} empty={t('pl.inventory')} />
          <span className="dim">{t('loot.hint')}</span>
        </div>
      </div>
      {tip && <ItemTip line={tip.line} at={tip.at} />}
    </div>
  );
}

/** For a player: the trade window of a shop open to them, and a loot window (with an "Open" prompt) for a
 *  pile next to their PC. Closed windows stay closed until the shop reopens or another pile comes near.
 *  `slot`: where the reopen / Open buttons go (the player's top HUD, under the turn plaque, not over it). */
export function TradeLayer({ state, me, slot }: { state: GameState; me: Character; slot?: HTMLElement | null }) {
  const shops = Object.values(state.shops || {}).filter(s => s.open);
  const [shut, setShut] = useState<Id | null>(null);
  const [pick, setPick] = useState<Id | null>(null);
  const shop = shops.find(s => s.id === pick) || shops[0];
  useEffect(() => setShut(null), [shops.map(s => s.id).join()]); // a newly opened shop shows itself
  const myTok = tokenOfChar(state, me.id);
  const piles = useMemo(() => (myTok ? tokensOf(state).filter(t => t.loot && near(myTok, t)) : []), [state, myTok]);
  const [lootOpen, setLootOpen] = useState<Id | null>(null);
  const pile = piles.find(p => p.id === lootOpen);
  const prompt = (
    <div className={`row tradeprompt${slot ? ' inhud' : ''}`}>
      {shop && shut === shop.id && <button className="btn" onClick={() => setShut(null)}>{t('shop.open', { shop: shop.name })}</button>}
      {shops.length > 1 && shut !== shop?.id && shops.filter(s => s.id !== shop?.id).map(s => <button key={s.id} className="chip" onClick={() => setPick(s.id)}>{s.name}</button>)}
      {!pile && piles.map(p => <button key={p.id} className="btn gold" onClick={() => setLootOpen(p.id)}>{t('loot.open', { pile: p.name || '?' })}</button>)}
    </div>
  );
  return (
    <>
      {shop && shut !== shop.id && !pile && <TradeWindow state={state} sh={shop} me={me} onClose={() => setShut(shop.id)} />}
      {pile && <LootWindow state={state} pile={pile} me={me} onClose={() => setLootOpen(null)} />}
      {slot ? createPortal(prompt, slot) : prompt}
    </>
  );
}
