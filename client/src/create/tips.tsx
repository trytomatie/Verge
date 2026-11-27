// The tooltips of character creation and level-up: every choosable thing (race, subrace, class, subclass,
// background, ability, skill, tool, language, feature pick, spell, equipment) gets a BG3-style pixel box
// (client/src/pixeltip.tsx) built from the same data the rules use. Texts: `cct.*` in shared/i18n/create.*.ts,
// plus the race/class/spell/item dictionaries.
import type { ReactNode } from 'react';
import { backgroundOf, TOOL_GROUPS } from '../../../shared/backgrounds.ts';
import { CLASSES } from '../../../shared/classes/index.ts';
import { mod, SKILLS } from '../../../shared/classes/common.ts';
import type { ClassDef, ClassFeature, SubclassDef } from '../../../shared/classes/types.ts';
import { BEASTS, crText } from '../../../shared/classes/druid.ts';
import { COMPANIONS } from '../../../shared/classes/ranger.ts';
import { PACT_WEAPONS } from '../../../shared/classes/warlock.ts';
import { itemsOf, POINT_COST } from '../../../shared/create.ts';
import { hasKey, t } from '../../../shared/i18n/index.ts';
import { DRAGON_TYPES, TRAIT_NAMES, type RaceBase, type RaceDef } from '../../../shared/races.ts';
import type { HotbarEntry } from '../../../shared/rules-api.ts';
import { lineOf, parseLine } from '../../../shared/items.ts';
import { ALL_SPELLS } from '../../../shared/spells/index.ts';
import type { Ability } from '../../../shared/types.ts';
import { iconFor } from '../icons.ts';
import { kitIcon, TipBox } from '../pixeltip.tsx';
import { diceRange } from '../player/dice.ts';
import { ItemTipBox } from '../shop/itemui.tsx';
import { abbr, condName, sign, skillLabel } from '../ui.tsx';
import { featText, label, spellLabel } from './parts.tsx';

const Sym = ({ id }: { id: string }) => (kitIcon(id) ? <img className="sym" src={kitIcon(id)} alt="" /> : null);
const featName = (f: ClassFeature) => (hasKey(`hb.${f.id}`) ? t(`hb.${f.id}`) : f.name);
const traitName = (id: string) => (hasKey(`trait.${id}`) ? t(`trait.${id}`) : TRAIT_NAMES[id] || id);
const profs = (l: string[] = []) => l.map(p => label('prof', p)).join(', ');
/** "Label: value" with the value in the bright ink. */
const KV = ({ k, v }: { k: string; v: ReactNode }) => (v ? <span className="tip-kv"><i>{k}:</i> {v}</span> : null);

/** A race's ability bonuses with the subrace's added on top. */
export function raceBonus(race: RaceDef, sub?: RaceBase): Partial<Record<Ability, number>> {
  const out: Partial<Record<Ability, number>> = { ...race.abilities };
  for (const [a, n] of Object.entries(sub?.abilities || {})) out[a as Ability] = (out[a as Ability] || 0) + (n || 0);
  return out;
}
export const bonusText = (ab: Partial<Record<string, number>>) => Object.entries(ab).map(([a, n]) => `${abbr(a)} ${sign(n || 0)}`).join(', ');

function Features({ list, title }: { list: { f: ClassFeature; lvl: number }[]; title: string }) {
  if (!list.length) return null;
  return (
    <>
      <span className="tip-sec">{title}</span>
      {list.map(({ f, lvl }) => (
        <span key={f.id} className="tip-feat">
          <i><span className="lv">{t('cct.lv', { n: lvl })}</span>{featName(f)}</i>
          {featText(f, lvl) && <span>{featText(f, lvl)}</span>}
        </span>
      ))}
    </>
  );
}

/* ------------------------------------------------------------------ race */

/** A race (sub = undefined: the base race and its subraces) or a subrace (the two merged). */
export function RaceTip({ race, sub }: { race: RaceDef; sub?: RaceBase }) {
  const dark = sub?.darkvision || race.darkvision;
  const skills = [...(race.skills || []), ...(sub?.skills || [])].map(skillLabel);
  const p = [...skills, profs([...(race.weapons || []), ...(sub?.weapons || []), ...(race.armor || []), ...(sub?.armor || []), ...(race.tools || []), ...(sub?.tools || [])])].filter(Boolean).join(', ');
  return (
    <TipBox title={t(`race.${(sub || race).id}`)} cat={sub ? `${t('cct.subrace')} · ${t(`race.${race.id}`)}` : t('cct.race')}>
      <span className="tip-big">{bonusText(sub ? raceBonus(race, sub) : race.abilities)}</span>
      <span>{t('cc.speed', { ft: sub?.speed || race.speed })} · {t(`cc.size.${race.size}`)}{dark ? ` · ${t('cc.darkvision', { ft: dark })}` : ''}</span>
      <KV k={t('cc.languages')} v={race.languages.map(l => t(`tongue.${l}`)).join(', ')} />
      <KV k={t('cc.profs')} v={p} />
      {!sub && race.subraces.length > 0 && <KV k={t('cc.subrace')} v={race.subraces.map(s => t(`race.${s.id}`)).join(', ')} />}
      <span className="tip-sec">{t('cc.traits')}</span>
      {[...race.traits, ...(sub?.traits || [])].map(id => (
        <span key={id} className="tip-feat"><i>{traitName(id)}</i>{hasKey(`trait.${id}.text`) && <span>{t(`trait.${id}.text`)}</span>}</span>
      ))}
    </TipBox>
  );
}

