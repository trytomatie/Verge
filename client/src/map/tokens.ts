// One token on the map: ring, shadow, body (sprite / portrait / initials disc), HP bar, selection.
// Rebuilt only when what it shows changes (signature); position, walking and actions update per frame.
import { portraitOf } from '../../../shared/portrait.ts';
import { Assets, ColorMatrixFilter, Container, Graphics, Sprite, Text, type Texture } from 'pixi.js';
import type { Character, Side, Token } from '../../../shared/types.ts';
import { actLen, along, animOf, cellFor, dodge, FLASH_MS, knockback, landSquash, liftDur, liftPose, turnBounce, walkDur, type Cell, type SpriteInfo } from './anim.ts';
import { juiceFull } from '../juice.ts';
import { footfalls, stepCycle } from '../audio/cues.ts';
import { facingTo, type Dir, type Sq } from './geometry.ts';
import { unitPx } from '../../../shared/grid.ts';
import type { SpriteKit } from './sprites.ts';
import { condIcon } from '../icons.ts';

export interface Grid { size: number; offsetX: number; offsetY: number; feet: number; cols: number; rows: number }
export interface TokenData { t: Token; c?: Character; selected: boolean; showHp: boolean; animMs: number; turn?: boolean }

// where a seated creature sits on its seat, in squares: how far it shifts the way it faces (facing sideways: the hips
// onto the seat strip next to the backrest) and how far down its square the feet line goes (standing: 0.9)
const SIT_FWD = 0.07, SIT_Y = 0.86;

export const SIDE_COLOR: Record<Side, number> = { party: 0x3b82f6, enemy: 0xef4444, neutral: 0x9ca3af };
export const isDown = (c?: Character) => !!c && (c.conditions.includes('down') || c.conditions.includes('dead') || (c.sheet.hp.max > 0 && c.sheet.hp.cur <= 0));

export function hue(s: string) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h) % 360;
}
export function hsl(h: number, s: number, l: number) {
  const f = (n: number) => {
    const k = (n + h / 30) % 12, a = s * Math.min(l, 1 - l);
    return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  };
  return (f(0) << 16) | (f(8) << 8) | f(4);
}

const initials = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]!.toUpperCase()).join('') || '?';
/** A soft drop shadow as an ellipse of whole pixel rows (`p` = one sprite pixel): a faint rim and a darker core. */
function pixelShadow(g: Graphics, rx: number, ry: number, p: number) {
  g.clear();
  p = Math.max(1, p);
  for (const [k, a] of [[1, 0.2], [0.7, 0.2]] as const) {
    const ny = Math.max(1, Math.round((ry * k) / p));
    for (let j = -ny; j < ny; j++) {
      const yc = (j + 0.5) / ny, w = Math.round((rx * k * Math.sqrt(Math.max(0, 1 - yc * yc))) / p) * p;
      if (w > 0) g.rect(-w, -ry * 0.2 + j * p, w * 2, p).fill({ color: 0x000000, alpha: a });
    }
  }
}
const LUNGE = 0.22; // squares an attack without its own frames lunges forward
const HOLD_MS = 120;
const LAND_AFTER = HOLD_MS; // standing still this long ends a walk: chained walk segments don't squash
// the hit flash: every pixel of the body white, its alpha kept (one filter shared by all tokens)
let whiteFilter: ColorMatrixFilter | null = null;
const white = () => {
  if (!whiteFilter) {
    whiteFilter = new ColorMatrixFilter({ resolution: 'inherit' }); // crisp on 2x screens
    whiteFilter.matrix = [0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 1, 0];
    whiteFilter.resources.colorMatrixUniforms.update(); // the setter alone doesn't mark the uniforms for upload
  }
  return whiteFilter;
};

