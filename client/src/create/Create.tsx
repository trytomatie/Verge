// Character creation, BG3-style: steps on the left (Race, Class, Background, Abilities, Spells,
// Appearance, Review), the step in the middle, the live sheet on the right. Rules and checks come from
// shared/create.ts (the same code the server validates with); the server rolls the dice.
import { sameSiteImage } from '../../../shared/portrait.ts';
import { useMemo, useState } from 'react';
import '../dm/setup.css'; // the sprite picker's captions
import { BACKGROUNDS, backgroundOf, TOOL_GROUPS } from '../../../shared/backgrounds.ts';
import { CLASSES } from '../../../shared/classes/index.ts';
import { CLASS_IDS, type ClassId } from '../../../shared/classes/types.ts';
import { mod } from '../../../shared/classes/common.ts';
import {
  buildSheet, featureSpells, gainedFeatures, givenLanguages, givenSkills, POINT_COST, POINTS, pointsSpent, raceChoiceOptions, raceChoices, scoresOf,
  schoolLimit, spellCounts, spellPickKind, spellPlan, STANDARD_ARRAY, START_GOLD, subOf, toolPicks, validateCreate, type CreateInput, type Method, type Picks, type Scores,
} from '../../../shared/create.ts';
import { starterBuild } from '../../../shared/builds.ts';
import { hasKey, parseMsg, t, tm } from '../../../shared/i18n/index.ts';
import { LANGUAGES, RACES, raceOf, subraceOf, TRAIT_NAMES } from '../../../shared/races.ts';
import { ALL_SPELLS } from '../../../shared/spells/index.ts';
import { ABILITIES, type Character, type GameState, type Id } from '../../../shared/types.ts';
import { abbr, CharCard, send, sign, skillLabel, toast } from '../ui.tsx';
import { usePixelTip } from '../pixeltip.tsx';
import { asList, Choose, FeatureBox, Group, label, schoolProps, SpellGrid, SpriteThumb, spritePortrait, useSprites } from './parts.tsx';
import { LookBuilder } from './LookBuilder.tsx';
import type { SpriteInfo } from '../map/anim.ts';
import { Segmented } from '../toggle.tsx';
import { DEFAULT_LOOK, isLook, lookId } from '../../../shared/look.ts';
import { AbilityTip, BackgroundTip, bonusText, ClassTip, EquipTip, OptionTip, RaceTip, raceBonus, SkillTip, SubclassTip, TongueTip, ToolTip } from './tips.tsx';

const STEPS = ['race', 'class', 'background', 'abilities', 'spells', 'appearance', 'review'] as const;
type Step = (typeof STEPS)[number];

/** Which step a refusal from validateCreate belongs to (by its key, or the "_what" of a pick message). */
function stepOf(m: string | null): Step | null {
  const p = parseMsg(m);
  if (!p) return null;
  const what = String(p.params?._what || '');
  if (['err.cc.race', 'err.cc.subrace'].includes(p.key) || /^ccw\.(ab|skill|tongue|prof|cantrip|dragon)$/.test(what)) return 'race';
  if (p.key === 'err.cc.background' || what === 'ccw.languages') return 'background';
  if (['err.cc.scores', 'err.cc.points', 'err.cc.array', 'err.cc.rolls'].includes(p.key)) return 'abilities';
  if (['err.cc.school', 'err.cc.noSpells', 'err.cc.noPrepare'].includes(p.key) || /^ccw\.(cantrips|spells|prepared)$/.test(what)) return 'spells';
  if (p.key === 'err.cc.name') return 'appearance';
  return 'class';
}

const START: Scores = { str: 8, dex: 8, con: 8, int: 8, wis: 8, cha: 8 };

/** Picking another class fills in its suggested picks but keeps the name, race, background and look (and
 *  rolled scores: those can't be rolled again). */
const keepOnClassChange = (inp: CreateInput): Partial<CreateInput> => ({
  name: inp.name, race: inp.race, subrace: inp.subrace, raceChoices: inp.raceChoices, background: inp.background, portrait: inp.portrait, sprite: inp.sprite,
  ...(inp.method === 'roll' ? { method: inp.method, base: inp.base } : {}),
});

