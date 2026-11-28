// Shared pieces of both views: portraits, bars, the turn strip, the log, dice, toasts, the info card,
// and the language (picker, hook, start-up choice).
import { portraitOf } from '../../shared/portrait.ts';
import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { errorText, getLang, hasKey, isLang, LANGS, onLang, setLang, t, type Lang } from '../../shared/i18n/index.ts';
import type { ClientAction as Action } from '../../shared/actions/index.ts';
import { ABILITIES, type Ability, type Character, type GameState, type Id, type LogEntry } from '../../shared/types.ts';
import { createPortal } from 'react-dom';
import type { HotbarEntry } from '../../shared/rules-api.ts';
import { SKILLS, acOf, spellKey, spellOf, title } from '../../shared/spells.ts';
import { holderOf } from '../../shared/hotbar.ts';
import { hdText, hitDice } from '../../shared/hitdice.ts';
import { grantHow, openGrantSpell, spellIcon } from './dm/GrantSpell.tsx';
import { openGiveItem } from './dm/GiveItem.tsx';
import { openInventory } from './dm/DmInventory.tsx';
import { openPrepare } from './player/ClassWindow.tsx';
import { prepOffer } from '../../shared/prepare.ts';
import { bonusParts, featKey } from './sheetTips.ts';
import items from '../../assets/icons/index.json';
import uiElements from '../../assets/ui/elements.json';
import { iconFor } from './icons.ts';
import { AdvSwitch, DieButton, Toggle, UiIcon } from './toggle.tsx';
import { act } from './net.ts';
import { holdTurn } from './dm/nextturn.ts';
import { HP_FILL, HP_FLASH, hpChange, hpPct, hpSettle, hpStart, isDenial } from './uifx/logic.ts';
import { denied } from './uifx/denied.ts';
import { VoiceRow } from './audio/VoiceRow.tsx';
import { MemorySection } from './dm/MemorySection.tsx';
import { Bag } from './shop/Bag.tsx';
import './sheet.css';
import { keepUnitsOnLangSwitch, UnitsPicker } from './units.tsx';
import { Speech } from './speech.tsx';
import { distNum, distText } from '../../shared/units.ts';

/* ------------------------------------------------------------------ language */

/** The start-up language: ?lang=, else the saved choice, else the browser's, else English. */
export function initLang() {
  let saved: string | null = null;
  try {
    saved = localStorage.getItem('verge.lang');
  } catch {}
  const q = new URLSearchParams(location.search).get('lang');
  const nav = (navigator.language || 'en').slice(0, 2).toLowerCase();
  setLang([q, saved, nav].find(isLang) || 'en');
  document.documentElement.lang = getLang();
}

/** Re-renders the component when the language changes (use it near the top of the tree). */
export const useLang = () => useSyncExternalStore(onLang, getLang);

export function LangPicker() {
  const lang = useLang();
  const pick = (l: Lang) => {
    keepUnitsOnLangSwitch(); // feet stay feet when the DM switches to German (units.tsx)
    setLang(l);
    document.documentElement.lang = l;
    try {
      localStorage.setItem('verge.lang', l);
    } catch {}
  };
  return (
    <>
      <label className="row">
        {t('lang.label')}
        <select className="field" value={lang} onChange={e => pick(e.target.value as Lang)}>
          {(Object.keys(LANGS) as Lang[]).map(l => <option key={l} value={l}>{LANGS[l]}</option>)}
        </select>
      </label>
      <UnitsPicker />
    </>
  );
}

/** A condition, skill or ability by its key in the current language (unknown ones as they are). */
export const condName = (x: string) => (hasKey(`cond.${x}`) ? t(`cond.${x}`) : x);
export const skillLabel = (k: string) => (hasKey(`skill.${k}`) ? t(`skill.${k}`) : skillName(k));
export const abbr = (a: string) => (hasKey(`ab.${a}`) ? t(`ab.${a}`) : a.toUpperCase());
export const logText = (e: LogEntry) => (e.key ? t(e.key, e.params) : e.text);
/** A log line's details on hover: the "<key>.tip" text when there is one (the fight difficulty's XP numbers). */
export const logTip = (e: LogEntry) => (e.key && hasKey(`${e.key}.tip`) ? t(`${e.key}.tip`, e.params) : undefined);

/* ------------------------------------------------------------------ toasts + send */