export class TokenView {
  root = new Container();
  private ring = new Graphics();
  private shadow = new Graphics(); // the drop shadow at the feet (pixel steps), over the ring, under the picture
  private sel = new Graphics();
  private turnG = new Graphics(); // whose turn: a gold ring under it...
  private turnArrow = new Graphics(); // ...and an arrow bobbing over its head
  private body = new Container();
  private hp = new Graphics();
  private conds = new Container(); // condition icons over the head, a constant size on screen
  spr: Sprite | null = null;
  info: SpriteInfo | undefined;
  cell: Cell | null = null; // the sprite cell shown this frame
  private sig = '';
  private grey: ColorMatrixFilter | null = null;
  // where it stands (state) and where it is drawn (squares)
  x: number;
  y: number;
  dx: number;
  dy: number;
  size = 1;
  cellsPerSq = 1;
  facing: Dir = 'down';
  private stateFacing?: Dir;
  private walk: { path: Sq[]; t0: number; dur: number; stepMs: number; run?: boolean } | null = null;
  // one walk clock across back-to-back segments (WASD sends ~8 a second): the legs keep their rhythm
  private walkClock0 = 0;
  private walkEnd = -1e9;
  private walkedAt = -1e9; // last frame drawn walking
  private walkingNow = false;
  private falls = 0; // footfalls of the current walk heard so far (stepped)
  // the local player's own WASD walk: drawn where the keys say, server echoes ignored meanwhile
  private steer: { x: number; y: number; until: number; run?: boolean } | null = null;
  // picked up and set down (the DM moving it where no path leads, and every move of a token without a sprite)
  private lift: { from: Sq; to: Sq; t0: number; dur: number; told?: boolean } | null = null;
  act: { a: string; d?: Dir; t0: number } | null = null;
  private shakeT0 = -1e9;
  // game juice: knockback (unit vector away from the hit), a dodge sway, the turn-start hop, the landing squash,
  // the hit-stop freeze and the white flash (timestamps, ms)
  private knock = { t0: -1e9, x: 0, y: 0, crit: false };
  private dodgeJ = { t0: -1e9, x: 0, y: 0 };
  private bounceT0 = -1e9;
  dustAt = -1e9; // the last footstep puff (the stage throttles them)
  private landT0 = -1e9;
  private landedFor = 0; // the walkedAt the last squash was for
  private freezeAt = 0;
  private freezeUntil = -1e9;
  private flashUntil = -1e9;
  private flashing = false;
  private downT0: number | null = null;
  private idleOff = Math.random() * 2000;
  data!: TokenData;

  constructor(layer: Container, d: TokenData) {
    this.x = this.dx = d.t.x;
    this.y = this.dy = d.t.y;
    this.facing = d.t.facing || 'down';
    this.stateFacing = d.t.facing;
    this.root.addChild(this.turnG, this.sel, this.ring, this.shadow, this.body, this.hp, this.conds, this.turnArrow);
    layer.addChild(this.root);
  }

  get id() { return this.data.t.id; }
  get name() { return this.data.c?.sheet.name || this.data.t.name || '?'; }
  get down() { return isDown(this.data.c); }

  /** New state for this token. `firstSeen`: a creature already down on arrival is not animated. */
  update(d: TokenData, g: Grid, kit: SpriteKit, now: number, firstSeen = false) {
    this.data = d;
    const { t, c } = d;
    this.size = t.size || 1;
    this.cellsPerSq = unitPx(g) / g.size; // 5 on fine scenes: walking pace stays a square per animMs
    if (t.facing && t.facing !== this.stateFacing) (this.stateFacing = t.facing), !this.walk && !this.steer && (this.facing = t.facing);
    if (t.x !== this.x || t.y !== this.y) {
      const end = this.walk?.path[this.walk.path.length - 1];
      const lifted = this.lift && this.lift.to[0] === t.x && this.lift.to[1] === t.y;
      if (!this.steer && !lifted && (!end || end[0] !== t.x || end[1] !== t.y)) {
        if (!kit.info(c?.sheet.sprite) && !firstSeen) this.liftTo([t.x, t.y], now);
        else this.walkPath([[this.dx, this.dy], [t.x, t.y]], d.animMs, now);
      }
      this.x = t.x;
      this.y = t.y;
    }
    const down = isDown(c);
    if (down && this.downT0 === null) this.downT0 = firstSeen ? now - 10000 : now;
    if (!down) this.downT0 = null;
    this.info = kit.info(c?.sheet.sprite);
    const php = t.prop?.hp; // a breakable map object shows its HP like a creature
    const hpPct = c && c.sheet.hp.max > 0 ? Math.round((100 * c.sheet.hp.cur) / c.sheet.hp.max) : php && php.max > 0 ? Math.round((100 * php.cur) / php.max) : -1;
    const sig = [t.prop?.url, t.prop?.px, t.pic, t.prop?.side && t.facing, this.info?.id, c?.sheet.portrait, this.name, c?.side, down, t.hidden, d.selected, d.turn, this.size, g.size, d.showHp && hpPct, kit.byId.size, c?.conditions.join()].join('|');
    if (sig !== this.sig) {
      this.sig = sig;
      this.build(d, g, down, hpPct);
    }
  }

