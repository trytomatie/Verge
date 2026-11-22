// The table effects (ported from the Mithos movementEngine's show layer): effect sprites and
// projectiles, floating numbers, pings, speech bubbles typed in over the head, the narration banner
// and the turn flash. Effects and ping rings live in the world; text lives in screen space so it stays
// readable at any zoom.
import { CanvasTextMetrics, Container, Graphics, Sprite, Text, TextStyle } from 'pixi.js';
import type { SpriteKit } from './sprites.ts';
import { hsl, hue } from './tokens.ts';

type P = { x: number; y: number };
type ToScreen = (x: number, y: number) => P;

interface Fx { name: string; x: number; y: number; from?: P; to?: P; t0: number; dur: number; rot: number; scale: number; end?: () => void; spr: Sprite }
interface Float { wx: number; wy: number; t0: number; dur: number; txt: Text; follow?: () => P | null }
interface Ping { x: number; y: number; t0: number; color: number; g: Graphics; label: Text | null }
interface Bubble { t0: number; ms: number; c: Container; txt: Text; lines: string[]; shown: number; head: () => P | null }

const TYPE_MS = 38; // ms per letter while a bubble types itself in
const FONT = '"Trebuchet MS", system-ui, sans-serif';

export class Effects {
  world = new Container(); // inside the camera
  screen = new Container(); // screen space
  private fx: Fx[] = [];
  private floats: Float[] = [];
  private pings: Ping[] = [];
  private bubbles = new Map<string, Bubble>();
  private banner: { t0: number; ms: number; c: Container } | null = null;
  private flashT: { t0: number; txt: Text } | null = null;

  private kit: SpriteKit;
  constructor(kit: SpriteKit) {
    this.kit = kit;
  }

  /** An effect sheet animation at a world point (unit = grid size, 1 effect px = unit / 40). */
  at(name: string, x: number, y: number, start: number, unit: number, rot = 0, scale = 1, loopMs = 900) {
    if (!this.kit.fxHas(name)) return;
    const len = this.kit.fxLen(name); // looping sheets (charge, burn) play for loopMs
    this.add({ name, x, y, t0: start, dur: Number.isFinite(len) ? len : loopMs, rot, scale: (unit / 40) * scale });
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
    spr.anchor.set(0.5);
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

  /** Speech bubble over a token: sized for the whole line up front, pops in, then types itself in. */
  say(id: string, text: string, ms: number, now: number, head: () => P | null) {
    this.bubbles.get(id)?.c.destroy({ children: true });
    const fs = 13, lh = Math.round(fs * 1.3), maxW = 190, padX = 9, padY = 6, r = 7, tail = 9, bw = 2.5;
    const style = new TextStyle({ fontFamily: FONT, fontWeight: '700', fontSize: fs, lineHeight: lh, fill: 0x231c2b, wordWrap: true, wordWrapWidth: maxW });
    const m = CanvasTextMetrics.measureText(text, style);
    let lines = m.lines.slice(0, 4);
    if (m.lines.length > 4) lines[3] = lines[3].replace(/\s*\S*$/, '') + '...';
    lines = lines.map(l => l.trimEnd());
    const tw = Math.max(14, ...lines.map(l => CanvasTextMetrics.measureText(l, style).width));
    const w = tw + padX * 2, h = lines.length * lh + padY * 2, bx = -w / 2, by = -h - tail;
    const path = (g: Graphics) =>
      g.moveTo(bx + r, by).arcTo(bx + w, by, bx + w, by + h, r).arcTo(bx + w, by + h, bx, by + h, r)
        .lineTo(5, by + h).lineTo(-1, 0).lineTo(-6, by + h) // the tail, leaning a little left
        .arcTo(bx, by + h, bx, by, r).arcTo(bx, by, bx + w, by, r).closePath();
    const c = new Container();
    const shadow = path(new Graphics()).fill({ color: 0x000000, alpha: 0.28 });
    shadow.position.set(2, 2.5);
    const box = path(new Graphics()).fill(0xfffdf6).stroke({ width: bw, color: 0x2b2233, join: 'round' });
    const txt = new Text({ text: '', style: new TextStyle({ fontFamily: FONT, fontWeight: '700', fontSize: fs, lineHeight: lh, fill: 0x231c2b }) });
    txt.position.set(bx + padX, by + padY);
    c.addChild(shadow, box, txt);
    c.visible = false;
    this.screen.addChild(c);
    this.bubbles.set(id, { t0: now, ms: Math.max(ms, text.length * TYPE_MS + 1500), c, txt, lines, shown: -1, head });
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

  /** "<name>'s turn" flash in the middle of the screen. */
  flash(text: string, now: number) {
    this.flashT?.txt.destroy();
    const txt = new Text({ text, style: { fontFamily: FONT, fontWeight: '900', fontSize: 34, fill: 0xfacc15, stroke: { color: 0x1b1206, width: 7, join: 'round' }, dropShadow: { color: 0x000000, alpha: 0.5, blur: 4, distance: 3, angle: Math.PI / 2 } } });
    txt.anchor.set(0.5);
    this.screen.addChild(txt);
    this.flashT = { t0: now, txt };
  }

  /** Per frame. `unit` = grid size in world px. */
  tick(now: number, unit: number, toScreen: ToScreen, W: number, H: number) {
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
    }
    // floating numbers
    this.floats = this.floats.filter(f => {
      const t = now - f.t0;
      if (t >= f.dur) return void f.txt.destroy(), false;
      const k = Math.max(0, t / f.dur);
      const at = f.follow?.() || { x: f.wx, y: f.wy };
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
    // speech bubbles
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
        const out: string[] = [];
        for (const l of b.lines) {
          if (left <= 0) break;
          out.push(l.slice(0, left));
          left -= l.length + 1;
        }
        b.txt.text = out.join('\n');
        if (left > 0) b.shown = 1e9; // all typed: stop updating
      }
    }
    // narration banner
    if (this.banner) {
      const t = now - this.banner.t0;
      if (t > this.banner.ms) {
        this.banner.c.destroy({ children: true });
        this.banner = null;
      } else {
        this.banner.c.alpha = Math.max(0, Math.min(1, t / 300, (this.banner.ms - t) / 500));
        this.banner.c.position.set(Math.round(W / 2), Math.round(14 - (1 - Math.min(1, t / 300)) * 10));
      }
    }
    // turn flash
    if (this.flashT) {
      const t = now - this.flashT.t0;
      if (t > 1700) {
        this.flashT.txt.destroy();
        this.flashT = null;
      } else {
        this.flashT.txt.position.set(Math.round(W / 2), Math.round(H * 0.3));
        this.flashT.txt.scale.set(t < 180 ? 0.6 + (0.4 * t) / 180 : 1);
        this.flashT.txt.alpha = t > 1200 ? (1700 - t) / 500 : Math.min(1, t / 120);
      }
    }
  }

  destroy() {
    this.world.destroy({ children: true });
    this.screen.destroy({ children: true });
  }
}