export function CreateWizard({ state, me, dm, onClose }: { state: GameState; me?: Id; dm?: boolean; onClose: () => void }) {
  const [step, setStep] = useState<Step>('race');
  // a new player starts from the fighter's suggested build (shared/builds.ts) and only has to name it
  const [inp, setInp] = useState<CreateInput>(() => starterBuild('fighter', { name: '' }));
  const [dmRolls, setDmRolls] = useState<number[] | undefined>();
  const [override, setOverride] = useState(false);
  const [busy, setBusy] = useState(false);
  const set = (p: Partial<CreateInput>) => setInp(o => ({ ...o, ...p }));
  const rolls = dm ? dmRolls : me ? state.players[me]?.rolls : undefined;

  const err = validateCreate(inp, dm ? (inp.method === 'roll' ? ABILITIES.map(a => inp.base[a]) : undefined) : rolls);
  const errStep = stepOf(err);
  const preview: Character | null = useMemo(() => {
    try {
      return { id: 'preview', kind: 'pc', side: 'party', conditions: [], sheet: buildSheet({ ...inp, name: inp.name || t('cc.title') }) };
    } catch {
      return null;
    }
  }, [inp]);

  const create = async () => {
    setBusy(true);
    const r = await send({ type: 'createCharacter', input: inp, override: dm && override });
    setBusy(false);
    if (r.ok) (toast(t('cc.made', { name: inp.name })), onClose());
  };
  const i = STEPS.indexOf(step);

  return (
    <div className="cc-back" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <div className="win col cc" role="dialog" aria-label={t('cc.title')} onKeyDown={e => e.stopPropagation()}>
        <div className="row cc-head">
          <span className="ttl cc-title">{t('cc.title')}</span>
          <span className="grow" />
          {dm && <label className="row dim"><input type="checkbox" checked={override} onChange={e => setOverride(e.target.checked)} /> {t('cc.override')}</label>}
          <button className="icon-btn" onClick={onClose} aria-label={t('ui.close')}>✕</button>
        </div>
        <div className="cc-body">
          <nav className="col cc-steps">
            {STEPS.map((s, n) => (
              <button key={s} className={`cc-step ${s === step ? 'on' : ''} ${errStep === s ? 'todo' : n < STEPS.indexOf(errStep || 'review') ? 'done' : ''}`} onClick={() => setStep(s)}>
                <span className="cc-step-n">{n + 1}</span>{t(`cc.step.${s}`)}
              </button>
            ))}
          </nav>
          <div className="col scroll cc-main">
            {step === 'race' && <RaceStep inp={inp} set={set} />}
            {step === 'class' && <ClassStep inp={inp} set={set} />}
            {step === 'background' && <BackgroundStep inp={inp} set={set} />}
            {step === 'abilities' && <AbilityStep inp={inp} set={set} rolls={rolls} onRolled={setDmRolls} />}
            {step === 'spells' && <SpellStep inp={inp} set={set} />}
            {step === 'appearance' && <LookStep state={state} inp={inp} set={set} />}
            {step === 'review' && preview && <ReviewStep c={preview} err={err} />}
          </div>
          <aside className="col scroll cc-side">
            {preview && <CharCard state={state} c={preview} readOnly />}
          </aside>
        </div>
        <div className="row cc-foot">
          <span className={`grow ${err ? 'cc-err' : 'cc-ok'}`}>{err ? t('cc.missing', { what: tm(err) }) : t('cc.ready')}</span>
          <button className="btn" disabled={i === 0} onClick={() => setStep(STEPS[i - 1])}>{t('cc.back')}</button>
          {step !== 'review'
            ? <button className="btn" onClick={() => setStep(STEPS[i + 1])}>{t('cc.next')}</button>
            : <button className="btn gold" disabled={busy || (!!err && !(dm && override))} onClick={create}>{t('cc.create')}</button>}
        </div>
      </div>
    </div>
  );
}

type StepProps = { inp: CreateInput; set: (p: Partial<CreateInput>) => void };
/** A list's tooltip goes past the details (over the live sheet), never over the picks it describes. */
const pastDetail = (el: Element) => el.closest('.cc-split')?.querySelector('.cc-detail');

/* ------------------------------------------------------------------ race */