let toastSet: ((m: string) => void) | null = null;
export function toast(m: string) {
  toastSet?.(m);
}
export function Toasts() {
  const [msg, setMsg] = useState({ text: '', n: 0 });
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    toastSet = m => {
      setMsg(p => ({ text: m, n: p.n + 1 }));
      clearTimeout(timer);
      timer = setTimeout(() => setMsg(p => ({ ...p, text: '' })), 3500);
    };
    return () => void (toastSet = null);
  }, []);
  // a new key per message restarts the pop-in animation even when the same text comes twice
  return msg.text ? <div key={msg.n} className="toast win" role="status">{msg.text}</div> : null;
}

/** act() that shows a refusal as a toast (in the player's language when the server sent a key). */
export async function send(a: Action) {
  const r = await act(a);
  if (!r.ok && (r.error || r.errorKey)) toast(errorText(r));
  if (!r.ok && isDenial(a.type)) denied(); // out of actions, range or turn: the action bar shakes
  return r;
}

/** The DM's Next turn: an online player's untouched turn asks once first (dm/nextturn.ts). */
export function dmNextTurn(state: GameState) {
  const name = holdTurn(state);
  if (name) toast(t('dm.endTurnSure', { name }));
  else void send({ type: 'nextTurn' });
}

/* --------------------------------------------------------------------- helpers */

export const mod = (score: number) => Math.floor((score - 10) / 2);
export const sign = (n: number) => (n >= 0 ? `+${n}` : `${n}`);
/** English abbreviations: roll labels go to the log and the AI in English. */
export const ABBR: Record<Ability, string> = { str: 'STR', dex: 'DEX', con: 'CON', int: 'INT', wis: 'WIS', cha: 'CHA' };
export const skillName = (k: string) => k.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
export const isDown = (c?: Character) => !!c && (c.conditions.includes('down') || c.conditions.includes('dead'));
export const tokensOf = (s: GameState) => Object.values(s.scenes[s.activeScene]?.tokens || {});
export const charOfToken = (s: GameState, tokenId?: Id | null) => {
  const t = tokenId ? s.scenes[s.activeScene]?.tokens[tokenId] : undefined;
  return t?.charId ? s.characters[t.charId] : undefined;
};
export const tokenOfChar = (s: GameState, charId?: Id) => tokensOf(s).find(t => t.charId === charId);
export const currentTokenId = (s: GameState) => (s.combat && s.combat.turn >= 0 ? s.combat.order[s.combat.turn]?.tokenId : undefined);

/* ------------------------------------------------------------------ small pieces */

export function Portrait({ c, name, on, size = 44, onClick }: { c?: Character; name?: string; on?: boolean; size?: number; onClick?: () => void }) {
  const n = c?.sheet.name || name || '?';
  const pic = portraitOf(c); // an outside link a player set never loads (shared/portrait.ts)
  const bg = pic ? `url("${pic.replace(/["\\]/g, encodeURIComponent)}")` : undefined;
  const ring = c?.side === 'enemy' ? 'var(--enemy)' : c?.side === 'party' ? 'var(--party)' : '#666';
  const props = {
    className: `por ${on ? 'on' : ''} ${isDown(c) ? 'down' : ''}`,
    style: { width: size, height: size, backgroundImage: bg, backgroundColor: ring, cursor: onClick ? 'pointer' : 'default', padding: 0, display: 'block' },
    title: n,
    // no picture: initials in the middle (the ported portraits already show initials themselves)
    children: !bg && <span className="lbl" style={{ top: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'none', fontSize: size > 36 ? 12 : 9 }}>{n.split(/\s+/).map(w => w[0]).join('').slice(0, 2).toUpperCase()}</span>,
  };
  // a button only when it does something itself (portraits often sit inside a bigger button)
  return onClick ? <button {...props} onClick={onClick} aria-label={n} /> : <span {...props} aria-hidden="true" />;
}

/** HP bar. A hit leaves the lost chunk lit behind the fill (it flashes, then shrinks after a moment); healing
 *  fills smoothly (uifx/logic.ts hpChange). A different character starts fresh. */
export function HpBar({ c, width }: { c: Character; width?: number | string }) {
  const { cur, max, temp } = c.sheet.hp;
  const pct = hpPct(cur, max);
  const [hp, setHp] = useState(() => ({ id: c.id, ...hpStart(pct) }));
  useEffect(() => {
    if (hp.id !== c.id) setHp({ id: c.id, ...hpStart(pct) });
    else if (pct !== hp.pct) setHp({ id: c.id, ...hpChange(hp, pct) });
  }, [c.id, pct]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (hp.phase === 'idle') return;
    const id = setTimeout(() => setHp(h => ({ id: h.id, ...hpSettle(h) })), hp.phase === 'hit' ? HP_FLASH : HP_FILL);
    return () => clearTimeout(id);
  }, [hp]);
  const same = hp.id === c.id;
  return (
    <div className="col" style={{ gap: 1, width }}>
      <div className={`bar hpbar hp-${same ? hp.phase : 'idle'}`}>
        <b className="hp-lag" style={{ width: `${same ? hp.lag : pct}%` }} />
        <i style={{ width: `${same ? hp.pct : pct}%` }} />
      </div>
      {temp > 0 && <div className="bar temp" style={{ height: 4 }}><i style={{ width: `${Math.min(100, (100 * temp) / (max || 1))}%` }} /></div>}
    </div>
  );
}