  /** Walk along a path (squares) at `perSq` ms per square, capped; 0 = jump. `run`: the run animation. */
  walkPath(path: Sq[], perSq: number, now: number, run = false) {
    // start where the token is drawn now: a new move during a walk continues from mid-way, no jump
    if (path.length) path = [[this.dx, this.dy], ...path.slice(1)];
    const dur = walkDur(path, perSq / this.cellsPerSq);
    if (!dur) return void (this.walk = null);
    if (!this.walk && !this.steer && now - this.walkEnd > 200) this.walkClock0 = now; // a fresh walk; else keep the rhythm
    this.walk = { path, t0: now, dur, stepMs: Math.max(60, Math.min(150, perSq * 0.45)), run };
    if (this.act && !['atk', 'shoot', 'hurt'].includes(this.act.a)) this.act = null; // moving stops emotes and casting
  }

  /** Picked up where it is drawn now and set down at `to` (an arc, the ground ring staying on the floor). */
  liftTo(to: Sq, now: number) {
    const from: Sq = [this.dx, this.dy];
    this.walk = null;
    this.steer = null;
    this.lift = { from, to, t0: now, dur: liftDur(Math.hypot(to[0] - from[0], to[1] - from[1])) };
  }
  get hasSprite() { return !!this.info; }
  /** A carry that started since the last call (once each), for the stage's dust and sounds. */
  takeLift() {
    if (!this.lift || this.lift.told) return null;
    this.lift.told = true;
    return this.lift;
  }
  get lifting() { return !!this.lift; }

  /** The local player's WASD walk: draw the token at (x, y) walking toward (vx, vy) this frame. */
  steerTo(x: number, y: number, vx: number, vy: number, now: number, run = false) {
    if (!this.steer && !this.walk && now - this.walkEnd > 200) this.walkClock0 = now;
    this.steer = { x, y, until: now + 150, run };
    this.walk = null;
    this.facing = facingTo(vx, vy, this.facing);
  }

  get steering() { return !!this.steer; }
  /** Keys released: stand still where the keys left it (until steerEnd hands back to the server). */
  steerStop(now: number) {
    if (this.steer && this.steer.until > now) (this.steer.until = now), (this.walkEnd = now);
  }

  /** From here the server position counts again (a short walk if it differs). */
  steerEnd(perSq: number, now: number) {
    if (!this.steer) return;
    const { x, y } = this.steer;
    this.steer = null;
    this.dx = x;
    this.dy = y;
    this.walkEnd = now;
    if (Math.abs(this.x - x) > 0.01 || Math.abs(this.y - y) > 0.01) this.walkPath([[x, y], [this.x, this.y]], perSq, now);
  }

  /** A new footfall since the last call (the walk cycle's contact frames: its start and half-way), for the
   *  footstep sounds; call once per frame. */
  stepped(now: number): boolean {
    if (!this.walkingNow) {
      this.falls = 0;
      return false;
    }
    const run = this.running && !!animOf(this.info?.anims, 'run', this.facing);
    const base = run ? 'run' : 'walk', frames = animOf(this.info?.anims, base, this.facing)?.length || 3;
    const fps = this.info?.fps?.[base] ?? (run ? this.info?.fps?.walk : undefined);
    const n = footfalls(now - this.walkClock0, stepCycle(frames, fps, this.walk?.stepMs ?? Math.max(90, Math.min(150, this.data.animMs * 0.45))));
    if (n <= this.falls) return false;
    this.falls = n;
    return true;
  }

  /** When the running walk animation ends (0: not walking). */
  walkEndsAt() { return this.walk ? this.walk.t0 + this.walk.dur : 0; }

  /** Running (Shift) rather than walking right now. */
  get running() { return !!(this.steer ? this.steer.run : this.walk?.run); }

  walkingTo(): Sq | null {
    return this.walk ? this.walk.path[this.walk.path.length - 1] : null;
  }

