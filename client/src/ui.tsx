// Shared pieces of both views: portraits, bars, the turn strip, the log, dice, toasts, the info card,
// and the language (picker, hook, start-up choice).
import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { errorText, getLang, hasKey, isLang, LANGS, onLang, setLang, t, type Lang } from '../../shared/i18n/index.ts';
import type { Action } from '../../shared/protocol.ts';
import { ABILITIES, type Ability, type Character, type GameState, type Id, type LogEntry } from '../../shared/types.ts';
import type { HotbarEntry } from '../../shared/rules-api.ts';
import { SKILLS } from '../../shared/spells.ts';
import items from '../../assets/icons/index.json';
import uiElements from '../../assets/ui/elements.json';
import { iconFor } from './icons.ts';
import { act } from './net.ts';
import './sheet.css';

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
    setLang(l);
    document.documentElement.lang = l;
    try {
      localStorage.setItem('verge.lang', l);
    } catch {}
  };
  return (
    <label className="row">
      {t('lang.label')}
      <select className="field" value={lang} onChange={e => pick(e.target.value as Lang)}>
        {(Object.keys(LANGS) as Lang[]).map(l => <option key={l} value={l}>{LANGS[l]}</option>)}
      </select>
    </label>
  );
}

/** A condition, skill or ability by its key in the current language (unknown ones as they are). */
export const condName = (x: string) => (hasKey(`cond.${x}`) ? t(`cond.${x}`) : x);
export const skillLabel = (k: string) => (hasKey(`skill.${k}`) ? t(`skill.${k}`) : skillName(k));
export const abbr = (a: string) => (hasKey(`ab.${a}`) ? t(`ab.${a}`) : a.toUpperCase());
export const logText = (e: LogEntry) => (e.key ? t(e.key, e.params) : e.text);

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
  return r;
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
  const bg = c?.sheet.portrait ? `url("${c.sheet.portrait}")` : undefined;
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

export function HpBar({ c, width }: { c: Character; width?: number | string }) {
  const { cur, max, temp } = c.sheet.hp;
  return (
    <div className="col" style={{ gap: 1, width }}>
      <div className="bar"><i style={{ width: `${max ? Math.min(100, (100 * cur) / max) : 0}%` }} /></div>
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
        if (!c) return null;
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
          <div key={e.n} className={`log-line ${e.ai ? 'ai' : ''}`} onClick={() => onPick?.(e)}>
            {e.secret && <span className="ttl" style={{ fontSize: 9 }}>{t('ui.secret')} </span>}
            {e.who && <b>{e.who}{e.kind === 'say' ? ': ' : ' '}</b>}
            {e.kind === 'say' ? `"${e.text}"` : logText(e)}
          </div>
        ))}
      </div>
    </div>
  );
}