/** Portraits in turn order (in combat) or the party (out of combat). */
export function TurnStrip({ state, onPick, size = 44 }: { state: GameState; onPick?: (tokenId: Id) => void; size?: number }) {
  const cur = currentTokenId(state);
  const ids = state.combat ? state.combat.order.map(o => o.tokenId) : tokensOf(state).filter(t => t.charId && state.characters[t.charId]?.kind === 'pc').map(t => t.id);
  return (
    <div className="row" style={{ gap: 10, justifyContent: 'center' }}>
      {state.combat && <span className="ttl" style={{ color: '#fff' }}>{t('ui.round', { round: state.combat.round })}</span>}
      {ids.map(id => {
        const c = charOfToken(state, id);
        if (!c || c.conditions.includes('dead')) return null; // the dead have no more turns (server skips them)
        return (
          <div key={id} className="col" style={{ gap: 3, alignItems: 'center' }}>
            <Portrait c={c} on={id === cur} size={size} onClick={onPick && (() => onPick(id))} />
            <HpBar c={c} width={size} />
          </div>
        );
      })}
    </div>
  );
}

export function LogList({ entries, onPick }: { entries: LogEntry[]; onPick?: (e: LogEntry) => void }) {
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  const last = entries.at(-1)?.n;
  // newest line in view: on every new entry (the list is capped, so its length stops changing) ...
  useEffect(() => {
    if (el) el.scrollTop = el.scrollHeight;
  }, [el, last]);
  // ... and whenever the box or its lines change size: a hidden log (the player's tab) opening, the pixel
  // font arriving after the first render (taller lines), a window resize re-wrapping them
  useEffect(() => {
    if (!el) return;
    const ro = new ResizeObserver(() => (el.scrollTop = el.scrollHeight));
    ro.observe(el);
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    return () => ro.disconnect();
  }, [el]);
  return (
    <div className="scroll grow" ref={setEl}>
      <div className="col" style={{ gap: 1 }}>
        {entries.map(e => (
          <div key={e.n} className={`log-line ${e.ai ? 'ai' : ''}`} onClick={() => onPick?.(e)} title={logTip(e)}>
            {e.secret && <span className="ttl" style={{ fontSize: 9 }}>{t('ui.secret')} </span>}
            {e.who && <b>{e.who}{e.kind === 'say' ? ': ' : ' '}</b>}
            {e.kind === 'say' ? <Speech text={e.text} /> : logText(e)}
          </div>
        ))}
      </div>
    </div>
  );
}

/** DM dice: one click rolls; a Dis/Normal/Adv switch and a Secret toggle; a free expression field. */
export function Dice({ secretable = true, as }: { secretable?: boolean; as?: string }) {
  const [adv, setAdv] = useState(0);
  const [secret, setSecret] = useState(false);
  const [expr, setExpr] = useState('');
  const [mod, setMod] = useState(0); // added to every die button roll (click the number to reset)
  const go = (e: string) => send({ type: 'roll', expr: e, adv, secret, as });
  const withMod = (e: string) => (mod ? `${e}${mod > 0 ? '+' : ''}${mod}` : e);
  return (
    <div className="col dicepanel" style={{ gap: 5 }}>
      <div className="dicerow">
        {[4, 6, 8, 10, 12, 20, 100].map(d => <DieButton key={d} d={d} onClick={() => go(withMod(`1d${d}`))} />)}
      </div>
      <div className="row wrap" style={{ gap: 8 }}>
        <div className="row modstep" style={{ gap: 2 }} aria-label={t('dice.mod')}>
          <button className="chip" onClick={() => setMod(m => Math.max(-20, m - 1))} aria-label={t('pl.modMinus')}>−</button>
          <button className="chip modval" onClick={() => setMod(0)} title={t('dice.modReset')}>{mod >= 0 ? `+${mod}` : mod}</button>
          <button className="chip" onClick={() => setMod(m => Math.min(30, m + 1))} aria-label={t('pl.modPlus')}>+</button>
        </div>
        <AdvSwitch adv={adv} setAdv={setAdv} />
        {secretable && <Toggle on={secret} onChange={setSecret} label={t('dice.secret')} icon="icon_dice_secret" />}
        <form className="row" style={{ gap: 4 }} onSubmit={e => (e.preventDefault(), expr && go(expr), setExpr(''))}>
          <input className="field" style={{ width: 84 }} placeholder="2d6+3" value={expr} onChange={e => setExpr(e.target.value)} aria-label={t('dice.expr')} />
        </form>
      </div>
    </div>
  );
}

