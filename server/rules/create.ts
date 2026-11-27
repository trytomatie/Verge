// Character creation and level-up on the server: the rules are in shared/create.ts (shared with the
// screens); these handlers validate against the data, roll what needs rolling, and change the state.
//   rollAbilities {}                       4d6 drop lowest x6 for the player's next creation (logged)
//   createCharacter {input, override?}     a new PC (players: when settings.allowCreate; DM: override skips checks)
//   grantLevel {char, n?}                  DM: the PC may level up n more times
//   levelUp {char, input, override?}       take a granted level (the DM may level any PC)
//   grantSpell {char, spell, per?}         DM: give a PC any spell (per unset = cast with slots, else innate per long rest)
//   ungrantSpell {char, spell}             DM: take a granted spell away again
import { SPELLS, spellKey, title } from '../../shared/spells.ts';
import { buildSheet, levelOffer, rollScores, START_GOLD, validateCreate, validateLevel, applyLevel, type CreateInput, type LevelInput } from '../../shared/create.ts';
import type { Character, Id } from '../../shared/types.ts';
import { msg } from '../../shared/i18n/index.ts';
import { cleanSpriteId } from '../../shared/look.ts';
import { sizeCells } from '../../shared/grid.ts';
import { arrivalSquares } from '../../shared/scenes.ts';
import { controls, isDmSide, newId, refuse, scene, type Ctx, type Handler } from '../table.ts';
import { cleanPlayerName, reservedName } from '../../shared/safetext.ts';
import { sameSiteImage } from '../../shared/portrait.ts';

const PORTRAIT = /^(\/c\/[\w./-]{1,200}|\/assets\/[\w./-]{1,200}|data:image\/png;base64,[A-Za-z0-9+/=]{1,60000})$/;

/** Where a new PC stands on the active scene: with the party, at the scene's party entry (or its middle when it
 *  has none), on the nearest free square a medium token (5 x 5 cells on fine scenes) can walk to from there. */
function freeSquare(ctx: Ctx): { x: number; y: number } | undefined {
  const sc = scene(ctx.state);
  if (!sc) return;
  return arrivalSquares(sc, [sizeCells(1, sc.grid)], Object.values(sc.tokens))[0];
}

