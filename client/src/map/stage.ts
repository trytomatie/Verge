// The map renderer behind <MapView>: one Pixi application, a camera (pan/zoom), the map image and grid,
// tokens (diffed by id), movement range, dragging and WASD, aiming, and animations from game events.
import { Application, Assets, CanvasSource, Container, Graphics, Sprite, Text, Texture } from 'pixi.js';
import { errorText, t } from '../../../shared/i18n/index.ts';
import type { GameEvent } from '../../../shared/protocol.ts';
import type { Character, GameState, Id, Scene, Token } from '../../../shared/types.ts';
import type { MapViewProps } from './api.ts';
import { normAnim } from './anim.ts';
import { areaSquares, boxSquares, cheb, facingTo, gapFeet, key, reachable, type Sq } from './geometry.ts';
import { Effects } from './effects.ts';
import { spriteKit } from './sprites.ts';
import { isDown, TokenView, VEC, type Grid } from './tokens.ts';
import { addPostFx } from './post.ts';

type Drag =
  | { kind: 'maybe'; target: Id | null; sx: number; sy: number }
  | { kind: 'pan'; sx: number; sy: number; px: number; py: number }
  | { kind: 'token'; id: Id; sq: Sq; ghost: Container };

const DRAG_PX = 5;
const FONT = '"Trebuchet MS", system-ui, sans-serif';
const WASD: Record<string, [number, number]> = { w: [0, -1], arrowup: [0, -1], s: [0, 1], arrowdown: [0, 1], a: [-1, 0], arrowleft: [-1, 0], d: [1, 0], arrowright: [1, 0] };
const WASD_SEND_MS = 120; // position updates while walking with WASD (the walk animation fills the gaps)
const typing = () => {
  const el = document.activeElement as HTMLElement | null;
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);
};

export class MapStage {
  app = new Application();
  kit = spriteKit();
  private world = new Container();
  private mapSprite = new Sprite();
  private gridG = new Graphics();
  private groundG = new Graphics(); // movement range
  private aimG = new Graphics();
  private tokenLayer = new Container({ sortableChildren: true });
  private effects = new Effects(this.kit);
  private overlay = new Container();
  private label: Text; // pointer label: feet, aim hint
  private tokens = new Map<Id, TokenView>();
  private sceneId = '';
  private mapUrl = '';
  private gridSig = '';
  private zoom = 1;
  private panX = 0;
  private panY = 0;
  private fitted = false;
  private maxTex = 4096;
  private ptr = { sx: -1, sy: -1, inside: false };
  private drag: Drag | null = null;
  private space = false;
  private keyBusy = false;
  // WASD: free movement off the grid while keys are held; wasd = where the token is meant to be
  private held = new Set<string>();
  private wasd: { x: number; y: number; last: number; sent: number; sx: number; sy: number } | null = null;
  private pending: { id: Id; ghost: Container } | null = null;
  private reach = new Map<string, number>(); // "x,y" -> feet, my token's turn only
  private reachSig = '';
  private picked: Id[] = [];
  private aimRef: unknown = null;
  private dead = false;
  private ro: ResizeObserver | null = null;
  private off: (() => void)[] = [];

  private host: HTMLElement;
  private get: () => MapViewProps;

  private constructor(host: HTMLElement, get: () => MapViewProps) {
    this.host = host;
    this.get = get;
    this.label = new Text({ text: '', style: { fontFamily: FONT, fontWeight: '800', fontSize: 13, fill: 0xffffff, stroke: { color: 0x000000, width: 4, join: 'round' }, lineHeight: 17 } });
  }

  static async create(host: HTMLElement, get: () => MapViewProps) {
    const s = new MapStage(host, get);
    await s.app.init({ resizeTo: host, background: 0x12151c, antialias: false, roundPixels: true, autoDensity: true, resolution: Math.min(2, window.devicePixelRatio || 1), preference: 'webgl' });
    return s;
  }