/* ------------------------------------------------------------------ class */

const upTo3 = (fs: ClassFeature[]) => fs.filter(f => f.level <= 3 && !f.when).map(f => ({ f, lvl: f.level }));

function castLine(def: ClassDef, sub?: SubclassDef) {
  const sc = sub?.spellcasting || def.spellcasting;
  if (!sc) return '';
  const first = sub?.spellcasting ? 3 : 1;
  return [
    t('cct.cast', { ab: abbr(sc.ability), _kind: `cct.kind.${sc.kind}` }),
    sc.cantrips(first) ? t('cct.cantrips', { n: sc.cantrips(first), lvl: first }) : '',
    sc.known ? t('cct.known', { n: sc.known(first), lvl: first }) : sc.prepared ? t('cct.prepares') : '',
    sc.ritual ? t('cct.ritual') : '',
  ].filter(Boolean).join(' · ');
}

export function ClassTip({ def }: { def: ClassDef }) {
  return (
    <TipBox title={t(`cls.${def.id}`)} cat={t('cct.class')}>
      <span className="tip-big">{t('cc.hitDie', { n: def.hitDie })}</span>
      <KV k={t('cct.primary')} v={def.primary.map(abbr).join(' / ')} />
      <KV k={t('cc.saves')} v={def.saves.map(abbr).join(', ')} />
      <KV k={t('cc.armor')} v={profs(def.armor) || '-'} />
      <KV k={t('cc.weapons')} v={profs(def.weapons)} />
      <KV k={t('cc.tools')} v={profs(def.tools)} />
      <KV k={t('cc.skills')} v={t('cc.choose', { n: def.skills.count })} />
      {def.spellcasting && <span>{castLine(def)}</span>}
      <Features title={t('cct.feats')} list={upTo3(def.features)} />
      <span className="dim">{t('cct.subAt', { n: def.subclassLevel })}</span>
    </TipBox>
  );
}

export function SubclassTip({ def, sub }: { def: ClassDef; sub: SubclassDef }) {
  const spells = Object.entries(sub.spells || {}).filter(([l]) => +l <= 3).flatMap(([, l]) => l);
  return (
    <TipBox title={t(`sub.${sub.id}`)} cat={`${t('cct.subclass')} · ${t(`cls.${def.id}`)}`}>
      <KV k={t('cc.armor')} v={profs(sub.profs?.armor)} />
      <KV k={t('cc.weapons')} v={profs(sub.profs?.weapons)} />
      <KV k={t('cc.tools')} v={profs(sub.profs?.tools)} />
      {sub.hpPerLevel && <span>{t('cct.hpPerLevel', { n: sub.hpPerLevel })}</span>}
      {sub.spellcasting && <span>{castLine(def, sub)}</span>}
      <KV k={t('cct.subSpells')} v={spells.map(spellLabel).join(', ')} />
      <KV k={t('cct.expanded')} v={(sub.expanded || []).filter(k => (ALL_SPELLS[k]?.lvl ?? 9) <= 2).map(spellLabel).join(', ')} />
      <Features title={t('cct.feats')} list={upTo3(sub.features)} />
    </TipBox>
  );
}

/* ------------------------------------------------------------------ background */

export function BackgroundTip({ id }: { id: string }) {
  const bg = backgroundOf(id)!;
  return (
    <TipBox title={t(`bg.${bg.id}`)} cat={t('cct.background')}>
      <KV k={t('cc.skills')} v={bg.skills.map(skillLabel).join(', ')} />
      <KV k={t('cc.tools')} v={profs(bg.tools)} />
      {bg.languages > 0 && <KV k={t('cc.languages')} v={t('cc.choose', { n: bg.languages })} />}
      <KV k={t('cc.equipment')} v={`${bg.equipment.join(', ')} · ${t('card.gold', { gold: bg.gold })}`} />
      <span className="tip-sec">{t('cc.feature')}: {t(`bgf.${bg.id}`)}</span>
      <span>{t(`bgf.${bg.id}.text`)}</span>
    </TipBox>
  );
}