function RaceStep({ inp, set }: StepProps) {
  const race = raceOf(inp.race)!;
  const sub = subraceOf(race, inp.subrace);
  const tip = usePixelTip();
  const profs = [...(race.weapons || []), ...(sub?.weapons || []), ...(race.armor || []), ...(sub?.armor || []), ...(race.tools || []), ...(sub?.tools || [])].map(p => label('prof', p));
  const skills = [...(race.skills || []), ...(sub?.skills || [])];
  const rc = inp.raceChoices || {};
  return (
    <div className="cc-split">
      {tip.node}
      <div className="col cc-list">
        {RACES.map(r => (
          <button key={r.id} className={`cc-item ${r.id === race.id ? 'on' : ''}`} {...tip.on(() => <RaceTip race={r} />, pastDetail)} onClick={() => set({ race: r.id, subrace: r.subraces[0]?.id, raceChoices: {} })}>{t(`race.${r.id}`)}</button>
        ))}
      </div>
      <div className="col cc-detail">
        <span className="ttl cc-big">{t(`race.${race.id}`)}</span>
        {race.subraces.length > 0 && (
          <Group title={t('cc.subrace')}>
            <div className="cc-chips">{race.subraces.map(s => <button key={s.id} className={`chip ${s.id === sub?.id ? 'on' : ''}`} {...tip.on(() => <RaceTip race={race} sub={s} />)} onClick={() => set({ subrace: s.id, raceChoices: {} })}>{t(`race.${s.id}`)}</button>)}</div>
          </Group>
        )}
        <div className="cc-facts">
          <span>{t('cc.bonuses')}: <b>{bonusText(raceBonus(race, sub))}</b></span>
          <span>{t('cc.speed', { ft: sub?.speed || race.speed })} · {t(`cc.size.${race.size}`)}{(sub?.darkvision || race.darkvision) ? ` · ${t('cc.darkvision', { ft: sub?.darkvision || race.darkvision || 0 })}` : ''}</span>
          <span>{t('cc.languages')}: <b>{race.languages.map(l => t(`tongue.${l}`)).join(', ')}</b></span>
          {(profs.length > 0 || skills.length > 0) && <span>{t('cc.profs')}: <b>{[...skills.map(skillLabel), ...profs].join(', ')}</b></span>}
        </div>
        <Group title={t('cc.traits')}>
          <div className="col">
            {[...race.traits, ...(sub?.traits || [])].map(id => (
              <div key={id} className="cc-feat"><b>{hasKey(`trait.${id}`) ? t(`trait.${id}`) : TRAIT_NAMES[id]}</b><span className="dim">{t(`trait.${id}.text`)}</span></div>
            ))}
          </div>
        </Group>
        {raceChoices(race, sub).map(c => (
          <Choose key={c.id} title={`${t(`ccw.${c.key}`)} · ${t('cc.choose', { n: c.count })}`} count={c.count} options={raceChoiceOptions(c)} value={asList(rc[c.id])}
            onChange={v => set({ raceChoices: { ...rc, [c.id]: v } })} labelOf={o => (c.key === 'cantrip' ? label('sp', o) : c.key === 'ab' ? abbr(o) : label(c.key, o))} tipOf={o => <OptionTip k={c.key} o={o} />} />
        ))}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ class */

function ClassStep({ inp, set }: StepProps) {
  const def = CLASSES[inp.cls];
  const csub = subOf(def, inp.subclass);
  const picks = inp.choices || {};
  const feats = gainedFeatures(def, { level: 0 }, { level: 1, classId: def.id, subclass: csub?.id, choices: picks });
  const plan = spellPlan(def, csub, 1, scoresOf(inp), picks);
  const given = givenSkills({ ...inp });
  const setPick = (id: string, v: string[], count: number) => set({ choices: { ...picks, [id]: count === 1 ? v[0] ?? '' : v } });
  const known = new Set([...given, ...inp.skills]);
  const cTools = toolPicks(def.tools);
  const [n, m] = START_GOLD[def.id];
  const tip = usePixelTip();
  return (
    <div className="cc-split">
      {tip.node}
      <div className="col cc-list">
        {CLASS_IDS.map(id => (
          <button key={id} className={`cc-item ${id === def.id ? 'on' : ''}`} {...tip.on(() => <ClassTip def={CLASSES[id]} />, pastDetail)} onClick={() => set(starterBuild(id as ClassId, keepOnClassChange(inp)))}>
            {t(`cls.${id}`)}<span className="dim"> d{CLASSES[id].hitDie}</span>
          </button>
        ))}
      </div>
      <div className="col cc-detail">
        <span className="ttl cc-big">{t(`cls.${def.id}`)}</span>
        <div className="row cc-suggest">
          <button className="btn gold" title={t('cc.suggestedHint')} onClick={() => set(starterBuild(def.id, { name: inp.name, portrait: inp.portrait, sprite: inp.sprite }))}>{t('cc.suggested')}</button>
          <span className="dim">{t(`cc.build.${def.id}`)}</span>
        </div>
        <div className="cc-facts">
          <span>{t('cc.hitDie', { n: def.hitDie })} · {def.primary.map(abbr).join(' / ')}</span>
          <span>{t('cc.saves')}: <b>{def.saves.map(abbr).join(', ')}</b></span>
          <span>{t('cc.armor')}: <b>{def.armor.map(p => label('prof', p)).join(', ') || '-'}</b></span>
          <span>{t('cc.weapons')}: <b>{def.weapons.map(p => label('prof', p)).join(', ')}</b></span>
          {def.tools.length > 0 && <span>{t('cc.tools')}: <b>{def.tools.map(p => label('prof', p)).join(', ')}</b></span>}
        </div>
        {def.subclassLevel <= 1 && (
          <Group title={t('cc.subclass')}>
            <div className="cc-chips">{def.subclasses.map(s => <button key={s.id} className={`chip ${s.id === csub?.id ? 'on' : ''}`} {...tip.on(() => <SubclassTip def={def} sub={s} />)} onClick={() => set({ subclass: s.id, choices: {} })}>{t(`sub.${s.id}`)}</button>)}</div>
          </Group>
        )}
        <Group title={t('cc.features')}>
          <div className="col">
            {feats.filter(f => !(f.choices?.key === 'sp') || !spellPickKind(plan, f)).map(f => (
              <FeatureBox key={f.id} f={f} level={1} value={asList(picks[f.id])} onChange={f.choices ? v => setPick(f.id, v, f.choices!.count) : undefined}
                disabled={o => (f.choices?.key === 'skill' && !f.id.startsWith('expertise') ? known.has(o) : f.id.startsWith('expertise') ? !known.has(o) && !(o === 'thieves_tools' && def.tools.includes('thieves-tools')) : false)} />
            ))}
          </div>
        </Group>
        <Choose title={`${t('cc.skills')} · ${t('cc.choose', { n: def.skills.count })}`} count={def.skills.count} options={def.skills.from} value={inp.skills} onChange={v => set({ skills: v })}
          labelOf={skillLabel} disabled={o => given.includes(o)} tipOf={o => <SkillTip k={o} />} />
        {cTools.map((g, i) => (
          <Choose key={i} title={label('prof', g)} count={1} options={TOOL_GROUPS[g]} value={asList(inp.classTools?.[i])} labelOf={o => label('prof', o)} tipOf={o => <ToolTip k={o} />}
            onChange={v => { const next = [...(inp.classTools || [])]; next[i] = v[0]; set({ classTools: next }); }} />
        ))}
        <Group title={t('cc.equipment')}>
          <label className="row"><input type="checkbox" checked={!!inp.gold} onChange={e => set({ gold: e.target.checked })} /> {t('cc.gold', { n, m })}</label>
          {!inp.gold && def.equipment.map((row, r) => (
            <div key={r} className="cc-chips">
              {row.map((opt, o) => (
                <button key={o} className={`chip ${(inp.equipment?.[r] ?? 0) === o ? 'on' : ''}`} aria-disabled={row.length === 1 || undefined} {...tip.on(() => <EquipTip option={opt} />)}
                  onClick={() => { if (row.length === 1) return; const eq = def.equipment.map((_x, k) => inp.equipment?.[k] ?? 0); eq[r] = o; set({ equipment: eq }); }}>{opt}</button>
              ))}
            </div>
          ))}
        </Group>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ background */

function BackgroundStep({ inp, set }: StepProps) {
  const bg = backgroundOf(inp.background)!;
  const known = givenLanguages(inp);
  const tp = toolPicks(bg.tools);
  const tip = usePixelTip();
  return (
    <div className="cc-split">
      {tip.node}
      <div className="col cc-list">
        {BACKGROUNDS.map(b => (
          <button key={b.id} className={`cc-item ${b.id === bg.id ? 'on' : ''}`} {...tip.on(() => <BackgroundTip id={b.id} />, pastDetail)} onClick={() => set({ background: b.id, bgTools: [], bgLanguages: [], skills: inp.skills.filter(s => !b.skills.includes(s)) })}>{t(`bg.${b.id}`)}</button>
        ))}
      </div>
      <div className="col cc-detail">
        <span className="ttl cc-big">{t(`bg.${bg.id}`)}</span>
        <div className="cc-facts">
          <span>{t('cc.skills')}: <b>{bg.skills.map(skillLabel).join(', ')}</b></span>
          {bg.tools.length > 0 && <span>{t('cc.tools')}: <b>{bg.tools.map(x => label('prof', x)).join(', ')}</b></span>}
          <span>{t('cc.equipment')}: <b>{bg.equipment.join(', ')}</b> · {t('card.gold', { gold: bg.gold })}</span>
        </div>
        <Group title={`${t('cc.feature')}: ${t(`bgf.${bg.id}`)}`}><span className="dim">{t(`bgf.${bg.id}.text`)}</span></Group>
        {tp.map((g, i) => (
          <Choose key={i} title={label('prof', g)} count={1} options={TOOL_GROUPS[g]} value={asList(inp.bgTools?.[i])} labelOf={o => label('prof', o)} tipOf={o => <ToolTip k={o} />}
            onChange={v => { const next = [...(inp.bgTools || [])]; next[i] = v[0]; set({ bgTools: next }); }} />
        ))}
        {bg.languages > 0 && (
          <Choose title={`${t('cc.languages')} · ${t('cc.choose', { n: bg.languages })}`} count={bg.languages} options={LANGUAGES.filter(l => !known.includes(l))} value={inp.bgLanguages || []}
            onChange={v => set({ bgLanguages: v })} labelOf={l => t(`tongue.${l}`)} tipOf={l => <TongueTip k={l} />} />
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ abilities */

function AbilityStep({ inp, set, rolls, onRolled }: StepProps & { rolls?: number[]; onRolled: (r: number[]) => void }) {
  const final = scoresOf(inp);
  const pool = inp.method === 'array' ? STANDARD_ARRAY : inp.method === 'roll' ? rolls || [] : [];
  const method = (m: Method) => set({ method: m, base: m === 'pointbuy' ? { ...START } : { str: 0, dex: 0, con: 0, int: 0, wis: 0, cha: 0 } });
  // assigning from a pool: each value once (by position, so equal values work)
  const used = (base: Scores) => {
    const left = [...pool];
    for (const a of ABILITIES) {
      const k = left.indexOf(base[a]);
      if (k >= 0) left.splice(k, 1);
    }
    return left;
  };
  const left = used(inp.base);
  const tip = usePixelTip();
  const roll = async () => {
    const r = await send({ type: 'rollAbilities' });
    if (r.ok) onRolled((r.data as { rolls: number[] }).rolls);
  };
  return (
    <div className="col">
      {tip.node}
      <div className="row cc-chips">
        {(['pointbuy', 'array', 'roll'] as Method[]).map(m => <button key={m} className={`chip ${inp.method === m ? 'on' : ''}`} onClick={() => method(m)}>{t(`cc.method.${m}`)}</button>)}
      </div>
      {inp.method === 'pointbuy' && <span className="ttl">{t('cc.points', { n: POINTS - pointsSpent(inp.base), max: POINTS })}</span>}
      {inp.method === 'roll' && (
        <div className="col">
          <span className="dim">{t('cc.rollHint')}</span>
          {!rolls && <button className="btn gold" style={{ alignSelf: 'flex-start' }} onClick={roll}>{t('cc.rollBtn')}</button>}
        </div>
      )}
      {inp.method !== 'pointbuy' && pool.length > 0 && <span className="dim">{t('cc.assign')}</span>}
      <div className="cc-abils">
        {ABILITIES.map(a => {
          const b = inp.base[a];
          const race = final[a] - b;
          return (
            <div key={a} className="cc-abil" {...tip.on(() => <AbilityTip a={a} base={b || undefined} race={race} pointBuy={inp.method === 'pointbuy'} />)}>
              <span className="k">{abbr(a)}</span>
              {inp.method === 'pointbuy' ? (
                <div className="row" style={{ gap: 2 }}>
                  <button className="chip" disabled={b <= 8} onClick={() => set({ base: { ...inp.base, [a]: b - 1 } })} aria-label={`${abbr(a)} -`}>−</button>
                  <span className="cc-base">{b}</span>
                  <button className="chip" disabled={b >= 15 || pointsSpent({ ...inp.base, [a]: b + 1 }) > POINTS || !(b + 1 in POINT_COST)} onClick={() => set({ base: { ...inp.base, [a]: b + 1 } })} aria-label={`${abbr(a)} +`}>+</button>
                </div>
              ) : (
                <select className="field" value={b || ''} aria-label={abbr(a)} onChange={e => set({ base: { ...inp.base, [a]: Number(e.target.value) || 0 } })}>
                  <option value="">-</option>
                  {[...new Set([...(b ? [b] : []), ...left])].sort((x, y) => y - x).map(v => <option key={v} value={v}>{v}</option>)}
                </select>
              )}
              <span className="dim">{race ? `${t('cc.racial')} ${sign(race)}` : ' '}</span>
              <span className="m">{final[a] || '-'}</span>
              <span className="dim">{final[a] ? sign(mod(final[a])) : ''}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ spells */

function SpellStep({ inp, set }: StepProps) {
  const def = CLASSES[inp.cls];
  const csub = subOf(def, inp.subclass);
  const picks: Picks = inp.choices || {};
  const plan = spellPlan(def, csub, 1, scoresOf(inp), picks);
  if (!plan) return <span className="dim">{t('cc.noSpells')}</span>;
  const feats = gainedFeatures(def, { level: 0 }, { level: 1, classId: def.id, subclass: csub?.id, choices: picks });
  const spFeats = feats.filter(f => spellPickKind(plan, f));
  const n = spellCounts(plan, null, feats);
  const taken = new Set([...featureSpells(feats, picks), ...asList(inp.cantrips), ...asList(inp.spells)]);
  const book = [...asList(inp.spells), ...spFeats.filter(f => spellPickKind(plan, f) === 'known').flatMap(f => asList(picks[f.id]))];
  const prepPool = (plan.book ? book : plan.spellList).filter(k => !plan.always.includes(k));
  const free = (list: string[], mine: string[]) => list.filter(k => !taken.has(k) || mine.includes(k));
  return (
    <div className="col">
      {plan.fixedCantrips.length > 0 && <SpellGrid title={t('cc.cantrips')} count={0} options={[]} value={[]} locked={plan.fixedCantrips} />}
      {spFeats.map(f => (
        <SpellGrid key={f.id} title={hasKey(`hb.${f.id}`) ? t(`hb.${f.id}`) : f.name} count={f.choices!.count} options={free(f.choices!.options, asList(picks[f.id]))} value={asList(picks[f.id])}
          onChange={v => set({ choices: { ...picks, [f.id]: v } })} />
      ))}
      {n.cantrips > 0 && <SpellGrid title={t('cc.cantrips')} count={n.cantrips} options={free(plan.cantripList.filter(k => !plan.fixedCantrips.includes(k)), asList(inp.cantrips))} value={asList(inp.cantrips)} onChange={v => set({ cantrips: v })} />}
      {n.known > 0 && <SpellGrid title={plan.book ? t('cc.book') : t('cc.spells')} count={n.known} options={free(plan.spellList, asList(inp.spells))} value={asList(inp.spells)} onChange={v => set({ spells: v })} {...schoolProps(schoolLimit(plan, [], asList(inp.spells)))} />}
      {plan.prepared > 0 && <SpellGrid title={t('cc.prepared')} count={plan.prepared} options={prepPool} value={asList(inp.prepared).filter(k => prepPool.includes(k))} onChange={v => set({ prepared: v })} />}
      {plan.always.length > 0 && <SpellGrid title={t('cc.always')} count={0} options={[]} value={[]} locked={plan.always.filter(k => ALL_SPELLS[k])} />}
      {!spFeats.length && !n.cantrips && !n.known && !plan.prepared && <span className="dim">{t('cc.noSpells')}</span>}
    </div>
  );
}

/* ------------------------------------------------------------------ appearance */

function LookStep({ state, inp, set }: StepProps & { state: GameState }) {
  const list = useSprites();
  const [fromSprite, setFromSprite] = useState('');
  const portraits = [...new Set(Object.values(state.characters).map(c => c.sheet.portrait).filter((p): p is string => sameSiteImage(p) && !p.startsWith('data:')))]; // same-site only (shared/portrait.ts)
  const [lastLook, setLastLook] = useState(isLook(inp.sprite) ? inp.sprite : lookId(DEFAULT_LOOK));
  const built = isLook(inp.sprite);
  const pickSprite = async (id: string) => {
    set({ sprite: id || undefined });
    if (isLook(id)) setLastLook(id);
    const s: SpriteInfo | undefined = isLook(id) ? { id, name: '', kind: 'player', w: 72, h: 62, anims: { idle_down: [[0, 0]] } } : list.find(x => x.id === id);
    const url = s ? await spritePortrait(s) : '';
    setFromSprite(url);
    if (!inp.portrait || inp.portrait.startsWith('data:')) set({ sprite: id || undefined, portrait: url || undefined });
  };
  return (
    <div className="col">
      <Group title={t('cc.name')}>
        <input className="field cc-name" maxLength={40} value={inp.name} onChange={e => set({ name: e.target.value })} aria-label={t('cc.name')} autoFocus />
      </Group>
      <Group title={t('cc.sprite')} right={<Segmented label={t('cc.sprite')} value={built ? 'parts' : 'ready'} options={[{ v: 'parts', label: t('look.parts') }, { v: 'ready', label: t('look.ready') }]}
        onChange={v => pickSprite(v === 'parts' ? lastLook : '')} />}>
        {built ? <LookBuilder value={inp.sprite!} onChange={pickSprite} /> : (
          <div className="cc-pick">
            <button className={`cc-cell ${!inp.sprite ? 'on' : ''}`} onClick={() => pickSprite('')} title={t('cc.none')}>-</button>
            {list.map(s => (
              <button key={s.id} className={`cc-cell named ${inp.sprite === s.id ? 'on' : ''}`} onClick={() => pickSprite(s.id)} title={s.name || s.id} aria-label={s.name || s.id}>
                <SpriteThumb s={s} size={52} /><span className="sprite-cap">{s.name || s.id}</span>
              </button>
            ))}
          </div>
        )}
      </Group>
      <Group title={t('cc.portrait')}>
        <div className="cc-pick">
          <button className={`cc-cell ${!inp.portrait ? 'on' : ''}`} onClick={() => set({ portrait: undefined })} title={t('cc.none')}>-</button>
          {fromSprite && <button className={`cc-cell ${inp.portrait === fromSprite ? 'on' : ''}`} onClick={() => set({ portrait: fromSprite })} title={t('cc.fromSprite')}><img src={fromSprite} alt={t('cc.fromSprite')} /></button>}
          {portraits.map(u => <button key={u} className={`cc-cell ${inp.portrait === u ? 'on' : ''}`} onClick={() => set({ portrait: u })} title={u}><img src={u} alt="" /></button>)}
        </div>
      </Group>
    </div>
  );
}

/* ------------------------------------------------------------------ review */

function ReviewStep({ c, err }: { c: Character; err: string | null }) {
  const sh = c.sheet;
  return (
    <div className="col cc-review">
      <span className="ttl cc-big">{sh.name}</span>
      <span className="dim">{[sh.race, sh.cls, sh.background].filter(Boolean).join(' · ')}</span>
      <Group title={t('cc.features')}><div className="cc-chips">{sh.features.map(f => <span key={f} className="chip cc-tag">{f}</span>)}</div></Group>
      <Group title={t('cc.profs')}>
        <div className="cc-facts">
          <span>{t('cc.skills')}: <b>{(sh.profs?.skills || []).map(skillLabel).join(', ')}</b></span>
          {!!sh.profs?.expertise?.length && <span>{t('cc.expertise')}: <b>{sh.profs.expertise.map(skillLabel).join(', ')}</b></span>}
          <span>{t('cc.armor')}: <b>{(sh.profs?.armor || []).map(p => label('prof', p)).join(', ') || '-'}</b></span>
          <span>{t('cc.weapons')}: <b>{(sh.profs?.weapons || []).map(p => label('prof', p)).join(', ')}</b></span>
          {!!sh.profs?.tools.length && <span>{t('cc.tools')}: <b>{sh.profs.tools.map(p => label('prof', p)).join(', ')}</b></span>}
        </div>
      </Group>
      {sh.spells.length > 0 && <SpellGrid title={t('cc.spells')} count={0} options={[]} value={[]} locked={sh.spells.map(x => x.toLowerCase())} />}
      <Group title={t('cc.equipment')}><span>{sh.inventory.join(', ') || '-'} · {t('card.gold', { gold: sh.gold })}</span></Group>
      {err && <span className="cc-err">{t('cc.missing', { what: tm(err) })}</span>}
    </div>
  );
}