export function Section({ title, children, right }: { title: string; children: ReactNode; right?: ReactNode }) {
  return (
    <div className="col" style={{ gap: 3 }}>
      <div className="row" style={{ justifyContent: 'space-between' }}><span className="ttl">{title}</span>{right}</div>
      {children}
    </div>
  );
}

/* --------------------------------------------------------------- the info card */

/** A character's sheet or stat block. Every number that can be rolled is a button (rolled in the open,
 *  or secretly for the DM when `secret`). `dm` adds HP and condition edits. Roll labels stay English
 *  (they go to the log and the AI); what's shown is translated. */
export function CharCard({ state, c, dm, secret, readOnly }: { state: GameState; c: Character; dm?: boolean; secret?: boolean; readOnly?: boolean }) {
  const s = c.sheet;
  const [hpDelta, setHpDelta] = useState('');
  const as = s.name;
  const rollD20 = (label: string, bonus: number) => !readOnly && send({ type: 'roll', expr: `1d20${sign(bonus)}`, label: `${label}`, as, secret: dm && secret });
  const isNpcView = !dm && c.kind === 'npc'; // players see NPCs as name + rough HP only
  const pctHp = isNpcView && state.settings.enemyHp !== 'full'; // table rule Full: the real numbers
  const tok = tokenOfChar(state, c.id);
  const holder = holderOf(state, c), player = holder ? state.players[holder]?.name : undefined; // a battle extra: who plays it this fight

  const prof = 2 + Math.floor((Math.max(1, s.level || 1) - 1) / 4);
  const pool = isNpcView ? undefined : hitDice(state, c); // hit dice (shared/hitdice.ts)
  const skillKeys = c.kind === 'pc' ? Object.keys(SKILLS) : Object.keys(s.skills); // stat blocks list only theirs
  const tip = useTip();
  const click = (expr: string) => (readOnly ? undefined : t('sh.click', { expr }));
  /** "DEX +3 + proficiency +2 + expertise +2 = +7", and whether it's proficient / expertise */
  const math = (ab: Ability | undefined, total: number) => {
    const base = ab ? mod(s.abilities[ab]) : 0;
    const p = bonusParts(base, total, prof);
    const parts = [ab ? `${abbr(ab)} ${sign(base)}` : '', p.prof && t('sh.part.prof', { n: sign(p.prof) }), p.exp && t('sh.part.exp', { n: sign(p.exp) }), p.other && t('sh.part.other', { n: sign(p.other) })].filter(Boolean);
    const lines = [t('sh.math', { parts: parts.join(' + '), total: sign(total) })];
    if (p.exp) lines.unshift(t('sh.isExp'));
    else if (p.prof) lines.unshift(t('sh.isProf'));
    return { lines, prof: p.prof > 0 };
  };
  const statTip = (k: string, value?: string) => tip.on({ title: t(`sh.${k}.t`) + (value ? ` ${value}` : ''), icon: `icon_stat_${k}`, lines: [t(`sh.${k}`)] });

  return (
    <div className={`sheet ${readOnly ? 'ro' : ''}`}>
      {tip.node}
      <div className="sh-head">
        <Portrait c={c} size={48} />
        <div className="col grow" style={{ gap: 2 }}>
          <span className="sh-name" title={s.name}>{s.name}</span>
          {!isNpcView && <span className="sh-sub">{[s.race, s.cls].filter(Boolean).join(' ') || s.role}</span>}
          {dm && <span className="sh-tag">{c.kind === 'pc' ? (player ? t('card.playedBy', { name: player }) : c.ai ? t('card.aiPlays') : t('card.unclaimed')) : t(`side.${c.side}`)}</span>}
          <div className="sh-hp" aria-label={t('sh.hp.t')} {...statTip('hp', pctHp ? (s.hp.max ? `${s.hp.cur}%` : '?') : `${s.hp.cur}/${s.hp.max}`)}>
            <Ico id="icon_stat_hp" alt={t('card.hp')} fallback={<span className="ttl">{t('card.hp')}</span>} />
            <span>{pctHp ? (s.hp.max ? `${s.hp.cur}%` : '?') : `${s.hp.cur}/${s.hp.max}${s.hp.temp ? ` +${s.hp.temp}` : ''}`}</span>
            <HpBar c={c} width="100%" />
          </div>
          {pool && (
            <div className="sh-hd" aria-label={`${t('hd.sheet')} ${pool.left}/${pool.total}`} {...tip.on({ title: `${t('hd.sheet')} ${hdText(pool)}`, icon: `icon_dice_d${pool.die}`, lines: [t('hd.sheetTip')] })}>
              <Ico id={`icon_dice_d${pool.die}`} alt={t('hd.sheet')} fallback={<span className="ttl">{t('hd.sheet')}</span>} />
              <span>{t('hd.sheetLine', { left: pool.left, total: pool.total, die: pool.die })}</span>
            </div>
          )}
        </div>
      </div>
      {c.conditions.length > 0 && (
        <div className="sh-conds">
          {c.conditions.map(x => {
            const [k, what] = x.split(':'); // "concentrating:Hex"
            const name = condName(k) + (what ? `: ${what}` : '');
            return (
              <span key={x} className="sh-cond" {...tip.on({ title: name, icon: `icon_cond_${k}`, lines: hasKey(`sh.cond.${k}`) ? [t(`sh.cond.${k}`)] : [] })}>
                <Ico id={`icon_cond_${k}`} alt={name} fallback={<span className="pip" style={{ background: '#5a3a8a' }}>{name}</span>} />
              </span>
            );
          })}
        </div>
      )}
      {!isNpcView && (
        <div className="sh-stats">
          <Stat icon="icon_stat_ac" label={t('card.ac')} value={acOf(c)} on={statTip('ac', String(acOf(c)))} />
          <Stat icon="icon_stat_speed" label={t('card.speed')} value={distNum(s.speed)} on={statTip('speed', t('card.ft', { n: s.speed }))} />
          <Stat icon="icon_stat_init" label={t('card.init')} value={sign(s.initBonus)} on={statTip('init', sign(s.initBonus))} />
          {c.kind === 'pc' && <Stat icon="icon_stat_prof" label={t('card.prof')} value={sign(prof)} on={statTip('prof', sign(prof))} />}        </div>
      )}
      {dm && !readOnly && (
        <form className="sh-dm" onSubmit={e => {
          e.preventDefault();
          const n = Number(hpDelta);
          if (n) send({ type: 'setHp', char: c.id, delta: n });
          setHpDelta('');
        }}>
          <input className="field" style={{ width: 70 }} placeholder="-5 / +3" value={hpDelta} onChange={e => setHpDelta(e.target.value)} aria-label={t('card.hpBy')} />
          <button className="chip">{t('card.hp')}</button>
          {tok && <button type="button" className="chip" onClick={() => send({ type: 'updateToken', token: tok.id, hidden: !tok.hidden })}>{tok.hidden ? t('card.reveal') : t('card.hide')}</button>}
          <ConditionAdd c={c} />
          {c.kind === 'pc' && <button type="button" className="chip" onClick={() => openGrantSpell(c.id)}>{t('gs.menu')}</button>}
          <button type="button" className="chip" onClick={() => openGiveItem(c.id)}>{t('tm.giveItem')}</button>
          <button type="button" className="chip" onClick={() => openInventory(c.id)}>{t('tm.inventory')}</button>
        </form>
      )}
      {(dm || (!readOnly && !isNpcView)) && <VoiceRow state={state} c={c} />}
      {!isNpcView && (
        <>
          <div className="sh-abils">
            {ABILITIES.map(a => (
              <button key={a} className="sh-box sh-abil" onClick={() => rollD20(`${ABBR[a]} check`, mod(s.abilities[a]))} aria-label={t('card.check', { name: abbr(a) })}
                {...tip.on({ title: t('card.check', { name: abbr(a) }), icon: `icon_ability_${a}`, lines: [t(`sh.ab.${a}`), t('sh.score', { score: s.abilities[a], mod: sign(mod(s.abilities[a])) }), t('sh.check')], foot: click(`1d20${sign(mod(s.abilities[a]))}`) })}>
                <span className="k"><Ico id={`icon_ability_${a}`} />{abbr(a)}</span>
                <span className="m">{sign(mod(s.abilities[a]))}</span>
                <span className="s">{s.abilities[a]}</span>
                <Roll expr={`1d20${sign(mod(s.abilities[a]))}`} />
              </button>
            ))}
          </div>
          <SheetSection title={t('card.saves')}>
            <div className="sh-saves">
              {ABILITIES.map(a => {
                const b = s.saves[a] ?? mod(s.abilities[a]);
                const p = s.saveProf.includes(a);
                const m = math(a, b);
                return (
                  <button key={a} className={`sh-box ${p ? 'prof' : ''}`} onClick={() => rollD20(`${ABBR[a]} save`, b)} aria-label={t('card.save', { name: abbr(a) })}
                    {...tip.on({ title: t('sh.save.t', { name: abbr(a) }), icon: `icon_ability_${a}`, lines: [t('sh.save'), ...m.lines], foot: click(`1d20${sign(b)}`) })}>
                    <Ico id={`icon_ability_${a}`} /><span className="sh-pm" /><span>{abbr(a)}</span><span className="b">{sign(b)}</span><Roll expr={`1d20${sign(b)}`} />
                  </button>
                );
              })}
            </div>
          </SheetSection>
          {skillKeys.length > 0 && (
            <SheetSection title={t('card.skills')}>
              <div className="sh-list">
                {skillKeys.map(k => {
                  const ab = SKILLS[k];
                  const base = ab ? mod(s.abilities[ab]) : 0;
                  const b = s.skills[k] ?? base;
                  const m = math(ab, b);
                  const p = m.prof;
                  return (
                    <button key={k} className={`sh-row ${p ? 'prof' : ''}`} onClick={() => rollD20(skillName(k), b)} aria-label={skillLabel(k)}
                      {...tip.on({ title: skillLabel(k), icon: `icon_skill_${k}`, lines: [hasKey(`sh.skill.${k}`) ? t(`sh.skill.${k}`) : '', ...m.lines], foot: click(`1d20${sign(b)}`) })}>
                      <Ico id={`icon_skill_${k}`} /><span className="sh-pm" /><span className="n">{skillLabel(k)}</span>{ab && <span className="a">{abbr(ab)}</span>}<span className="b">{sign(b)}</span><Roll expr={`1d20${sign(b)}`} />
                    </button>
                  );
                })}
              </div>
            </SheetSection>
          )}
          {s.attacks.length > 0 && (
            <SheetSection title={t('card.attacks')}>
              <div className="sh-list">
                {s.attacks.map(at => {
                  const dmg = at.damage.match(/^[\dd+\- ]+/)?.[0].trim(); // "1d6+2 piercing" -> "1d6+2"
                  return (
                    <button key={at.name} className="sh-row" aria-label={at.name} onClick={() => {
                      if (readOnly) return;
                      rollD20(`${at.name} to hit`, at.bonus);
                      if (dmg) send({ type: 'roll', expr: dmg, label: `${at.name} damage`, as, secret: dm && secret });
                    }} {...tip.on({ title: at.name, src: iconFor({ name: at.name, kind: 'weapon' } as HotbarEntry).src, lines: [
                      t('sh.atk.hit', { bonus: sign(at.bonus) }), t('sh.atk.dmg', { dmg: at.damage }), t('sh.atk.range', { range: at.range || t('card.melee') }),
                    ], foot: click(`1d20${sign(at.bonus)}${dmg ? ` · ${dmg}` : ''}`) })}>
                      <EntryIcon name={at.name} kind="weapon" /><span className="n">{at.name}</span><span className="b">{sign(at.bonus)}</span><span className="d">{at.damage}</span>
                      <Roll expr={`1d20${sign(at.bonus)}${dmg ? ` · ${dmg}` : ''}`} />
                    </button>
                  );
                })}
              </div>
            </SheetSection>
          )}
          {!readOnly && c.kind === 'pc' && prepOffer(s) && <button type="button" className="btn sh-prep" onClick={() => openPrepare(c.id)}>{t('prep.btn')}</button>}
          {s.spells.length > 0 && (
            <SheetSection title={t('card.spells')}>
              <div className="sh-grid2">
                {s.spells.map(sp => (
                  <div key={sp} className="sh-row" {...tip.on({ title: sp, src: iconFor({ name: sp, kind: 'spell' } as HotbarEntry).src, lines: spellLines(sp) })}>
                    <EntryIcon name={sp} kind="spell" /><span className="n">{sp}</span>
                  </div>
                ))}
              </div>
            </SheetSection>
          )}
          {!!s.granted?.length && (
            <SheetSection title={t('gs.granted')}>
              <div className="sh-list sh-granted">
                {s.granted.map(g => (
                  <div key={g.key} className="sh-row" {...tip.on({ title: t(`sp.${g.key}`), src: spellIcon(g.key).src, lines: [grantHow(g.per), ...spellLines(g.key)] })}>
                    <EntryIcon name={title(g.key)} kind="spell" /><span className="n">{t(`sp.${g.key}`)}</span><span className="h">{grantHow(g.per)}</span>
                    {dm && !readOnly && <button className="icon-btn" onClick={() => send({ type: 'ungrantSpell', char: c.id, spell: g.key })} aria-label={t('gs.remove', { spell: t(`sp.${g.key}`) })} title={t('gs.remove', { spell: t(`sp.${g.key}`) })}>✕</button>}
                  </div>
                ))}
              </div>
            </SheetSection>
          )}
          {!!s.feats?.length && <SheetSection title={t('card.feats')}><ul className="sh-feats">{s.feats.map(f => {
            const picks = Object.values(f.picks || {}).flat().map(x => x.replace(/[-_]/g, ' ')).join(', ');
            return <li key={f.id} {...tip.on({ title: t(`feat.${f.id}`), lines: [t(`feat.${f.id}.text`), picks] })}>{t(`feat.${f.id}`)}{f.ab ? ` (${abbr(f.ab)} +1)` : ''}{picks ? `: ${picks}` : ''}</li>;
          })}</ul></SheetSection>}
          {s.features.length > 0 && <SheetSection title={t('card.features')}><ul className="sh-feats">{s.features.map((f, i) => {
            const fk = featKey(f);
            const known = hasKey(`sh.feat.${fk.key}`);
            // the sheet's own text is campaign content (English); a known feature also gets our summary
            return <li key={i} {...tip.on({ title: distText(fk.name || f), lines: [known ? t(`sh.feat.${fk.key}`) : '', f !== fk.name ? distText(f) : ''] })}>{distText(f)}</li>;
          })}</ul></SheetSection>}
          {s.notes && <SheetSection title={t('card.notes')}><span className="sh-text" style={{ whiteSpace: 'pre-line' }}>{s.notes}</span></SheetSection>}
        </>
      )}
      {dm && !readOnly && <MemorySection state={state} c={c} />}
    </div>
  );
}

