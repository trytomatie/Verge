// The Prepare spells window (character sheet button "Prepare spells", the player's own PC or any PC for the DM):
// the class's choosable spells by level as square slots with tooltips, always-prepared ones ticked and locked, one
// counter "n of max" for all levels, Save -> prepareSpells (server/rules/classui.ts checks it again). A wizard's
// window also copies spells from spell scrolls in the bag into the spellbook (copySpell).
// Opened through openPrepare(charId); PrepareHost is mounted once on the player and the DM screen. A multiclassed PC
// with two preparing classes (cleric and wizard) gets a tab per class: each has its own list and count.
import { useEffect, useState, type ReactNode } from 'react';
import { copyOffer, prepClasses, prepKey, prepOffer } from '../../../shared/prepare.ts';
import type { ClassId } from '../../../shared/classes/types.ts';
import { t } from '../../../shared/i18n/index.ts';
import { SPELLS } from '../../../shared/spells.ts';
import type { Character, GameState, Id } from '../../../shared/types.ts';
import { Group, SpellGrid, spellLabel } from '../create/parts.tsx';
import { abbr, send, toast } from '../ui.tsx';

let opener: ((id: Id | null) => void) | null = null;
/** Opens the Prepare spells window for a PC. */
export const openPrepare = (id: Id) => opener?.(id);

export function PrepareHost({ state, dm }: { state: GameState; dm?: boolean }) {
  const [open, setOpen] = useState<Id | null>(null);
  useEffect(() => {
    opener = setOpen;
    return () => void (opener = null);
  }, []);
  const c = open ? state.characters[open] : undefined;
  if (!c || c.kind !== 'pc' || !prepOffer(c.sheet)) return null;
  return <PrepareTabs key={c.id} state={state} c={c} dm={dm} onClose={() => setOpen(null)} />;
}

function PrepareTabs(p: { state: GameState; c: Character; dm?: boolean; onClose: () => void }) {
  const list = prepClasses(p.c.sheet);
  const [cls, setCls] = useState<ClassId>(list[0]);
  const tabs = list.length > 1 ? <div className="cc-chips">{list.map(id => <button key={id} className={`chip ${id === cls ? 'on' : ''}`} onClick={() => setCls(id)}>{t(`cls.${id}`)}</button>)}</div> : null;
  return <PrepareWindow key={cls} {...p} cls={list.includes(cls) ? cls : list[0]} tabs={tabs} />;
}

function PrepareWindow({ state, c, dm, onClose, cls, tabs }: { state: GameState; c: Character; dm?: boolean; onClose: () => void; cls: ClassId; tabs: ReactNode }) {
  const sh = c.sheet;
  const o = prepOffer(sh, cls)!;
  const [picks, setPicks] = useState<string[]>(o.prepared);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && (e.stopPropagation(), onClose());
    addEventListener('keydown', esc, true);
    return () => removeEventListener('keydown', esc, true);
  }, [onClose]);

  const levels = [...new Set(o.options.map(k => SPELLS[k].lvl))].sort((a, b) => a - b);
  const mine = picks.filter(k => o.options.includes(k)); // a spell copied out of the book meanwhile drops out
  const free = o.max - mine.length;
  const fight = !!state.combat;
  const rested = !dm && !!state.settings.prepRest && !!c.resources?.[prepKey(sh, cls)];
  const why = fight ? t('prep.inFight') : rested ? t('prep.afterRest') : free < 0 ? t('prep.over', { n: -free }) : '';
  const copies = o.book ? copyOffer(sh) : [];

  const save = async () => {
    setBusy(true);
    const r = await send({ type: 'prepareSpells', char: c.id, spells: mine, cls });
    setBusy(false);
    if (r.ok) (toast(t('prep.saved')), onClose());
  };
  const copy = async (spell: string) => {
    const r = await send({ type: 'copySpell', char: c.id, spell });
    if (r.ok) toast(t('copy.done', { spell: spellLabel(spell) }));
  };

  return (
    <div className="cc-back" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <div className="win col cc cc-lv" role="dialog" aria-label={t('prep.title', { name: sh.name })} onKeyDown={e => e.stopPropagation()}>
        <div className="row cc-head">
          <span className="ttl cc-title">{t('prep.title', { name: sh.name })}</span>
          <span className="grow" />
          <button className="icon-btn" onClick={onClose} aria-label={t('ui.close')}>✕</button>
        </div>
        <div className="cc-lv-body">
          <div className="col scroll cc-main">
            {tabs}
            <span className="dim">{o.book ? t('prep.fromBook') : t('prep.fromList')}</span>
            {o.always.length > 0 && <SpellGrid title={t('cc.always')} count={0} options={[]} value={[]} locked={o.always} />}
            {levels.map(l => {
              const opts = o.options.filter(k => SPELLS[k].lvl === l);
              const val = mine.filter(k => opts.includes(k));
              return <SpellGrid key={l} title={t('prep.lvl', { n: l })} count={0} free={free} options={opts} value={val}
                onChange={v => setPicks([...mine.filter(k => !opts.includes(k)), ...v])} />;
            })}
            {o.book && (
              <Group title={t('copy.title')} right={<span className="dim">{t('copy.gold', { n: sh.gold || 0 })}</span>}>
                <span className="dim cc-note">{t('copy.hint')}</span>
                {copies.length === 0 && <span className="dim">{t('copy.none')}</span>}
                {copies.map(x => (
                  <div key={x.spell} className="row" style={{ gap: 8 }}>
                    <span className="grow">{spellLabel(x.spell)} ({t('prep.lvl', { n: SPELLS[x.spell].lvl })})</span>
                    <span className="dim">{t('copy.cost', { gold: x.gold, hours: x.hours })}</span>
                    <button className="chip" disabled={fight || (!dm && (sh.gold || 0) < x.gold)} onClick={() => copy(x.spell)}>{t('copy.btn')}</button>
                  </div>
                ))}
              </Group>
            )}
          </div>
          <aside className="col cc-side cc-summary">
            <span className="ttl">{t('cc.prepared')}</span>
            <span className={`cc-count ${free === 0 ? 'ok' : ''}`}>{t('prep.count', { n: mine.length, max: o.max })}</span>
            <span className="dim">{t(o.half ? 'prep.ruleHalf' : 'prep.rule', { ab: abbr(o.ability) })}</span>
            {state.settings.prepRest && <span className="dim">{t('prep.restRule')}</span>}
            <span className="grow" />
            {why && <span className="cc-err">{why}</span>}
            <button className="btn gold" disabled={busy || !!why} onClick={save}>{t('prep.save')}</button>
          </aside>
        </div>
      </div>
    </div>
  );
}
