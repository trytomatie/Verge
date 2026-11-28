// The right-click menu on a map token: a pixel panel next to the cursor with what you can do to that token.
// The DM gets table chores (HP, conditions, hide, side, initiative, duplicate, remove, rolls); players get
// Look, Talk and the hotbar entries that can target it (or, on their own token, sheet, bag and self actions).
// Keyboard: arrows move, Enter picks, Right opens a submenu, Left goes back, Esc closes. Every change goes
// through an engine action; the views pass callbacks for things that only change the screen.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { hotbarOf } from '../../shared/hotbar.ts';
import { parseLine } from '../../shared/items.ts';
import { boxFeet, cellsToSquares, isFine } from '../../shared/grid.ts';
import { freeSpot } from '../../shared/scenes.ts';
import { blockingWalls } from '../../shared/collision.ts';
import { crawlCost, moveSpeed } from '../../shared/spells.ts';
import { distText } from '../../shared/units.ts';
import { t, tm } from '../../shared/i18n/index.ts';
import type { HotbarEntry } from '../../shared/rules-api.ts';
import { ABILITIES, type Character, type GameState, type Id, type Side, type Token } from '../../shared/types.ts';
import uiElements from '../../assets/ui/elements.json';
import { iconFor, throwIconFor } from './icons.ts';
import { emoteIconUrl } from './audio/emotes.ts';
import { emoteItems } from './audio/ui.tsx';
import { openGrantSpell } from './dm/GrantSpell.tsx';
import { openGiveItem } from './dm/GiveItem.tsx';
import { openInventory } from './dm/DmInventory.tsx';
import { openLook } from './LookDialog.tsx';
import { ABBR, abbr, charOfToken, condName, mod, send, sign, tokenOfChar, tokensOf } from './ui.tsx';

export interface MenuItem {
  id: string;
  label: string;
  icon?: string; // image url
  small?: boolean; // a borrowed ~24 px icon (shown at 1:1 instead of halved)
  hint?: string; // dim text on the right
  disabled?: string; // why not (shown as the hint and the tooltip)
  checked?: boolean;
  keep?: boolean; // stay open after picking (toggles)
  on?: () => void;
  sub?: MenuItem[];
  confirm?: string; // two clicks: the first shows this label, the second runs `on`
  amount?: { label: string; on: (n: number) => void }[]; // an inline number field with these buttons
  sep?: boolean; // a divider above
}

export type MenuAt = { token: Id; x: number; y: number };

const have = new Set(Object.keys((uiElements as { elements: Record<string, unknown> }).elements));
export const uiIcon = (id: string) => (have.has(id) ? `/assets/ui/1x/${id}.png` : undefined);

/** Where a door's right-click menu opens (MapView onDoorMenu). */
export type DoorMenuAt = { door: Id; x: number; y: number };

/** The right-click menu on a door: open / close for everyone (players: within 5 ft, the engine checks);
 *  the DM also locks, unlocks and removes it. */
export function doorItems(state: GameState, doorId: Id, dm: boolean): MenuItem[] {
  const d = state.scenes[state.activeScene]?.doors?.find(x => x.id === doorId);
  if (!d) return [];
  const icon = uiIcon('icon_dm_sfx_door');
  const out: MenuItem[] = [{ id: 'toggle', label: t(d.open ? 'door.close' : 'door.open'), icon, on: () => void send({ type: 'door', door: d.id }) }];
  if (dm) {
    out.push({ id: 'lock', label: t(d.locked ? 'door.unlock' : 'door.lock'), icon: uiIcon('icon_item_key'), on: () => void send({ type: 'door', door: d.id, locked: !d.locked }) });
    out.push({ id: 'remove', label: t('door.remove'), sep: true, confirm: t('door.remove'), on: () => void send({ type: 'doors', remove: d.cells }) });
  }
  return out;
}
export const doorTitle = (state: GameState, doorId: Id) => t(state.scenes[state.activeScene]?.doors?.find(x => x.id === doorId)?.locked ? 'door.titleLocked' : 'door.title');