/* ------------------------------------------------------------- sheet pieces */

const UI_HAVE = new Set(Object.keys((uiElements as { elements: Record<string, unknown> }).elements));
/** A kit icon (assets/ui/1x/<id>.png) when it is drawn already, else the fallback (nothing by default). */
function Ico({ id, alt = '', title, fallback = null }: { id: string; alt?: string; title?: string; fallback?: ReactNode }) {
  return UI_HAVE.has(id) ? <img className="sh-ico" src={`/assets/ui/1x/${id}.png`} alt={alt} title={title} /> : <>{fallback}</>;
}

/** Shown on hover/focus of a rollable button: the die and what a click rolls. */
const Roll = ({ expr }: { expr: string }) => <span className="sh-roll"><Ico id="icon_stat_dice" />{expr}</span>;

/** The 20 px icon of an attack or spell (same pick as the action bar). */
function EntryIcon({ name, kind }: { name: string; kind: 'weapon' | 'spell' }) {
  const ic = iconFor({ name, kind } as HotbarEntry);
  return <img className="sh-ico" src={ic.src} alt="" style={ic.big ? undefined : { width: 24, height: 24, margin: -2 }} />;
}

/* Hover/focus tooltips of the sheet: one per card, drawn into <body> (fixed) so the drawer's scroll box
   can't clip it; beside the hovered thing, flipped left when there's no room on the right. */
