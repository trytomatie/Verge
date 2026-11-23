// The DM's Trade tab: shops (make one from a preset or by hand, edit stock and prices, open it to everyone
// or chosen PCs, close it) and loot (give or take items and gold, split gold among the party, drop a chest
// next to the party). Everything goes through the same actions the AI uses (server/shop.ts).
import { useState } from 'react';
import { t } from '../../../shared/i18n/index.ts';
import { ITEM_LIST, coins } from '../../../shared/items.ts';
import { RARITIES } from '../../../shared/magic/data.ts';
import type { GameState, Id, Shop } from '../../../shared/types.ts';
import { send, tokensOf } from '../ui.tsx';
import { Coins } from './itemui.tsx';

// starting stock for a new shop (catalog keys -> quantity; -1 = endless)
const PRESETS: Record<string, [string, number][]> = {
  general: [['Backpack', 3], ['Bedroll', 4], ['Hempen rope (50 feet)', 5], ['Torch', -1], ['Rations (1 day)', -1], ['Waterskin', 4], ['Tinderbox', 3], ['Flask of oil', 10], ['Hooded lantern', 2], ['Crowbar', 2], ['Potion of healing', 2]],
  smith: [['Dagger', 6], ['Shortsword', 3], ['Longsword', 2], ['Handaxe', 4], ['Mace', 3], ['Spear', 4], ['Greataxe', 1], ['Shortbow', 2], ['Arrow', -1], ['Leather armor', 2], ['Chain shirt', 1], ['Chain mail', 1], ['Shield', 3]],
  alchemist: [['Potion of healing', 6], ['Potion of greater healing', 2], ['Antitoxin', 4], ["Alchemist's fire", 3], ['Acid (vial)', 3], ['Holy water (flask)', 3], ['Vial', 10], ["Healer's kit", 3], ['Herbalism kit', 1]],
};

function ShopEdit({ state, sh }: { state: GameState; sh: Shop }) {
  const [rarity, setRarity] = useState('uncommon');
  const [nMagic, setNMagic] = useState('3');
  const [rows, setRows] = useState(sh.stock.map(r => ({ item: r.item, qty: String(r.qty), price: r.price === undefined ? '' : String(r.price) })));
  const save = (patch: Record<string, unknown>) => send({ type: 'shopUpdate', shop: sh.id, ...patch });
  const saveRows = (next = rows) => save({ stock: next.filter(r => r.item.trim()).map(r => ({ item: r.item.trim(), qty: r.qty === '' ? -1 : Number(r.qty), ...(r.price !== '' ? { price: Number(r.price) } : {}) })) });
  const pcs = Object.values(state.characters).filter(c => c.kind === 'pc');
  const keepers = Object.values(state.library).map(n => n.sheet.name);
  return (
    <div className="col shopedit">
      <label className="row">{t('shop.name')} <input className="field grow" defaultValue={sh.name} onBlur={e => e.target.value !== sh.name && save({ name: e.target.value })} /></label>
      <label className="row">{t('shop.keeper')} <input className="field grow" list="shop-keepers" defaultValue={sh.keeper || ''} onBlur={e => save({ keeper: e.target.value })} /></label>
      <datalist id="shop-keepers">{keepers.map(k => <option key={k} value={k} />)}</datalist>
      <div className="row">
        <label className="row">{t('shop.mult')} <input className="field" type="number" min={0.1} max={10} step={0.1} style={{ width: 64 }} defaultValue={sh.mult} onBlur={e => save({ mult: Number(e.target.value) })} /></label>
        <label className="row">{t('shop.buyPct')} <input className="field" type="number" min={0} max={100} step={5} style={{ width: 64 }} defaultValue={sh.buyPct} onBlur={e => save({ buyPct: Number(e.target.value) })} /></label>
      </div>
      <span className="dim">{t('shop.stockTip')}</span>
      {rows.map((r, i) => (
        <div key={i} className="row">
          <input className="field grow" list="item-names" value={r.item} aria-label={t('shop.item')} onChange={e => setRows(rows.map((x, j) => (j === i ? { ...x, item: e.target.value } : x)))} onBlur={() => saveRows()} />
          <input className="field" style={{ width: 48 }} value={r.qty} placeholder="∞" aria-label={t('shop.qty')} onChange={e => setRows(rows.map((x, j) => (j === i ? { ...x, qty: e.target.value } : x)))} onBlur={() => saveRows()} />
          <input className="field" style={{ width: 56 }} value={r.price} placeholder={t('shop.gp')} aria-label={t('shop.price')} onChange={e => setRows(rows.map((x, j) => (j === i ? { ...x, price: e.target.value } : x)))} onBlur={() => saveRows()} />
          <button className="icon-btn" aria-label={t('shop.remove')} onClick={() => { const next = rows.filter((_, j) => j !== i); setRows(next); saveRows(next); }}>✕</button>
        </div>
      ))}
      <button className="chip" onClick={() => setRows([...rows, { item: '', qty: '1', price: '' }])}>{t('shop.addRow')}</button>
      <span className="dim">{t('shop.magicStock')}</span>
      <div className="row">
        <select className="field grow" value={rarity} onChange={e => setRarity(e.target.value)} aria-label={t('give.rarity')}>
          {RARITIES.map(r => <option key={r} value={r}>{t(`rarity.${r}`)}</option>)}
        </select>
        <input className="field" style={{ width: 44 }} value={nMagic} aria-label={t('shop.qty')} onChange={e => setNMagic(e.target.value)} />
        <button className="chip" onClick={() => save({ addMagic: { rarity, n: Math.max(1, Number(nMagic) || 1) } })}>{t('shop.addMagic', { n: Math.max(1, Number(nMagic) || 1) })}</button>
      </div>
      <span className="dim">{t('shop.for')}</span>
      <div className="row wrap">
        {pcs.map(p => {
          const on = !!sh.for?.includes(p.id);
          return <button key={p.id} className={`chip ${on ? 'on' : ''}`} aria-pressed={on} onClick={() => save({ for: on ? (sh.for || []).filter(x => x !== p.id) : [...(sh.for || []), p.id] })}>{p.sheet.name}</button>;
        })}
        {!sh.for?.length && <span className="dim">{t('shop.forAll')}</span>}
      </div>
    </div>
  );
}