/** The menu itself. `title` heads it; `items` come from dmTokenItems / playerTokenItems. */
export function TokenMenu({ at, title, items, onClose }: { at: { x: number; y: number }; title: string; items: MenuItem[]; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [path, setPath] = useState<MenuItem[]>([]); // open submenus
  const [arm, setArm] = useState<string | null>(null); // a confirm item waiting for its second click
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const level = path.length ? path[path.length - 1].sub! : items;
  // a submenu keeps showing the live version of its items (a toggled condition gets its check)
  const live = path.reduce<MenuItem[] | undefined>((lv, p) => lv?.find(x => x.id === p.id)?.sub, items) || level;

  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const back = document.activeElement as HTMLElement | null;
    const el = ref.current;
    const close = () => closeRef.current();
    const out = (e: Event) => !ref.current?.contains(e.target as Node) && close();
    // Esc closes even when focus went elsewhere (and doesn't also open the player's options)
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && !ref.current?.contains(e.target as Node) && (e.stopPropagation(), close());
    addEventListener('keydown', esc, true);
    document.addEventListener('pointerdown', out, true);
    document.addEventListener('wheel', out, true);
    addEventListener('resize', close);
    addEventListener('blur', close);
    return () => {
      removeEventListener('keydown', esc, true);
      document.removeEventListener('pointerdown', out, true);
      document.removeEventListener('wheel', out, true);
      removeEventListener('resize', close);
      removeEventListener('blur', close);
      // give focus back (e.g. to the bar) unless something else took it meanwhile
      const a = document.activeElement;
      if ((!a || a === document.body || el?.contains(a)) && back?.isConnected && back !== document.body) back.focus?.();
    };
  }, []);

  // stay on screen: right/below the cursor, flipped to the other side where it would run off
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const w = el.offsetWidth, h = el.offsetHeight, m = 8;
    let left = at.x + 4, top = at.y + 4;
    if (left + w > innerWidth - m) left = at.x - w - 4;
    if (top + h > innerHeight - m) top = innerHeight - m - h;
    left = Math.max(m, Math.min(left, innerWidth - m - w));
    top = Math.max(m, top);
    if (!pos || pos.left !== left || pos.top !== top) setPos({ left, top });
  });

  // focus the first row when the menu (once placed: hidden elements can't take focus) or a submenu opens
  useEffect(() => {
    // a tick later: the right-click's own mousedown would move focus back to the page
    if (pos) setTimeout(() => ref.current?.querySelector<HTMLElement>('[data-mi]')?.focus());
  }, [path.length, !!pos]); // eslint-disable-line react-hooks/exhaustive-deps

  const rows = () => [...(ref.current?.querySelectorAll<HTMLElement>('[data-mi]') || [])];
  const pick = (it: MenuItem) => {
    if (it.disabled) return;
    if (it.sub) return setPath([...path, it]);
    if (it.confirm && arm !== it.id) return setArm(it.id);
    it.on?.();
    if (!it.keep) onClose();
  };
  const key = (e: React.KeyboardEvent) => {
    e.stopPropagation(); // the views' game keys (Esc = options, Enter = chat, C, I, WASD) stay out of it
    const r = rows(), i = r.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'Escape') return (e.preventDefault(), onClose());
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const n = r.length;
      if (n) r[(i + (e.key === 'ArrowDown' ? 1 : n - 1) + (i < 0 && e.key === 'ArrowUp' ? 1 : 0)) % n].focus();
    } else if (e.key === 'ArrowLeft' && path.length && !(e.target as HTMLElement).matches('input')) {
      e.preventDefault();
      setPath(path.slice(0, -1));
    } else if (e.key === 'ArrowRight' && !(e.target as HTMLElement).matches('input')) {
      const it = live.find(x => x.id === (document.activeElement as HTMLElement)?.dataset.mi);
      if (it?.sub) (e.preventDefault(), pick(it));
    }
  };

  return (
    <div ref={ref} className="tmenu col" role="menu" aria-label={title} onKeyDown={key} onContextMenu={e => e.preventDefault()}
      style={pos ? { left: pos.left, top: pos.top } : { left: at.x, top: at.y, visibility: 'hidden' }}>
      <div className="tmenu-head row">
        {path.length > 0 && <button className="icon-btn" onClick={() => setPath(path.slice(0, -1))} aria-label={t('tm.back')}>‹</button>}
        <span className="ttl grow">{path.length ? path[path.length - 1].label : title}</span>
      </div>
      {live.map(it => <Row key={it.id} it={it} armed={arm === it.id} onPick={() => pick(it)} onDone={onClose} />)}
      {!live.length && <span className="dim tmenu-row">{t('tm.nothing')}</span>}
    </div>
  );
}