type TipData = { title: string; icon?: string; src?: string; lines: string[]; foot?: string };
function useTip() {
  const [tip, setTip] = useState<{ d: TipData; r: DOMRect } | null>(null);
  useEffect(() => {
    if (!tip) return;
    const close = () => setTip(null);
    addEventListener('scroll', close, true);
    return () => removeEventListener('scroll', close, true);
  }, [tip]);
  const on = (d: TipData) => {
    const show = (e: { currentTarget: Element }) => setTip({ d, r: e.currentTarget.getBoundingClientRect() });
    const hide = () => setTip(null);
    return { onMouseEnter: show, onMouseLeave: hide, onFocus: show, onBlur: hide };
  };
  return { on, node: tip && createPortal(<TipBox d={tip.d} r={tip.r} />, document.body) };
}

function TipBox({ d, r }: { d: TipData; r: DOMRect }) {
  const W = 280;
  const left = r.right + 10 + W <= innerWidth - 8 ? r.right + 10 : Math.max(8, r.left - 10 - W);
  const fit = (el: HTMLDivElement | null) => {
    if (el) el.style.top = `${Math.max(8, Math.min(r.top - 8, innerHeight - 8 - el.offsetHeight))}px`;
  };
  const src = d.src || (d.icon && UI_HAVE.has(d.icon) ? `/assets/ui/1x/${d.icon}.png` : undefined);
  return (
    <div className="sh-tip" role="tooltip" ref={fit} style={{ left, top: r.top, width: W }}>
      <div className="sh-tip-h"><b>{d.title}</b>{src && <img src={src} alt="" />}</div>
      {d.lines.filter(Boolean).map((l, i) => <span key={i}>{l}</span>)}
      {d.foot && <span className="sh-tip-f"><Ico id="icon_stat_dice" />{d.foot}</span>}
    </div>
  );
}