/* ------------------------------------------------------------------ abilities, skills, tools, languages */

/** An ability: what it does; with `base` the racial math and (point buy) the cost. */
export function AbilityTip({ a, base, race, pointBuy, asi }: { a: Ability; base?: number; race?: number; pointBuy?: boolean; asi?: number }) {
  const score = (base || 0) + (race || 0) + (asi || 0);
  const math = [race !== undefined && t('cct.math', { base: base || 0, race: sign(race) }), !!asi && t('cct.asi', { n: sign(asi) })].filter(Boolean).join(' · ');
  const cost = base !== undefined ? POINT_COST[base] : undefined;
  const next = base !== undefined && POINT_COST[base + 1] !== undefined && cost !== undefined ? POINT_COST[base + 1] - cost : undefined;
  return (
    <TipBox title={abbr(a)} cat={t('cct.ability')} src={kitIcon(`icon_ability_${a}`)} big>
      <span>{t(`sh.ab.${a}`)}</span>
      {!!base && <span className="tip-big">{score} ({sign(mod(score))})</span>}
      {!!base && math && <span>{math}</span>}
      {pointBuy && cost !== undefined && <span className="col tip-foot"><span>{t('cct.cost', { n: cost })}</span><span className="dim">{next !== undefined ? t('cct.next', { n: next }) : t('cct.max')}</span></span>}
    </TipBox>
  );
}

export function SkillTip({ k, note }: { k: string; note?: string }) {
  return (
    <TipBox title={skillLabel(k)} cat={`${t('cct.skill')} · ${abbr(SKILLS[k] || '')}`} src={kitIcon(`icon_skill_${k}`)} big>
      {hasKey(`sh.skill.${k}`) && <span>{t(`sh.skill.${k}`)}</span>}
      {note && <span className="dim">{note}</span>}
    </TipBox>
  );
}

export function ToolTip({ k }: { k: string }) {
  const group = TOOL_GROUPS[k];
  return (
    <TipBox title={label('prof', k)} cat={t('cct.tool')}>
      <span>{t('cct.toolText')}</span>
      {group && <span className="dim">{group.map(x => label('prof', x)).join(', ')}</span>}
    </TipBox>
  );
}

export const TongueTip = ({ k }: { k: string }) => (
  <TipBox title={t(`tongue.${k}`)} cat={t('cct.tongue')}>
    {hasKey(`cct.tongue.${k}`) && <span>{t('cct.speakers', { who: t(`cct.tongue.${k}`) })}</span>}
  </TipBox>
);

/* ------------------------------------------------------------------ spells */

const TIME: Record<string, string> = { action: 'cct.time.action', bonus: 'cct.time.bonus', reaction: 'cct.time.reaction', '1m': 'cct.time.1m', '10m': 'cct.time.10m', '1h': 'cct.time.1h', '8h': 'cct.time.8h', '12h': 'cct.time.12h', '24h': 'cct.time.24h' };

export function SpellTip({ k }: { k: string }) {
  const d = ALL_SPELLS[k];
  const ic = iconFor({ name: k, kind: 'spell' } as HotbarEntry);
  if (!d) return <TipBox title={spellLabel(k)} src={ic.src} big={ic.big} />;
  const heal = d.kind === 'heal';
  const dice = d.dmg || d.dice;
  const range = dice && diceRange(dice);
  const typeName = d.type && hasKey(`dmg.${d.type}`) ? t(`dmg.${d.type}`) : d.type;
  const where = d.touch ? t('cct.touch') : d.range ? t('tip.rangeFt', { ft: d.range }) : t('cct.self');
  return (
    <TipBox title={spellLabel(k)} src={ic.src} big={ic.big} cat={`${d.lvl ? t('tip.cat.spell', { level: d.lvl }) : t('tip.cat.cantrip')} · ${t(`cct.school.${d.school}`)}`}>
      {range && <span className="tip-big">{t(heal ? 'tip.healRange' : d.pool ? 'tip.poolRange' : 'tip.dmgRange', range)}</span>}
      {dice && (
        <span className="row tip-row"><Sym id="icon_stat_dice" />{d.count && d.count > 1 && !d.pool ? `${d.count} x ` : ''}{d.dice && !d.dmg ? '+' : ''}{dice}{d.mod ? ` + ${t('cct.mod')}` : ''}{d.type && !heal && !d.pool && <><Sym id={`icon_dmg_${d.type}`} />{typeName}</>}</span>
      )}
      {hasKey(`sp.${k}.text`) && <span>{t(`sp.${k}.text`)}</span>}
      <span className="row wrap tip-row">
        <span className="row" style={{ gap: 4 }}><Sym id="icon_stat_range" />{where}</span>
        {d.shape && d.size && <span className="row" style={{ gap: 4 }}><Sym id="icon_stat_area" />{t('tip.area', { size: d.size, _shape: `shape.${d.shape}` })}</span>}
        {d.kind === 'atk' && <span className="row" style={{ gap: 4 }}><Sym id="icon_stat_attack" />{t('sh.sp.atk')}</span>}
        {d.save && <span className="row" style={{ gap: 4 }}><Sym id="icon_stat_save" />{t('sh.save.t', { name: abbr(d.save) })}{d.half ? ` (${t('sh.sp.half')})` : ''}</span>}
      </span>
      {d.cond && <span>{t('sh.sp.cond', { cond: d.cond.split(',').map(condName).join(', ') })}</span>}
      <span className="col tip-foot">
        <span>{t(TIME[d.time])} · {t('cct.comp', { c: d.comp.replace(/,/g, ', ') })}</span>
        <span>{t('cct.duration', { d: t(`cct.dur.${d.dur}`) })}</span>
        {(d.conc || d.ritual) && <span className="dim">{[d.conc && t('tip.conc'), d.ritual && t('tip.ritual')].filter(Boolean).join(' · ')}</span>}
      </span>
    </TipBox>
  );
}

