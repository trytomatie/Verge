// The table effects (ported from the Mithos movementEngine's show layer): effect sprites and
// projectiles, floating numbers, pings, speech bubbles typed in over the head, the narration banner
// and the turn flash. Effects and ping rings live in the world; text lives in screen space so it stays
// readable at any zoom.
import { CanvasTextMetrics, Container, Graphics, Sprite, Text, TextStyle } from 'pixi.js';
import type { SpriteKit } from './sprites.ts';
import { bannerPose, numberPose, tagPose } from './anim.ts';
import { hsl, hue } from './tokens.ts';
import { speechParts } from '../../../shared/speech.ts';
import { TalkQueue } from './talkqueue.ts';

type P = { x: number; y: number };
type ToScreen = (x: number, y: number) => P;

interface Fx { name: string; x: number; y: number; from?: P; to?: P; t0: number; dur: number; rot: number; scale: number; ground?: boolean; fade?: boolean; end?: () => void; spr: Sprite }
// a pixel particle (world px, ms); drawn as a square of `px` sprite pixels, colour c fading to c2
interface Part { x: number; y: number; vx: number; vy: number; ay: number; t0: number; life: number; c: number; c2: number; px: number; a: number }
// a spell projectile drawn in code: a glowing pixel head and a sparkle trail, `bend` = sideways arc (squares),
// `size` scales the head, `cycle` = colours it flickers through (Chromatic Orb)
interface Bolt { from: P; to: P; t0: number; dur: number; c: number; c2: number; bend: number; last: number; size: number; cycle?: number[]; end?: () => void }
// a straight (jag 0) or crackling pixel beam that grows out from `from`, flickers and fades; `w` = width in sprite px
interface Beam { from: P; to: P; t0: number; dur: number; c: number; c2: number; w: number; jag: number; grow: number; seed: number }
// pose: a damage number / heal / word tag with the juice curves (anim.ts numberPose, tagPose); side = -1 or 1
interface Pose { side: number; crit?: boolean; heal?: boolean; tag?: boolean; reduced?: boolean }
interface Float { wx: number; wy: number; t0: number; dur: number; txt: Text; follow?: () => P | null; spin?: { ms: number; final: string; sides: number }; pose?: Pose }
interface Ping { x: number; y: number; t0: number; color: number; g: Graphics; label: Text | null }
// one row of a speech bubble: spoken words, or a stage direction (act) drawn apart
interface Row { line: string; act: boolean; txt?: Text }
interface Bubble { t0: number; ms: number; c: Container; lines: Row[]; shown: number; head: () => P | null; onLetter?: (ch: string) => void }
const MAX_ROWS = 9; // long lines were cut off at 5 rows of 190 px
const SAY_FILL = 0x231c2b, ACT_FILL = 0x6e6478; // ink for speech, a muted grey-violet for actions
interface EmoteIcon { t0: number; c: Graphics; head: () => P | null }
const EMOTE_MS = 2600;

const TYPE_MS = 38; // ms per letter while a bubble types itself in
const FONT = '"Trebuchet MS", system-ui, sans-serif';

export class Effects {
  world = new Container(); // inside the camera
  screen = new Container(); // screen space
  talk = new Container(); // speech bubbles (screen space), kept out of the bloom: the white box glowed and the text blurred
  private fx: Fx[] = [];
  private parts: Part[] = [];
  private bolts: Bolt[] = [];
  private beams: Beam[] = [];
  private partG = new Graphics(); // opaque pixel squares: additive washed out on light maps
  private unit = 100;
  private floats: Float[] = [];
  private pings: Ping[] = [];
  private bubbles = new Map<string, Bubble>();
  // bubbles take turns (talkqueue.ts): a line said while another bubble is still typing waits for it
  private talkQ = new TalkQueue<{ id: string; text: string; ms: number; head: () => P | null; onLetter?: (ch: string) => void }>();
  private emotes = new Map<string, EmoteIcon>();
  private banner: { t0: number; ms: number; c: Container } | null = null;
  /** Where the narration banner's top goes (screen px): under the HUD at the top of the screen. */
  bannerTop: () => number = () => 14;
  private flashT: { t0: number; ms: number; c: Container; reduced: boolean } | null = null;
  private side = 1; // numbers alternate left and right, so a flurry of hits doesn't stack in one spot

  private kit: SpriteKit;
  constructor(kit: SpriteKit) {
    this.kit = kit;
    this.world.addChild(this.partG);
  }

  /* ---- spell particles (pixel squares drawn in code, additive so they glow under the bloom) ---- */