function Row({ it, armed, onPick, onDone }: { it: MenuItem; armed: boolean; onPick: () => void; onDone: () => void }) {
  const [n, setN] = useState('1'); // damage / heal amount: starts at 1, the mouse wheel steps it (Shift: 5)
  const amountRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const el = amountRef.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      e.preventDefault(); // non-passive: the menu must not scroll meanwhile
      const step = (e.shiftKey ? 5 : 1) * (e.deltaY < 0 ? 1 : -1);
      setN(v => String(Math.max(1, (Number(v) || 0) + step)));
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, []);
  const icon = it.icon && <img className={`tmenu-ico ${it.small ? 'small' : ''}`} src={it.icon} alt="" />;
  if (it.amount) {
    const go = (f: (n: number) => void) => {
      const v = Math.abs(Math.round(Number(n)));
      if (!v) return;
      f(v);
      onDone();
    };
    return (
      <div className={`tmenu-row row ${it.sep ? 'sep' : ''}`} role="group" aria-label={it.label}>
        <span className="tmenu-icon">{icon}</span>
        <span>{it.label}</span>
        <input ref={amountRef} data-mi={it.id} className="field" inputMode="numeric" style={{ width: 52 }} value={n} placeholder="1" aria-label={t('tm.amount')} title={t('tm.amountTip')}
          onFocus={e => e.currentTarget.select()}
          onChange={e => setN(e.target.value.replace(/[^0-9]/g, ''))} onKeyDown={e => e.key === 'Enter' && (e.preventDefault(), go(it.amount![0].on))} />
        {it.amount.map(b => <button key={b.label} className="chip" disabled={!Number(n)} onClick={() => go(b.on)}>{b.label}</button>)}
      </div>
    );
  }
  return (
    <button data-mi={it.id} role={it.checked === undefined ? 'menuitem' : 'menuitemcheckbox'} aria-checked={it.checked} aria-haspopup={it.sub ? 'menu' : undefined}
      aria-disabled={!!it.disabled} title={it.disabled} className={`tmenu-row row ${it.sep ? 'sep' : ''} ${it.disabled ? 'off' : ''} ${armed ? 'armed' : ''} ${it.checked ? 'on' : ''}`}
      onClick={onPick}>
      <span className="tmenu-icon">{icon}</span>
      <span className="grow">{armed ? it.confirm : it.label}</span>
      {it.checked && <span className="tmenu-check">✓</span>}
      {(it.disabled || it.hint) && <span className="dim tmenu-hint">{it.disabled || it.hint}</span>}
      {it.sub && <span className="tmenu-more">›</span>}
    </button>
  );
}

/* ------------------------------------------------------------------ the DM's items */

// the conditions offered (5e plus the engine's own); ones a creature has that aren't listed are added
// surprised: marked before a fight starts, it holds for the creature's first turn (server/rules/bactions.ts)
const CONDS = ['prone', 'poisoned', 'restrained', 'grappled', 'frightened', 'charmed', 'blinded', 'deafened', 'stunned', 'paralyzed', 'incapacitated', 'invisible', 'asleep', 'concentrating', 'hidden', 'blessed', 'baned', 'outlined', 'surprised'];
const SIDES: Side[] = ['enemy', 'neutral', 'party'];

/** The first free square around a token (rings outward), for a duplicate. */
export function freeNear(state: GameState, tk: Token): [number, number] | undefined {
  const sc = state.scenes[state.activeScene];
  if (isFine(sc.grid)) {
    const p = freeSpot(sc, tk.x, tk.y, tk.size, 1); // 1 ft cells: a free spot for the whole token
    return p && [p.x, p.y];
  }
  const taken = new Set(Object.values(sc.tokens).map(o => `${Math.round(o.x)},${Math.round(o.y)}`));
  for (const w of blockingWalls(sc)) taken.add(w); // walls and closed doors
  for (let r = 1; r < Math.max(sc.grid.cols, sc.grid.rows); r++)
    for (let dy = -r; dy <= r; dy++)
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const x = Math.round(tk.x) + dx, y = Math.round(tk.y) + dy;
        if (x >= 0 && y >= 0 && x < sc.grid.cols && y < sc.grid.rows && !taken.has(`${x},${y}`)) return [x, y];
      }
}