  /** After create (and not destroyed meanwhile): attach to the page and start. */
  start() {
    const { app } = this;
    // test hook (browser tests and tools/shot.ts): where a square's centre is on the page
    (window as unknown as { __vergeMap?: unknown }).__vergeMap = {
      square: (x: number, y: number) => {
        const g = this.grid, r = app.canvas.getBoundingClientRect();
        const p = this.toScreen(g.offsetX + (x + 0.5) * g.size, g.offsetY + (y + 0.5) * g.size);
        return { x: r.left + p.x, y: r.top + p.y };
      },
    };
    const gl = (app.renderer as unknown as { gl?: WebGLRenderingContext }).gl;
    if (gl) this.maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE) || 4096;
    app.canvas.style.display = 'block';
    app.canvas.style.touchAction = 'none';
    this.host.appendChild(app.canvas);
    this.world.addChild(this.mapSprite, this.gridG, this.groundG, this.aimG, this.tokenLayer, this.effects.world);
    this.overlay.addChild(this.effects.screen, this.label);
    app.stage.addChild(this.world, this.overlay);
    const post = addPostFx(app);
    app.ticker.add(() => (this.tick(), post()));
    this.ro = new ResizeObserver(() => {
      app.resize();
      if (!this.fitted) this.fit(); // laid out after the first fit
    });
    this.ro.observe(this.host);
    const c = app.canvas;
    const on = <K extends keyof HTMLElementEventMap>(el: HTMLElement | Window, ev: K, f: (e: HTMLElementEventMap[K]) => void, opt?: AddEventListenerOptions) => {
      el.addEventListener(ev, f as EventListener, opt);
      this.off.push(() => el.removeEventListener(ev, f as EventListener, opt));
    };
    on(c, 'pointerdown', e => this.down(e));
    on(c, 'pointermove', e => this.move(e));
    on(c, 'pointerup', e => this.up(e));
    on(c, 'pointercancel', () => this.cancelDrag());
    on(c, 'pointerleave', () => ((this.ptr.inside = false), this.drawPointer()));
    on(c, 'wheel', e => this.wheel(e), { passive: false });
    on(c, 'contextmenu', e => e.preventDefault());
    on(window, 'keydown', e => this.key(e, true));
    on(window, 'keyup', e => this.key(e, false));
    this.kit.ready.then(() => this.update(true));
    this.update();
  }

  destroy() {
    this.dead = true;
    this.off.forEach(f => f());
    this.ro?.disconnect();
    for (const v of this.tokens.values()) v.destroy();
    this.tokens.clear();
    this.app.destroy(true, { children: true });
  }

  private get p() { return this.get(); }
  private get state(): GameState { return this.p.state; }
  private get scene(): Scene | undefined { return this.state.scenes[this.state.activeScene]; }
  private get grid(): Grid { return this.scene?.grid || { size: 100, offsetX: 0, offsetY: 0, feet: 5, cols: 1, rows: 1 }; }
  private charOf = (t?: Token): Character | undefined => (t?.charId ? this.state.characters[t.charId] : undefined);
  private canControl(id: Id) {
    const { me } = this.p;
    if (me.role === 'dm') return true;
    const c = this.charOf(this.scene?.tokens[id]);
    return !!c && !!me.id && c.player === me.id;
  }

  /* ------------------------------------------------------------------ state */

  /** Props changed: diff the scene into the display objects. */
  update(force = false) {
    if (this.dead) return;
    const sc = this.scene;
    const now = performance.now();
    if (!sc) return;
    const g = sc.grid;
    if (sc.id !== this.sceneId) {
      for (const v of this.tokens.values()) v.destroy();
      this.tokens.clear();
      this.sceneId = sc.id;
      this.gridSig = '';
      this.fit();
    }
    const url = sc.map?.url || '';
    if (url !== this.mapUrl) {
      this.mapUrl = url;
      this.loadMap(sc);
    }
    const gs = JSON.stringify([g, sc.map?.w, sc.map?.h]);
    if (gs !== this.gridSig) {
      this.gridSig = gs;
      this.drawGrid(sc);
    }
    // tokens
    const showHp = !!this.state.combat;
    const seen = new Set<Id>();
    for (const t of Object.values(sc.tokens)) {
      seen.add(t.id);
      const c = this.charOf(t);
      const d = { t, c, selected: this.p.selected === t.id, showHp: showHp || (!!c && c.sheet.hp.cur < c.sheet.hp.max), animMs: this.state.settings.animMs };
      let v = this.tokens.get(t.id);
      const first = !v;
      if (!v) this.tokens.set(t.id, (v = new TokenView(this.tokenLayer, d)));
      v.update(d, g, this.kit, now, first || force);
    }
    for (const [id, v] of this.tokens) if (!seen.has(id)) v.destroy(), this.tokens.delete(id);
    // aim changed: start over
    if (this.p.aim !== this.aimRef) {
      this.aimRef = this.p.aim;
      this.picked = [];
    }
    this.computeReach();
    this.drawPointer();
  }

  private async loadMap(sc: Scene) {
    const url = sc.map?.url;
    this.mapSprite.visible = false;
    if (!url) return;
    try {
      let tex = await Assets.load<Texture>(url);
      if (this.dead || this.mapUrl !== url) return;
      // phones: a map bigger than the GPU allows gets scaled down once
      if (tex.width > this.maxTex || tex.height > this.maxTex) {
        const k = this.maxTex / Math.max(tex.width, tex.height);
        const cv = document.createElement('canvas');
        cv.width = Math.floor(tex.width * k);
        cv.height = Math.floor(tex.height * k);
        cv.getContext('2d')!.drawImage(tex.source.resource as CanvasImageSource, 0, 0, cv.width, cv.height);
        await Assets.unload(url);
        tex = new Texture({ source: new CanvasSource({ resource: cv, scaleMode: 'linear' }) });
      }
      tex.source.scaleMode = 'linear'; // a painting: smooth is fine
      // mipmaps: without them a big map shimmers (aliasing) when zoomed out
      tex.source.autoGenerateMipmaps = true;
      tex.source.mipmapFilter = 'linear';
      tex.source.updateMipmaps();
      this.mapSprite.texture = tex;
      this.mapSprite.width = sc.map!.w;
      this.mapSprite.height = sc.map!.h;
      this.mapSprite.visible = true;
    } catch (err) {
      console.warn('[map] could not load', url, err);
    }
  }

  private drawGrid(sc: Scene) {
    const { size, offsetX: ox, offsetY: oy, cols, rows } = sc.grid;
    const W = cols * size, H = rows * size;
    this.gridG.clear();
    if (!sc.map) this.gridG.rect(ox, oy, W, H).fill(0x262c38);
    for (let c = 0; c <= cols; c++) this.gridG.moveTo(ox + c * size, oy).lineTo(ox + c * size, oy + H);
    for (let r = 0; r <= rows; r++) this.gridG.moveTo(ox, oy + r * size).lineTo(ox + W, oy + r * size);
    this.gridG.stroke({ width: 1, color: 0xffffff, alpha: sc.map ? 0.13 : 0.08, pixelLine: true });
  }

  /** Reachable squares while it's my token's turn in combat (speed - moved). */
  private computeReach() {
    const s = this.state, sc = this.scene, id = this.p.myToken;
    const cur = s.combat?.order[s.combat.turn]?.tokenId;
    const t = id ? sc?.tokens[id] : undefined;
    const c = this.charOf(t);
    let left = -1;
    if (t && c && cur === id && !isDown(c)) {
      const eco = s.combat!.economy[c.id];
      left = c.sheet.speed * (c.conditions.includes('dashing') ? 2 : 1) - (eco?.moved || 0);
    }
    const sig = t && left >= 0 ? JSON.stringify([t.x, t.y, t.size, left, sc!.grid, Object.values(sc!.tokens).map(o => [o.x, o.y, o.size])]) : '';
    if (sig === this.reachSig) return;
    this.reachSig = sig;
    this.reach.clear();
    this.groundG.clear();
    if (!sig || !t || !sc) return;
    const g = sc.grid;
    const blocked = new Set<string>();
    for (const o of Object.values(sc.tokens)) if (o.id !== t.id && !isDown(this.charOf(o))) for (const [x, y] of boxSquares(o)) blocked.add(key(x, y));
    for (const [x, y, ft] of reachable({ x: t.x, y: t.y, size: t.size || 1 }, left, g.feet, g.cols, g.rows, blocked)) {
      this.reach.set(key(x, y), ft);
      this.groundG.rect(g.offsetX + x * g.size + 1, g.offsetY + y * g.size + 1, g.size - 2, g.size - 2);
    }
    this.groundG.fill({ color: 0x93c5fd, alpha: 0.14 });
  }

  /* ----------------------------------------------------------------- camera */

  private worldSize() {
    const sc = this.scene, g = this.grid;
    return { w: sc?.map?.w || g.offsetX + g.cols * g.size, h: sc?.map?.h || g.offsetY + g.rows * g.size };
  }
  private fit() {
    const { w, h } = this.worldSize();
    const W = this.app.screen.width, H = this.app.screen.height;
    this.fitted = W > 0 && H > 0;
    this.zoom = Math.min(W / w, H / h) * 0.96 || 1;
    this.panX = (W - w * this.zoom) / 2;
    this.panY = (H - h * this.zoom) / 2;
  }
  private toWorld = (sx: number, sy: number) => ({ x: (sx - this.panX) / this.zoom, y: (sy - this.panY) / this.zoom });
  private toScreen = (x: number, y: number) => ({ x: x * this.zoom + this.panX, y: y * this.zoom + this.panY });
  private sqAt(sx: number, sy: number): Sq {
    const g = this.grid, w = this.toWorld(sx, sy);
    return [Math.floor((w.x - g.offsetX) / g.size), Math.floor((w.y - g.offsetY) / g.size)];
  }
  private local(e: { clientX: number; clientY: number }) {
    const r = this.app.canvas.getBoundingClientRect();
    return { sx: e.clientX - r.left, sy: e.clientY - r.top };
  }
  /** Topmost token under a screen point (its square plus the sprite's head above it). */
  private tokenAt(sx: number, sy: number): TokenView | null {
    const g = this.grid, w = this.toWorld(sx, sy);
    let best: TokenView | null = null;
    for (const v of this.tokens.values()) {
      const left = g.offsetX + v.dx * g.size, top = g.offsetY + v.dy * g.size, u = v.size * g.size;
      if (w.x >= left && w.x < left + u && w.y >= top - (v.info ? u * 0.35 : 0) && w.y < top + u && (!best || v.root.zIndex > best.root.zIndex)) best = v;
    }
    return best;
  }

  private wheel(e: WheelEvent) {
    e.preventDefault();
    const { sx, sy } = this.local(e);
    const before = this.toWorld(sx, sy);
    const { w, h } = this.worldSize();
    const fitZ = Math.min(this.app.screen.width / w, this.app.screen.height / h);
    const maxZ = Math.max(fitZ, 400 / this.grid.size); // up to 400 screen px per square
    const z = Math.max(fitZ * 0.5, Math.min(maxZ, this.zoom * Math.exp(-e.deltaY * 0.0015)));
    this.zoom = z;
    this.panX = sx - before.x * z;
    this.panY = sy - before.y * z;
    this.drawPointer();
  }

  /* ------------------------------------------------------------------ input */

  private down(e: PointerEvent) {
    const { sx, sy } = this.local(e);
    this.app.canvas.setPointerCapture?.(e.pointerId);
    if (e.button === 1 || (e.button === 0 && this.space)) {
      e.preventDefault();
      this.drag = { kind: 'pan', sx, sy, px: this.panX, py: this.panY };
      return;
    }
    if (e.button === 2) return this.rightClick();
    if (e.button !== 0) return;
    if (e.altKey) {
      const w = this.toWorld(sx, sy), g = this.grid;
      void this.p.send({ type: 'ping', x: (w.x - g.offsetX) / g.size, y: (w.y - g.offsetY) / g.size });
      return;
    }
    this.drag = { kind: 'maybe', target: this.tokenAt(sx, sy)?.id ?? null, sx, sy };
  }

  private move(e: PointerEvent) {
    const { sx, sy } = this.local(e);
    this.ptr = { sx, sy, inside: true };
    const d = this.drag;
    if (d?.kind === 'maybe' && Math.hypot(sx - d.sx, sy - d.sy) > DRAG_PX) {
      if (d.target && !this.p.aim && this.canControl(d.target) && !this.pending) this.startTokenDrag(d.target);
      else this.drag = { kind: 'pan', sx: d.sx, sy: d.sy, px: this.panX, py: this.panY };
    }
    const d2 = this.drag;
    if (d2?.kind === 'pan') {
      this.panX = d2.px + sx - d2.sx;
      this.panY = d2.py + sy - d2.sy;
    } else if (d2?.kind === 'token') {
      const v = this.tokens.get(d2.id);
      if (v) {
        const g = this.grid, w = this.toWorld(sx, sy);
        const x = Math.max(0, Math.min(g.cols - v.size, Math.round((w.x - g.offsetX) / g.size - v.size / 2)));
        const y = Math.max(0, Math.min(g.rows - v.size, Math.round((w.y - g.offsetY) / g.size - v.size / 2)));
        d2.sq = [x, y];
        d2.ghost.position.set(g.offsetX + (x + v.size / 2) * g.size, g.offsetY + (y + v.size * 0.9) * g.size);
      }
    }
    this.drawPointer();
  }

  private up(e: PointerEvent) {
    const d = this.drag;
    this.drag = null;
    if (!d) return;
    if (d.kind === 'token') return this.dropToken(d);
    if (d.kind !== 'maybe' || e.button !== 0) return;
    const { aim } = this.p;
    if (aim) return this.aimClick();
    // click on an empty square: walk there (players: their token; the DM: the selected token)
    const mover = this.p.myToken ?? this.p.selected ?? undefined;
    if (!d.target && mover && this.canControl(mover) && !this.pending) return void this.clickMove(mover, d.sx, d.sy);
    this.p.onSelect?.(d.target);
  }

  private async clickMove(id: Id, sx: number, sy: number) {
    const v = this.tokens.get(id), g = this.grid, w = this.toWorld(sx, sy);
    if (!v) return;
    const x = Math.floor((w.x - g.offsetX) / g.size), y = Math.floor((w.y - g.offsetY) / g.size);
    if (x < 0 || y < 0 || x + v.size > g.cols || y + v.size > g.rows || (x === v.x && y === v.y)) return;
    const r = await this.p.send({ type: 'move', token: id, x, y });
    if (!this.dead && !r.ok) this.error(id, errorText(r) || t('err.refused'));
  }

  private cancelDrag() {
    if (this.drag?.kind === 'token') this.drag.ghost.destroy({ children: true });
    this.drag = null;
    this.drawPointer();
  }

  private startTokenDrag(id: Id) {
    const v = this.tokens.get(id)!;
    const ghost = new Container();
    const g = this.grid, u = v.size * g.size;
    ghost.addChild(new Graphics().rect(-u / 2, -u * 0.9, u, u).fill({ color: 0xffffff, alpha: 0.12 }).stroke({ width: 2, color: 0xffffff, alpha: 0.8, pixelLine: true }));
    if (v.spr?.texture) {
      const s = new Sprite(v.spr.texture);
      s.anchor.copyFrom(v.spr.anchor);
      s.scale.copyFrom(v.spr.scale);
      ghost.addChild(s);
    } else ghost.addChild(new Graphics().circle(0, -u * 0.4, u * 0.38).fill({ color: 0xffffff, alpha: 0.5 }));
    ghost.alpha = 0.6;
    ghost.zIndex = 1e6;
    this.tokenLayer.addChild(ghost);
    this.drag = { kind: 'token', id, sq: [v.x, v.y], ghost };
  }

  private async dropToken(d: Extract<Drag, { kind: 'token' }>) {
    const v = this.tokens.get(d.id);
    if (!v || (d.sq[0] === v.x && d.sq[1] === v.y)) return void (d.ghost.destroy({ children: true }), this.drawPointer());
    this.pending = { id: d.id, ghost: d.ghost };
    this.drawPointer();
    const r = await this.p.send({ type: 'move', token: d.id, x: d.sq[0], y: d.sq[1] });
    if (this.dead) return;
    d.ghost.destroy({ children: true });
    this.pending = null;
    if (!r.ok) this.error(d.id, errorText(r) || t('err.refused'));
    this.drawPointer();
  }

  private error(id: Id, text: string) {
    const v = this.tokens.get(id);
    if (!v) return;
    const h = v.head(this.grid, this.kit);
    this.effects.float(text, 0xfca5a5, h.x, h.y, performance.now(), 14, 2200, () => (this.tokens.has(id) ? v.head(this.grid, this.kit) : null));
  }

  private key(e: KeyboardEvent, down: boolean) {
    if (typing()) return;
    if (e.key === ' ') {
      if (down && this.ptr.inside) e.preventDefault();
      this.space = down;
      return;
    }
    const dir = WASD[e.key.toLowerCase()];
    if (dir && this.p.myToken && !this.p.aim && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      if (down) this.held.add(e.key.toLowerCase());
      else {
        this.held.delete(e.key.toLowerCase());
        if (!this.held.size) this.wasdFlush();
      }
      return;
    }
    if (!down) return;
    const { aim } = this.p;
    if (e.key === 'Escape') {
      if (this.drag?.kind === 'token') return this.cancelDrag();
      if (aim) return this.p.onAim?.(null);
      return;
    }
    if (e.key === 'Enter' && aim?.kind === 'token' && this.picked.length) return this.p.onAim?.({ targets: [...this.picked] });
  }

  /** Called every frame: moves the held-WASD target at walking pace and sends it a few times a second. */
  private wasdStep(now: number) {
    const id = this.p.myToken, tok = id ? this.scene?.tokens[id] : undefined;
    if (!this.held.size || !id || !tok || this.p.aim || typing()) {
      if (this.held.size && typing()) this.held.clear();
      return;
    }
    let vx = 0, vy = 0;
    for (const k of this.held) (vx += WASD[k][0]), (vy += WASD[k][1]);
    const len = Math.hypot(vx, vy);
    if (!len) return;
    const w = (this.wasd ??= { x: tok.x, y: tok.y, last: now, sent: 0, sx: tok.x, sy: tok.y });
    const per = this.state.settings.animMs || 280, dt = Math.min(100, now - w.last), g = this.grid, size = tok.size || 1;
    w.last = now;
    w.x = Math.max(0, Math.min(g.cols - size, w.x + (vx / len) * (dt / per)));
    w.y = Math.max(0, Math.min(g.rows - size, w.y + (vy / len) * (dt / per)));
    this.tokens.get(id)?.steerTo(w.x, w.y, vx, vy, now); // our own token follows the keys at once
    if (now - w.sent >= WASD_SEND_MS && !this.keyBusy) this.wasdSend(id);
  }

  private wasdSend(id: Id) {
    const w = this.wasd;
    if (!w || (Math.abs(w.x - w.sx) < 0.01 && Math.abs(w.y - w.sy) < 0.01)) return;
    w.sent = performance.now();
    w.sx = w.x;
    w.sy = w.y;
    this.keyBusy = true;
    void this.p.send({ type: 'move', token: id, x: w.x, y: w.y, free: true }).then(r => {
      this.keyBusy = false;
      if (r.ok || this.dead) return;
      this.error(id, errorText(r) || t('err.refused'));
      this.held.clear(); // refused (out of movement, not your turn): stop and snap back to the truth
      this.wasd = null;
      this.tokens.get(id)?.steerEnd(this.state.settings.animMs || 280, performance.now());
    });
  }

  /** Keys released: send the last bit of the walk, then forget the target. */
  private wasdFlush() {
    const id = this.p.myToken;
    if (id && this.wasd) {
      if (this.keyBusy) setTimeout(() => this.wasdFlush(), 40);
      else {
        this.wasdSend(id);
        this.wasd = null;
        // let the last position arrive before the server's position counts again
        setTimeout(() => this.tokens.get(id)?.steerEnd(this.state.settings.animMs || 280, performance.now()), 250);
      }
    }
  }

  /* ------------------------------------------------------------------ aiming */

  private aimTokenOk(id: Id) {
    const aim = this.p.aim;
    if (aim?.kind !== 'token' || !aim.rangeFt) return true;
    const sc = this.scene, a = sc?.tokens[aim.from], b = sc?.tokens[id];
    if (!a || !b) return false;
    // reachable counts too: the engine walks into range first (as in the server's approach()), so allow
    // the action's range plus the movement left (a fight) or twice the speed (out of one)
    const c = a.charId ? this.state.characters[a.charId] : undefined;
    const eco = c && this.state.combat?.economy[c.id];
    const speed = (c?.sheet.speed || 30) * (c?.conditions.includes('dashing') ? 2 : 1);
    const walk = this.state.combat ? Math.max(0, speed - (eco?.moved || 0)) : speed * 2;
    return gapFeet({ x: a.x, y: a.y, size: a.size || 1 }, { x: b.x, y: b.y, size: b.size || 1 }, this.grid.feet) <= aim.rangeFt + walk;
  }

  /** The area under the pointer: squares, whether it may be placed, and the result to send. */
  private area() {
    const aim = this.p.aim, sc = this.scene;
    if (aim?.kind !== 'area' || !sc || !this.ptr.inside) return null;
    const g = sc.grid, from = sc.tokens[aim.from];
    const at = this.sqAt(this.ptr.sx, this.ptr.sy);
    const origin = from ? { x: from.x, y: from.y, size: from.size || 1 } : { x: at[0], y: at[1], size: 1 };
    const w = this.toWorld(this.ptr.sx, this.ptr.sy);
    let dx = (w.x - g.offsetX) / g.size - (origin.x + origin.size / 2), dy = (w.y - g.offsetY) / g.size - (origin.y + origin.size / 2);
    const len = Math.hypot(dx, dy) || 1;
    dx /= len;
    dy /= len;
    const squares = areaSquares({ shape: aim.shape, sizeFt: aim.sizeFt, feet: g.feet, at, origin, dir: [dx, dy], cols: g.cols, rows: g.rows });
    const placed = aim.shape === 'circle' || aim.shape === 'cube';
    const ok = !placed || !aim.rangeFt || gapFeet(origin, { x: at[0], y: at[1], size: 1 }, g.feet) <= aim.rangeFt;
    return { squares, ok, at, dir: [dx, dy] as [number, number], origin, placed };
  }

  private aimClick() {
    const aim = this.p.aim;
    if (!aim) return;
    if (aim.kind === 'token') {
      const v = this.tokenAt(this.ptr.sx, this.ptr.sy);
      if (!v || !this.aimTokenOk(v.id)) return;
      this.picked.push(v.id);
      if (this.picked.length >= aim.count) {
        const targets = this.picked;
        this.picked = [];
        this.p.onAim?.({ targets });
      }
    } else {
      const a = this.area();
      if (a?.ok) this.p.onAim?.({ at: a.at, dir: a.dir });
    }
    this.drawPointer();
  }

  private rightClick() {
    const aim = this.p.aim;
    if (!aim) return;
    if (aim.kind === 'token' && this.picked.length) this.p.onAim?.({ targets: [...this.picked] });
    else this.p.onAim?.(null);
  }

  /** Pointer-dependent drawing: aim cursor/template, range circle, feet labels. */
  private drawPointer() {
    if (this.dead) return;
    const g = this.grid, aim = this.p.aim, sc = this.scene;
    this.aimG.clear();
    let text = '';
    const square = (x: number, y: number) => this.aimG.rect(g.offsetX + x * g.size, g.offsetY + y * g.size, g.size, g.size);
    const from = aim && sc?.tokens[aim.from];
    if (aim && from && aim.rangeFt) {
      const cx = g.offsetX + (from.x + (from.size || 1) / 2) * g.size, cy = g.offsetY + (from.y + (from.size || 1) / 2) * g.size;
      const r = (aim.rangeFt / g.feet + (from.size || 1) / 2) * g.size;
      this.aimG.circle(cx, cy, r).fill({ color: 0xfde047, alpha: 0.05 }).circle(cx, cy, r).stroke({ width: 2, color: 0xfde047, alpha: 0.55, pixelLine: true });
    }
    if (aim?.kind === 'token') {
      const reticle = (v: TokenView, color: number, thick: number) => {
        const u = v.size * g.size, x = g.offsetX + v.dx * g.size, y = g.offsetY + v.dy * g.size, k = u * 0.28;
        for (const [px, py, sx, sy] of [[x, y, 1, 1], [x + u, y, -1, 1], [x, y + u, 1, -1], [x + u, y + u, -1, -1]])
          this.aimG.moveTo(px + sx * k, py).lineTo(px, py).lineTo(px, py + sy * k);
        this.aimG.stroke({ width: thick, color });
      };
      const counts = new Map<Id, number>();
      for (const id of this.picked) counts.set(id, (counts.get(id) || 0) + 1);
      for (const id of counts.keys()) {
        const v = this.tokens.get(id);
        if (v) reticle(v, 0xf97316, Math.max(3, g.size * 0.06));
      }
      const v = this.ptr.inside ? this.tokenAt(this.ptr.sx, this.ptr.sy) : null;
      if (v) {
        const ok = this.aimTokenOk(v.id);
        reticle(v, ok ? 0xfde047 : 0xef4444, Math.max(2, g.size * 0.045));
        const hint = this.p.hint?.(v.id);
        const head = `${aim.label}: ${v.name}${aim.count > 1 ? ` (${this.picked.length}/${aim.count})` : ''}`;
        text = `${ok ? head : t('map.outOfRange', { label: head })}${hint ? `\n${hint}` : ''}`;
      } else text = `${aim.label}${aim.count > 1 ? ` (${this.picked.length}/${aim.count})` : ''}`;
      this.app.canvas.style.cursor = v ? 'crosshair' : 'default';
    } else if (aim?.kind === 'area') {
      const a = this.area();
      if (a) {
        for (const [x, y] of a.squares) square(x, y);
        this.aimG.fill({ color: a.ok ? 0xf97316 : 0xef4444, alpha: 0.32 });
        const cx = g.offsetX + (a.origin.x + a.origin.size / 2) * g.size, cy = g.offsetY + (a.origin.y + a.origin.size / 2) * g.size;
        const L = (aim.sizeFt / g.feet) * g.size;
        const col = a.ok ? 0xfdba74 : 0xef4444;
        if (aim.shape === 'circle') this.aimG.circle(g.offsetX + (a.at[0] + 0.5) * g.size, g.offsetY + (a.at[1] + 0.5) * g.size, L);
        else if (aim.shape === 'cube') {
          const n = Math.max(1, Math.round(aim.sizeFt / g.feet)), x0 = a.at[0] - Math.floor((n - 1) / 2), y0 = a.at[1] - Math.floor((n - 1) / 2);
          this.aimG.rect(g.offsetX + x0 * g.size, g.offsetY + y0 * g.size, n * g.size, n * g.size);
        } else {
          const [ux, uy] = a.dir, edge = (a.origin.size / 2) * g.size, len = L + edge;
          const half = aim.shape === 'cone' ? len * 0.5 : g.size / 2;
          const sx = cx + ux * edge, sy = cy + uy * edge, ex = cx + ux * len, ey = cy + uy * len;
          const s0 = aim.shape === 'cone' ? 0 : half;
          this.aimG.poly([sx - uy * s0, sy + ux * s0, ex - uy * half, ey + ux * half, ex + uy * half, ey - ux * half, sx + uy * s0, sy - ux * s0]);
        }
        this.aimG.stroke({ width: 2, color: col, pixelLine: true });
        text = a.ok ? aim.label : t('map.outOfRange', { label: aim.label });
      }
      this.app.canvas.style.cursor = 'crosshair';
    } else this.app.canvas.style.cursor = this.drag?.kind === 'pan' ? 'grabbing' : 'default';
    // feet: while dragging a token, or hovering my reachable squares
    if (!aim) {
      const d = this.drag;
      if (d?.kind === 'token') {
        const v = this.tokens.get(d.id);
        if (v) {
          const ft = cheb(v.x, v.y, d.sq[0], d.sq[1]) * g.feet;
          const over = d.id === this.p.myToken && this.reachSig && !this.reach.has(key(d.sq[0], d.sq[1])) && ft > 0;
          text = t(over ? 'map.tooFar' : 'map.ft', { ft });
          this.label.style.fill = over ? 0xfca5a5 : 0xffffff;
        }
      } else if (this.ptr.inside && this.reach.size) {
        const sq = this.sqAt(this.ptr.sx, this.ptr.sy);
        const ft = this.reach.get(key(sq[0], sq[1]));
        if (ft !== undefined) {
          text = t('map.ft', { ft });
          square(sq[0], sq[1]);
          this.aimG.fill({ color: 0x93c5fd, alpha: 0.25 });
        }
      }
    }
    if (aim || this.drag?.kind !== 'token') this.label.style.fill = 0xffffff;
    this.label.text = text;
    this.label.visible = !!text && this.ptr.inside;
    this.label.position.set(Math.round(this.ptr.sx + 16), Math.round(this.ptr.sy + 12));
  }

  /* ------------------------------------------------------------------ events */

  event(e: GameEvent) {
    if (this.dead) return;
    const now = performance.now(), g = this.grid;
    const view = (id?: Id) => (id ? this.tokens.get(id) : undefined);
    const headOf = (id: Id) => () => {
      const v = this.tokens.get(id);
      return v ? v.head(this.grid, this.kit) : null;
    };
    switch (e.type) {
      case 'walk': {
        const v = view(e.token);
        if (!v || e.path.length < 2) return;
        const end = e.path[e.path.length - 1];
        const running = v.walkingTo();
        if (running && running[0] === end[0] && running[1] === end[1] && e.path.length === 2) return; // already walking there
        v.walkPath(e.path, this.state.settings.animMs, now);
        v.x = end[0];
        v.y = end[1];
        return;
      }
      case 'say': {
        if (e.token && view(e.token)) this.effects.say(e.token, e.text, e.ms, now, headOf(e.token));
        return;
      }
      case 'narrate':
        if (e.banner) this.effects.narrate(e.text, now, this.app.screen.width);
        return;
      case 'anim': {
        const v = view(e.token);
        if (!v) return;
        const a = normAnim(e.anim);
        const tv = view(e.target);
        const to = tv ? [tv.dx + tv.size / 2, tv.dy + tv.size / 2] : e.at ? [e.at[0] + 0.5, e.at[1] + 0.5] : null;
        const d = to ? facingTo(to[0] - (v.dx + v.size / 2), to[1] - (v.dy + v.size / 2), v.facing) : undefined;
        v.play(a, d, now);
        if (a === 'atk' && tv && gapFeet({ x: v.x, y: v.y, size: v.size }, { x: tv.x, y: tv.y, size: tv.size }, 1) <= 1) {
          // melee: the slash in front of the attacker at the strike
          const vec = VEC[d || v.facing], c = v.centre(g);
          this.effects.at('fx_scoop', c.x + vec[0] * g.size * 0.7, c.y + vec[1] * g.size * 0.7, now + 110, g.size, Math.atan2(vec[1], vec[0]));
        }
        if (a === 'cast') {
          const c = v.centre(g);
          this.effects.at('fire_charge', c.x, c.y - g.size * 0.2, now, g.size);
        }
        return;
      }
      case 'damage': {
        const v = view(e.token);
        if (!v) return;
        const h = v.head(g, this.kit), c = v.centre(g);
        if (e.miss) this.effects.float(t('map.miss'), 0xe5e7eb, h.x, h.y, now, 18, 1200);
        else if (e.heal) this.effects.float(`+${e.amount}`, 0x4ade80, h.x, h.y, now, 22);
        else {
          this.effects.float(e.crit ? `${e.amount}!` : `${e.amount}`, e.crit ? 0xff4d4d : 0xf87171, h.x, h.y, now, e.crit ? 32 : 22, e.crit ? 1700 : 1400);
          this.effects.at(e.crit ? 'fx_crit' : 'fx_hit', c.x, c.y, now, g.size, 0, e.crit ? 1.3 : 1);
          if (!v.down) v.play('hurt', undefined, now);
          else v.shake(now);
        }
        return;
      }
      case 'fx': {
        const pos = (id?: Id) => {
          const v = view(id);
          return v ? v.centre(g) : null;
        };
        const at = e.at ? { x: g.offsetX + (e.at[0] + 0.5) * g.size, y: g.offsetY + (e.at[1] + 0.5) * g.size } : null;
        const from = pos(e.from), to = pos(e.to) || at;
        const name = e.fx.toLowerCase();
        const fire = /fire|flame|burn|bolt|ball/.test(name);
        const known = this.kit.fxHas(name) ? name : null;
        if (from && to && (from.x !== to.x || from.y !== to.y)) {
          const missile = known || (fire ? 'fire_ball' : /pebble|stone|sling|rock/.test(name) ? 'fx_pebble' : 'fx_dagger');
          this.effects.shot(missile, { x: from.x, y: from.y - g.size * 0.2 }, to, now, g.size, fire ? 9 : 12, (p, t) => {
            if (fire) {
              this.effects.at('fire_explode', p.x, p.y, t, g.size, 0, 1.4);
              this.effects.at('fire_ember', p.x, p.y, t + 120, g.size);
            } else this.effects.at('fx_hit', p.x, p.y, t, g.size);
          });
        } else if (to || from) {
          const p = (to || from)!;
          const name2 = known || (fire ? 'fire_explode' : /slash|melee|cut/.test(name) ? 'fx_scoop' : /crit/.test(name) ? 'fx_crit' : 'fx_hit');
          this.effects.at(name2, p.x, p.y, now, g.size, 0, name2 === 'fire_explode' ? 1.4 : 1);
          if (name2 === 'fire_explode') this.effects.at('fire_ember', p.x, p.y, now + 120, g.size);
        }
        return;
      }
      case 'ping': {
        const x = Number.isInteger(e.x) && Number.isInteger(e.y) ? e.x + 0.5 : e.x, y = Number.isInteger(e.x) && Number.isInteger(e.y) ? e.y + 0.5 : e.y;
        this.effects.ping(g.offsetX + x * g.size, g.offsetY + y * g.size, e.who, now);
        return;
      }
      case 'turn':
        this.effects.flash(t('map.turn', { name: e.name }), now);
        return;
    }
  }

  /* ------------------------------------------------------------------- frame */

  private tick() {
    if (this.dead) return;
    const now = performance.now(), g = this.grid;
    this.world.scale.set(this.zoom);
    // zoomed out: pixel sprites drawn smaller than 1:1 go smooth (nearest drops pixels and flickers),
    // and the grid fades out before its lines turn into moire
    this.kit.smooth((this.zoom * g.size) / 40 < 1);
    this.gridG.alpha = Math.max(0, Math.min(1, (this.zoom * g.size - 14) / 26));
    this.world.position.set(Math.round(this.panX), Math.round(this.panY));
    this.wasdStep(now);
    for (const v of this.tokens.values()) v.tick(now, g, this.kit);
    if (this.p.aim?.kind === 'token' && this.ptr.inside) this.drawPointer(); // targets may be walking
    this.effects.tick(now, g.size, this.toScreen, this.app.screen.width, this.app.screen.height);
  }
}