  /** One-off action (kit name), facing `d` if given. */
  play(a: string, d: Dir | undefined, now: number) {
    if (d) this.facing = d;
    if (a === 'shoot' && !this.hasAnim('shoot')) a = 'atk'; // a ranged attack on a sheet without its own row
    this.act = { a, d, t0: now };
    if (a === 'hurt') this.shakeT0 = now;
  }
  shake(now: number) { this.shakeT0 = now; }

  /** Hit-stop: hold the current frame for `ms` (the running action, the hurt shake and knockback resume after it). */
  hitStop(now: number, ms: number) {
    this.freezeAt = now;
    this.freezeUntil = now + ms;
    if (this.act) this.act.t0 += ms;
    if (this.shakeT0 > now - 320) this.shakeT0 += ms;
  }
  /** The white hit flash, about a frame. */
  flash(now: number) { this.flashUntil = now + FLASH_MS; }
  /** Knocked back along (dx, dy) (any length), starting at `at`. */
  knockBack(dx: number, dy: number, crit: boolean, at: number) {
    const l = Math.hypot(dx, dy) || 1;
    this.knock = { t0: at, x: dx / l, y: dy / l, crit };
  }
  /** A miss: a quick sway sideways to the attack coming along (dx, dy). */
  dodge(dx: number, dy: number, now: number) {
    const l = Math.hypot(dx, dy) || 1, s = Math.random() < 0.5 ? -1 : 1;
    this.dodgeJ = { t0: now, x: (-dy / l) * s, y: (dx / l) * s * 0.5 }; // up/down sways read smaller: halve them
  }
  /** Its turn starts: one small hop. */
  bounce(now: number) { this.bounceT0 = now; }
  hasAnim(a: string) { return !!animOf(this.info?.anims, a, this.facing); }

  /** A map object (or a loot pile with a marker picture, Token.pic, 64 px per square): only its picture, its bottom
   *  on the bottom edge of the token's square (and the DM's selection). */
  private buildProp(d: TokenData, g: Grid, hpPct: number) {
    const u = this.size * g.size, prop: NonNullable<Token['prop']> = d.t.prop || { url: d.t.pic!, px: 64 };
    for (const x of [this.ring, this.shadow, this.turnG, this.turnArrow, this.hp]) x.clear();
    this.drawHp(u, d.showHp ? hpPct : -1);
    for (const ch of this.conds.removeChildren()) ch.destroy();
    this.sel.clear();
    if (d.selected) this.sel.rect(-u / 2, -u * 0.9, u, u).stroke({ width: Math.max(2, u * 0.04), color: 0xfde047 });
    for (const ch of this.body.removeChildren()) ch.destroy();
    this.spr = null;
    const sig = this.sig;
    // turned (facing left or right) an object shows its side picture: drawn facing left, mirrored for right (a
    // bench's backrest then sits on its left, the sitter looking right)
    const turned = !!prop.side && (d.t.facing === 'left' || d.t.facing === 'right');
    const url = turned ? prop.side! : prop.url;
    Assets.load<Texture>(url).then(tex => {
      if (this.sig !== sig || this.root.destroyed) return;
      tex.source.scaleMode = 'nearest';
      const s = new Sprite(tex);
      s.anchor.set(0.5, 1);
      s.scale.set(unitPx(g) / prop.px);
      if (turned && d.t.facing === 'right') s.scale.x *= -1;
      s.position.set(0, u * 0.1); // the root sits at the feet, 0.9 down the square
      this.body.addChild(s);
    }, () => {});
  }