/** DM dice: one click rolls; Adv/Dis/Secret toggles; a free expression field. */
export function Dice({ secretable = true, as }: { secretable?: boolean; as?: string }) {
  const [adv, setAdv] = useState(0);
  const [secret, setSecret] = useState(false);
  const [expr, setExpr] = useState('');
  const go = (e: string) => send({ type: 'roll', expr: e, adv, secret, as });
  return (
    <div className="row wrap" style={{ gap: 5 }}>
      {['d4', 'd6', 'd8', 'd10', 'd12', 'd20', 'd100'].map(d => (
        <button key={d} className="chip" onClick={() => go(`1${d}`)}>{d}</button>
      ))}
      <button className={`chip ${adv > 0 ? 'on' : ''}`} onClick={() => setAdv(adv > 0 ? 0 : 1)}>{t('dice.adv')}</button>
      <button className={`chip ${adv < 0 ? 'on' : ''}`} onClick={() => setAdv(adv < 0 ? 0 : -1)}>{t('dice.dis')}</button>
      {secretable && <button className={`chip ${secret ? 'on' : ''}`} onClick={() => setSecret(!secret)}>{t('dice.secret')}</button>}
      <form className="row" style={{ gap: 4 }} onSubmit={e => (e.preventDefault(), expr && go(expr), setExpr(''))}>
        <input className="field" style={{ width: 90 }} placeholder="2d6+3" value={expr} onChange={e => setExpr(e.target.value)} aria-label={t('dice.expr')} />
      </form>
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
  const tok = tokenOfChar(state, c.id);
  const player = c.player ? state.players[c.player]?.name : undefined;

  const prof = 2 + Math.floor((Math.max(1, s.level || 1) - 1) / 4);
  const skillKeys = c.kind === 'pc' ? Object.keys(SKILLS) : Object.keys(s.skills); // stat blocks list only theirs

  return (
    <div className={`sheet ${readOnly ? 'ro' : ''}`}>
      <div className="sh-head">
        <Portrait c={c} size={48} />
        <div className="col grow" style={{ gap: 2 }}>
          <span className="sh-name" title={s.name}>{s.name}</span>
          {!isNpcView && <span className="sh-sub">{[s.race, s.cls].filter(Boolean).join(' ') || s.role}</span>}
          {dm && <span className="sh-tag">{c.kind === 'pc' ? (player ? t('card.playedBy', { name: player }) : c.ai ? t('card.aiPlays') : t('card.unclaimed')) : t(`side.${c.side}`)}</span>}
          <div className="sh-hp" title={t('card.hp')} aria-label={t('card.hp')}>
            <Ico id="icon_stat_hp" alt={t('card.hp')} fallback={<span className="ttl">{t('card.hp')}</span>} />
            <span>{isNpcView ? `${s.hp.cur}%` : `${s.hp.cur}/${s.hp.max}${s.hp.temp ? ` +${s.hp.temp}` : ''}`}</span>
            <HpBar c={c} width="100%" />
          </div>
        </div>
      </div>
      {c.conditions.length > 0 && (
        <div className="sh-conds">
          {c.conditions.map(x => {
            const [k, what] = x.split(':'); // "concentrating:Hex"
            const name = condName(k) + (what ? `: ${what}` : '');
            return <Ico key={x} id={`icon_cond_${k}`} alt={name} title={name} fallback={<span className="pip" style={{ background: '#5a3a8a' }}>{name}</span>} />;
          })}
        </div>
      )}
      {!isNpcView && (
        <div className="sh-stats">
          <Stat icon="icon_stat_ac" label={t('card.ac')} value={s.ac} />
          <Stat icon="icon_stat_speed" label={t('card.speed')} value={s.speed} tip={t('card.ft', { n: s.speed })} />
          <Stat icon="icon_stat_init" label={t('card.init')} value={sign(s.initBonus)} />
          {c.kind === 'pc' && <Stat icon="icon_stat_prof" label={t('card.prof')} value={sign(prof)} />}
        </div>
      )}
      {dm && (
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
        </form>
      )}
      {!isNpcView && (
        <>
          <div className="sh-abils">
            {ABILITIES.map(a => (
              <button key={a} className="sh-box sh-abil" onClick={() => rollD20(`${ABBR[a]} check`, mod(s.abilities[a]))} title={t('card.check', { name: abbr(a) })}>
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
                return (
                  <button key={a} className={`sh-box ${p ? 'prof' : ''}`} onClick={() => rollD20(`${ABBR[a]} save`, b)} title={t('card.save', { name: abbr(a) }) + (p ? ` (${t('card.proficient')})` : '')}>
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
                  const p = s.skills[k] !== undefined && s.skills[k] > base;
                  return (
                    <button key={k} className={`sh-row ${p ? 'prof' : ''}`} onClick={() => rollD20(skillName(k), b)} title={p ? `${skillLabel(k)} (${t('card.proficient')})` : skillLabel(k)}>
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
                    <button key={at.name} className="sh-row" title={`${at.name} · ${at.range || t('card.melee')}`} onClick={() => {
                      if (readOnly) return;
                      rollD20(`${at.name} to hit`, at.bonus);
                      if (dmg) send({ type: 'roll', expr: dmg, label: `${at.name} damage`, as, secret: dm && secret });
                    }}>
                      <EntryIcon name={at.name} kind="weapon" /><span className="n">{at.name}</span><span className="b">{sign(at.bonus)}</span><span className="d">{at.damage}</span>
                      <Roll expr={`1d20${sign(at.bonus)}${dmg ? ` · ${dmg}` : ''}`} />
                    </button>
                  );
                })}
              </div>
            </SheetSection>
          )}
          {s.spells.length > 0 && (
            <SheetSection title={t('card.spells')}>
              <div className="sh-grid2">
                {s.spells.map(sp => <div key={sp} className="sh-row" title={sp}><EntryIcon name={sp} kind="spell" /><span className="n">{sp}</span></div>)}
              </div>
            </SheetSection>
          )}
          {s.features.length > 0 && <SheetSection title={t('card.features')}><ul className="sh-feats">{s.features.map((f, i) => <li key={i}>{f}</li>)}</ul></SheetSection>}
          {s.notes && <SheetSection title={t('card.notes')}><span className="sh-text" style={{ whiteSpace: 'pre-line' }}>{s.notes}</span></SheetSection>}
        </>
      )}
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

/** A small framed stat box: the icon (word until it is drawn) and the value; the word stays as tooltip. */
function Stat({ icon, label, value, tip }: { icon: string; label: string; value: ReactNode; tip?: string }) {
  const full = `${label} ${tip ?? value}`;
  return (
    <div className="sh-box sh-stat" title={full} aria-label={full}>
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

/** The character's bag: a grid of framed item slots, gold underneath. Items are campaign content (not
 *  translated). `readOnly` is for other people's bags (no item actions exist yet). */
export function Inventory({ state, c, readOnly }: { state: GameState; c: Character; readOnly?: boolean }) {
  const s = c.sheet;
  return (
    <div className="inv">
      {s.inventory.length ? (
        <div className="inv-grid">
          {s.inventory.map((it, i) => (
            <div key={i} className="sh-box inv-item" title={it}>
              <span className="inv-slot"><img src={itemIcon(it)} alt="" /></span>
              <span className="n">{it}</span>
            </div>
          ))}
        </div>
      ) : (
        <span className="dim">{t('card.empty')}</span>
      )}
      <div className="inv-gold" title={t('card.gold', { gold: s.gold || 0 })}>
        {UI_HAVE.has('icon_stat_gold') ? <img className="sh-ico" src="/assets/ui/1x/icon_stat_gold.png" alt="" /> : <img src={itemIcon('gold coins')} alt="" />}
        <span>{t('card.gold', { gold: s.gold || 0 })}</span>
      </div>
    </div>
  );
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