/** A spell's tooltip lines from the rules data: level, cost, range/area, attack or save, damage, effect. */
function spellLines(name: string): string[] {
  const d = spellOf(name);
  if (!d) return [];
  const dmgType = d.type && hasKey(`dmg.${d.type}`) ? ` ${t(`dmg.${d.type}`)}` : '';
  return [
    `${d.lvl ? t('tip.cat.spell', { level: d.lvl }) : t('tip.cat.cantrip')} · ${t(d.bonus ? 'tip.cost.bonus' : d.reaction ? 'tip.cost.reaction' : 'tip.cost.action')}${d.conc ? ` · ${t('tip.conc')}` : ''}${d.ritual ? ` · ${t('tip.ritual')}` : ''}`,
    [d.shape && d.size ? distText(`${d.size} ft ${t(`shape.${d.shape}`)}`) : '', d.range ? t('sh.atk.range', { range: t('tip.rangeFt', { ft: d.range }) }) : ''].filter(Boolean).join(' · '),
    d.kind === 'atk' ? t('sh.sp.atk') : '',
    d.save ? t('sh.save.t', { name: abbr(d.save) }) + (d.half ? ` (${t('sh.sp.half')})` : '') : '',
    d.kind === 'heal' && d.dmg ? t('hb.heal.text', { dice: d.dmg }) : d.dmg && !d.cond ? t('sh.sp.dmg', { dmg: `${d.count ? `${d.count} x ` : ''}${d.dmg}${dmgType}` }) : '',
    d.dice ? t('sh.sp.dmg', { dmg: `+${d.dice}` }) : '',
    d.cond ? t('sh.sp.cond', { cond: d.cond.split(',').map(condName).join(', ') }) : '',
    t(`sp.${spellKey(name)}.text`),
  ];
}