  private build(d: TokenData, g: Grid, down: boolean, hpPct: number) {
    const { c, t } = d;
    const u = this.size * g.size;
    const side = c?.side || 'neutral';
    this.root.alpha = t.hidden ? 0.45 : 1;
    if (t.prop || (t.pic && !t.charId)) return this.buildProp(d, g, hpPct);
    // ground ring in the side's colour (none while down) and the selection glow
    this.ring.clear();
    if (!down) this.ring.ellipse(0, -u * 0.02, u * 0.4, u * 0.15).fill({ color: SIDE_COLOR[side], alpha: 0.16 }).stroke({ width: Math.max(1.5, u * 0.035), color: SIDE_COLOR[side], alpha: 0.95 });
    pixelShadow(this.shadow, u * 0.3, u * 0.1, u / 40);
    this.sel.clear();
    if (d.selected) this.sel.ellipse(0, -u * 0.02, u * 0.5, u * 0.2).stroke({ width: Math.max(2, u * 0.05), color: 0xfde047 }).ellipse(0, -u * 0.02, u * 0.5, u * 0.2).fill({ color: 0xfde047, alpha: 0.18 });
    this.turnG.clear();
    this.turnArrow.clear();
    if (d.turn) {
      this.turnG.ellipse(0, -u * 0.02, u * 0.56, u * 0.23).fill({ color: 0xffd75e, alpha: 0.22 }).stroke({ width: Math.max(3, u * 0.08), color: 0xffd75e });
      const a = Math.max(7, unitPx(g) * 0.2); // the arrow keeps a square's size, also on big tokens
      this.turnArrow.poly([-a, -a * 1.2, a, -a * 1.2, 0, 0], true).fill({ color: 0xffd75e }).stroke({ width: Math.max(1.5, a * 0.22), color: 0x2a1a08 });
    }
    // body
    for (const ch of this.body.removeChildren()) ch.destroy();
    this.spr = null;
    this.body.rotation = 0;
    if (this.info) {
      const s = this.info;
      this.spr = new Sprite();
      this.spr.anchor.set(0.5, (s.h + 1) / (s.h + 2)); // the padded frame's border sits below the feet
      this.spr.scale.set(u / 40);
      this.body.addChild(this.spr);
    } else {
      const r = u * 0.38, cy = -u * 0.4;
      const disc = new Graphics().circle(0, cy, r).fill(hsl(hue(this.name), 0.35, 0.38)).circle(0, cy, r).stroke({ width: Math.max(1.5, u * 0.04), color: down ? 0x555555 : SIDE_COLOR[side] });
      this.body.addChild(disc);
      const label = new Text({ text: initials(this.name), style: { fontFamily: 'Trebuchet MS, system-ui, sans-serif', fontWeight: '900', fontSize: 64, fill: 0xffffff, stroke: { color: 0x000000, width: 6 } } });
      label.anchor.set(0.5);
      label.scale.set((u * 0.36) / 64);
      label.position.set(0, cy);
      this.body.addChild(label);
      const url = portraitOf(c); // an outside link a player set never loads (shared/portrait.ts)
      if (url) {
        const sig = this.sig;
        Assets.load<Texture>(url).then(tex => {
          if (this.sig !== sig || this.root.destroyed) return;
          const p = new Sprite(tex);
          p.anchor.set(0.5);
          p.position.set(0, cy);
          p.scale.set((2 * r) / Math.min(tex.width, tex.height));
          const mask = new Graphics().circle(0, cy, r - u * 0.02).fill(0xffffff);
          p.mask = mask;
          this.body.addChildAt(mask, 1);
          this.body.addChildAt(p, 1);
          label.visible = false;
        }, () => {});
      }
    }
    if (down) {
      if (!this.grey) {
        this.grey = new ColorMatrixFilter();
        this.grey.desaturate();
        this.grey.brightness(0.75, true);
      }
      this.body.filters = [this.grey];
    } else this.body.filters = [];
    this.flashing = false; // a flash under way puts its filter back next frame
    // condition icons (assets/ui/1x/icon_cond_<key>.png via condIcon, 40 px art) in a row over the head
    for (const ch of this.conds.removeChildren()) ch.destroy();
    const keys = down ? [] : [...new Set((c?.conditions || []).map(condIcon))].slice(0, 6);
    keys.forEach((k, i) => {
      const s = new Sprite();
      s.anchor.set(0.5, 1);
      s.x = (i - (keys.length - 1) / 2) * 42; // in icon px (the row is scaled to the screen in tick)
      this.conds.addChild(s);
      Assets.load<Texture>(`/assets/ui/1x/${k}.png`).then(tex => !s.destroyed && (s.texture = tex), () => !s.destroyed && (s.visible = false));
    });
    // HP bar under the feet
    this.hp.clear();
    this.drawHp(u, d.showHp && !down ? hpPct : -1);
  }

  /** The HP bar under the feet (hpPct < 0: none). */
  private drawHp(u: number, hpPct: number) {
    if (hpPct < 0) return;
    const w = u * 0.56, h = Math.max(3, u * 0.07), y = u * 0.05;
    const k = Math.max(0, Math.min(1, hpPct / 100));
    this.hp.rect(-w / 2 - 1, y - 1, w + 2, h + 2).fill({ color: 0x000000, alpha: 0.7 });
    this.hp.rect(-w / 2, y, w * k, h).fill(k > 0.5 ? 0x4ade80 : k > 0.25 ? 0xfacc15 : 0xef4444);
  }