function Loot({ state }: { state: GameState }) {
  const pcs = Object.values(state.characters).filter(c => c.kind === 'pc');
  const piles = tokensOf(state).filter(tk => tk.loot);
  const [to, setTo] = useState<Id>(pcs[0]?.id || '');
  const [item, setItem] = useState('');
  const [qty, setQty] = useState('1');
  const [gold, setGold] = useState('');
  const target = state.characters[to] || piles.find(p => p.id === to);
  const holder = state.characters[to] ? state.characters[to].sheet : piles.find(p => p.id === to)?.loot;
  const chest = () => {
    const tk = tokensOf(state).find(x => x.charId && state.characters[x.charId]?.kind === 'pc');
    const sc = state.scenes[state.activeScene];
    if (!sc) return;
    const x = tk ? Math.min(sc.grid.cols - 1, Math.round(tk.x) + 1) : Math.floor(sc.grid.cols / 2), y = tk ? Math.round(tk.y) : Math.floor(sc.grid.rows / 2);
    void send({ type: 'lootPile', x, y, name: t('loot.chest') }).then(r => r.ok && setTo((r.data as { token: Id }).token));
  };
  return (
    <div className="col">
      <label className="row">{t('loot.to')}
        <select className="field grow" value={to} onChange={e => setTo(e.target.value)}>
          {pcs.map(p => <option key={p.id} value={p.id}>{p.sheet.name}</option>)}
          {piles.map(p => <option key={p.id} value={p.id}>{p.name || t('loot.chest')}{p.hidden ? ` (${t('card.hide')})` : ''}</option>)}
        </select>
      </label>
      {target && holder && <span className="row dim">{'items' in holder ? holder.items.length : holder.inventory.length} · <Coins gp={holder.gold || 0} /></span>}
      <div className="row">
        <input className="field grow" list="item-names" value={item} placeholder={t('shop.item')} aria-label={t('shop.item')} onChange={e => setItem(e.target.value)} />
        <input className="field" style={{ width: 44 }} value={qty} aria-label={t('shop.qty')} onChange={e => setQty(e.target.value)} />
      </div>
      <div className="row">
        <button className="btn grow" disabled={!item.trim() || !to} onClick={() => send({ type: 'giveItem', to, item: item.trim(), qty: Number(qty) || 1 })}>{t('loot.give')}</button>
        <button className="btn grow" disabled={!item.trim() || !to} onClick={() => send({ type: 'takeItem', from: to, item: item.trim(), qty: Number(qty) || 1 })}>{t('loot.take')}</button>
      </div>
      <div className="row">
        <input className="field" style={{ width: 70 }} value={gold} placeholder={t('shop.gp')} aria-label={t('loot.gold')} onChange={e => setGold(e.target.value)} />
        <button className="chip" disabled={!(Number(gold) > 0)} onClick={() => send({ type: 'giveGold', to, amount: Number(gold) })}>{t('loot.giveGold')}</button>
        <button className="chip" disabled={!(Number(gold) > 0)} onClick={() => send({ type: 'takeGold', from: to, amount: Number(gold) })}>{t('loot.takeGold')}</button>
        <button className="chip" disabled={!(Number(gold) > 0)} onClick={() => send({ type: 'splitGold', amount: Number(gold) })} title={t('loot.splitTip')}>{t('loot.split')}</button>
      </div>
      {!!gold && Number(gold) > 0 && <span className="dim">{t('loot.coins', coins(Number(gold)))}</span>}
      <button className="btn" onClick={chest}>{t('loot.newChest')}</button>
    </div>
  );
}