/** A small framed stat box: the icon (word until it is drawn) and the value; the full word is in the tooltip. */
function Stat({ icon, label, value, on }: { icon: string; label: string; value: ReactNode; on: ReturnType<ReturnType<typeof useTip>['on']> }) {
  return (
    <div className="sh-box sh-stat" aria-label={`${label} ${value}`} {...on}>
      <Ico id={icon} alt={label} fallback={<span className="k">{label}</span>} />
      <span>{value}</span>
    </div>
  );
}

function SheetSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="sh-sec">
      <span className="ttl">{title}</span>
      <div className="sh-div" />
      {children}
    </div>
  );
}

const ITEMS = items as { id: string; keywords: string[] }[];
/** The borrowed 24 px item icon whose keyword appears in the name (longest keyword wins), else a generic one. */
export function itemIcon(name: string) {
  const n = name.toLowerCase();
  let best = { id: 'generic_item', len: 0 };
  for (const i of ITEMS) for (const k of i.keywords) if (k.length > best.len && n.includes(k)) best = { id: i.id, len: k.length };
  return `/assets/icons/${best.id}.png`;
}

/** The character's bag (BG3 style, client/src/shop/Bag.tsx): item slots, gold, weight, tooltips, right-click
 *  menu, drag to the bar / paper doll. `readOnly` is for other people's bags; `doll` adds the equipment panel. */
export function Inventory({ state, c, readOnly, doll }: { state: GameState; c: Character; readOnly?: boolean; doll?: boolean }) {
  return <Bag state={state} c={c} readOnly={readOnly} doll={doll} />;
}

const CONDITIONS = ['prone', 'poisoned', 'restrained', 'frightened', 'charmed', 'blinded', 'stunned', 'invisible', 'concentrating'];
function ConditionAdd({ c }: { c: Character }) {
  return (
    <select className="field" style={{ width: 110 }} value="" aria-label={t('card.toggleCond')} onChange={e => {
      const v = e.target.value;
      if (v) send({ type: 'setConditions', char: c.id, conditions: c.conditions.includes(v) ? c.conditions.filter(x => x !== v) : [...c.conditions, v] });
    }}>
      <option value="">{t('card.condition')}</option>
      {CONDITIONS.map(x => <option key={x} value={x}>{c.conditions.includes(x) ? `✓ ${condName(x)}` : condName(x)}</option>)}
    </select>
  );
}