  /** Per frame: walking, actions, death pose, position. */
  /** `icon`: world units per condition-icon pixel (keeps the icons a fixed, crisp size on screen). */
  tick(now: number, g: Grid, kit: SpriteKit, icon = 0.5) {
    let walking = false, lifted = { h: 0, sway: 0, squash: 1 };
    if (this.lift) {
      const k = (now - this.lift.t0) / this.lift.dur, p = liftPose(k), { from, to } = this.lift;
      this.dx = from[0] + (to[0] - from[0]) * p.t;
      this.dy = from[1] + (to[1] - from[1]) * p.t;
      lifted = p;
      if (k >= 1) (this.lift = null), (this.dx = this.x), (this.dy = this.y), (this.walkEnd = now);
    } else if (this.steer && now < this.steer.until) {
      this.dx = this.steer.x;
      this.dy = this.steer.y;
      walking = true;
    } else if (this.walk) {
      const k = (now - this.walk.t0) / this.walk.dur;
      if (k >= 1) (this.walk = null), (this.walkEnd = now);
      else {
        const p = along(this.walk.path, k, this.facing);
        this.dx = p.x;
        this.dy = p.y;
        this.facing = p.dir;
        walking = true;
      }
    }
    if (!walking && !this.steer && !this.lift) (this.dx = this.x), (this.dy = this.y);
    this.walkingNow = walking;
    let ox = 0, oy = 0;
    // running action
    let act: { a: string; t: number; d?: Dir } | null = null;
    const frozen = now < this.freezeUntil; // hit-stop: the action's clock stands still (its t0 moved on by the stop)
    if (this.act) {
      const t = (frozen ? this.freezeUntil : now) - this.act.t0;
      const n = animOf(this.info?.anims, this.act.a, this.act.d || this.facing)?.length || 3;
      if (t >= actLen(this.act.a, n, this.info?.fps?.[this.act.a])) this.act = null;
      else {
        act = { a: this.act.a, t, d: this.act.d };
        if (this.act.a === 'atk' && !this.hasAnim('atk')) {
          const v = VEC[this.act.d || this.facing];
          const s = Math.sin(Math.min(1, t / 300) * Math.PI) * LUNGE * unitPx(g);
          (ox += v[0] * s), (oy += v[1] * s);
        } else if (this.act.a === 'cast' && !this.hasAnim('cast')) oy -= Math.sin(Math.min(1, t / 400) * Math.PI) * 0.12 * unitPx(g); // a little hop
      }
    }
    const downT = this.downT0 === null ? null : now - this.downT0;
    if (downT !== null && this.hasAnim('death')) act = { a: 'death', t: downT };
    // the picture
    if (walking) this.walkedAt = now;
    // just stopped: hold the stride a moment, so the next segment of a chained walk (WASD sends a few a
    // second, they may arrive a little late) doesn't flicker to idle and back
    const hold = (!walking && !act && now - this.walkedAt < HOLD_MS) || frozen;
    if (this.spr && this.info && !hold) {
      // seated (Token.pose): the sprite's sit still for its facing, when it has one
      const sit = !walking && !act && this.data?.t.pose === 'sit' ? animOf(this.info.anims, 'sit', this.facing)?.[0] : undefined;
      const c = sit || cellFor(this.info.anims, walking, this.facing, walking ? now - this.walkClock0 : now + this.idleOff, act, this.walk?.stepMs ?? Math.max(90, Math.min(150, this.data.animMs * 0.45)), this.info.fps, walking && this.running);
      this.cell = c;
      const tex = c && kit.frame(this.info, c);
      if (tex && this.spr.texture !== tex) this.spr.texture = tex;
      this.spr.visible = !!tex;
    }
    // no death frames: tip over and lie there
    if (downT !== null && !this.hasAnim('death') && this.spr) this.body.rotation = (this.facing === 'left' ? -1 : 1) * (Math.PI / 2) * Math.min(1, downT / 300);
    else this.body.rotation = lifted.sway;
    const u1 = unitPx(g);
    let by = -lifted.h * u1, sx = 1, sy = lifted.squash;
    // a walk just ended: squash on landing (full juice; plain tokens only: on pixel sprites it read as a wobble. The lift has its own)
    if (!walking && !this.lift && this.walkedAt > this.landedFor && now - this.walkedAt >= LAND_AFTER) {
      this.landedFor = this.walkedAt;
      if (!this.info && !this.down && juiceFull()) this.landT0 = now;
    }
    const lt = now - this.landT0;
    if (lt >= 0 && lt < 180) {
      const q = landSquash(lt);
      sx = q.x;
      sy *= q.y;
    }
    const bt = now - this.bounceT0; // the turn-start hop
    if (bt >= 0 && bt < 320) by -= turnBounce(bt) * u1;
    this.body.y = by;
    this.body.scale.set(sx, sy);
    this.shadow.scale.set(1 - lifted.h * 0.7); // carried: the shadow stays on the floor, smaller and fainter
    this.shadow.alpha = 1 - lifted.h * 1.2;
    // hit shake
    const st = now - this.shakeT0;
    if (st >= 0 && st < 320) ox += Math.sin(st / 16) * u1 * 0.07 * (1 - st / 320);
    // knockback away from the hit, a dodge sideways on a miss
    const kt = now - this.knock.t0;
    if (kt >= 0 && kt < 330) {
      const d = knockback(kt, this.knock.crit) * u1;
      (ox += this.knock.x * d), (oy += this.knock.y * d);
    }
    const dt = now - this.dodgeJ.t0;
    if (dt >= 0 && dt < 260) {
      const d = dodge(dt) * u1;
      (ox += this.dodgeJ.x * d), (oy += this.dodgeJ.y * d);
    }
    // the white hit flash (swaps the body's filters only when it starts and ends)
    const fl = now < this.flashUntil;
    if (fl !== this.flashing) {
      this.flashing = fl;
      this.body.filters = fl ? [white()] : this.down && this.grey ? [this.grey] : [];
    }
    if (this.data?.selected) this.sel.alpha = 0.7 + 0.3 * Math.sin(now / 250);
    if (this.data?.turn) {
      const u = this.size * g.size, h = this.info && !this.down ? (kit.head(this.info) * u) / 40 : u * 0.85;
      this.turnG.alpha = 0.75 + 0.25 * Math.sin(now / 200);
      this.turnArrow.position.set(0, -h - unitPx(g) * (this.conds.children.length ? 0.55 : 0.2) - Math.abs(Math.sin(now / 260)) * unitPx(g) * 0.12);
    }
    // seated (Token.pose): a little higher, on the seat rather than its front edge, and drawn over the seat below it
    // (benches in a row would hide the sitter's legs)
    const sit = this.data?.t.pose === 'sit' && !this.walk;
    // on the seat; no drop shadow or ground ring while seated (the seat carries the sitter)
    const sitX = sit ? (this.facing === 'right' ? SIT_FWD : this.facing === 'left' ? -SIT_FWD : 0) : 0;
    this.root.position.set(g.offsetX + (this.dx + this.size / 2 + sitX * this.size) * g.size + ox, g.offsetY + (this.dy + this.size * (sit ? SIT_Y : 0.9)) * g.size + oy);
    this.shadow.visible = this.ring.visible = !sit;
    this.root.zIndex = this.dy + this.size + (sit ? 1 : 0) - (this.data?.t.prop ? 0.002 : 0); // a creature in the same row stands in front
    if (this.conds.children.length) {
      const u = this.size * g.size, h = this.info && !this.down ? (kit.head(this.info) * u) / 40 : u * 0.85;
      this.conds.scale.set(icon);
      this.conds.position.set(-ox, -h - oy - 2 * icon);
    }
  }

  /** World point of the middle of its square(s) / just over the head. */
  centre(g: Grid) { return { x: g.offsetX + (this.dx + this.size / 2) * g.size, y: g.offsetY + (this.dy + this.size / 2) * g.size }; }
  head(g: Grid, kit: SpriteKit) {
    const u = this.size * g.size;
    const h = this.info && !this.down ? (kit.head(this.info) * u) / 40 : u * 0.85;
    return { x: this.root.x, y: this.root.y - h - u * 0.04 };
  }

  destroy() {
    this.root.destroy({ children: true });
  }
}

export const VEC: Record<Dir, [number, number]> = { right: [1, 0], left: [-1, 0], up: [0, -1], down: [0, 1] };
