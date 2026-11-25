// Dev harness for MapView (client/map-dev.html): a hard-coded table with a tiny fake server, plus
// buttons that fire every animation event and aim mode. Not part of the app.
import { useCallback, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { GameEvent } from '../../../shared/protocol.ts';
import type { ClientAction as Action } from '../../../shared/actions/index.ts';
import { SPELLS } from '../../../shared/spells.ts';
import type { Character, GameState, Id, Sheet, Side } from '../../../shared/types.ts';
import type { Me } from '../net.ts';
import type { Aim, AimResult } from './api.ts';
import { MapView } from './MapView.tsx';

const sheet = (name: string, o: Partial<Sheet> = {}): Sheet => ({
  name, level: 1, abilities: { str: 10, dex: 14, con: 12, int: 10, wis: 10, cha: 10 }, ac: 13, speed: 30, initBonus: 2,
  hp: { cur: 10, max: 10, temp: 0 }, saves: {}, saveProf: [], skills: {}, attacks: [], spells: [], features: [], inventory: [], gold: 0, ...o,
});
const ch = (id: string, kind: 'pc' | 'npc', side: Side, s: Sheet, player?: string): Character => ({ id, kind, side, sheet: s, player, conditions: [] });

function paintMap(w: number, h: number) {
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  const g = cv.getContext('2d')!;
  g.fillStyle = '#3d4a2f';
  g.fillRect(0, 0, w, h);
  for (let i = 0; i < 900; i++) {
    g.fillStyle = `hsla(${80 + Math.random() * 40}, 30%, ${18 + Math.random() * 20}%, 0.5)`;
    g.beginPath();
    g.arc(Math.random() * w, Math.random() * h, 6 + Math.random() * 30, 0, Math.PI * 2);
    g.fill();
  }
  g.fillStyle = '#7a6a52';
  g.fillRect(0, h * 0.45, w, 120); // a road
  g.fillStyle = '#5b4636';
  g.fillRect(w * 0.6, 60, 360, 240); // a house
  g.fillStyle = '#8a3b2a';
  g.fillRect(w * 0.6 - 20, 40, 400, 40);
  return cv.toDataURL('image/png');
}

function initial(): GameState {
  const pcs: [string, string, string?][] = [['wen', 'shaina', 'p1'], ['zib', 'doodle'], ['bruk', 'giant'], ['ada', 'jannika']];
  const characters: Record<Id, Character> = {};
  for (const [id, spr, pl] of pcs) characters[id] = ch(id, 'pc', 'party', sheet(id[0].toUpperCase() + id.slice(1), { sprite: spr, speed: id === 'wen' ? 25 : 30 }), pl);
  characters.th1 = ch('th1', 'npc', 'enemy', sheet('Thug', { sprite: 'thug', hp: { cur: 6, max: 11, temp: 0 } }));
  characters.th2 = ch('th2', 'npc', 'enemy', sheet('Thug', { sprite: 'thug', hp: { cur: 0, max: 11, temp: 0 } }));
  characters.th2.conditions = ['dead'];
  characters.boss = ch('boss', 'npc', 'enemy', sheet('Bandit Boss', { sprite: 'banditboss', hp: { cur: 30, max: 30, temp: 0 } }));
  characters.mer = ch('mer', 'npc', 'neutral', sheet('Merchant', { sprite: 'merchant' }));
  characters.cat = ch('cat', 'npc', 'neutral', sheet('Old Cat'));
  characters.ogre = ch('ogre', 'npc', 'enemy', sheet('Ogre', { hp: { cur: 40, max: 59, temp: 0 } }));
  const T = (id: string, charId: string, x: number, y: number, o: object = {}) => ({ id, charId, x, y, size: 1, ...o });
  const tokens = Object.fromEntries(
    [T('tw', 'wen', 4, 6), T('tz', 'zib', 5, 7), T('tb', 'bruk', 3, 7), T('ta', 'ada', 4, 8), T('t1', 'th1', 9, 5, { facing: 'left' }), T('t2', 'th2', 10, 7),
      T('tboss', 'boss', 12, 6, { facing: 'left' }), T('tm', 'mer', 15, 3), T('tc', 'cat', 7, 2), T('to', 'ogre', 13, 9, { size: 2 }), T('th', 'mer', 17, 10, { hidden: true })].map(t => [t.id, t]),
  );
  return {
    v: 1, campaign: { id: 'dev', name: 'Dev' }, settings: { creativeCharges: 2, aiRole: 'off', dmCalcs: false, animMs: 150 },
    activeScene: 's1',
    scenes: { s1: { id: 's1', name: 'Road', map: { url: paintMap(2000, 1400), w: 2000, h: 1400 }, grid: { size: 100, offsetX: 0, offsetY: 0, feet: 5, cols: 20, rows: 14 }, tokens } },
    characters, library: {}, players: { p1: { id: 'p1', name: 'Chris', charId: 'wen' } },
    combat: { round: 1, turn: 0, order: [{ tokenId: 'tw', init: 18 }, { tokenId: 't1', init: 12 }], economy: { wen: { action: true, bonus: true, reaction: true, moved: 0, creative: 2 } } },
    log: [], queue: [], logN: 0,
  };
}

const subs = new Set<(e: GameEvent) => void>();
const emit = (e: GameEvent) => subs.forEach(f => f(e));
const subscribe = (f: (e: GameEvent) => void) => (subs.add(f), () => void subs.delete(f));

/** Any spell as the engine sends it (anim cast, fx per target, then the result): Ada casts at the thug,
 *  heals and buffs go to Bruk (Bless to three), areas at a point, Misty Step to a square. Playwright calls
 *  window.castSpell(name) to step through every spell. */
function castSpell(key: string) {
  const sp = SPELLS[key];
  if (!sp) return;
  const from = 'ta', friendly = sp.kind === 'heal' || sp.kind === 'buff' || (sp.kind === 'util' && !/charm|command|friendship/.test(key));
  if (sp.kind === 'area' || sp.kind === 'move' || (sp.kind === 'util' && /fog|silent image|dancing|detect|thaumaturgy/.test(key))) {
    const at: [number, number] = sp.kind === 'move' ? [6, 9] : [8, 6];
    emit({ type: 'anim', token: from, anim: 'cast', at });
    emit({ type: 'fx', fx: key, from, at });
    if (sp.dmg) emit({ type: 'damage', token: 't1', amount: 6 });
    return;
  }
  const n = key === 'magic missile' ? 3 : sp.count || 1;
  const targets = sp.self ? [from] : friendly ? ['tb', 'tz', 'tw'].slice(0, n) : Array<string>(n).fill('t1');
  for (const t of targets) emit({ type: 'anim', token: from, anim: 'cast', target: t }), emit({ type: 'fx', fx: key, from, to: t });
  if (sp.kind === 'heal') emit({ type: 'damage', token: targets[0], amount: 5, heal: true });
  else if (sp.dmg && sp.kind !== 'util') emit({ type: 'damage', token: 't1', amount: 7 });
}
(window as unknown as { castSpell: typeof castSpell }).castSpell = castSpell;

function Harness() {
  const [state, setState] = useState(initial);
  const [role, setRole] = useState<'dm' | 'player'>('player');
  const [selected, setSelected] = useState<Id | null>(null);
  const [aim, setAim] = useState<Aim | null>(null);
  const [log, setLog] = useState('');
  const [spell, setSpell] = useState('ray of frost');
  const me: Me = role === 'dm' ? { role: 'dm' } : { role: 'player', id: 'p1', name: 'Chris' };

  // the fake server: the core move rules
  const send = useCallback(async (a: Action) => {
    if (a.type === 'ping') return emit({ type: 'ping', x: Number(a.x), y: Number(a.y), who: me.name || 'DM' }), { ok: true };
    if (a.type !== 'move') return { ok: false, error: 'Unknown action' };
    let res: { ok: boolean; error?: string } = { ok: true };
    setState(s0 => {
      const s = structuredClone(s0);
      const t = s.scenes.s1.tokens[a.token as Id];
      const c = t?.charId ? s.characters[t.charId] : undefined;
      const x = Math.round(Number(a.x)), y = Math.round(Number(a.y)), g = s.scenes.s1.grid;
      const fail = (error: string) => ((res = { ok: false, error }), s0);
      if (!t) return fail('No such token');
      if (me.role !== 'dm' && c?.player !== me.id) return fail('Not your token');
      if (!(x >= 0 && y >= 0 && x + t.size <= g.cols && y + t.size <= g.rows)) return fail('Off the map');
      const dist = Math.max(Math.abs(x - t.x), Math.abs(y - t.y)) * g.feet;
      if (s.combat && c && me.role === 'player') {
        if (s.scenes.s1.tokens[s.combat.order[s.combat.turn].tokenId]?.charId !== c.id) return fail('Not your turn');
        const eco = s.combat.economy[c.id];
        if (eco && eco.moved + dist > c.sheet.speed) return fail(`Too far: ${c.sheet.speed - eco.moved} ft left`);
        if (eco) eco.moved += dist;
      }
      setTimeout(() => emit({ type: 'walk', token: t.id, path: [[t.x, t.y], [x, y]] }));
      Object.assign(t, { x, y, facing: Math.abs(x - t.x) >= Math.abs(y - t.y) ? (x > t.x ? 'right' : 'left') : y > t.y ? 'down' : 'up' });
      return s;
    });
    await new Promise(r => setTimeout(r, 60));
    setLog(`move -> ${JSON.stringify(res)}`);
    return res;
  }, [me.role, me.id, me.name]);

  const onAim = (r: AimResult) => {
    setLog(`aim -> ${JSON.stringify(r)}`);
    setAim(null);
  };
  const hint = useCallback((id: Id) => (id.startsWith('t') ? `65% to hit` : undefined), []);
  const damage = (o: Partial<Extract<GameEvent, { type: 'damage' }>>) => emit({ type: 'damage', token: 't1', amount: 7, ...o });
  const setHp = (cur: number) => setState(s => {
    const n = structuredClone(s);
    n.characters.th1.sheet.hp.cur = cur;
    n.characters.th1.conditions = cur <= 0 ? ['dead'] : [];
    return n;
  });
  const nextTurn = () => setState(s => {
    const n = structuredClone(s);
    n.combat!.turn = (n.combat!.turn + 1) % n.combat!.order.length;
    n.combat!.economy.wen.moved = 0;
    const tid = n.combat!.order[n.combat!.turn].tokenId;
    setTimeout(() => emit({ type: 'turn', token: tid, name: n.characters[n.scenes.s1.tokens[tid].charId!].sheet.name }));
    return n;
  });

  const buttons: [string, () => void][] = useMemo(() => [
    ['say', () => emit({ type: 'say', token: 'tw', who: 'Wen', text: 'Stay back! I have a very sharp spoon and I am not afraid to use it on anyone here.', ms: 7000 })],
    ['thug says', () => emit({ type: 'say', token: 't1', who: 'Thug', text: 'Hand over the coin.', ms: 4000 })],
    ['narrate', () => emit({ type: 'narrate', banner: true, text: 'The road narrows between the hedges. Somewhere ahead, a cart wheel creaks, and then stops.' })],
    ['atk melee', () => emit({ type: 'anim', token: 'tb', anim: 'attack', target: 'tw' })],
    ['atk thug', () => emit({ type: 'anim', token: 't1', anim: 'attack', target: 'tz' })],
    ['cast', () => emit({ type: 'anim', token: 'ta', anim: 'cast', target: 't1' })],
    ['wave', () => emit({ type: 'anim', token: 'tz', anim: 'wave' })],
    ['fireball', () => { emit({ type: 'anim', token: 'ta', anim: 'cast', target: 'tboss' }); emit({ type: 'fx', fx: 'fireball', from: 'ta', to: 'tboss' }); }],
    // spells as the engine sends them: 'anim' cast, then 'fx' named after the spell, then the result
    ...([
      ['magic missile', 'ta', ['t1', 't1', 't1'], { amount: 9 }], ['fire bolt', 'ta', ['t1'], { amount: 6 }], ['sacred flame', 'tz', ['t1'], { amount: 5 }],
      ['ray of frost', 'ta', ['t1'], { amount: 4 }], ['cure wounds', 'tz', ['tw'], { amount: 5, heal: true }], ['healing word', 'tz', ['tw'], { amount: 3, heal: true }],
      ['bless', 'tz', ['tw', 'ta', 'tb'], null], ['shield', 'ta', ['ta'], null], ['mage hand', 'ta', [], null],
    ] as [string, string, string[], Partial<Extract<GameEvent, { type: 'damage' }>> | null][]).map(([fx, from, to, dmg]): [string, () => void] => [fx, () => {
      for (const t of to.length ? to : [undefined]) emit({ type: 'anim', token: from, anim: 'cast', target: t }), emit({ type: 'fx', fx, from, to: t });
      if (dmg) emit({ type: 'damage', token: to[0], amount: 0, ...dmg });
    }]),
    ...['thunderwave', 'sleep', 'fireball', 'burning hands'].map((fx): [string, () => void] => [fx, () => {
      emit({ type: 'anim', token: 'ta', anim: 'cast', at: [8, 6] });
      emit({ type: 'fx', fx, from: 'ta', at: [8, 6] });
    }]),
    // the engine's "walk into range, then attack" arrives in one go: the swing and the number must wait
    // and the state that follows already has the thug dead: the map holds that until the blow lands
    ['walk+kill', () => setState(s => {
      const n = structuredClone(s);
      const t = n.scenes.s1.tokens.tb, to = n.scenes.s1.tokens.t1;
      const x = to.x - 1, y = to.y, from: [number, number] = [t.x, t.y];
      n.characters.th1.sheet.hp.cur = 0;
      n.characters.th1.conditions = ['dead'];
      // as the server does: the events go out before the new state is drawn
      emit({ type: 'walk', token: 'tb', path: [from, [x, y]] });
      emit({ type: 'anim', token: 'tb', anim: 'attack', target: 't1' });
      emit({ type: 'damage', token: 't1', amount: 8 });
      Object.assign(t, { x, y, facing: 'right' });
      return n;
    })],
    ['arrow', () => emit({ type: 'fx', fx: 'arrow', from: 'tz', to: 't1' })],
    ['fx at', () => emit({ type: 'fx', fx: 'fire', at: [8, 9] })],
    ['dmg 7', () => damage({})],
    ['crit 15', () => damage({ amount: 15, crit: true })],
    ['heal 4', () => damage({ amount: 4, heal: true })],
    ['miss', () => damage({ miss: true })],
    ['kill thug', () => setHp(0)],
    ['revive', () => setHp(6)],
    ['ping', () => emit({ type: 'ping', x: 8, y: 4, who: 'DM' })],
    ['next turn', nextTurn],
    ['walk path', () => setState(s => {
      const n = structuredClone(s);
      const t = n.scenes.s1.tokens.tm;
      const path: [number, number][] = [[t.x, t.y], [t.x, t.y + 3], [t.x - 3, t.y + 3]];
      setTimeout(() => emit({ type: 'walk', token: 'tm', path }));
      Object.assign(t, { x: t.x - 3, y: t.y + 3, facing: 'left' });
      return n;
    })],
  ], []);
  const aims: [string, Aim][] = [
    ['aim 1', { kind: 'token', from: 'tw', count: 1, rangeFt: 30, label: 'Shortbow' }],
    ['aim 3', { kind: 'token', from: 'ta', count: 3, label: 'Magic Missile' }],
    ['circle', { kind: 'area', from: 'ta', shape: 'circle', sizeFt: 20, rangeFt: 60, label: 'Fireball' }],
    ['cone', { kind: 'area', from: 'tw', shape: 'cone', sizeFt: 15, rangeFt: 0, label: 'Burning Hands' }],
    ['line', { kind: 'area', from: 'tw', shape: 'line', sizeFt: 30, rangeFt: 0, label: 'Lightning Bolt' }],
    ['cube', { kind: 'area', from: 'tw', shape: 'cube', sizeFt: 15, rangeFt: 30, label: 'Thunderwave' }],
  ];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <div style={{ padding: 6, display: 'flex', flexWrap: 'wrap', gap: 4, alignItems: 'center' }}>
        <select value={role} onChange={e => setRole(e.target.value as 'dm' | 'player')}>
          <option value="player">player (Wen)</option>
          <option value="dm">DM</option>
        </select>
        {buttons.map(([n, f]) => <button key={n} onClick={f}>{n}</button>)}
        {aims.map(([n, a]) => <button key={n} onClick={() => setAim(a)}>{n}</button>)}
        <select value={spell} onChange={e => setSpell(e.target.value)} aria-label="spell">
          {Object.keys(SPELLS).map(k => <option key={k} value={k}>{k}</option>)}
        </select>
        <button onClick={() => castSpell(spell)}>Cast</button>
        <span>sel: {selected || '-'} | {log}</span>
        <input placeholder="typing here ignores WASD" />
      </div>
      <div style={{ flex: 1, minHeight: 0 }}>
        <MapView state={state} me={me} myToken={role === 'player' ? 'tw' : undefined} send={send} selected={selected} onSelect={setSelected} aim={aim} onAim={onAim} hint={hint} subscribe={subscribe} />
      </div>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<Harness />);
