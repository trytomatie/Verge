// The short rest's hit dice (server/rules/hitdice.ts): the player's card for each creature they spend for
// (dice count with - / +, dice left, what it heals, Spend / Done) and the DM's card (who is still spending, End rest).
// Both sit at the top of the map like the scene ready card.
import { useState } from 'react';
import { t } from '../../shared/i18n/index.ts';
import { dieRange, hitDice } from '../../shared/hitdice.ts';
import { holderOf } from '../../shared/hotbar.ts';
import type { Character, GameState, Id } from '../../shared/types.ts';
import { send } from './ui.tsx';

/** Player: one card per creature of theirs still spending in the open short rest. */
export function RestCard({ state, me }: { state: GameState; me: Id }) {
  const w = state.rest;
  if (!w) return null;
  const mine = w.chars.filter(id => !w.done.includes(id)).map(id => state.characters[id]).filter(c => c && holderOf(state, c) === me);
  return <>{mine.map(c => <OneCard key={c.id} state={state} c={c} />)}</>;
}

function OneCard({ state, c }: { state: GameState; c: Character }) {
  const [n, setN] = useState(1);
  const pool = hitDice(state, c);
  if (!pool) return null;
  const hp = c.sheet.hp;
  const count = Math.max(1, Math.min(n, pool.left));
  const r = dieRange(c, pool.die);
  return (
    <div className="win col scene-ready rest-card" role="group" aria-label={t('hd.title')}>
      <span className="ttl">{t('hd.title')}</span>
      <span>{t('hd.who', { name: c.sheet.name, cur: hp.cur, max: hp.max })}</span>
      <span className="dim">{t('hd.left', { left: pool.left, total: pool.total, die: pool.die })}</span>
      {pool.left > 0 && (
        <div className="row" style={{ justifyContent: 'center', gap: 6 }}>
          <button className="chip" aria-label={t('hd.less')} title={t('hd.less')} disabled={count <= 1} onClick={() => setN(count - 1)}>−</button>
          <span className="rest-n" aria-live="polite">{count}</span>
          <button className="chip" aria-label={t('hd.more')} title={t('hd.more')} disabled={count >= pool.left} onClick={() => setN(count + 1)}>+</button>
          <span className="dim">{t('hd.range', { n: count, die: pool.die, min: r.min * count, max: r.max * count })}</span>
        </div>
      )}
      <div className="row" style={{ justifyContent: 'center' }}>
        {pool.left > 0 && <button className="btn gold" onClick={() => (send({ type: 'spendHitDice', char: c.id, n: count }), setN(1))}>{t('hd.spend')}</button>}
        <button className="btn" onClick={() => send({ type: 'restDone', char: c.id })}>{t('hd.done')}</button>
      </div>
    </div>
  );
}

/** DM: who is still spending, End rest. */
export function RestDm({ state }: { state: GameState }) {
  const w = state.rest;
  if (!w) return null;
  return (
    <div className="win col scene-ready scene-ready-dm rest-card" role="status">
      <span className="ttl">{t('hd.dmTitle')}</span>
      <div className="row wrap" style={{ justifyContent: 'center', gap: 10 }}>
        {w.chars.map(id => {
          const c = state.characters[id], ok = w.done.includes(id), x = w.spent[id];
          return <span key={id} className={ok ? 'sr-ok' : 'dim'}>{ok ? '✓' : '…'} {c?.sheet.name || id}{x ? ` (${x.dice}: +${x.hp})` : ''}</span>;
        })}
      </div>
      <div className="row" style={{ justifyContent: 'center' }}>
        <button className="btn" title={t('hd.dmEndTip')} onClick={() => send({ type: 'restEnd' })}>{t('hd.dmEnd')}</button>
      </div>
    </div>
  );
}