const condIcon = (k: string) => uiIcon(`icon_cond_${k.split(':')[0]}`);
const rollExpr = (b: number) => `1d20${b ? sign(b) : ''}`;

/** DM, during a fight: hand a PC to a player for this fight (a battle extra), or take it back (the checked one). */
export function battleItem(state: GameState, c: Character): MenuItem {
  const holder = state.combat?.extra?.[c.id];
  const players = Object.values(state.players).filter(p => !p.lobby && p.id !== c.player);
  return {
    id: 'battle', label: t('tm.battle'), icon: uiIcon('icon_stat_attack'), hint: holder ? state.players[holder]?.name : undefined,
    disabled: players.length ? undefined : t('dm.nobodyOnline'),
    sub: players.map(p => ({
      id: `battle:${p.id}`, label: p.id === holder ? t('tm.battleBack', { player: p.name }) : p.name + (p.online ? '' : t('dm.offline')), checked: p.id === holder,
      on: () => send(p.id === holder ? { type: 'assignBattle', char: c.id } : { type: 'assignBattle', char: c.id, player: p.id }),
    })),
  };
}

export function dmTokenItems(state: GameState, tokenId: Id, h: { openCard: () => void; control: () => void; speak: () => void }): MenuItem[] {
  const tk = state.scenes[state.activeScene]?.tokens[tokenId];
  if (!tk) return [];
  const c = charOfToken(state, tokenId);
  const out: MenuItem[] = [{ id: 'open', label: t('tm.open'), icon: uiIcon('icon_skill_investigation'), on: h.openCard }];
  if (c) {
    out.push({ id: 'control', label: t('tm.control'), icon: uiIcon('icon_stat_attack'), on: h.control });
    out.push({ id: 'hp', label: t('tm.hp', { cur: c.sheet.hp.cur, max: c.sheet.hp.max }), icon: uiIcon('icon_stat_hp'), sep: true, amount: [
      { label: t('tm.damage'), on: n => send({ type: 'setHp', char: c.id, delta: -n }) },
      { label: t('tm.heal'), on: n => send({ type: 'setHp', char: c.id, delta: n }) },
    ] });
    const list = [...CONDS, ...c.conditions.filter(x => !CONDS.includes(x) && x !== 'down' && x !== 'dead' && !x.startsWith('mark:') && !x.startsWith('exhaustion:'))];
    out.push({ id: 'conds', label: t('tm.conditions'), icon: uiIcon('icon_cond_restrained'), hint: c.conditions.length ? String(c.conditions.length) : undefined, sub: list.map(x => {
      const on = c.conditions.includes(x);
      return { id: `cond:${x}`, label: condName(x), icon: condIcon(x), checked: on, keep: true,
        on: () => send({ type: 'setConditions', char: c.id, conditions: on ? c.conditions.filter(y => y !== x) : [...c.conditions, x] }) };
    }) });
    // exhaustion levels 0-6 (server/rules/bactions.ts: the effects, HP maximum halved at 4, death at 6)
    const tired = Number(c.conditions.find(x => x.startsWith('exhaustion:'))?.slice(11)) || 0;
    out.push({ id: 'exhaustion', label: t('tm.exhaustion'), icon: condIcon('exhaustion'), hint: tired ? String(tired) : undefined, sub: [0, 1, 2, 3, 4, 5, 6].map(n => ({
      id: `exh:${n}`, label: n ? t('tm.exhaustionLevel', { n }) : t('tm.exhaustionNone'), checked: n === tired, on: () => send({ type: 'setExhaustion', char: c.id, level: n }),
    })) });
    // a readied action whose trigger is the DM's to call: it goes off now, at a creature
    if (c.ready) {
      const sc = state.scenes[state.activeScene], me = tokenOfChar(state, c.id);
      const near = Object.values(sc?.tokens || {}).filter(o => o.id !== me?.id && o.charId && !o.prop).sort((a, b) => (me ? gapFt(state, me, a) - gapFt(state, me, b) : 0)).slice(0, 8);
      const fire = (target?: Id) => () => void send({ type: 'readyFire', char: c.id, ...(target ? { target } : {}) });
      out.push({ id: 'readyFire', label: t('tm.readyFire'), icon: uiIcon('icon_stat_init'), ...(c.ready.who ? { on: fire(c.ready.who) } : { sub: near.map(o => ({ id: `ready:${o.id}`, label: charOfToken(state, o.id)?.sheet.name || o.name || '?', on: fire(o.id) })) }) });
    }
  }
  // a map object with a side picture: turn it 90 degrees
  if (tk.prop?.side) out.push({ id: 'turn', label: t('obj.turn'), icon: uiIcon('icon_skill_acrobatics'), on: () => send({ type: 'updateToken', token: tk.id, facing: tk.facing === 'right' ? 'left' : tk.facing === 'left' ? 'down' : 'right' }) }); // front, right, left
  out.push({ id: 'hide', label: tk.hidden ? t('tm.reveal') : t('tm.hide'), icon: uiIcon(tk.hidden ? 'icon_skill_perception' : 'icon_cond_hidden'), on: () => send({ type: 'updateToken', token: tk.id, hidden: !tk.hidden }) });
  if (c) {
    out.push({ id: 'side', label: t('tm.side'), icon: uiIcon('icon_stat_ac'), hint: t(`side.${c.side}`), sub: SIDES.map(s => ({ id: `side:${s}`, label: t(`side.${s}`), checked: c.side === s, on: () => send({ type: 'setSide', char: c.id, side: s }) })) });
    if (c.kind === 'npc') {
      // a third faction (two NPC groups fighting each other) and knocked out instead of killed (rules/core.ts, table.ts)
      const teams = [...new Set(['1', '2', '3', ...(c.team ? [c.team] : [])])];
      out.push({ id: 'team', label: t('tm.team'), icon: uiIcon('icon_stat_ac'), hint: c.team ? t('tm.teamN', { n: c.team }) : undefined, sub: [
        { id: 'team:none', label: t('tm.teamNone'), checked: !c.team, on: () => send({ type: 'setSide', char: c.id, side: c.side, team: null }) },
        ...teams.map(n => ({ id: `team:${n}`, label: t('tm.teamN', { n }), checked: c.team === n, on: () => send({ type: 'setSide', char: c.id, side: c.side, team: n }) })),
      ] });
      const ko = c.knockOut ?? (!!c.libraryId && !!state.library[c.libraryId]?.knockOut);
      out.push({ id: 'knockOut', label: t('tm.knockOut'), icon: uiIcon('icon_cond_down'), checked: ko, on: () => send({ type: 'setKnockOut', char: c.id, on: !ko }) });
    }
    out.push({ id: 'speak', label: t('tm.speak', { name: c.sheet.name }), icon: uiIcon('icon_talk'), on: h.speak });
    // a background NPC named after a Twitch viewer from the !join pool (server/stream.ts)
    if (c.kind === 'npc' && state.stream?.cfg.names && state.stream.pool.length) out.push({ id: 'chatName', label: t('stream.nameFromChat'), icon: uiIcon('icon_talk'), hint: String(state.stream.pool.length), on: () => send({ type: 'streamName', char: c.id }) });
    if (c.kind === 'pc' && c.sheet.classId && c.sheet.level < 20) out.push({ id: 'grantLevel', label: t('lv.grant'), icon: uiIcon('icon_stat_prof'), hint: c.levelUps ? `+${c.levelUps}` : undefined, on: () => send({ type: 'grantLevel', char: c.id }) });
    out.push({ id: 'giveItem', label: t('tm.giveItem'), icon: uiIcon('icon_item_backpack'), hint: c.sheet.inventory.length ? String(c.sheet.inventory.length) : undefined, on: () => openGiveItem(c.id) });
    out.push({ id: 'inventory', label: t('tm.inventory'), icon: uiIcon('icon_stat_gold'), on: () => openInventory(c.id) });
    out.push({ id: 'lookEdit', label: t('look.change'), icon: uiIcon('icon_skill_investigation'), on: () => openLook(c.id) });
    if (c.kind === 'pc') out.push({ id: 'grantSpell', label: t('gs.menu'), icon: uiIcon('icon_item_spellbook'), hint: c.sheet.granted?.length ? String(c.sheet.granted.length) : undefined, on: () => openGrantSpell(c.id) });
    out.push({ id: 'emote', label: t('emote.title'), icon: emoteIconUrl('wave'), sub: emoteItems(tk.id, send) });
    out.push({ id: 'roll', label: t('tm.roll'), icon: uiIcon('icon_stat_dice'), sub: [
      { id: 'check', label: t('tm.checks'), icon: uiIcon('icon_stat_dice'), sub: ABILITIES.map(a => {
        const b = mod(c.sheet.abilities[a]);
        return { id: `check:${a}`, label: t('tm.check', { ab: abbr(a) }), icon: uiIcon(`icon_ability_${a}`), hint: rollExpr(b), on: () => send({ type: 'roll', expr: rollExpr(b), label: `${ABBR[a]} check`, as: c.sheet.name }) };
      }) },
      { id: 'save', label: t('tm.saves'), icon: uiIcon('icon_stat_save'), sub: ABILITIES.map(a => {
        const b = c.sheet.saves[a] ?? mod(c.sheet.abilities[a]);
        return { id: `save:${a}`, label: t('tm.save', { ab: abbr(a) }), icon: uiIcon(`icon_ability_${a}`), hint: rollExpr(b), on: () => send({ type: 'roll', expr: rollExpr(b), label: `${ABBR[a]} save`, as: c.sheet.name }) };
      }) },
    ] });
  }
  const cb = state.combat;
  if (cb && cb.order.some(o => o.tokenId === tk.id)) {
    const order = cb.order.map(o => ({ token: o.tokenId, init: o.init }));
    const top = Math.max(...order.map(o => o.init));
    out.push({ id: 'front', label: t('tm.front'), icon: uiIcon('icon_stat_init'), sep: true, disabled: cb.order[0]?.tokenId === tk.id ? t('tm.already') : undefined,
      on: () => send({ type: 'setInitiative', order: order.map(o => (o.token === tk.id ? { ...o, init: top + 1 } : o)) }) });
    out.push({ id: 'leave', label: t('tm.leave'), icon: uiIcon('icon_disengage'), disabled: order.length < 2 ? t('tm.lastOne') : undefined,
      on: () => send({ type: 'setInitiative', order: order.filter(o => o.token !== tk.id) }) });
  }
  if (cb && c && cb.order.some(o => o.tokenId === tk.id)) {
    out.push({ id: 'restore', label: t('tm.restore'), icon: uiIcon('icon_dm_restore'), sub: (['all', 'action', 'bonus', 'reaction', 'move', 'gambit'] as const).map(w => ({
      id: `restore:${w}`, label: t(`restore.${w}`), on: () => send({ type: 'restoreEconomy', char: c.id, what: w }),
    })) });
    if (c.kind === 'pc') out.push(battleItem(state, c));
  }
  if (cb && !cb.order.some(o => o.tokenId === tk.id) && c) {
    out.push({ id: 'join', label: t('tm.join'), icon: uiIcon('icon_stat_init'), sep: true, on: () => send({ type: 'joinFight', token: tk.id }) });
  }
  const sq = freeNear(state, tk);
  out.push({ id: 'dup', label: t('tm.duplicate'), icon: uiIcon('icon_stat_slot'), sep: !(cb && cb.order.some(o => o.tokenId === tk.id)),
    disabled: !c?.libraryId || !state.library[c.libraryId] ? t('tm.notLibrary') : !sq ? t('tm.noRoom') : undefined,
    on: () => sq && c?.libraryId && send({ type: 'placeToken', libraryId: c.libraryId, x: sq[0], y: sq[1], hidden: tk.hidden, size: cellsToSquares(tk.size, state.scenes[state.activeScene]?.grid) }) });
  out.push({ id: 'remove', label: t('tm.remove'), confirm: t('tm.removeSure'), icon: uiIcon('icon_cond_down'), on: () => send({ type: 'removeToken', token: tk.id }) });
  return out;
}