export const createHandlers: Record<string, Handler> = {
  rollAbilities(ctx) {
    const pl = ctx.actor.role === 'player' ? ctx.state.players[ctx.actor.id] : undefined;
    if (ctx.actor.role === 'player') {
      if (!ctx.state.settings.allowCreate) return refuse('err.cc.notAllowed');
      if (pl?.rolls) return refuse('err.cc.rolled');
    }
    const rolls = rollScores(ctx.rng);
    if (pl) pl.rolls = rolls;
    const who = pl?.name || 'DM';
    ctx.emit({ type: 'roll', who, label: 'Ability scores (4d6 drop lowest)', expr: '6x 4d6kh3', dice: rolls, total: rolls.reduce((a, b) => a + b, 0) });
    ctx.log('roll', msg('log.cc.rolled', { who, rolls: rolls.join(', ') }), { who });
    return { data: { rolls } };
  },

  createCharacter(ctx, a: { input: CreateInput; override?: boolean }) {
    const s = ctx.state;
    const dm = isDmSide(ctx.actor);
    const pl = ctx.actor.role === 'player' ? s.players[ctx.actor.id] : undefined;
    if (!dm && !s.settings.allowCreate) return refuse('err.cc.notAllowed');
    const inp = a.input;
    if (!inp || typeof inp !== 'object' || !String(inp.name || '').trim()) return refuse('err.cc.name');
    inp.name = cleanPlayerName(inp.name, 60); // one line, no invisible characters (shared/safetext.ts)
    if (!inp.name) return refuse('err.cc.name');
    if (!dm && reservedName(inp.name)) return refuse('err.nameReserved'); // a PC named "DM" or "System" would pass for the DM
    if (!(dm && a.override)) {
      // the DM rolls in the open too, but keeps no roll record: a DM creation with method 'roll' only needs sane scores
      const rolled = dm && inp.method === 'roll' ? Object.values(inp.base || {}).map(Number) : pl?.rolls;
      const err = validateCreate(inp, rolled);
      if (err) return err;
    }
    if (inp.portrait && !(PORTRAIT.test(String(inp.portrait)) && sameSiteImage(inp.portrait))) inp.portrait = undefined; // same-site only (shared/portrait.ts)
    inp.sprite = cleanSpriteId(inp.sprite);
    let gold = 0;
    if (inp.gold && START_GOLD[inp.cls]) {
      const [n, m] = START_GOLD[inp.cls];
      for (let i = 0; i < n; i++) gold += ctx.rng(4);
      gold *= m;
    }
    let sheet;
    try {
      sheet = buildSheet(inp, gold);
    } catch {
      return refuse('err.cc.bad'); // an overridden creation too broken to build
    }
    const id: Id = newId('c');
    const c: Character = { id, kind: 'pc', side: 'party', sheet, conditions: [] };
    s.characters[id] = c;
    if (pl) {
      for (const o of Object.values(s.characters)) if (o.player === pl.id) delete o.player;
      pl.charId = id;
      c.player = pl.id;
      delete pl.rolls;
    }
    // a token in the active scene (not mid-fight: the DM places it then); the DM moves it where it belongs
    let token: Id | undefined;
    const at = !s.combat ? freeSquare(ctx) : undefined;
    if (at) {
      token = newId('t');
      scene(s).tokens[token] = { id: token, charId: id, x: at.x, y: at.y, size: sizeCells(1, scene(s).grid) };
    }
    ctx.log('sys', msg('log.cc.created', { name: sheet.name, race: sheet.race || '', cls: sheet.cls || '' }));
    if (inp.gold) ctx.log('roll', msg('log.cc.gold', { name: sheet.name, gold }), { who: sheet.name });
    return { data: { char: id, token } };
  },

  grantLevel(ctx, a: { char: Id; n?: number }) {
    if (!isDmSide(ctx.actor)) return refuse('err.notAllowed');
    const c = ctx.state.characters[a.char];
    if (!c || c.kind !== 'pc') return refuse('err.cc.notPc');
    if (!c.sheet.classId) return refuse('err.cc.noClass');
    const n = Math.max(1, Math.round(Number(a.n) || 1));
    const total = Math.min(20 - c.sheet.level, (c.levelUps || 0) + n);
    if (total <= 0) return refuse('err.cc.maxLevel');
    c.levelUps = total;
    ctx.log('sys', msg('log.cc.granted', { name: c.sheet.name, level: c.sheet.level + total }));
  },

  grantSpell(ctx, a: { char: Id; spell: string; per?: number }) {
    if (!isDmSide(ctx.actor)) return refuse('err.notAllowed');
    const c = ctx.state.characters[a.char];
    if (!c || c.kind !== 'pc') return refuse('err.cc.notPc');
    const key = spellKey(String(a.spell || ''));
    if (!SPELLS[key]) return refuse('err.cc.noSpell');
    const per = a.per === undefined || a.per === null ? undefined : Math.max(0, Math.min(9, Math.round(Number(a.per)) || 0));
    const sh = c.sheet;
    sh.granted = [...(sh.granted || []).filter(g => g.key !== key), per === undefined ? { key } : { key, per }];
    const name = title(key);
    const has = sh.spells.some(x => spellKey(x) === key);
    if (per === undefined && !has) sh.spells.push(name);
    if (per !== undefined && has) sh.spells = sh.spells.filter(x => spellKey(x) !== key);
    ctx.log('sys', msg(per === undefined ? 'log.cc.spell' : per ? 'log.cc.spellInnate' : 'log.cc.spellAtWill', { name: sh.name, spell: name, per: per || 0 }));
  },

  ungrantSpell(ctx, a: { char: Id; spell: string }) {
    if (!isDmSide(ctx.actor)) return refuse('err.notAllowed');
    const c = ctx.state.characters[a.char];
    if (!c || c.kind !== 'pc') return refuse('err.cc.notPc');
    const key = spellKey(String(a.spell || ''));
    const sh = c.sheet;
    const g = sh.granted?.find(x => x.key === key);
    if (!g) return refuse('err.cc.notGranted');
    sh.granted = sh.granted!.filter(x => x !== g);
    if (!sh.granted.length) delete sh.granted;
    // shortcut: a slot grant of a spell the PC already knew takes it off the list too (a grant doesn't record that); the DM re-adds it on a level-up
    if (g.per === undefined) sh.spells = sh.spells.filter(x => spellKey(x) !== key);
    ctx.log('sys', msg('log.cc.unspell', { name: sh.name, spell: title(key) }));
  },

  levelUp(ctx, a: { char: Id; input: LevelInput; override?: boolean }) {
    const c = ctx.state.characters[a.char];
    if (!c || c.kind !== 'pc') return refuse('err.cc.notPc');
    if (!controls(ctx, c.id)) return refuse('err.notAllowed');
    const dm = isDmSide(ctx.actor);
    if (!dm && !c.levelUps) return refuse('err.cc.noLevel');
    const sh = c.sheet;
    const inp = a.input;
    const o = sh.classId ? levelOffer(sh, inp?.subclass, undefined, sh.abilities, inp?.cls) : null;
    if (!o) return refuse(sh.classId ? 'err.cc.maxLevel' : 'err.cc.noClass');
    if (!(dm && a.override)) {
      const err = validateLevel(sh, inp, { noFeats: ctx.state.settings.feats === false });
      if (err) return err;
    }
    let gain = o.avgHp;
    if (inp?.hp === 'roll') {
      const die = ctx.rng(o.hitDie);
      gain = Math.max(1, die + o.hpBonus);
      ctx.emit({ type: 'roll', who: sh.name, label: `Hit points (level ${o.level})`, expr: `1d${o.hitDie}${o.hpBonus ? (o.hpBonus > 0 ? '+' : '') + o.hpBonus : ''}`, dice: [die], total: gain });
      ctx.log('roll', msg('log.roll', { label: `Hit points (level ${o.level})`, total: gain, dice: String(die) }), { who: sh.name });
    }
    applyLevel(sh, inp || { hp: 'avg' }, gain);
    if (c.levelUps) c.levelUps = c.levelUps - 1 || undefined;
    ctx.log('sys', msg('log.cc.levelUp', { name: sh.name, level: sh.level, hp: gain }));
  },
};