/* ------------------------------------------------------------------ equipment */

/** An equipment option ("Leather armor, longbow, 20 arrows"): one item box per item in it. */
export function EquipTip({ option }: { option: string }) {
  const lines = itemsOf(option).map(l => parseLine(l)).map(p => lineOf(p.name[0].toUpperCase() + p.name.slice(1), p.n)); // "20 bolts" -> "Bolts (20)"
  return <>{lines.map((l, i) => <ItemTipBox key={i} line={l} />)}</>;
}

/* ------------------------------------------------------------------ feature picks */

const ALL_FEATS = new Map<string, ClassFeature>();
for (const c of Object.values(CLASSES)) for (const f of [...c.features, ...c.subclasses.flatMap(s => s.features)]) ALL_FEATS.set(f.id, f);

/** The text of a pick: its own `<key>.<opt>.text`, else the feature it stands for (maneuvers, invocations,
 *  metamagic, pact boons...), else ''. */
function optText(key: string, o: string, level: number) {
  if (hasKey(`${key}.${o}.text`)) return t(`${key}.${o}.text`);
  const f = ALL_FEATS.get(o) || ALL_FEATS.get(`${key}-${o}`);
  if (f) return featText(f, Math.max(level, f.level));
  return hasKey(`hb.${o}.text`) ? t(`hb.${o}.text`) : '';
}

/** One option of a pick (`key` = its label prefix): skills, tools, languages, spells, abilities, beasts and
 *  pact weapons get their own boxes, the rest its text or, failing that, the text of the feature offering it. */
export function OptionTip({ k, o, f, level = 1 }: { k: string; o: string; f?: ClassFeature; level?: number }) {
  if (k === 'skill') return <SkillTip k={o} />;
  if (k === 'prof' || k === 'bm-tool') return <ToolTip k={o} />;
  if (k === 'tongue') return <TongueTip k={o} />;
  if (k === 'sp' || k === 'cantrip') return <SpellTip k={o} />;
  if (k === 'ab') return <AbilityTip a={o as Ability} />;
  if (k === 'pactweapon' && PACT_WEAPONS[o]) return <ItemTipBox line={o} />;
  const beast = k === 'beast' ? BEASTS.find(b => b.id === o) : k === 'companion' ? COMPANIONS.find(b => b.id === o) : undefined;
  const text = optText(k, o, level);
  const ctx = f ? featName(f) : '';
  return (
    <TipBox title={label(k, o)} cat={ctx || undefined}>
      {beast && <span className="tip-big">{t('cct.beast', { ac: beast.ac, hp: beast.hp, speed: beast.speed })}</span>}
      {beast && 'cr' in beast && <span className="dim">{t('cct.cr', { cr: crText(beast.cr) })}</span>}
      {beast && beast.attacks.map((a, i) => <span key={i} className="row tip-row"><Sym id="icon_stat_attack" />{a.name} {sign(a.bonus)} · {a.damage}</span>)}
      {beast && 'features' in beast && <span className="dim">{beast.features.join(' · ')}</span>}
      {k === 'dragon' && DRAGON_TYPES[o] && <span className="row tip-row"><Sym id={`icon_dmg_${DRAGON_TYPES[o]}`} />{t('cct.dragon', { _dmg: `dmg.${DRAGON_TYPES[o]}` })}</span>}
      {text ? <span>{text}</span> : f && featText(f, level) && <span className="dim">{featText(f, level)}</span>}
    </TipBox>
  );
}