export function DmTrade({ state }: { state: GameState }) {
  const [name, setName] = useState('');
  const [preset, setPreset] = useState('general');
  const [edit, setEdit] = useState<Id | null>(null);
  const shops = Object.values(state.shops || {});
  const create = () => send({ type: 'shopCreate', name: name.trim() || t(`shop.preset.${preset}`), stock: PRESETS[preset].map(([item, qty]) => ({ item, qty })) }).then(r => r.ok && (setName(''), setEdit((r.data as { id: Id }).id)));
  return (
    <div className="col dmtrade">
      <datalist id="item-names">{ITEM_LIST.map(d => <option key={d.key} value={d.name}>{t(`item.${d.key}`)}</option>)}</datalist>
      <span className="ttl">{t('shop.shops')}</span>
      {shops.map(sh => (
        <div key={sh.id} className="col">
          <div className="row">
            <button className={`chip grow ${edit === sh.id ? 'on' : ''}`} style={{ textAlign: 'left' }} onClick={() => setEdit(edit === sh.id ? null : sh.id)}>{sh.name}{sh.keeper ? ` · ${sh.keeper}` : ''}</button>
            {sh.open
              ? <button className="chip on" onClick={() => send({ type: 'shopClose', shop: sh.id })} title={t('shop.closeTip')}>{t('shop.isOpen')}</button>
              : <button className="chip" onClick={() => send({ type: 'shopOpen', shop: sh.id })} title={t('shop.openTip')}>{t('shop.doOpen')}</button>}
            <button className="icon-btn" aria-label={t('shop.delete')} onClick={() => send({ type: 'shopRemove', shop: sh.id })}>✕</button>
          </div>
          {edit === sh.id && <ShopEdit key={sh.id + sh.stock.length} state={state} sh={sh} />}
        </div>
      ))}
      <div className="row">
        <input className="field grow" value={name} placeholder={t('shop.name')} aria-label={t('shop.name')} onChange={e => setName(e.target.value)} />
        <select className="field" value={preset} onChange={e => setPreset(e.target.value)} aria-label={t('shop.preset')}>
          {Object.keys(PRESETS).map(p => <option key={p} value={p}>{t(`shop.preset.${p}`)}</option>)}
        </select>
        <button className="btn" onClick={create}>{t('shop.create')}</button>
      </div>
      <span className="ttl">{t('loot.title')}</span>
      <Loot state={state} />
    </div>
  );
}