  /** One pixel particle (public for the spell recipes in spellfx.ts); `a` = its opacity (clouds). */
  spark(x: number, y: number, vx: number, vy: number, t0: number, life: number, c: number, c2: number, px = 1, ay = 0, a = 1) {
    this.parts.push({ x, y, vx, vy, ay, t0, life, c, c2, px, a });
    if (this.parts.length > 1500) this.parts.splice(0, this.parts.length - 1500);
  }
  /** Dust kicked up at the feet (a token set down): low grey-brown puffs spreading sideways along the ground. */
  dust(x: number, y: number, start: number, unit: number, n = 20, k = 1) {
    for (let i = 0; i < n; i++) {
      const side = i % 2 ? 1 : -1, life = 450 + Math.random() * 300, d = unit * (0.3 + Math.random() * 0.45) * k;
      this.spark(x + side * unit * (0.08 + Math.random() * 0.2) * k, y - Math.random() * unit * 0.08, (side * d) / life, (-unit * (0.05 + Math.random() * 0.12)) / life, start + Math.random() * 60, life, 0xc9b99c, 0xefe6d4, 2 + Math.round(Math.random() * 3), 0, 0.9);
    }
  }
  /** A footstep's puff: two or three small, faint dust pixels at the feet. */
  puff(x: number, y: number, start: number, unit: number, k = 1) {
    const n = 2 + (Math.random() < 0.5 ? 1 : 0);
    for (let i = 0; i < n; i++) {
      const side = i % 2 ? 1 : -1, life = 280 + Math.random() * 140;
      this.spark(x + side * unit * 0.1 * k, y, (side * unit * (0.08 + Math.random() * 0.1) * k) / life, (-unit * 0.05) / life, start, life, 0xc9b99c, 0xefe6d4, 1 + Math.round(Math.random()), 0, 0.45);
    }
  }
  /** Sparkles drawn in toward the caster's hands (the wind-up of a cast). */
  charge(x: number, y: number, c: number, c2: number, start: number, unit: number) {
    for (let i = 0; i < 14; i++) {
      const a = Math.random() * Math.PI * 2, d = unit * (0.45 + Math.random() * 0.2), life = 320 + Math.random() * 120;
      this.spark(x + Math.cos(a) * d, y + Math.sin(a) * d, (-Math.cos(a) * d) / life, (-Math.sin(a) * d) / life, start + Math.random() * 120, life, c2, c, 1);
    }
  }
  /** A burst of sparks flying out from a point (`r` squares), with a bright core. */
  burst(x: number, y: number, c: number, c2: number, start: number, unit: number, r = 0.6, n = 26) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, sp = (unit * r * (0.5 + Math.random() * 0.6)) / 420;
      this.spark(x, y, Math.cos(a) * sp, Math.sin(a) * sp, start + Math.random() * 60, 380 + Math.random() * 200, c2, c, Math.random() < 0.5 ? 2 : Math.random() < 0.3 ? 3 : 1);
    }
    for (let i = 0; i < 5; i++) this.spark(x + (Math.random() - 0.5) * unit * 0.15, y + (Math.random() - 0.5) * unit * 0.15, 0, 0, start, 160 + i * 30, 0xffffff, c2, 3);
  }
  /** Healing: green sparkles rising around a creature. */
  rise(x: number, y: number, c: number, c2: number, start: number, unit: number) {
    for (let i = 0; i < 40; i++) {
      const dx = (Math.random() - 0.5) * unit * 0.7;
      this.spark(x + dx, y + unit * (0.1 + Math.random() * 0.3), 0, -unit * (0.5 + Math.random() * 0.5) / 1000, start + Math.random() * 500, 700 + Math.random() * 400, c2, c, Math.random() < 0.5 ? 2 : 1);
    }
  }
  /** Holy light: a column of sparkles falling onto a creature, then a burst. */
  column(x: number, y: number, c: number, c2: number, start: number, unit: number) {
    for (let i = 0; i < 26; i++) {
      const dx = (Math.random() - 0.5) * unit * 0.4, h = unit * (0.9 + Math.random() * 0.6), life = 380 + Math.random() * 120;
      this.spark(x + dx, y - h, 0, h / life, start + Math.random() * 260, life, c2, c, Math.random() < 0.3 ? 2 : 1);
    }
    this.burst(x, y, c, c2, start + 420, unit, 0.5, 18);
  }
  /** Buffs and utility: sparkles circling up around a creature. */
  aura(x: number, y: number, c: number, c2: number, start: number, unit: number) {
    for (let i = 0; i < 30; i++) {
      const a = (i / 30) * Math.PI * 2, r = unit * 0.42;
      this.spark(x + Math.cos(a) * r, y + Math.sin(a) * r * 0.45 + unit * 0.2, -Math.sin(a) * unit * 0.0003, -unit * 0.0006, start + i * 14, 750, c2, c, i % 3 ? 1 : 2);
    }
  }
  /** A wave: a ring of sparks rushing out to `r` squares. */
  ring(x: number, y: number, c: number, c2: number, start: number, unit: number, r = 1) {
    const n = Math.round(28 + r * 10);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2, sp = (unit * Math.max(0.6, r)) / 360;
      this.spark(x, y, Math.cos(a) * sp, Math.sin(a) * sp, start, 360, c2, c, 2);
    }
    this.burst(x, y, c, c2, start, unit, 0.4, 10);
  }
  /** A cone or line: sparks streaming from the caster toward a point. */
  spray(from: P, to: P, c: number, c2: number, start: number, unit: number, spread = 0.5, n = 40) {
    const dx = to.x - from.x, dy = to.y - from.y, d = Math.hypot(dx, dy) || 1;
    for (let i = 0; i < n; i++) {
      const s = (Math.random() - 0.5) * spread, ux = dx / d, uy = dy / d, life = 420 + Math.random() * 160, far = 0.6 + Math.random() * 0.4;
      const vx = (ux - uy * s) * d * far / life, vy = (uy + ux * s) * d * far / life;
      this.spark(from.x, from.y, vx, vy, start + Math.random() * 200, life, c2, c, Math.random() < 0.3 ? 2 : 1);
    }
  }
  /** A spell projectile from -> to (`speed` squares a second); `end(at, time)` starts the impact. */
  bolt(from: P, to: P, c: number, c2: number, start: number, unit: number, speed: number, bend = 0, end?: (p: P, t: number) => void, size = 1, cycle?: number[]) {
    const dur = Math.max(160, (Math.hypot(to.x - from.x, to.y - from.y) / unit / speed) * 1000);
    this.bolts.push({ from, to, t0: start, dur, c, c2, bend, last: start, size, cycle, end: () => end?.(to, start + dur) });
    if (this.bolts.length > 24) this.bolts.shift();
  }
  /** A pixel beam from -> to for `dur` ms: straight, or crackling like lightning (`jag` = squares of zigzag). */
  beam(from: P, to: P, c: number, c2: number, start: number, dur: number, w = 2, jag = 0, grow = 90) {
    this.beams.push({ from, to, t0: start, dur, c, c2, w, jag, grow, seed: 1 + Math.floor(Math.random() * 1e6) });
    if (this.beams.length > 12) this.beams.shift();
  }
  /** Still sparks appearing one after another along `pts` (`step` ms apart): lines that draw themselves
   *  (sigils, vines, chains), or a moving comet with a short `life`. */
  trail(pts: P[], c: number, c2: number, start: number, step: number, life: number, px = 1, a = 1) {
    pts.forEach((p, i) => this.spark(p.x, p.y, 0, 0, start + i * step, life, c, c2, px, 0, a));
  }
  /** A tiny pixel picture (rows of '#' = c, 'o' = c2) centred on x,y, moving at vx,vy (world px per ms). */
  glyph(rows: string[], x: number, y: number, c: number, c2: number, start: number, unit: number, life: number, vx = 0, vy = 0, size = 1) {
    const s = ((size + 1) * unit) / 40, w = Math.max(...rows.map(r => r.length));
    rows.forEach((r, j) => [...r].forEach((ch, i) => {
      if (ch !== '#' && ch !== 'o') return;
      const col = ch === 'o' ? c2 : c;
      this.spark(x + (i - (w - 1) / 2) * s, y + (j - (rows.length - 1) / 2) * s, vx, vy, start, life, col, col, size);
    }));
  }
  /** Soft drifting puffs (fog, poison, smoke) over `r` squares: big see-through pixels, bigger for bigger clouds. */
  cloud(x: number, y: number, c: number, c2: number, start: number, unit: number, r = 1, dur = 1400, n = 30) {
    const big = Math.min(2, 0.6 + r * 0.4);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, d = Math.sqrt(Math.random()) * r * unit, life = dur * (0.6 + Math.random() * 0.4);
      this.spark(x + Math.cos(a) * d * 0.5, y + Math.sin(a) * d * 0.35, (Math.cos(a) * d * 0.5) / life, (Math.sin(a) * d * 0.35 - unit * 0.1) / life, start + Math.random() * 250, life, c, c2, Math.round((4 + Math.random() * 4) * big), 0, 0.4);
    }
  }
  private tickParts(now: number) {
    const u = this.unit, px = u / 40, g = this.partG;
    g.clear();
    // bolts: head position (with the arc), trail sparks behind it
    this.bolts = this.bolts.filter(b => {
      const t = now - b.t0;
      if (t >= b.dur) return void b.end?.(), false;
      if (t < 0) return true;
      const k = t / b.dur, dx = b.to.x - b.from.x, dy = b.to.y - b.from.y, d = Math.hypot(dx, dy) || 1, s = Math.sin(k * Math.PI) * b.bend * u;
      const x = b.from.x + dx * k - (dy / d) * s, y = b.from.y + dy * k + (dx / d) * s;
      const c = b.cycle ? b.cycle[Math.floor(t / 70) % b.cycle.length] : b.c;
      for (let i = 0; i < Math.max(1, Math.round((now - b.last) / 12)); i++)
        this.spark(x + (Math.random() - 0.5) * px * 3 * b.size, y + (Math.random() - 0.5) * px * 3 * b.size, (Math.random() - 0.5) * u * 0.0004, (Math.random() - 0.5) * u * 0.0004, now, 260 + Math.random() * 160, c, b.c2, Math.random() < 0.5 ? 2 : 1);
      b.last = now;
      const snap = (v: number) => Math.round(v / px) * px, r = (n: number) => Math.max(1, Math.round(n * b.size)) * px;
      g.rect(snap(x) - r(3), snap(y) - r(3), r(3) * 2, r(3) * 2).fill({ color: c, alpha: 0.6 });
      g.rect(snap(x) - r(2), snap(y) - r(2), r(2) * 2, r(2) * 2).fill({ color: b.cycle ? c : b.c2 });
      g.rect(snap(x) - r(1), snap(y) - r(1), r(1) * 2, r(1) * 2).fill({ color: 0xffffff });
      return true;
    });
    this.beams = this.beams.filter(b => this.drawBeam(b, now, u, px, g));
    this.parts = this.parts.filter(p => {
      const t = now - p.t0;
      if (t >= p.life) return false;
      if (t < 0) return true;
      const k = t / p.life, x = p.x + p.vx * t, y = p.y + p.vy * t + 0.5 * p.ay * t * t;
      const s = (p.px + 1) * px, snap = (v: number) => Math.round(v / px) * px;
      g.rect(snap(x) - s / 2, snap(y) - s / 2, s, s).fill({ color: k < 0.35 ? p.c : p.c2, alpha: p.a * (k < 0.6 ? 1 : (1 - k) / 0.4) });
      return true;
    });
  }
  /** One beam frame: a glow, a bright body and a white core along a straight or zigzag line. */
  private drawBeam(b: Beam, now: number, u: number, px: number, g: Graphics) {
    const t = now - b.t0;
    if (t >= b.dur) return false;
    if (t < 0) return true;
    const k = Math.min(1, t / b.grow), fade = t > b.dur * 0.6 ? (b.dur - t) / (b.dur * 0.4) : 1;
    const dx = (b.to.x - b.from.x) * k, dy = (b.to.y - b.from.y) * k, d = Math.hypot(dx, dy) || 1, nx = -dy / d, ny = dx / d;
    const pts: P[] = [b.from];
    if (b.jag) {
      // a new zigzag every 50 ms (seeded, so all passes of one frame agree)
      let seed = (b.seed + Math.floor(t / 50) * 7919) % 2147483647;
      const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
      const segs = Math.max(2, Math.round(d / (u * 0.35)));
      for (let i = 1; i < segs; i++) {
        const off = (rnd() - 0.5) * 2 * b.jag * u;
        pts.push({ x: b.from.x + (dx * i) / segs + nx * off, y: b.from.y + (dy * i) / segs + ny * off });
      }
    }
    pts.push({ x: b.from.x + dx, y: b.from.y + dy });
    const flick = 0.7 + Math.random() * 0.3, snap = (v: number) => Math.round(v / px) * px;
    const pass = (w: number, color: number, alpha: number) => {
      const s = w * px, step = Math.max(1, Math.floor(w / 2)) * px; // overlapping squares, fewer for wide passes
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1], z = pts[i], n = Math.max(1, Math.ceil(Math.hypot(z.x - a.x, z.y - a.y) / step));
        for (let j = 0; j <= n; j++) g.rect(snap(a.x + ((z.x - a.x) * j) / n) - s / 2, snap(a.y + ((z.y - a.y) * j) / n) - s / 2, s, s).fill({ color, alpha });
      }
    };
    pass(b.w + 2, b.c, 0.45 * fade * flick);
    pass(b.w, b.c2, fade * flick);
    if (b.w >= 2) pass(1, 0xffffff, fade);
    // a few sparks shed along it
    for (let i = 0; i < 2; i++) {
      const f = Math.random(), p = pts[Math.min(pts.length - 1, Math.floor(f * (pts.length - 1)) + 1)];
      this.spark(p.x + (Math.random() - 0.5) * px * 4, p.y + (Math.random() - 0.5) * px * 4, (Math.random() - 0.5) * u * 0.0005, (Math.random() - 0.5) * u * 0.0005, now, 220, b.c2, b.c, 1);
    }
    return true;
  }

  /** An effect sheet animation at a world point (unit = grid size, 1 effect px = unit / 40). */
  at(name: string, x: number, y: number, start: number, unit: number, rot = 0, scale = 1, loopMs = 900, ground = false) {
    if (!this.kit.fxHas(name)) return;
    const len = this.kit.fxLen(name); // looping sheets (charge, burn) play for loopMs, fading out at the end
    const loop = !Number.isFinite(len);
    this.add({ name, x, y, t0: start, dur: loop ? loopMs : len, rot, scale: (unit / 40) * scale, ground, fade: loop && loopMs > 1200 });
  }
  /** A projectile flying from -> to (`speed` squares per second); `end(at, time)` starts the impact. */
  shot(name: string, from: P, to: P, start: number, unit: number, speed: number, end?: (p: P, t: number) => void) {
    const dist = Math.hypot(to.x - from.x, to.y - from.y) / unit;
    if (!this.kit.fxHas(name)) return end?.(to, start);
    const dur = Math.max(140, (dist / speed) * 1000);
    this.add({ name, x: from.x, y: from.y, from, to, t0: start, dur, rot: Math.atan2(to.y - from.y, to.x - from.x), scale: unit / 40, end: () => end?.(to, start + dur) });
  }
  private add(f: Omit<Fx, 'spr'>) {
    const spr = new Sprite();
    spr.anchor.set(0.5, f.ground ? 1 : 0.5); // ground: the frame's bottom edge on the point (walls, sprouts)
    spr.visible = false;
    this.world.addChild(spr);
    this.fx.push({ ...f, spr });
    if (this.fx.length > 60) this.fx.shift()!.spr.destroy();
  }

  /** Floating text (damage numbers, "Miss", errors) rising from a world point. */
  float(text: string, color: number, wx: number, wy: number, now: number, size = 18, dur = 1400, follow?: () => P | null) {
    const txt = new Text({ text, style: { fontFamily: FONT, fontWeight: '900', fontSize: size, fill: color, stroke: { color: 0x000000, width: Math.max(3, size / 5), join: 'round' } } });
    txt.anchor.set(0.5);
    this.screen.addChild(txt);
    this.floats.push({ wx, wy, t0: now, dur, txt, follow });
  }

  /** A damage / heal number or a word tag ("Miss", "Saved") with the juice curves: numbers pop and arc off to
   *  one side, heals float straight up, tags drift away; `reduced` = a plain rise and fade. */
  pop(text: string, color: number, wx: number, wy: number, now: number, size: number, dur: number, o: Omit<Pose, 'side'> = {}, follow?: () => P | null) {
    const txt = new Text({ text, style: { fontFamily: FONT, fontWeight: '900', fontSize: size, fill: color, stroke: { color: 0x000000, width: Math.max(3, size / 5), join: 'round' } } });
    txt.anchor.set(0.5);
    txt.visible = false;
    this.screen.addChild(txt);
    this.side = -this.side;
    this.floats.push({ wx, wy, t0: now, dur, txt, follow, pose: { ...o, side: this.side } });
  }

  /** A die roll over a head (initiative): random faces flicker for spinMs, then the result lands in gold. */
  dieRoll(final: number, sides: number, now: number, follow: () => P | null, spinMs = 800) {
    const txt = new Text({ text: '?', style: { fontFamily: FONT, fontWeight: '900', fontSize: 20, fill: 0xe5e7eb, stroke: { color: 0x1a1020, width: 5, join: 'round' } } });
    txt.anchor.set(0.5);
    this.screen.addChild(txt);
    this.floats.push({ wx: 0, wy: 0, t0: now, dur: spinMs + 1900, txt, follow, spin: { ms: spinMs, final: String(final), sides } });
  }

  ping(x: number, y: number, who: string, now: number) {
    const g = new Graphics();
    this.world.addChild(g);
    const color = hsl(hue(who), 0.9, 0.62);
    let label: Text | null = null;
    if (who) {
      label = new Text({ text: who, style: { fontFamily: FONT, fontWeight: '800', fontSize: 12, fill: 0xffffff, stroke: { color: 0x000000, width: 3 } } });
      label.anchor.set(0.5, 1);
      this.screen.addChild(label);
    }
    this.pings.push({ x, y, t0: now, color, g, label });
  }

  /** An emote icon (a 12 x 12 pixel grid, client/src/audio/emotes.ts) bobbing over a token's head. */
  emote(id: string, grid: string[], palette: Record<string, number>, now: number, head: () => P | null) {
    this.emotes.get(id)?.c.destroy();
    const px = 3, g = new Graphics();
    grid.forEach((row, y) => [...row].forEach((ch, x) => palette[ch] !== undefined && g.rect((x - 6) * px, (y - 12) * px, px, px).fill(palette[ch])));
    this.screen.addChild(g);
    this.emotes.set(id, { t0: now, c: g, head });
  }

  /** Speech bubble over a token: sized for the whole line up front, pops in, then types itself in
   *  (`onLetter` hears each letter as it appears: the speech blips). */
  say(id: string, text: string, ms: number, now: number, head: () => P | null, onLetter?: (ch: string) => void) {
    const line = { id, text, ms, head, onLetter };
    if (this.talkQ.offer(line, now)) this.showBubble(line, now);
  }

  private showBubble({ id, text, ms, head, onLetter }: { id: string; text: string; ms: number; head: () => P | null; onLetter?: (ch: string) => void }, now: number) {
    this.bubbles.get(id)?.c.destroy({ children: true });
    const fs = 13, lh = Math.round(fs * 1.3), maxW = 260, padX = 9, padY = 6, r = 7, tail = 9, bw = 2.5;
    // stage directions (*nods*, shared/speech.ts) get their own rows in small grey italics; the speech stays bold
    const look = (act: boolean) => (act ? { fontStyle: 'italic' as const, fontWeight: '400' as const, fontSize: fs - 1, lineHeight: lh - 1, fill: ACT_FILL } : { fontWeight: '700' as const, fontSize: fs, lineHeight: lh, fill: SAY_FILL });
    const parts = speechParts(text);
    let lines: Row[] = [];
    for (const p of parts.length ? parts : [{ text: '...', act: false }]) { // a line of only asterisks
      const m = CanvasTextMetrics.measureText(p.text, new TextStyle({ fontFamily: FONT, ...look(p.act), wordWrap: true, wordWrapWidth: maxW }));
      lines.push(...m.lines.map(l => ({ line: l.trimEnd(), act: p.act })));
    }
    if (lines.length > MAX_ROWS) {
      lines = lines.slice(0, MAX_ROWS);
      const last = lines[MAX_ROWS - 1];
      last.line = last.line.replace(/\s*\S*$/, '') + '...';
    }
    const width = (l: Row) => CanvasTextMetrics.measureText(l.line, new TextStyle({ fontFamily: FONT, ...look(l.act) })).width;
    const tw = Math.max(14, ...lines.map(width));
    const th = lines.reduce((n, l) => n + look(l.act).lineHeight, 0);
    const w = tw + padX * 2, h = th + padY * 2, bx = -w / 2, by = -h - tail;
    const allAct = lines.every(l => l.act); // only an action: a paler box too
    const path = (g: Graphics) =>
      g.moveTo(bx + r, by).arcTo(bx + w, by, bx + w, by + h, r).arcTo(bx + w, by + h, bx, by + h, r)
        .lineTo(5, by + h).lineTo(-1, 0).lineTo(-6, by + h) // the tail, leaning a little left
        .arcTo(bx, by + h, bx, by, r).arcTo(bx, by, bx + w, by, r).closePath();
    const c = new Container();
    const shadow = path(new Graphics()).fill({ color: 0x000000, alpha: 0.28 });
    shadow.position.set(2, 2.5);
    const box = path(new Graphics()).fill(allAct ? 0xece6da : 0xfffdf6).stroke({ width: bw, color: 0x2b2233, join: 'round' });
    c.addChild(shadow, box);
    let y = by + padY;
    for (const l of lines) {
      l.txt = new Text({ text: '', style: new TextStyle({ fontFamily: FONT, ...look(l.act) }) });
      l.txt.position.set(bx + padX, y);
      y += look(l.act).lineHeight;
      c.addChild(l.txt);
    }
    c.visible = false;
    this.talk.addChild(c);
    const letters = lines.reduce((n, l) => n + l.line.length, 0);
    this.talkQ.started(now, letters * TYPE_MS);
    this.bubbles.set(id, { t0: now, ms: Math.max(ms, letters * TYPE_MS + 1500), c, lines, shown: -1, head, onLetter });
  }

  /** The bubbles now (browser tests: stage.ts __vergeMap.bubbles): each row's full text, whether it is an
   *  action, and its look. */
  bubbleRows() {
    return [...this.bubbles].map(([id, b]) => ({ id, rows: b.lines.map(l => ({ text: l.line, act: l.act, italic: l.txt?.style.fontStyle === 'italic', fill: l.txt?.style.fill })) }));
  }

  /** Narration banner at the top of the map. */
  narrate(text: string, now: number, screenW: number) {
    this.banner?.c.destroy({ children: true });
    const fs = Math.max(13, Math.min(22, Math.round(screenW / 60))), pad = Math.round(fs * 0.8);
    const maxW = Math.min(screenW - 32, fs * 34);
    const style = new TextStyle({ fontFamily: 'Georgia, serif', fontStyle: 'italic', fontSize: fs, lineHeight: Math.round(fs * 1.35), fill: 0xf6e7c8, align: 'center', wordWrap: true, wordWrapWidth: maxW - pad * 2 });
    const m = CanvasTextMetrics.measureText(text, style);
    const lines = m.lines.slice(0, 6).map(l => l.trimEnd());
    if (m.lines.length > 6) lines[5] += '...';
    const txt = new Text({ text: lines.join('\n'), style });
    txt.anchor.set(0.5, 0);
    const bw = Math.min(maxW, txt.width + pad * 2), bh = txt.height + pad * 1.4;
    const box = new Graphics().roundRect(-bw / 2 + 2, 4, bw, bh, 10).fill({ color: 0x000000, alpha: 0.35 })
      .roundRect(-bw / 2, 0, bw, bh, 10).fill({ color: 0x1c1610, alpha: 0.92 }).stroke({ width: 1.5, color: 0xd9b26a });
    txt.position.set(0, pad * 0.7);
    const c = new Container();
    c.addChild(box, txt);
    this.screen.addChild(c);
    this.banner = { t0: now, ms: Math.max(4500, Math.min(14000, 2500 + text.length * 55)), c };
  }

  /** The turn banner in the upper middle of the screen: a dark band with gold edges and the text, swooshing in
   *  from the left and out to the right. `mine`: "Your turn", bigger and a little longer; else whose turn. */
  flash(text: string, now: number, o: { mine?: boolean; reduced?: boolean } = {}) {
    this.flashT?.c.destroy({ children: true });
    const fs = o.mine ? 34 : 24;
    const txt = new Text({ text, style: { fontFamily: FONT, fontWeight: '900', fontSize: fs, fill: o.mine ? 0xfacc15 : 0xf6e7c8, stroke: { color: 0x1b1206, width: o.mine ? 7 : 5, join: 'round' } } });
    txt.anchor.set(0.5);
    const w = txt.width + fs * 4, h = txt.height + fs * 0.5, gold = 0xd9b26a;
    const band = new Graphics()
      .poly([-w / 2 + h * 0.5, -h / 2, w / 2, -h / 2, w / 2 - h * 0.5, h / 2, -w / 2, h / 2]).fill({ color: 0x0d0a08, alpha: 0.78 })
      .rect(-w / 2 + h * 0.5, -h / 2 - 2, w - h * 0.5, 2).fill({ color: gold, alpha: 0.9 })
      .rect(-w / 2, h / 2, w - h * 0.5, 2).fill({ color: gold, alpha: 0.9 });
    const c = new Container();
    c.addChild(band, txt);
    c.visible = false;
    this.screen.addChild(c);
    this.flashT = { t0: now, ms: o.mine ? 1400 : 1100, c, reduced: !!o.reduced };
  }

  /** Per frame. `unit` = grid size in world px. */
  tick(now: number, unit: number, toScreen: ToScreen, W: number, H: number) {
    this.unit = unit;
    this.tickParts(now);
    // effects and projectiles
    const list = this.fx;
    this.fx = [];
    for (const f of list) {
      const t = now - f.t0;
      if (t >= f.dur) {
        f.spr.destroy();
        f.end?.();
        continue;
      }
      this.fx.push(f);
      if (t < 0) continue;
      const fr = this.kit.fx(f.name, t);
      if (!fr) continue;
      let x = f.x, y = f.y;
      if (f.from && f.to) {
        const k = t / f.dur;
        x = f.from.x + (f.to.x - f.from.x) * k;
        y = f.from.y + (f.to.y - f.from.y) * k;
      }
      f.spr.texture = fr.tex;
      f.spr.visible = true;
      f.spr.position.set(x, y);
      f.spr.rotation = f.rot;
      f.spr.scale.set(f.scale);
      if (f.fade) f.spr.alpha = Math.min(1, (f.dur - t) / 400, t / 150);
    }
    // floating numbers
    this.floats = this.floats.filter(f => {
      const t = now - f.t0;
      if (t >= f.dur) return void f.txt.destroy(), false;
      const k = Math.max(0, t / f.dur);
      const at = f.follow?.() || { x: f.wx, y: f.wy };
      if (f.spin) {
        const s = f.spin, spinning = t < s.ms;
        if (spinning) {
          if (Math.floor(t / 60) !== Math.floor((t - 16) / 60)) f.txt.text = String(1 + Math.floor(Math.random() * s.sides)); // a new face every ~60 ms
          f.txt.rotation = Math.sin(t / 45) * 0.35;
        } else if (f.txt.text !== s.final || f.txt.rotation) {
          f.txt.text = s.final;
          f.txt.rotation = 0;
          f.txt.style.fill = 0xffd75e;
          f.txt.style.fontSize = 26;
        }
        const hop = spinning ? Math.abs(Math.sin(t / 110)) * unit * 0.25 : 0; // bounces while it spins
        const p = toScreen(at.x, at.y - unit * 0.35 - hop);
        f.txt.visible = t >= 0;
        f.txt.position.set(Math.round(p.x), Math.round(p.y));
        const land = t - s.ms;
        f.txt.scale.set(land >= 0 && land < 140 ? 1.5 - (0.5 * land) / 140 : 1); // a pop on landing
        f.txt.alpha = k > 0.85 ? (1 - k) / 0.15 : 1;
        return true;
      }
      if (f.pose) {
        const o = f.pose, q = o.tag ? tagPose(t, f.dur, o.side, o.reduced) : numberPose(t, f.dur, o.side, o);
        const s = toScreen(at.x + q.x * unit, at.y + q.y * unit);
        f.txt.visible = t >= 0;
        f.txt.position.set(Math.round(s.x), Math.round(s.y));
        f.txt.alpha = q.a;
        f.txt.scale.set(q.s);
        return true;
      }
      const p = toScreen(at.x, at.y - k * unit * 0.8);
      f.txt.visible = t >= 0;
      f.txt.position.set(Math.round(p.x), Math.round(p.y));
      f.txt.alpha = k > 0.7 ? (1 - k) / 0.3 : 1;
      f.txt.scale.set(t < 120 ? 0.6 + (0.4 * t) / 120 : 1);
      return true;
    });
    // pings: three rings and the name
    this.pings = this.pings.filter(p => {
      const t = now - p.t0;
      if (t > 2600) return void (p.g.destroy(), p.label?.destroy()), false;
      p.g.clear();
      for (let i = 0; i < 3; i++) {
        const k = (t - i * 300) / 1100;
        if (k < 0 || k > 1) continue;
        p.g.circle(p.x, p.y, unit * (0.15 + 1.2 * k)).stroke({ width: (4 * (1 - k) + 1) * (unit / 60), color: p.color, alpha: 1 - k });
      }
      const a = t > 2000 ? (2600 - t) / 600 : 1;
      p.g.circle(p.x, p.y, unit * 0.1).fill({ color: p.color, alpha: a });
      if (p.label) {
        const s = toScreen(p.x, p.y - unit * 0.35);
        p.label.position.set(Math.round(s.x), Math.round(s.y));
        p.label.alpha = a;
      }
      return true;
    });
    // speech bubbles: the next waiting line starts once the one typing now is done
    for (let line = this.talkQ.next(now); line; line = this.talkQ.next(now)) this.showBubble(line, now);
    for (const [id, b] of this.bubbles) {
      const t = now - b.t0;
      const head = b.head();
      if (t >= b.ms || !head) {
        b.c.destroy({ children: true });
        this.bubbles.delete(id);
        continue;
      }
      const s = toScreen(head.x, head.y);
      b.c.visible = true;
      b.c.position.set(Math.round(s.x), Math.round(s.y));
      const pop = Math.min(1, t / 160);
      b.c.scale.set(0.8 + 0.2 * (1 - (1 - pop) * (1 - pop)));
      b.c.alpha = pop * (t > b.ms - 500 ? (b.ms - t) / 500 : 1);
      const typed = Math.floor(t / TYPE_MS);
      if (typed !== b.shown && b.shown < 1e6) {
        b.shown = typed;
        let left = typed;
        let typing: Row | undefined; // the row the newest letter is in
        for (const l of b.lines) {
          const n = Math.max(0, Math.min(l.line.length, left));
          if (l.txt && l.txt.text.length !== n) l.txt.text = l.line.slice(0, n);
          if (left > 0 && left <= l.line.length) typing = l;
          left -= l.line.length;
        }
        // the voice blips speak the words, not the stage directions
        if (b.onLetter && typed > 0 && typing && !typing.act) b.onLetter(typing.txt?.text.at(-1) || '');
        if (left > 0) b.shown = 1e9; // all typed: stop updating
      }
    }
    // emote icons: pop in, bob over the head, fade
    for (const [id, m] of this.emotes) {
      const t = now - m.t0, head = m.head();
      if (t >= EMOTE_MS || !head) {
        m.c.destroy();
        this.emotes.delete(id);
        continue;
      }
      const s = toScreen(head.x, head.y);
      m.c.position.set(Math.round(s.x), Math.round(s.y - 6 - Math.abs(Math.sin(t / 180)) * 6));
      m.c.scale.set(t < 150 ? 0.5 + t / 300 : 1);
      m.c.alpha = t > EMOTE_MS - 400 ? (EMOTE_MS - t) / 400 : 1;
    }
    // narration banner
    if (this.banner) {
      const t = now - this.banner.t0;
      if (t > this.banner.ms) {
        this.banner.c.destroy({ children: true });
        this.banner = null;
      } else {
        this.banner.c.alpha = Math.max(0, Math.min(1, t / 300, (this.banner.ms - t) / 500));
        this.banner.c.position.set(Math.round(W / 2), Math.round(this.bannerTop() - (1 - Math.min(1, t / 300)) * 10));
      }
    }
    // turn banner
    if (this.flashT) {
      const f = this.flashT, t = now - f.t0;
      if (t >= f.ms) {
        f.c.destroy({ children: true });
        this.flashT = null;
      } else {
        const p = bannerPose(t, f.ms, f.reduced);
        f.c.visible = true;
        f.c.position.set(Math.round(W / 2 + p.x * W), Math.round(H * 0.3));
        f.c.alpha = p.a;
      }
    }
  }

  destroy() {
    this.world.destroy({ children: true });
    this.screen.destroy({ children: true });
    this.talk.destroy({ children: true });
  }
}
