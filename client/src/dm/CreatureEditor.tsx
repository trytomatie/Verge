// The Creature Creator (DM screen, NPC library tab): a pixel-framed editor for library creatures with a live
// stat block preview, an importer (pasted 5e stat block or library JSON, shared/statblock.ts) and an
// "Ask the AI" box (action aiRequest; the AI answers with create_npc and the result opens here for review).
// Saving sends libraryAdd / libraryUpdate; the server validates (cleanTemplate) and keeps an undo step.
import { portraitOf } from '../../../shared/portrait.ts';
import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { t } from '../../../shared/i18n/index.ts';
import { SKILLS } from '../../../shared/spells.ts';
import {
  avgHp, BARK_KINDS, BPS, blankTemplate, CONDITIONS, CRS, DAMAGE_TYPES, DICE_RE, joinFeat, parseCreature, profByCr, SIZES, splitFeat, TACTICS,
} from '../../../shared/statblock.ts';
import { ABILITIES, type Ability, type GameState, type Id, type NpcTemplate } from '../../../shared/types.ts';
import { animOf, sheetUrl, type SpriteInfo } from '../map/anim.ts';
import { isLook, lookId, randomLook } from '../../../shared/look.ts';
import { LookBuilder } from '../create/LookBuilder.tsx';
import { Segmented } from '../toggle.tsx';
import { CharCard, mod, send, sign, toast } from '../ui.tsx';
import './setup.css';
import { SpellBlock, SpellcastingGroup } from './CreatureSpells.tsx';
import { IconPickButton } from '../IconPicker.tsx';
import { distText, getUnits, metres } from '../../../shared/units.ts';

type AtkRow = { name: string; ab: '' | Ability; bonus: number; dice: string; type: string; plus?: string; range: string; icon?: string }; // plus: riders, "1d6 necrotic"
type Trait = { name: string; text: string };
interface Form { tpl: NpcTemplate; atks: AtkRow[]; traits: Trait[]; multi: string; barks: Record<string, string> }
type Mode = { edit?: Id; start: NpcTemplate } | null;

const prof = (f: Form) => profByCr(f.tpl.cr);

function toForm(src: NpcTemplate): Form {
  const tpl = structuredClone(src);
  const p = profByCr(tpl.cr);
  const atks = tpl.sheet.attacks.map(a => {
    const [main, ...plus] = a.damage.trim().split(/\s+plus\s+/i);
    const m = /^(.*?)(?:\s+([a-z]+))?$/i.exec(main)!;
    // an attack whose bonus matches STR or DEX + proficiency keeps following them
    const ab = (['str', 'dex'] as const).find(x => mod(tpl.sheet.abilities[x]) + p === a.bonus) || '';
    return { name: a.name, ab, bonus: a.bonus, dice: m[1], type: (m[2] || '').toLowerCase(), plus: plus.join(' plus '), range: a.range || '', icon: a.icon } as AtkRow;
  });
  const feats = tpl.sheet.features.map(splitFeat);
  const multi = feats.find(f => /^multiattack$/i.test(f.name))?.text || '';
  const barks = Object.fromEntries(BARK_KINDS.map(k => [k, (tpl.barks?.[k] || []).join('\n')]));
  return { tpl, atks, traits: feats.filter(f => !/^multiattack$/i.test(f.name)), multi, barks };
}

function fromForm(f: Form): NpcTemplate {
  const tpl = structuredClone(f.tpl);
  const sh = tpl.sheet, p = prof(f);
  sh.attacks = f.atks.filter(a => a.name.trim()).map(a => ({
    name: a.name.trim(), bonus: a.ab ? mod(sh.abilities[a.ab]) + p : a.bonus, damage: `${a.dice.trim() || '1'}${a.type ? ' ' + a.type : ''}${a.plus?.trim() ? ' plus ' + a.plus.trim().replace(/^plus\s+/i, '') : ''}`, ...(a.range.trim() ? { range: a.range.trim() } : {}), ...(a.icon ? { icon: a.icon } : {}),
  }));
  sh.features = [...(f.multi.trim() ? [joinFeat('Multiattack', f.multi)] : []), ...f.traits.filter(x => x.name.trim() || x.text.trim()).map(x => joinFeat(x.name, x.text))];
  sh.saves = Object.fromEntries(sh.saveProf.map(a => [a, mod(sh.abilities[a]) + p]));
  sh.initBonus = mod(sh.abilities.dex);
  sh.hp = { cur: sh.hp.max, max: sh.hp.max, temp: 0 };
  const barks = Object.fromEntries(Object.entries(f.barks).map(([k, v]) => [k, v.split('\n').map(x => x.trim()).filter(Boolean)]).filter(([, v]) => v.length));
  tpl.barks = Object.keys(barks).length ? barks : undefined;
  return tpl;
}