/* -------------------------------------------------------------- the player's items */

const entryName = (e: HotbarEntry) => (e.nameMsg ? tm(e.nameMsg) : e.name);
/** Feet between the nearest squares of two tokens (as the engine's gap()). */
const gapFt = (state: GameState, a: Token, b: Token) => boxFeet(a, b, state.scenes[state.activeScene]?.grid.feet || 5);

/** `after` gets each `use` result (PlayerView opens the say box after Talk, as with the bar). */
export function playerTokenItems(state: GameState, tokenId: Id, mine: Character, h: { look: () => void; sheet: () => void; inventory: () => void; after: (e: HotbarEntry, res: Awaited<ReturnType<typeof send>>) => void }): MenuItem[] {
  const tk = tokensOf(state).find(x => x.id === tokenId);
  const me = tokenOfChar(state, mine.id);
  if (!tk) return [];
  const hb = hotbarOf(state, mine.id);
  const fire = (e: HotbarEntry, targets?: Id[]) => () => void send({ type: 'use', char: mine.id, action: e.id, ...(targets ? { targets } : {}) }).then(res => h.after(e, res));
  const item = (e: HotbarEntry, extra: Partial<MenuItem>): MenuItem => {
    const ic = iconFor(e);
    return { id: e.id, label: entryName(e), icon: ic.src, small: !ic.big, disabled: e.disabled ? tm(e.disabled) : undefined, ...extra };
  };
  if (me && tk.id === me.id) {
    const self = hb.entries.filter(e => e.target === 'self' && e.id !== 'act:ready'); // Ready asks what and when: from the bar
    return [
      { id: 'sheet', label: t('tm.sheet'), icon: uiIcon('icon_stat_prof'), on: h.sheet },
      { id: 'inv', label: t('pl.inventory'), icon: uiIcon('icon_stat_gold'), on: h.inventory },
      { id: 'lookEdit', label: t('look.change'), icon: uiIcon('icon_skill_investigation'), on: () => openLook(mine.id) },
      { id: 'emote', label: t('emote.title'), icon: emoteIconUrl('wave'), hint: 'E', sub: emoteItems(tk.id, send) },
      ...self.map((e, i) => item(e, { on: fire(e), sep: i === 0 })),
    ];
  }
  const c = charOfToken(state, tk.id);
  const out: MenuItem[] = [];
  // a pile on the ground (a thrown dagger, loot): pick each thing up; from further away the PC walks onto it first
  if (tk.loot && !tk.prop) {
    if (!me) return out;
    const close = gapFt(state, me, tk) <= 5;
    // onto the pile, or (a thrown dagger lies under the enemy it hit) the nearest free square next to it
    const sc = state.scenes[state.activeScene];
    const spot = sc && freeSpot(sc, tk.x, tk.y, me.size || 1, 0, tk.id);
    const reach = async () => close || (!!spot && (await send({ type: 'move', token: me.id, x: spot.x, y: spot.y })).ok);
    const items = tk.loot.items || [];
    items.forEach((l, i) => {
      const { name, n } = parseLine(l);
      out.push({ id: `take:${i}`, label: t('loot.pickUp', { item: n > 1 ? `${name} ×${n}` : name }), icon: uiIcon('icon_item_backpack'), hint: close ? undefined : t('loot.walk'),
        on: () => void reach().then(ok => { if (ok) void send({ type: 'takeItem', from: tk.id, to: mine.id, item: name, qty: n }); }) });
    });
    if (tk.loot.gold) out.push({ id: 'takeGold', label: t('loot.pickUpGold', { gp: tk.loot.gold }), icon: uiIcon('icon_stat_gold'), hint: close ? undefined : t('loot.walk'),
      on: () => void reach().then(ok => { if (ok) void send({ type: 'takeGold', from: tk.id, to: mine.id }); }) });
    if (items.length + (tk.loot.gold ? 1 : 0) > 1) out.push({ id: 'takeAll', label: t('loot.takeAll'), icon: uiIcon('icon_item_backpack'), sep: true,
      on: () => void reach().then(async ok => {
        if (!ok) return;
        if (tk.loot!.gold) await send({ type: 'takeGold', from: tk.id, to: mine.id });
        for (const l of items) if (!(await send({ type: 'takeItem', from: tk.id, to: mine.id, item: parseLine(l).name, qty: parseLine(l).n })).ok) break;
      }) });
    return out;
  }
  // a map object: push or pull it (the server checks that you stand next to it and the squares are free)
  if (tk.prop) {
    if (!me) return out;
    const ft = gapFt(state, me, tk);
    if (tk.prop.movable) {
      const near = ft <= 5 ? undefined : t('err.notNextTo'); // next to it = 5 ft (boxFeet)
      const shove = (pull: boolean) => () => void send({ type: 'shove', token: me.id, object: tk.id, ...(pull ? { pull: true } : {}) });
      out.push({ id: 'push', label: t('obj.push'), icon: uiIcon('icon_skill_athletics'), on: shove(false), disabled: near });
      out.push({ id: 'pull', label: t('obj.pull'), icon: uiIcon('icon_skill_athletics'), on: shove(true), disabled: near });
    }
    // a seat (a bench): sit on it
    if (tk.prop.seat) out.push({ id: 'sit', label: t('obj.sit'), icon: uiIcon('icon_skill_acrobatics'), disabled: ft > 5 ? t('err.notNextTo') : undefined, on: () => void send({ type: 'sit', token: me.id, object: tk.id }) });
    // Examine (any object, from where you stand) and the DM's choices for it ("|" between them: a ladder, a dying
    // tree); each goes to the DM like a gambit
    const obj = tk.name || t('obj.thing');
    out.push({ id: 'examine', label: t('obj.examine'), icon: uiIcon('icon_skill_perception'), sep: out.length > 0,
      on: () => void send({ type: 'creative', char: mine.id, text: t('obj.examineText', { obj }) }) });
    (tk.prop.use || '').split('|').map(x => x.trim()).filter(Boolean).forEach((what, i) =>
      out.push({ id: `use:${i}`, label: what, icon: uiIcon('icon_skill_investigation'), disabled: ft > 5 ? t('err.notNextTo') : undefined,
        on: () => void send({ type: 'creative', char: mine.id, text: t('obj.useText', { obj, what }) }) }));
    // breakable: the weapon attacks (the server walks into reach like for a creature)
    if (tk.prop.hp) hb.entries.filter(e => e.kind === 'weapon' && e.target === 'token').forEach((e, i) =>
      out.push(item(e, { sep: i === 0, on: fire(e, [tk.id]), hint: `${tk.prop!.hp!.cur}/${tk.prop!.hp!.max} HP`, disabled: e.disabled ? tm(e.disabled) : undefined })));
    return out;
  }
  if (c) out.push({ id: 'look', label: t('pl.look'), icon: uiIcon('icon_skill_investigation'), on: h.look });
  if (!c || !me) return out;
  const talk = hb.entries.find(e => e.id === 'act:talk');
  const ft = gapFt(state, me, tk);
  if (talk) out.push(item(talk, { on: fire(talk, [tk.id]), disabled: talk.disabled ? tm(talk.disabled) : talk.rangeFt && ft > talk.rangeFt ? t('tm.tooFar', { ft }) : undefined }));
  // how far the engine would still walk to get in range (it approaches a single target by itself)
  const eco = state.combat?.economy[mine.id];
  const speed = moveSpeed(mine); // the server's (Haste, Dash, grappled...)
  const budget = state.combat ? Math.max(0, speed - (eco?.moved || 0)) / crawlCost(mine) : speed * 2; // crawling while prone costs double
  const ally = c.side === mine.side;
  const list = hb.entries.filter(e => e.target === 'token' && e.id !== 'act:talk' && !!e.ally === ally);
  list.forEach((e, i) => {
    if (e.options) {
      // Throw: a submenu of what to throw; beyond long range it can't reach (no walking up for a throw)
      out.push(item(e, { sep: i === 0, sub: e.options.map(o => ({
        id: `throw:${o.id}`, label: o.nameMsg ? tm(o.nameMsg) : o.name, icon: throwIconFor(o).src,
        hint: distText(`${o.rangeFt}/${o.longFt} ft · ${o.dmg}`),
        disabled: ft > o.longFt ? t('tm.tooFar', { ft }) : undefined,
        on: () => void send({ type: 'use', char: mine.id, action: e.id, item: o.id, targets: [tk.id] }).then(res => h.after(e, res)),
      })) }));
      return;
    }
    const far = e.rangeFt !== undefined && ft > e.rangeFt;
    if (e.picks?.length && !e.disabled) {
      // a pick first (which potion to give, which arrows to shoot, a spell's damage type): a submenu
      out.push(item(e, { sep: i === 0, sub: e.picks.map(o => ({
        id: `pick:${o.id}`, label: o.nameMsg ? tm(o.nameMsg) : o.name, ...(o.hint ? { hint: tm(o.hint) } : {}),
        on: () => void send({ type: 'use', char: mine.id, action: e.id, item: o.id, targets: [tk.id] }).then(res => h.after(e, res)),
      })) }));
      return;
    }
    out.push(item(e, { sep: i === 0, on: fire(e, [tk.id]), hint: far ? t('tm.walk', { ft }) : undefined,
      disabled: e.disabled ? tm(e.disabled) : far && ft > e.rangeFt! + budget ? t('tm.tooFar', { ft }) : undefined }));
  });
  return out;
}