/** "+ New creature" for the library tab. */
export function NewCreatureButton({ state }: { state: GameState }) {
  const [mode, setMode] = useState<Mode>(null);
  return (
    <>
      <button className="btn gold" onClick={() => setMode({ start: blankTemplate(t('ce.newName')) })}>{t('ce.new')}</button>
      {mode && <CreatureEditor state={state} mode={mode} onClose={() => setMode(null)} />}
    </>
  );
}

/** "Edit" and "Duplicate" for one library entry (its card). */
export function CreatureButtons({ state, id }: { state: GameState; id: Id }) {
  const [mode, setMode] = useState<Mode>(null);
  const n = state.library[id];
  if (!n) return null;
  const copy = () => {
    const c = structuredClone(n);
    c.id = '';
    c.sheet.name = t('ce.copyName', { name: n.sheet.name });
    setMode({ start: c });
  };
  return (
    <span className="row">
      <button className="btn" onClick={() => setMode({ edit: id, start: n })}>{t('ce.edit')}</button>
      <button className="btn" onClick={copy}>{t('ce.duplicate')}</button>
      {mode && <CreatureEditor state={state} mode={mode} onClose={() => setMode(null)} />}
    </span>
  );
}

function CreatureEditor({ state, mode, onClose }: { state: GameState; mode: NonNullable<Mode>; onClose: () => void }) {
  const [editId, setEditId] = useState(mode.edit);
  const [f, setF] = useState(() => toForm(mode.start));
  const [tab, setTab] = useState<'edit' | 'import' | 'ai'>('edit');
  const [note, setNote] = useState('');
  const [armed, setArmed] = useState(false);
  const tpl = f.tpl, sh = tpl.sheet, p = prof(f);
  const set = (patch: Partial<NpcTemplate>) => setF(x => ({ ...x, tpl: { ...x.tpl, ...patch } }));
  const setSh = (patch: Partial<NpcTemplate['sheet']>) => setF(x => ({ ...x, tpl: { ...x.tpl, sheet: { ...x.tpl.sheet, ...patch } } }));
  const out = useMemo(() => fromForm(f), [f]);
  const load = (t2: NpcTemplate, id?: Id) => {
    setF(toForm(t2));
    setEditId(id);
    setTab('edit');
  };

  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    addEventListener('keydown', k);
    return () => removeEventListener('keydown', k);
  }, [onClose]);

  const save = async () => {
    const r = await send(editId ? { type: 'libraryUpdate', id: editId, npc: out } : { type: 'libraryAdd', npc: out });
    if (!r.ok) return;
    toast(t(editId ? 'setup.lib.saved' : 'setup.lib.added', { name: out.sheet.name || '' }));
    onClose();
  };
  const remove = async () => {
    if (!armed) return setArmed(true);
    if (editId && (await send({ type: 'libraryRemove', id: editId })).ok) onClose();
  };
  const rollHp = async () => {
    if (!DICE_RE.test(tpl.hpDice || '')) return;
    const r = await send({ type: 'roll', expr: tpl.hpDice, label: `${sh.name} HP`, secret: true });
    const total = (r.data as { total?: number } | undefined)?.total;
    if (r.ok && total) setSh({ hp: { cur: total, max: Math.max(1, total), temp: 0 } });
  };
  const toggle = <T,>(list: T[] | undefined, v: T) => (list?.includes(v) ? list.filter(x => x !== v) : [...(list || []), v]);
  // bludgeoning, piercing, slashing also "from nonmagical attacks" (stored as "nonmagical <type>", shared/statblock.ts)
  const nm = (d: string) => `nonmagical ${d}`;
  const dmgState = (d: string) => (sh.immune?.includes(d) ? 'immune' : sh.immune?.includes(nm(d)) ? 'immuneNm' : sh.resist?.includes(d) ? 'resist' : sh.resist?.includes(nm(d)) ? 'resistNm' : sh.vulnerable?.includes(d) ? 'vulnerable' : '');
  const cycleDmg = (d: string) => {
    const bps = BPS.includes(d);
    const next = { '': bps ? 'resistNm' : 'resist', resistNm: 'resist', resist: bps ? 'immuneNm' : 'immune', immuneNm: 'immune', immune: 'vulnerable', vulnerable: '' }[dmgState(d)];
    const drop = (l?: string[]) => (l || []).filter(x => x !== d && x !== nm(d));
    const put = (k: string) => (next === k ? [d] : next === `${k}Nm` ? [nm(d)] : []);
    setSh({ resist: [...drop(sh.resist), ...put('resist')], immune: [...drop(sh.immune), ...put('immune')], vulnerable: [...drop(sh.vulnerable), ...put('vulnerable')] });
  };
  const atk = (i: number, patch: Partial<AtkRow>) => setF(x => ({ ...x, atks: x.atks.map((a, j) => (j === i ? { ...a, ...patch } : a)) }));
  const trait = (i: number, patch: Partial<Trait>) => setF(x => ({ ...x, traits: x.traits.map((a, j) => (j === i ? { ...a, ...patch } : a)) }));
  const tacRe = (kw: string) => new RegExp(`(?<!\\w)${kw}(?!\\w)`, 'i'); // "caster" is not "casters first"
  const hasTac = (kw: string) => tacRe(kw).test(tpl.tactics || '');
  const toggleTac = (kw: string) => {
    const parts = (tpl.tactics || '').split(/[;,]/).map(x => x.trim()).filter(Boolean);
    set({ tactics: (hasTac(kw) ? parts.filter(x => !tacRe(kw).test(x)) : [...parts, kw]).join(', ') });
  };
  const num = (v: string, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.round(Number(v) || 0)));

  const editor = (
    <div className="col ce-form">
      <Group title={t('ce.basics')}>
        <div className="ce-grid">
          <L k="ce.name"><input className="field" value={sh.name} onChange={e => setSh({ name: e.target.value })} /></L>
          <L k="ce.side">
            <select className="field" value={tpl.side} onChange={e => set({ side: e.target.value as NpcTemplate['side'] })}>
              {(['enemy', 'neutral', 'party'] as const).map(s => <option key={s} value={s}>{t(`ce.side.${s}`)}</option>)}
            </select>
          </L>
          <L k="ce.size">
            <select className="field" value={tpl.size || 'medium'} onChange={e => set({ size: e.target.value as NpcTemplate['size'] })}>
              {SIZES.map(s => <option key={s} value={s}>{t(`ce.size.${s}`)}</option>)}
            </select>
          </L>
          <L k="ce.type"><input className="field" value={tpl.type || ''} onChange={e => set({ type: e.target.value })} /></L>
          <L k="ce.cr">
            <select className="field" value={tpl.cr || '0'} onChange={e => set({ cr: e.target.value })}>
              {CRS.map(c => <option key={c} value={c}>{c}</option>)}
            </select>
          </L>
          <L k="ce.prof"><span className="ce-val">{sign(p)}</span></L>
          <L k="ce.ac"><input className="field ce-num" type="number" value={sh.ac} onChange={e => setSh({ ac: num(e.target.value, 1, 40) })} /></L>
          {getUnits() === 'm'
            ? <L k="ce.speedM"><input className="field ce-num" type="number" step={1.5} value={metres(sh.speed)} onChange={e => setSh({ speed: Math.round(Math.max(0, Math.min(60, Number(e.target.value) || 0)) / 0.3 / 5) * 5 })} /></L>
            : <L k="ce.speed"><input className="field ce-num" type="number" step={5} value={sh.speed} onChange={e => setSh({ speed: num(e.target.value, 0, 200) })} /></L>}
        </div>
        <div className="row wrap">
          <L k="ce.hp"><input className="field ce-num" type="number" value={sh.hp.max} onChange={e => setSh({ hp: { cur: 0, max: num(e.target.value, 1, 5000), temp: 0 } })} /></L>
          <L k="ce.hpDice">
            <span className="row" style={{ gap: 4 }}>
              <input className={`field ${tpl.hpDice && !DICE_RE.test(tpl.hpDice) ? 'bad' : ''}`} style={{ width: 96 }} value={tpl.hpDice || ''} placeholder="2d8+2" onChange={e => set({ hpDice: e.target.value })} />
              <button className="chip" disabled={!DICE_RE.test(tpl.hpDice || '')} onClick={rollHp} title={t('ce.rollHpTip')}>{t('ce.roll')}</button>
              <button className="chip" disabled={!DICE_RE.test(tpl.hpDice || '')} onClick={() => setSh({ hp: { cur: 0, max: avgHp(tpl.hpDice!), temp: 0 } })}>{t('ce.avg', { n: DICE_RE.test(tpl.hpDice || '') ? avgHp(tpl.hpDice!) : '-' })}</button>
            </span>
          </L>
        </div>
        <div className="row wrap">
          {/* fly, swim, climb, burrow (ft): flyers path over low obstacles and difficult terrain */}
          <span className="dim">{t('ce.speeds')}</span>
          {(['fly', 'swim', 'climb', 'burrow'] as const).map(k => (
            <L key={k} k={`ce.${k}`}><input className="field ce-num" type="number" step={5} value={sh.speeds?.[k] || ''} onChange={e => setSh({ speeds: { ...sh.speeds, [k]: num(e.target.value, 0, 500) || undefined } })} /></L>
          ))}
          <label className="row"><input type="checkbox" checked={!!sh.speeds?.hover} disabled={!sh.speeds?.fly} onChange={e => setSh({ speeds: { ...sh.speeds, hover: e.target.checked || undefined } })} /> {t('ce.hover')}</label>
        </div>
        <label className="row" title={t('ce.knockOut.tip')}><input type="checkbox" checked={!!tpl.knockOut} onChange={e => set({ knockOut: e.target.checked || undefined })} /> {t('ce.knockOut')}</label>
      </Group>

      <Group title={t('ce.abilities')}>
        <div className="ce-abils">
          {ABILITIES.map(a => (
            <label key={a} className="ce-abil">
              <span className="k">{t(`ab.${a}`)}</span>
              <input className="field" type="number" min={1} max={30} value={sh.abilities[a]} onChange={e => setSh({ abilities: { ...sh.abilities, [a]: num(e.target.value, 1, 30) } })} />
              <span className="m">{sign(mod(sh.abilities[a]))}</span>
            </label>
          ))}
        </div>
        <div className="row wrap ce-chips">
          <span className="dim">{t('ce.saves')}</span>
          {ABILITIES.map(a => <button key={a} className={`chip ${sh.saveProf.includes(a) ? 'on' : ''}`} onClick={() => setSh({ saveProf: toggle(sh.saveProf, a) })}>{t(`ab.${a}`)} {sign(mod(sh.abilities[a]) + (sh.saveProf.includes(a) ? p : 0))}</button>)}
        </div>
        <div className="row wrap ce-chips">
          <span className="dim">{t('ce.skills')}</span>
          {Object.entries(sh.skills).map(([k, v]) => (
            <span key={k} className="chip on ce-skill">
              {t(`skill.${k}`)}
              <input className="field ce-num" type="number" value={v} onChange={e => setSh({ skills: { ...sh.skills, [k]: num(e.target.value, -10, 30) } })} />
              <button className="icon-btn" onClick={() => setSh({ skills: Object.fromEntries(Object.entries(sh.skills).filter(([x]) => x !== k)) })} aria-label={t('ce.remove')}>✕</button>
            </span>
          ))}
          <select className="field" value="" aria-label={t('ce.addSkill')} onChange={e => e.target.value && setSh({ skills: { ...sh.skills, [e.target.value]: mod(sh.abilities[SKILLS[e.target.value]]) + p } })}>
            <option value="">{t('ce.addSkill')}</option>
            {Object.keys(SKILLS).filter(k => !(k in sh.skills)).map(k => <option key={k} value={k}>{t(`skill.${k}`)}</option>)}
          </select>
        </div>
      </Group>

      <Group title={t('ce.defenses')}>
        <span className="dim ce-hint">{t('ce.dmgHint')}</span>
        <div className="row wrap ce-chips">
          {DAMAGE_TYPES.map(d => {
            const s = dmgState(d);
            return <button key={d} className={`chip ce-dmg ${s.replace('Nm', '')}`} onClick={() => cycleDmg(d)} title={s ? t(`ce.dmg.${s}`) : ''}>{d}{s && <b>{t(`ce.dmgTag.${s}`)}</b>}</button>;
          })}
        </div>
        <div className="row wrap ce-chips">
          <span className="dim">{t('ce.condImmune')}</span>
          {CONDITIONS.map(c => <button key={c} className={`chip ${tpl.condImmune?.includes(c) ? 'on' : ''}`} onClick={() => set({ condImmune: toggle(tpl.condImmune, c) })}>{t(`cond.${c}`)}</button>)}
        </div>
        <div className="ce-grid">
          <L k="ce.senses" wide><input className="field" value={tpl.senses || ''} placeholder="darkvision 60 ft., passive Perception 10" onChange={e => set({ senses: e.target.value })} /></L>
          <L k="ce.languages" wide><input className="field" value={tpl.languages || ''} onChange={e => set({ languages: e.target.value })} /></L>
        </div>
      </Group>

      <Group title={t('ce.attacks')} right={<button className="chip" onClick={() => setF(x => ({ ...x, atks: [...x.atks, { name: '', ab: 'str', bonus: 0, dice: '1d6', type: 'slashing', range: '' }] }))}>{t('ce.addAttack')}</button>}>
        {f.atks.map((a, i) => (
          <div key={i} className="row wrap ce-atk">
            <IconPickButton value={a.icon} onChange={v => atk(i, { icon: v || undefined })} />
            <input className="field" style={{ width: 130 }} placeholder={t('ce.atkName')} value={a.name} onChange={e => atk(i, { name: e.target.value })} />
            <select className="field" value={a.ab} onChange={e => atk(i, { ab: e.target.value as AtkRow['ab'] })} title={t('ce.toHitTip')}>
              <option value="">{t('ce.manual')}</option>
              {ABILITIES.map(x => <option key={x} value={x}>{t(`ab.${x}`)} + {t('ce.profShort')}</option>)}
            </select>
            {a.ab ? <span className="ce-val">{sign(mod(sh.abilities[a.ab]) + p)}</span> : <input className="field ce-num" type="number" value={a.bonus} onChange={e => atk(i, { bonus: num(e.target.value, -20, 30) })} aria-label={t('ce.toHit')} />}
            <input className={`field ${a.dice && !DICE_RE.test(a.dice) ? 'bad' : ''}`} style={{ width: 80 }} placeholder="1d6+2" value={a.dice} onChange={e => atk(i, { dice: e.target.value })} aria-label={t('ce.dmgDice')} />
            <select className="field" value={a.type} onChange={e => atk(i, { type: e.target.value })} aria-label={t('ce.dmgType')}>
              <option value="">-</option>
              {DAMAGE_TYPES.map(d => <option key={d} value={d}>{d}</option>)}
            </select>
            <input className="field" style={{ width: 110 }} placeholder={t('ce.plusPh')} title={t('ce.plusTip')} value={a.plus || ''} onChange={e => atk(i, { plus: e.target.value })} aria-label={t('ce.plusTip')} />
            <input className="field" style={{ width: 110 }} placeholder={t('ce.rangePh')} value={a.range} onChange={e => atk(i, { range: e.target.value })} aria-label={t('ce.range')} />
            <button className="icon-btn" onClick={() => setF(x => ({ ...x, atks: x.atks.filter((_, j) => j !== i) }))} aria-label={t('ce.remove')}>✕</button>
          </div>
        ))}
        <L k="ce.multi"><input className="field" value={f.multi} placeholder={t('ce.multiPh')} onChange={e => setF(x => ({ ...x, multi: e.target.value }))} /></L>
      </Group>

      <Group title={t('ce.traits')} right={<button className="chip" onClick={() => setF(x => ({ ...x, traits: [...x.traits, { name: '', text: '' }] }))}>{t('ce.addTrait')}</button>}>
        {f.traits.map((x, i) => (
          <div key={i} className="row ce-trait">
            <input className="field" style={{ width: 140 }} placeholder={t('ce.traitName')} value={x.name} onChange={e => trait(i, { name: e.target.value })} />
            <textarea className="field grow" rows={2} value={x.text} onChange={e => trait(i, { text: e.target.value })} aria-label={t('ce.traitText')} />
            <button className="icon-btn" onClick={() => setF(y => ({ ...y, traits: y.traits.filter((_, j) => j !== i) }))} aria-label={t('ce.remove')}>✕</button>
          </div>
        ))}
      </Group>

      <Group title={t('ce.spellcasting')}>
        <SpellcastingGroup tpl={tpl} setSh={setSh} />
      </Group>

      <Group title={t('ce.tactics')}>
        <span className="dim ce-hint">{t('ce.tacticsHint')}</span>
        <div className="row wrap ce-chips">
          {TACTICS.map(([id, kw]) => <button key={id} className={`chip ${hasTac(kw) ? 'on' : ''}`} onClick={() => toggleTac(kw)} title={kw}>{t(`ce.tac.${id}`)}</button>)}
        </div>
        <input className="field" value={tpl.tactics || ''} onChange={e => set({ tactics: e.target.value })} aria-label={t('ce.tactics')} />
      </Group>

      <Group title={t('ce.barks')}>
        <span className="dim ce-hint">{t('ce.barksHint')}</span>
        {BARK_KINDS.map(k => (
          <L key={k} k={`ce.bark.${k}`}><textarea className="field" rows={2} value={f.barks[k] || ''} onChange={e => setF(x => ({ ...x, barks: { ...x.barks, [k]: e.target.value } }))} /></L>
        ))}
      </Group>

      <Group title={t('ce.look')}>
        <LookPicker state={state} portrait={sh.portrait} sprite={sh.sprite} onPortrait={v => setSh({ portrait: v || undefined })} onSprite={v => setSh({ sprite: v || undefined })} />
      </Group>

      <Group title={t('ce.story')}>
        <L k="ce.description"><textarea className="field" rows={3} value={tpl.description || ''} onChange={e => set({ description: e.target.value })} /></L>
        <L k="ce.voice"><input className="field" value={tpl.voice || ''} placeholder={t('ce.voicePh')} onChange={e => set({ voice: e.target.value })} /></L>
        <L k="ce.secrets"><textarea className="field" rows={2} value={tpl.secrets || ''} onChange={e => set({ secrets: e.target.value })} /></L>
        <L k="ce.notes"><textarea className="field" rows={3} value={sh.notes || ''} onChange={e => setSh({ notes: e.target.value })} /></L>
      </Group>
    </div>
  );

  return createPortal(
    <div className="ce-back" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <div className="win col ce" role="dialog" aria-label={t('ce.title')}>
        <div className="row ce-head">
          <span className="ttl grow">{editId ? t('ce.editing', { name: sh.name || '?' }) : t('ce.title')}</span>
          {(['edit', 'import', 'ai'] as const).map(k => <button key={k} className={`tab ${tab === k ? 'on' : ''}`} onClick={() => setTab(k)}>{t(`ce.tab.${k}`)}</button>)}
          <button className="icon-btn" onClick={onClose} aria-label={t('ui.close')}>✕</button>
        </div>
        <div className="ce-body">
          <div className="ce-left scroll">
            {note && <div className="ce-note">{note}</div>}
            {tab === 'edit' && editor}
            {tab === 'import' && <ImportBox onLoad={x => { load({ ...x, id: '' }, editId); setNote(t('ce.imported')); }} />}
            {tab === 'ai' && <AskAi state={state} onDone={id => { const n = state.library[id]; if (n) { load(n, id); setNote(t('ce.aiMade')); } }} />}
          </div>
          <div className="ce-right scroll">
            <span className="dim">{t('ce.preview')}</span>
            <div className="ce-meta">
              <i>{[t(`ce.size.${out.size || 'medium'}`), out.type].filter(Boolean).join(' ')}{out.cr ? ` · ${t('ce.cr')} ${out.cr}` : ''}</i>
              {out.senses && <span>{t('ce.senses')}: {distText(out.senses)}</span>}
              {out.languages && <span>{t('ce.languages')}: {out.languages}</span>}
              {(['resist', 'immune', 'vulnerable'] as const).map(k => out.sheet[k]?.length ? <span key={k}>{t(`ce.dmg.${k}`)}: {out.sheet[k]!.join(', ')}</span> : null)}
              {out.condImmune?.length ? <span>{t('ce.condImmune')}: {out.condImmune.map(c => t(`cond.${c}`)).join(', ')}</span> : null}
            </div>
            <SpellBlock tpl={out} />
            <CharCard state={state} c={{ id: 'preview', kind: 'npc', side: out.side, sheet: out.sheet, conditions: [] }} dm readOnly />
          </div>
        </div>
        <div className="row ce-foot">
          {editId && <button className={`btn red ${armed ? 'armed' : ''}`} onClick={remove}>{armed ? t('ce.confirmDelete') : t('ce.delete')}</button>}
          <span className="grow" />
          <button className="btn" onClick={onClose}>{t('ce.cancel')}</button>
          <button className="btn gold" disabled={!sh.name.trim()} onClick={save}>{editId ? t('ce.save') : t('ce.add')}</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

const L = ({ k, wide, children }: { k: string; wide?: boolean; children: React.ReactNode }) => <label className={`ce-l ${wide ? 'wide' : ''}`}><span>{t(k)}</span>{children}</label>;
function Group({ title, right, children }: { title: string; right?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="col ce-group">
      <div className="row"><span className="ttl grow">{title}</span>{right}</div>
      {children}
    </section>
  );
}

function ImportBox({ onLoad }: { onLoad: (t: NpcTemplate) => void }) {
  const [text, setText] = useState('');
  const [err, setErr] = useState('');
  const go = () => {
    const r = parseCreature(text);
    if (typeof r === 'string') setErr(r);
    else onLoad(r);
  };
  return (
    <div className="col">
      <span className="dim">{t('ce.importHint')}</span>
      <textarea className="field ce-paste" rows={18} value={text} onChange={e => setText(e.target.value)} placeholder={t('ce.importPh')} aria-label={t('ce.tab.import')} />
      {err && <span className="ce-err">{err}</span>}
      <button className="btn gold" disabled={!text.trim()} onClick={go}>{t('ce.parse')}</button>
    </div>
  );
}

function AskAi({ state, onDone }: { state: GameState; onDone: (id: Id) => void }) {
  const [text, setText] = useState('');
  const [rid, setRid] = useState<string>();
  const req = state.requests?.find(r => r.id === rid);
  useEffect(() => {
    if (req?.status === 'done' && req.result) onDone(req.result);
  }, [req?.status]); // eslint-disable-line react-hooks/exhaustive-deps
  const ask = async () => {
    const r = await send({ type: 'aiRequest', kind: 'creature', text });
    if (r.ok) setRid((r.data as { id: string }).id);
  };
  return (
    <div className="col">
      {state.settings.aiRole === 'off' && <span className="ce-err">{t('ce.aiOff')}</span>}
      <span className="dim">{t('ce.aiHint')}</span>
      <textarea className="field" rows={6} value={text} onChange={e => setText(e.target.value)} placeholder={t('ce.aiPh')} aria-label={t('ce.tab.ai')} />
      <button className="btn gold" disabled={!text.trim() || req?.status === 'open'} onClick={ask}>{t('ce.send')}</button>
      {req && (
        <span className={`ce-status ${req.status}`}>
          {req.status === 'open' ? t('ce.aiWaiting', { id: req.id }) : req.status === 'done' ? t('ce.aiDone') : t('ce.aiFailed', { reason: req.reason || '?' })}
        </span>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ portrait + sprite */

let spriteList: Promise<SpriteInfo[]> | null = null;
/** The token sprites the server serves (assets/sprites/index.json; effect sheets left out). */
const sprites = () => (spriteList ??= fetch('/assets/sprites/index.json').then(r => (r.ok ? r.json() : [])).then((l: SpriteInfo[]) => l.filter(s => s.kind !== 'fx')).catch(() => []));

function SpriteThumb({ s, size = 80 }: { s: SpriteInfo; size?: number }) {
  const c = animOf(s.anims, 'idle', 'down')?.[0] || animOf(s.anims, 'walk', 'down')?.[0] || [0, 0];
  // one frame of the atlas at an integer scale (zoom keeps the background crop in step), nearest-neighbour
  const k = Math.max(1, Math.floor(size / Math.max(s.w, s.h)));
  return <span className="ce-sprite" style={{ width: s.w, height: s.h, zoom: k, backgroundImage: `url(${sheetUrl(s)})`, backgroundPosition: `${-c[0]}px ${-c[1]}px` }} />;
}

/** Map sprite (ready-made or built from parts) and portrait; also used by the token menu's "Change look…" (LookDialog). */
export function LookPicker({ state, portrait, sprite, onPortrait, onSprite }: { state: GameState; portrait?: string; sprite?: string; onPortrait: (v: string) => void; onSprite: (v: string) => void }) {
  const [list, setList] = useState<SpriteInfo[]>([]);
  useEffect(() => void sprites().then(setList), []);
  const portraits = [...new Set([...Object.values(state.library).map(n => n.sheet.portrait), ...Object.values(state.characters).map(c => portraitOf(c))].filter(Boolean) as string[])]; // a PC's outside link from an old save never loads (shared/portrait.ts)
  const built = isLook(sprite);
  const [lastLook, setLastLook] = useState(built ? sprite! : lookId(randomLook()));
  const setSprite = (v: string) => (isLook(v) && setLastLook(v), onSprite(v));
  return (
    <div className="col">
      <div className="row"><span className="dim grow">{t('ce.sprite')}</span>
        <Segmented label={t('ce.sprite')} value={built ? 'parts' : 'ready'} options={[{ v: 'parts', label: t('look.parts') }, { v: 'ready', label: t('look.ready') }]} onChange={v => setSprite(v === 'parts' ? lastLook : '')} />
      </div>
      {built ? <LookBuilder value={sprite!} onChange={setSprite} /> : (
        <div className="ce-pick">
          <button className={`ce-cell ${!sprite ? 'on' : ''}`} onClick={() => onSprite('')} title={t('ce.none')}>-</button>
          {list.map(s => (
            <button key={s.id} className={`ce-cell named ${sprite === s.id ? 'on' : ''}`} onClick={() => onSprite(s.id)} title={s.name || s.id} aria-label={s.name || s.id} aria-pressed={sprite === s.id}>
              <SpriteThumb s={s} size={56} /><span className="sprite-cap">{s.name || s.id}</span>
            </button>
          ))}
        </div>
      )}
      <span className="dim">{t('ce.portrait')}</span>
      <div className="ce-pick">
        <button className={`ce-cell ${!portrait ? 'on' : ''}`} onClick={() => onPortrait('')} title={t('ce.none')}>-</button>
        {portraits.map(u => <button key={u} className={`ce-cell ${portrait === u ? 'on' : ''}`} onClick={() => onPortrait(u)} title={u}><img src={u} alt="" /></button>)}
      </div>
      <input className="field" value={portrait || ''} placeholder={t('ce.portraitUrl')} onChange={e => onPortrait(e.target.value)} aria-label={t('ce.portrait')} />
    </div>
  );
}
