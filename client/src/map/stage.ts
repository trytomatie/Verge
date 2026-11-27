// The map renderer behind <MapView>: one Pixi application, a camera (pan/zoom), the map image and grid,
// tokens (diffed by id), movement range, dragging and WASD, aiming, and animations from game events.
import { Application, CanvasSource, Container, Graphics, ImageSource, Rectangle, Sprite, Text, Texture } from 'pixi.js';
import { hasRaceTrait } from '../../../shared/races.ts';
import { errorText, t } from '../../../shared/i18n/index.ts';
import type { GameEvent } from '../../../shared/protocol.ts';
import type { Character, GameState, Id, Scene, Token } from '../../../shared/types.ts';
import { holderOf } from '../../../shared/hotbar.ts';
import { type MapViewProps, NPC_DRAG } from './api.ts';
import { camEase, camNeeded, drawIn, dustDue, eventTokens, HITSTOP_MS, missileFor, normAnim, releaseAt, shake } from './anim.ts';
import { juiceFull } from '../juice.ts';
import { areaSquares, facingTo, fitStep, gapFeet, key, stepFrom, zoomSteps, type Sq } from './geometry.ts';
import { crowd, objectCells, reachable, segmentClear } from '../../../shared/collision.ts';
import { crawlCost, moveSpeed } from '../../../shared/spells.ts';
import { doorAt } from '../../../shared/doors.ts';
import { drawDoors } from './doors.ts';
import { AreaLayer } from './areas.ts';
import { cellFeet, isFine, nearFt, perSquare, unitPx } from '../../../shared/grid.ts';
import { Effects } from './effects.ts';
import { castFx, spellFxOf, type SpellFx } from './spellfx.ts';
import { spriteKit } from './sprites.ts';
import { isDown, TokenView, VEC, type Grid } from './tokens.ts';
import { addPostFx } from './post.ts';
import { DrawLayer } from './drawings.ts';
import { ZoneLayer } from './zones.ts';
import { SurfaceLayer } from './surfaces.ts';
import { WallShape } from './wallshape.ts';
import { overPieces, type OverPiece } from './overpieces.ts';
import { onPreview, previewAs, VisionLayer, visionToDraw } from './vision.ts';
import { collisionShown, onCollision, showCollision } from './showCollision.ts';
import { emoteGrid, isEmote, PALETTE as EMOTE_PALETTE } from '../audio/emotes.ts';
import { blipLetter, tokenVoice } from '../audio/voice.ts';
import { cue, setSpace } from '../audio/bank.ts';
import { animCue, armoredOf, damageCues, elementOf, onView, placeOf, spaceOf, surfaceOf, turnCue, type CueName, type Element, type HitBy, type Space } from '../audio/cues.ts';

type Drag =
  | { kind: 'maybe'; target: Id | null; sx: number; sy: number }
  | { kind: 'pan'; sx: number; sy: number; px: number; py: number }
  | { kind: 'token'; id: Id; sq: Sq; ghost: Container }
  | { kind: 'brush'; painted: Set<string> };

type P = { x: number; y: number };
const DRAG_PX = 5;
const STRIKE_MS = 110; // an attack's wind-up before the hit lands (the slash effect starts here too)
const FONT = '"Trebuchet MS", system-ui, sans-serif';
const WASD: Record<string, [number, number]> = { w: [0, -1], arrowup: [0, -1], s: [0, 1], arrowdown: [0, 1], a: [-1, 0], arrowleft: [-1, 0], d: [1, 0], arrowright: [1, 0] };
const RUN_PACE = 2; // Shift: running covers ground twice as fast (out of a fight; in one it is only the look)
const GROUND_FX = new Set(['staff_flowers', 'staff_thunder']); // sheets drawn standing on the ground: bottom edge on the point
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
  // the map's optional overlay (Scene.map.over): wall tops cut from the map, in square-sized pieces sorted with the
  // tokens (overpieces.ts), so a character behind a wall is partly hidden and one in front is not. A piece is hidden
  // where the viewer sees nothing (fog, unseen darkness).
  private overUrl = '';
  private overTex: Texture | null = null;
  private overAlpha: { a: Uint8Array; w: number; h: number } | null = null;
  private overPieces: { s: Sprite; p: OverPiece }[] = [];
  private overGrid = '';
  private overSig = '';
  private wallG = new Graphics(); // the DM's wall tint, above the overlay so walls under rock tops show too
  private brushG = new Graphics(); // the painting brush's reticle: the squares a stroke would cover
  private gridG = new Graphics();
  private groundG = new Graphics(); // movement range
  private fogG = new Graphics(); // fog of war (players: opaque; the DM: see-through) and, for the DM, walls
  private vision = new VisionLayer(); // darkness, line of sight, explored memory (vision.ts)
  private fogSig = '';
  private doorG = new Graphics(); // doors (doors.ts), for everyone, over the darkness
  private doorSig = '';
  private aimG = new Graphics();
  private pathG = new Graphics(); // the planned path to the hovered reachable square, drawing itself in
  private path: { sig: string; pts: P[]; t0: number } | null = null;
  private reachPath = new Map<string, () => Sq[]>(); // "x,y" -> its path (from reachable), my token's turn only
  private camGo: { x0: number; y0: number; x1: number; y1: number; t0: number } | null = null; // easing to the acting token
  private shakeJ = { t0: -1e9, dur: 0, amp: 0 }; // screen shake (crits), screen px
  private tokenLayer = new Container({ sortableChildren: true });
  private effects = new Effects(this.kit);
  private zonesL = new ZoneLayer(); // spell areas that stay (Scene.zones)
  private surfL = new SurfaceLayer(); // fire, water, ice, grease, oil, acid, steam on the ground (Scene.surfaces)
  private areasL = new AreaLayer(); // named areas (Scene.areas), the DM only
  private drawL = new DrawLayer({ grid: () => this.grid, zoom: () => this.zoom, toWorld: (x, y) => this.toWorld(x, y), toScreen: (x, y) => this.toScreen(x, y), props: () => this.p, canvas: () => this.app.canvas });
  private wallT = new WallShape({ brush: () => this.p.brush, grid: () => this.grid, commit: cells => this.p.onBrush?.(cells) }); // the wall line / box tool
  private overlay = new Container();
  private label: Text; // pointer label: feet, aim hint
  private tokens = new Map<Id, TokenView>();
  private sceneId = '';
  private mapUrl = '';
  private mapTex: Texture | null = null; // the map picture: this stage's own texture, freed when the map changes
  private camSnap = true; // the stream camera jumps to its target (a new scene, a new scale) instead of panning
  private gridSig = '';
  private zoom = 1;
  private zoomTo = 1; // the step the zoom is easing to
  private zoomAt: { sx: number; sy: number; x: number; y: number } | null = null; // the point kept under the wheel
  private wheelAcc = 0;
  private lastTick = 0;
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
  private wasd: { x: number; y: number; last: number; sent: number; sx: number; sy: number; slid?: boolean } | null = null;
  private shift = false; // Shift held: WASD runs
  private wasdRefused = false; // the server refused a WASD step: key repeats don't restart the walk
  private pending: { id: Id; ghost: Container } | null = null;
  private reach = new Map<string, number>(); // "x,y" -> feet, my token's turn only
  private reachSig = '';
  private picked: Id[] = [];
  private aimRef: unknown = null;
  private dead = false;
  private queue: { at: number; e: GameEvent }[] = []; // events waiting for a walk to finish (see event())
  private heldTill = new Map<Id, number>();
  private shown = new Map<Id, Character | undefined>(); // the character state each token last showed (see update)
  private holding = (id: Id, now: number) => (this.heldTill.get(id) ?? 0) > now || this.queue.some(q => eventTokens(q.e).includes(id));
  private incoming = new Map<Id, number>(); // token -> when a spell on its way hits it
  private lastCast: { from?: Id; t: number; n: number } | null = null;
  private areaLand: { at: number; now: number } | null = null; // an area spell just cast: its damage numbers wait for this
  // sounds (audio/bank.ts): what each target was last attacked with, the doors' open state, the scene's room
  private hitBy = new Map<Id, { by: HitBy; t: number; from: Id }>();
  private doorsOpen = new Map<Id, boolean>();
  private doorScene = '';
  private room: Space = 'indoor';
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
      // where a token is drawn this frame and which sprite cell it shows (frame-by-frame checks)
      token: (id: Id) => {
        const v = this.tokens.get(id);
        return v && { x: v.root.x, y: v.root.y, dx: v.dx, dy: v.dy, facing: v.facing, cell: v.cell?.join(',') ?? '', zoom: this.zoom, lifting: v.lifting };
      },
      collision: () => this.wallG.visible, // the DM's wall / low furniture overlay is drawn (Show collision)
      bubbles: () => this.effects.bubbleRows(), // the speech bubbles' rows: spoken words and stage directions
      // the dev review tool (client/src/review/): what is under a page point, the selection, and a fresh frame
      canvas: app.canvas,
      at: (clientX: number, clientY: number) => {
        const { sx, sy } = this.local({ clientX, clientY });
        return { square: this.sqAt(sx, sy), token: this.tokenAt(sx, sy)?.id ?? null };
      },
      sel: () => ({ selected: this.p.selected ?? null, myToken: this.p.myToken ?? null }),
      frame: () => (app.render(), app.canvas), // read it in the same task: the drawing buffer is cleared after
      // leak checks (the stream page runs for hours): textures on the GPU and display objects on the stage
      stats: () => {
        const count = (c: Container): number => 1 + c.children.reduce((n, ch) => n + count(ch as Container), 0);
        return { textures: (app.renderer.texture as unknown as { managedTextures?: unknown[] }).managedTextures?.length ?? -1, objects: count(app.stage), tokens: this.tokens.size };
      },
    };
    const gl = (app.renderer as unknown as { gl?: WebGLRenderingContext }).gl;
    if (gl) this.maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE) || 4096;
    app.canvas.style.display = 'block';
    app.canvas.style.touchAction = 'none';
    // the narration banner goes under the screen's top HUD (`.hud-top`: turn order, plaque, shop prompt),
    // which is HTML on top of the canvas and hid the banner's lines
    this.effects.bannerTop = () => {
      const hud = document.querySelector('.hud-top')?.getBoundingClientRect();
      return hud && hud.height ? Math.max(14, hud.bottom - app.canvas.getBoundingClientRect().top + 8) : 14;
    };
    this.host.appendChild(app.canvas);
    this.off.push(onPreview(() => this.update()));
    this.off.push(onCollision(() => this.update()));
    this.world.addChild(this.mapSprite, this.gridG, this.surfL.root, this.zonesL.root, this.fogG, this.vision.root, this.doorG, this.areasL.root, this.groundG, this.pathG, this.aimG, this.drawL.world, this.tokenLayer, this.wallG, this.brushG, this.effects.world);
    this.overlay.addChild(this.drawL.screen, this.effects.screen, this.label);
    // bloom and grade on the map and its overlay; the speech bubbles go on top, clean, so they stay readable
    const scene = new Container();
    scene.addChild(this.world, this.overlay);
    app.stage.addChild(scene, this.effects.talk);
    const post = addPostFx(app, scene);
    app.ticker.add(() => (this.tick(), post()));
    this.ro = new ResizeObserver(() => {
      app.resize();
      if (!this.fitted) this.fit(); // laid out after the first fit
    });
    this.ro.observe(this.host);
    this.kit.ready.then(() => this.update(true));
    this.update();
    if (this.p.watch) return; // the stream page: no input at all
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
    // middle button pans (down): the browser's own middle-click auto-scroll and paste must not start
    on(c, 'mousedown', e => e.button === 1 && e.preventDefault());
    on(c, 'auxclick', e => e.button === 1 && e.preventDefault());
    // the DM drops an NPC from the library onto a square
    on(c, 'dragover', e => this.p.onDropNpc && e.dataTransfer?.types.includes(NPC_DRAG) && (e.preventDefault(), (e.dataTransfer.dropEffect = 'copy')));
    on(c, 'drop', e => {
      const id = e.dataTransfer?.getData(NPC_DRAG);
      if (!id || !this.p.onDropNpc) return;
      e.preventDefault();
      const { sx, sy } = this.local(e), [x, y] = this.sqAt(sx, sy), g = this.grid;
      if (x >= 0 && y >= 0 && x < g.cols && y < g.rows) this.p.onDropNpc(id, x, y, e.altKey || e.shiftKey);
    });
    // the wall line tool's Enter / Esc go first (capture), so Esc drops the line, not the brush
    on(window, 'keydown', e => !typing() && this.wallT.key(e, true) && (e.preventDefault(), e.stopImmediatePropagation(), this.drawPointer()), { capture: true });
    on(window, 'keyup', e => (this.wallT.key(e, false), this.drawPointer()));
    on(window, 'keydown', e => this.key(e, true));
    on(window, 'keyup', e => this.key(e, false));
  }

  destroy() {
    this.dead = true;
    this.off.forEach(f => f());
    this.ro?.disconnect();
    for (const v of this.tokens.values()) v.destroy();
    this.tokens.clear();
    this.drawL.destroy();
    this.zonesL.destroy();
    this.surfL.destroy();
    this.areasL.destroy();
    this.app.destroy(true, { children: true });
    this.mapTex?.destroy(true);
    this.mapTex = null;
    this.overTex?.destroy(true);
    this.overTex = null;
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
    return !!c && !!me.id && holderOf(this.state, c) === me.id; // their own PC and their battle extras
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
      this.camSnap = true;
      this.fit();
    }
    const url = sc.map?.url || '';
    if (url !== this.mapUrl) {
      this.mapUrl = url;
      this.loadMap(sc);
    }
    const over = sc.map?.over || '';
    if (over !== this.overUrl) {
      this.overUrl = over;
      void this.loadOver(sc);
    }
    const gs = JSON.stringify([g, sc.map?.w, sc.map?.h]);
    if (gs !== this.gridSig) {
      this.gridSig = gs;
      this.drawGrid(sc);
    }
    this.zonesL.update(sc, !!this.state.settings.surfaces); // spell zones: Spirit Guardians, Cloudkill drifting, Web, Darkness, Fog Cloud...
    this.surfL.update(sc, !!this.state.settings.surfaces); // surfaces on the ground (optional rule)
    const dm = this.p.me.role === 'dm';
    const fs = JSON.stringify([gs, dm, sc.fog?.revealed, dm && sc.walls, dm && sc.low, dm && sc.rough, dm && sc.doors?.map(d => d.cells), dm && objectCells(sc).sig]);
    if (fs !== this.fogSig) {
      this.fogSig = fs;
      this.drawFog(sc, dm);
    }
    const coll = dm && collisionShown(showCollision(), this.p.brush); // the DM's Show collision switch (showCollision.ts)
    this.wallG.visible = coll;
    const ds = JSON.stringify([gs, dm, coll, sc.doors, sc.walls?.length, Object.values(sc.tokens).filter(t => t.prop?.door).map(t => [t.x, t.y])]);
    if (ds !== this.doorSig) {
      this.doorSig = ds;
      drawDoors(this.doorG.clear(), sc, coll);
    }
    this.doorSounds(sc);
    this.room = spaceOf(sc, (this.state.audio?.ambience || []).map(x => x.src));
    setSpace(this.room);
    this.areasL.update(sc, dm); // named areas: a faint outline and the name, the DM only
    // darkness and line of sight (vision.ts): the player's vision, or the DM's "preview as" a PC
    const vis = visionToDraw(this.state, dm);
    this.vision.update(sc, vis, dm ? `dm:${previewAs() || ''}` : this.p.me.id || '', this.mapSprite.visible ? this.mapSprite.texture : null, dm);
    this.maskOver(sc, dm, vis);
    // tokens
    const showHp = !!this.state.combat;
    const cb = this.state.combat, turnId = cb ? cb.order[cb.turn]?.tokenId : undefined; // gets the turn marker
    const seen = new Set<Id>();
    for (const t of Object.values(sc.tokens)) {
      seen.add(t.id);
      // a token with events still queued (walk up, then the hit) keeps showing what it showed (HP bar,
      // down pose, conditions) until they have played: no dropping dead before the blow lands
      const held = this.holding(t.id, now) && this.shown.has(t.id);
      const c = held ? this.shown.get(t.id) : this.charOf(t);
      const was = this.shown.get(t.id);
      if (!held) this.shown.set(t.id, c);
      const d = { t, c, selected: this.p.selected === t.id, showHp: showHp || (!!c && c.sheet.hp.cur < c.sheet.hp.max) || (!!t.prop?.hp && t.prop.hp.cur < t.prop.hp.max), animMs: this.state.settings.animMs, turn: turnId === t.id };
      let v = this.tokens.get(t.id);
      const first = !v;
      if (!v) this.tokens.set(t.id, (v = new TokenView(this.tokenLayer, d)));
      v.update(d, g, this.kit, now, first || force);
      if (t.prop?.door) v.root.visible = !doorAt(sc, t.x, t.y)?.open; // an open door: the painted doorway shows
      if (!held && !first && was !== c) this.heard(t.id, v, was, c);
    }
    for (const [id, v] of this.tokens) if (!seen.has(id) && !this.holding(id, now)) v.destroy(), this.tokens.delete(id), this.shown.delete(id);
    // aim changed: start over
    if (this.p.aim !== this.aimRef) {
      this.aimRef = this.p.aim;
      this.picked = [];
    }
    this.drawL.sync(sc);
    this.computeReach();
    this.drawPointer();
  }

  /** Loads the map picture into a texture of this stage's own (not the shared Assets cache), so the one before it
   *  is freed on a scene switch: the stream page runs for hours through many scenes. */
  private async loadMap(sc: Scene) {
    const url = sc.map?.url;
    this.mapSprite.visible = false;
    const old = this.mapTex;
    this.mapTex = null;
    if (old) {
      this.mapSprite.texture = Texture.EMPTY;
      setTimeout(() => old.destroy(true), 500); // once no draw call holds it
    }
    if (!url) return;
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      if (this.dead || this.mapUrl !== url) return;
      const w = img.naturalWidth, h = img.naturalHeight;
      let tex: Texture;
      // phones: a map bigger than the GPU allows gets scaled down once
      if (w > this.maxTex || h > this.maxTex) {
        const k = this.maxTex / Math.max(w, h);
        const cv = document.createElement('canvas');
        cv.width = Math.floor(w * k);
        cv.height = Math.floor(h * k);
        cv.getContext('2d')!.drawImage(img, 0, 0, cv.width, cv.height);
        tex = new Texture({ source: new CanvasSource({ resource: cv, scaleMode: 'linear' }) });
      } else tex = new Texture({ source: new ImageSource({ resource: img, scaleMode: 'linear' }) }); // a painting: smooth is fine
      // mipmaps: without them a big map shimmers (aliasing) when zoomed out
      tex.source.autoGenerateMipmaps = true;
      tex.source.mipmapFilter = 'linear';
      tex.source.updateMipmaps();
      this.mapTex = tex;
      this.mapSprite.texture = tex;
      this.mapSprite.width = sc.map!.w;
      this.mapSprite.height = sc.map!.h;
      this.mapSprite.visible = true;
      this.update(); // the darkness overlay's grey copy of the map follows the new picture
    } catch (err) {
      console.warn('[map] could not load', url, err);
    }
  }

  /** Loads the overlay picture (Scene.map.over), sized like the map; freed on a switch like the map. */
  private async loadOver(sc: Scene) {
    const url = sc.map?.over;
    this.dropOverPieces();
    const old = this.overTex;
    this.overTex = null;
    this.overAlpha = null;
    if (old) setTimeout(() => old.destroy(true), 500);
    if (!url) return;
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      if (this.dead || this.overUrl !== url) return;
      const w = img.naturalWidth, h = img.naturalHeight;
      const cv = document.createElement('canvas');
      cv.width = w;
      cv.height = h;
      const cx = cv.getContext('2d', { willReadFrequently: true })!;
      cx.drawImage(img, 0, 0);
      const rgba = cx.getImageData(0, 0, w, h).data, a = new Uint8Array(w * h);
      for (let i = 0; i < a.length; i++) a[i] = rgba[i * 4 + 3];
      this.overAlpha = { a, w, h };
      this.overTex = new Texture({ source: new ImageSource({ resource: img, scaleMode: 'nearest' }) });
      this.overGrid = '';
      this.update(); // maskOver builds the pieces
    } catch (err) {
      console.warn('[map] could not load', url, err);
    }
  }

  /** The overlay shows only on squares the viewer sees: not under the players' fog, not where their vision has
   *  nothing (digit 0). The DM sees it everywhere unless previewing a PC's vision. */
  private maskOver(sc: Scene, dm: boolean, vis: Uint8Array | null) {
    if (!sc.map?.over || !this.overTex || !this.overAlpha) return;
    const gs = JSON.stringify(sc.grid);
    if (gs !== this.overGrid) {
      // (re)cut the pieces: a new picture or a changed grid
      this.dropOverPieces();
      this.overGrid = gs;
      this.overSig = '';
      const { a, w, h } = this.overAlpha, src = this.overTex.source;
      for (const p of overPieces(a, w, h, sc.grid)) {
        const s = new Sprite(new Texture({ source: src, frame: new Rectangle(p.x, p.y, p.w, p.h) }));
        s.position.set(p.x, p.y);
        s.zIndex = p.z;
        this.tokenLayer.addChild(s);
        this.overPieces.push({ s, p });
      }
    }
    const fog = sc.fog && !dm ? sc.fog.revealed : null;
    const sig = [sc.id, gs, fog ? fog.join(';') : '-', vis ? vis.join('') : '-'].join('|');
    if (sig === this.overSig) return;
    this.overSig = sig;
    const { cols, rows } = sc.grid;
    const open = fog ? new Set(fog) : null;
    for (const { s, p } of this.overPieces) {
      const [x, y] = p.cell, inside = x >= 0 && y >= 0 && x < cols && y < rows;
      s.visible = (!open || open.has(`${x},${y}`)) && (!vis || (inside && vis[y * cols + x] > 0));
    }
  }

  private dropOverPieces() {
    for (const { s } of this.overPieces) s.destroy({ texture: true, textureSource: false }); // the shared picture stays (loadOver frees it)
    this.overPieces = [];
    this.overGrid = '';
  }

  private drawGrid(sc: Scene) {
    const { size, offsetX: ox, offsetY: oy, cols, rows } = sc.grid;
    const W = cols * size, H = rows * size;
    this.gridG.clear();
    if (!sc.map) this.gridG.rect(ox, oy, W, H).fill(0x262c38);
    // fine scenes (1 ft cells): no lines per cell, only a faint 5 ft line
    const k = perSquare(sc.grid);
    for (let c = 0; c <= cols; c += k) this.gridG.moveTo(ox + c * size, oy).lineTo(ox + c * size, oy + H);
    for (let r = 0; r <= rows; r += k) this.gridG.moveTo(ox, oy + r * size).lineTo(ox + W, oy + r * size);
    this.gridG.stroke({ width: 1, color: 0xffffff, alpha: (sc.map ? 0.13 : 0.08) * (k > 1 ? 0.6 : 1), pixelLine: true });
  }

  /** Fog: players get dark, opaque squares (their PCs stand on top; NPCs under it aren't sent at all); the
   *  DM sees through it. The DM also sees the walls (blocked squares) as red-tinted squares. */
  private drawFog(sc: Scene, dm: boolean) {
    const { size, offsetX: ox, offsetY: oy, cols, rows } = sc.grid;
    const f = this.fogG.clear(), w = this.wallG.clear();
    if (sc.fog) {
      const open = new Set(sc.fog.revealed);
      for (let y = 0; y < rows; y++)
        for (let x = 0; x < cols; x++) {
          if (open.has(`${x},${y}`)) continue;
          let n = 1; // a run of fogged squares in this row: one rect
          while (x + n < cols && !open.has(`${x + n},${y}`)) n++;
          f.rect(ox + x * size, oy + y * size, n * size, size);
          x += n - 1;
        }
      f.fill(dm ? { color: 0x0a1028, alpha: 0.55 } : { color: 0x07080c, alpha: 1 });
    }
    const obj = dm ? objectCells(sc) : null;
    if (dm && (sc.walls?.length || obj?.sig || sc.rough?.length)) {
      // walls and full map objects red, low furniture (Scene.low, low map objects: no sight block) teal
      const low = new Set([...(sc.low || []), ...(obj?.low || [])]);
      for (const d of sc.doors || []) for (const k of d.cells) low.add(k); // a door overrides the wall under it (drawn by doors.ts)
      // fine scenes (1 ft cells): runs of cells as one rect and no line per cell (it read as graph paper)
      const fine = isFine(sc.grid);
      const squares = (list: string[], fill: number, line: number) => {
        if (!list.length) return;
        if (fine) {
          const on = new Set(list);
          for (let y = 0; y < rows; y++)
            for (let x = 0; x < cols; x++) {
              if (!on.has(`${x},${y}`)) continue;
              let n = 1;
              while (x + n < cols && on.has(`${x + n},${y}`)) n++;
              w.rect(ox + x * size, oy + y * size, n * size, size);
              x += n - 1;
            }
          w.fill({ color: fill, alpha: 0.3 });
          return;
        }
        for (const k of list) {
          const [x, y] = k.split(',').map(Number);
          w.rect(ox + x * size, oy + y * size, size, size);
        }
        w.fill({ color: fill, alpha: 0.22 }).stroke({ width: 1, color: line, alpha: 0.45, pixelLine: true });
      };
      squares([...(sc.walls || []), ...(obj?.full || [])].filter(k => !low.has(k)), 0xd04040, 0xff7a7a);
      squares([...(sc.low || []), ...(obj?.low || [])].filter(k => !doorAt(sc, ...(k.split(',').map(Number) as [number, number]))), 0x30b0a0, 0x7ae0d4);
      squares(sc.rough || [], 0xc89030, 0xf0c060); // difficult terrain the DM painted (amber)
    }
  }

  /** The brush's footprint under the pointer, above the tokens and a map's overlay (rock tops hid it there): the
   *  squares one dab covers (the brush's colour on a dark edge), the whole 5 ft square for the tile collision tool.
   *  Not for the line / box shapes, which preview their own cells. */
  private drawBrushReticle(sx: number, sy: number) {
    const g = this.brushG.clear(), b = this.p.brush;
    if (!b || b.shape) return;
    const { size, offsetX: ox, offsetY: oy, cols, rows } = this.grid;
    let [x, y] = this.sqAt(sx, sy), n = b.size;
    if (x < 0 || y < 0 || x >= cols || y >= rows) return;
    if (b.mode === 'kit') {
      const F = perSquare(this.grid);
      x = Math.floor(x / F) * F;
      y = Math.floor(y / F) * F;
      n = F;
    } else {
      const r = Math.floor(n / 2);
      x -= r;
      y -= r;
    }
    const col = { reveal: 0xfde68a, hide: 0x8ea0e0, wall: 0xef4444, low: 0x46c8be, rough: 0xf0c060, erase: 0xd1d5db, spawn: 0x86efac, light: 0xffc44d, door: 0xd08a3c, surface: 0x60a5fa, area: 0xc4b5fd, kit: 0xf2c058 }[b.mode];
    g.rect(ox + x * size, oy + y * size, n * size, n * size).stroke({ width: 4, color: 0x000000, alpha: 0.55, pixelLine: false });
    g.rect(ox + x * size, oy + y * size, n * size, n * size).stroke({ width: 2, color: col, alpha: 0.95, pixelLine: false });
  }

  /** The squares a brush of `size` covers around a square, inside the grid. */
  private brushSquares(x: number, y: number, size: number) {
    const g = this.grid, r = Math.floor(size / 2), out: string[] = [];
    for (let j = y - r; j <= y + r; j++) for (let i = x - r; i <= x + r; i++) if (i >= 0 && j >= 0 && i < g.cols && j < g.rows) out.push(key(i, j));
    return out;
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
      left = moveSpeed(c) - (eco?.moved || 0); // the server's speed (Haste, Dash, grappled...); crawling (prone) is reachable()'s crawl
    }
    const sig = t && left >= 0 ? JSON.stringify([t.x, t.y, t.size, left, sc!.grid, Object.values(sc!.tokens).map(o => [o.x, o.y, o.size, this.charOf(o)?.side]), sc!.doors?.map(d => d.open), sc!.difficult, c?.conditions.includes('prone')]) : ''; // rough ground and crawling change the costs
    if (sig === this.reachSig) return;
    this.reachSig = sig;
    this.reach.clear();
    this.reachPath.clear();
    this.path = null;
    this.pathG.clear();
    this.groundG.clear();
    if (!sig || !t || !sc) return;
    const g = sc.grid, size = t.size || 1;
    // where the token can end its move: around the walls and enemies (shared/collision.ts crowd, the server's rule), not on others
    const others = Object.values(sc.tokens).filter(o => o.id !== t.id && !o.loot && !o.prop && !isDown(this.charOf(o)));
    const near = crowd({ x: t.x, y: t.y, size, side: c?.side, nimble: !!c && hasRaceTrait(c.sheet, 'halfling_nimbleness') }, others.map(o => ({ x: o.x, y: o.y, size: o.size || 1, side: this.charOf(o)?.side })), perSquare(sc.grid));
    const overlaps = near.taken;
    const fine = isFine(g), gap = fine ? 0 : 1;
    const ends = new Set<string>();
    for (const p of reachable(sc, t, size, left, near.occupied, crawlCost(c!) > 1)) {
      if ((p.x === t.x && p.y === t.y) || overlaps(p.x, p.y)) continue;
      this.reach.set(key(p.x, p.y), p.ft);
      this.reachPath.set(key(p.x, p.y), p.path);
      // the area the token's middle can reach (fine scenes: the cell under its centre, so the patch is round)
      const m = fine ? Math.floor(size / 2) : 0;
      ends.add(key(p.x + m, p.y + m));
      if (!fine) this.groundG.rect(g.offsetX + p.x * g.size + gap, g.offsetY + p.y * g.size + gap, g.size - 2 * gap, g.size - 2 * gap);
    }
    if (fine) // one rect per run of cells in a row
      for (let y = 0; y < g.rows; y++)
        for (let x = 0; x < g.cols; x++) {
          if (!ends.has(key(x, y))) continue;
          let n = 1;
          while (ends.has(key(x + n, y))) n++;
          this.groundG.rect(g.offsetX + x * g.size, g.offsetY + y * g.size, n * g.size, g.size);
          x += n;
        }
    this.groundG.fill({ color: 0x93c5fd, alpha: 0.14 });
  }

  /* ----------------------------------------------------------------- camera */

  private worldSize() {
    const sc = this.scene, g = this.grid;
    return { w: sc?.map?.w || g.offsetX + g.cols * g.size, h: sc?.map?.h || g.offsetY + g.rows * g.size };
  }
  // Pixel-perfect zoom: the camera rests on steps where one sprite pixel (token width / 40) is a whole number
  // of device pixels (see zoomSteps); the wheel animates between steps. Below 1:1 sprites go smooth.
  private get res() { return this.app.renderer?.resolution || 1; }
  // a sprite is 40 px per 5 ft (one square, or 5 cells on a fine scene: shared/grid.ts unitPx)
  private get unit() { return unitPx(this.grid); }
  private spx(z: number) { return (z * this.unit * this.res) / 40; } // device px per sprite px
  private zoomOf(s: number) { return (40 * s) / (this.unit * this.res); }
  /** The top-left cell for token `v` when the pointer is on cell (x, y): the cell itself on 5 ft squares; on
   *  fine scenes the token is centred on the pointer's foot. */
  private cornerAt(v: { size: number }, x: number, y: number): Sq {
    if (!isFine(this.grid)) return [x, y];
    const m = Math.floor(v.size / 2), g = this.grid;
    return [Math.max(0, Math.min(g.cols - v.size, x - m)), Math.max(0, Math.min(g.rows - v.size, y - m))];
  }
  private steps() {
    const { w, h } = this.worldSize();
    const fitS = this.spx(Math.min(this.app.screen.width / w, this.app.screen.height / h) * 0.96 || 1);
    return { fitS, steps: zoomSteps(fitS * 0.5, Math.max(fitS, 10 * this.res)) }; // up to 400 css px per square
  }
  private fit() {
    const { w, h } = this.worldSize();
    const W = this.app.screen.width, H = this.app.screen.height;
    this.fitted = W > 0 && H > 0;
    const { fitS, steps } = this.steps();
    this.zoom = this.zoomTo = this.zoomOf(fitStep(steps, fitS));
    this.zoomAt = null;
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
  /** The token under a screen point (its square plus the sprite's head above it): a living one before a body lying
   *  there (an enemy standing on a corpse is the one you click), then the topmost. */
  /** A map object (not a door) on the square under the pointer: one a player can push, pull or break. */
  private objectAt(sx: number, sy: number): TokenView | null {
    const [x, y] = this.sqAt(sx, sy);
    for (const v of this.tokens.values()) {
      const p = v.data?.t.prop;
      if (p && !p.door && (p.movable || p.hp) && x >= v.x && x < v.x + v.size && y >= v.y && y < v.y + v.size) return v;
    }
    return null;
  }

  private tokenAt(sx: number, sy: number): TokenView | null {
    const g = this.grid, w = this.toWorld(sx, sy);
    let best: TokenView | null = null;
    const dm = this.p.me.role === 'dm';
    for (const v of this.tokens.values()) {
      // map objects: the DM picks them to move them; for players they are scenery (clicks reach the door below)
      const prop = v.data?.t.prop;
      if (prop && (prop.door || !dm)) continue;
      const left = g.offsetX + v.dx * g.size, top = g.offsetY + v.dy * g.size, u = v.size * g.size;
      if (w.x >= left && w.x < left + u && w.y >= top - (v.info ? u * 0.35 : 0) && w.y < top + u && (!best || (best.down && !v.down) || (best.down === v.down && v.root.zIndex > best.root.zIndex))) best = v;
    }
    return best;
  }

  private wheel(e: WheelEvent) {
    e.preventDefault();
    // one step per mouse notch; small trackpad deltas add up to a step
    const d = e.deltaY * (e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 300 : 1);
    this.wheelAcc = Math.abs(d) >= 50 ? d : this.wheelAcc + d;
    if (Math.abs(this.wheelAcc) < 50) return;
    const dir = this.wheelAcc < 0 ? 1 : -1;
    this.wheelAcc = 0;
    const { sx, sy } = this.local(e);
    this.camGo = null;
    this.zoomTo = this.zoomOf(stepFrom(this.steps().steps, this.spx(this.zoomTo), dir));
    this.zoomAt = { sx, sy, ...this.toWorld(sx, sy) };
  }

  /** Per frame: ease the zoom toward its step around the wheel point, landing exactly on it. */
  private zoomStep(dt: number) {
    const a = this.zoomAt;
    if (!a || this.zoom === this.zoomTo) return;
    const r = Math.log(this.zoomTo / this.zoom);
    this.zoom = Math.abs(r) < 0.01 ? this.zoomTo : this.zoom * Math.exp(r * Math.min(1, dt / 70));
    this.panX = a.sx - a.x * this.zoom;
    this.panY = a.sy - a.y * this.zoom;
    if (this.zoom === this.zoomTo) this.zoomAt = null;
    this.drawPointer();
  }

  /** The stream camera (MapViewProps.watch): a fixed whole-number pixel scale, the followed tokens' middle (as
   *  drawn, so it rides along their walks) eased into the screen's middle; the map's edges stay at the screen's
   *  edges, and a map smaller than the screen sits in the middle. */
  private followCam(dt: number) {
    const w = this.p.watch;
    if (!w) return;
    const z = this.zoomOf(Math.max(1, Math.round(w.scale) || 1));
    if (this.zoom !== z) (this.zoom = this.zoomTo = z), (this.camSnap = true);
    this.zoomAt = null;
    const g = this.grid, W = this.app.screen.width, H = this.app.screen.height, { w: mw, h: mh } = this.worldSize();
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const id of w.follow) {
      const v = this.tokens.get(id);
      if (!v) continue;
      x0 = Math.min(x0, v.dx), y0 = Math.min(y0, v.dy), x1 = Math.max(x1, v.dx + v.size), y1 = Math.max(y1, v.dy + v.size);
    }
    const found = x0 !== Infinity;
    const tx = found ? g.offsetX + ((x0 + x1) / 2) * g.size : mw / 2, ty = found ? g.offsetY + ((y0 + y1) / 2) * g.size : mh / 2;
    // along one axis: a map that fits sits in the middle; else the target in the middle of the free band, the
    // map's edges no further in than the band's edges (panels at the top and bottom don't hide its last rows)
    const fitAxis = (screen: number, world: number, at: number, a = 0, b = 0) =>
      world * z <= screen ? (screen - world * z) / 2 : Math.min(a, Math.max(screen - b - world * z, (a + screen - b) / 2 - at * z));
    const px = fitAxis(W, mw, tx), py = fitAxis(H, mh, ty, w.top || 0, w.bottom || 0);
    if (this.camSnap) {
      this.panX = px;
      this.panY = py;
      this.camSnap = !found; // keep jumping until a followed token is there
      return;
    }
    const k = 1 - Math.exp(-dt / 450); // eased: about a second to settle on a new target
    this.panX += (px - this.panX) * k;
    this.panY += (py - this.panY) * k;
  }

  /* ------------------------------------------------------------------ input */

  private down(e: PointerEvent) {
    const { sx, sy } = this.local(e);
    this.camGo = null; // the viewer's hand beats the turn's camera ease
    this.app.canvas.setPointerCapture?.(e.pointerId);
    if (e.button === 1 || (e.button === 0 && this.space)) {
      e.preventDefault();
      this.drag = { kind: 'pan', sx, sy, px: this.panX, py: this.panY };
      return;
    }
    if (e.button === 2) return this.rightClick(e, sx, sy);
    if (e.button !== 0) return;
    if (!this.p.aim && this.drawL.down(sx, sy, e)) return;
    if (!this.p.aim && this.wallT.down(this.sqAt(sx, sy), e)) return this.drawPointer();
    if (this.p.brush && !this.p.aim) {
      this.drag = { kind: 'brush', painted: new Set() };
      return this.move(e);
    }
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
    if (this.drawL.move(sx, sy, e)) return;
    this.wallT.move(this.sqAt(sx, sy), e);
    const d = this.drag;
    if (d?.kind === 'maybe' && Math.hypot(sx - d.sx, sy - d.sy) > DRAG_PX) {
      if (d.target && !this.p.aim && this.canControl(d.target) && !this.pending) this.startTokenDrag(d.target);
      else this.drag = { kind: 'pan', sx: d.sx, sy: d.sy, px: this.panX, py: this.panY };
    }
    const d2 = this.drag;
    if (d2?.kind === 'brush' && this.p.brush) {
      const [x, y] = this.sqAt(sx, sy);
      for (const k of this.brushSquares(x, y, this.p.brush.size)) d2.painted.add(k);
    } else if (d2?.kind === 'pan') {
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
    if (this.drawL.up(0, 0, e)) return;
    if (this.wallT.up((l => this.sqAt(l.sx, l.sy))(this.local(e)), e)) return this.drawPointer();
    const d = this.drag;
    this.drag = null;
    if (!d) return;
    if (d.kind === 'token') return this.dropToken(d);
    if (d.kind === 'brush') {
      if (d.painted.size) this.p.onBrush?.([...d.painted]);
      return this.drawPointer();
    }
    if (d.kind !== 'maybe' || e.button !== 0) return;
    const { aim } = this.p;
    if (aim) return this.aimClick();
    // click on a door: open / close it (players: their PC must stand within 5 ft, the engine checks)
    const door = !d.target && this.doorUnder(d.sx, d.sy);
    if (door) return void this.toggleDoor(door);
    // click on an empty square: walk there (players: their token; the DM: the selected token)
    const mover = this.p.myToken ?? this.p.selected ?? undefined;
    if (!d.target && mover && this.canControl(mover) && !this.pending) return void this.clickMove(mover, d.sx, d.sy, e.shiftKey);
    this.p.onSelect?.(d.target);
  }

  private async clickMove(id: Id, sx: number, sy: number, run = false) {
    const v = this.tokens.get(id), g = this.grid, w = this.toWorld(sx, sy);
    if (!v) return;
    const cx = Math.floor((w.x - g.offsetX) / g.size), cy = Math.floor((w.y - g.offsetY) / g.size);
    if (cx < 0 || cy < 0 || cx >= g.cols || cy >= g.rows) return;
    const [x, y] = this.cornerAt(v, cx, cy);
    if (x < 0 || y < 0 || x + v.size > g.cols || y + v.size > g.rows || (x === v.x && y === v.y)) return;
    const r = await this.p.send({ type: 'move', token: id, x, y, ...(run ? { run: true } : {}) });
    if (!this.dead && !r.ok) this.error(id, errorText(r) || t('err.refused'));
  }

  /** The door on the cell under a screen point, if any. */
  private doorUnder(sx: number, sy: number) {
    const sc = this.scene;
    if (!sc?.doors?.length) return undefined;
    const [x, y] = this.sqAt(sx, sy);
    return doorAt(sc, x, y)?.id;
  }

  private async toggleDoor(id: Id) {
    const r = await this.p.send({ type: 'door', door: id });
    const mine = this.p.myToken;
    if (!this.dead && !r.ok && mine) this.error(mine, errorText(r) || t('err.refused'));
  }

  private cancelDrag() {
    this.drawL.cancel();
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
    this.shift = e.key === 'Shift' ? down : e.shiftKey;
    if (typing()) return;
    if (this.drawL.key(e, down)) return;
    if (e.key === ' ') {
      if (down && this.ptr.inside) e.preventDefault();
      this.space = down;
      return;
    }
    const dir = WASD[e.key.toLowerCase()];
    const fighting = !!this.p.myToken && !!this.state.combat?.order.some(o => o.tokenId === this.p.myToken);
    if (dir && this.p.myToken && !fighting && !this.p.aim &&!e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      if (down) { if (!(e.repeat && this.wasdRefused)) this.held.add(e.key.toLowerCase()); } // refused: held-down keys don't start again, a new press does
      else {
        this.held.delete(e.key.toLowerCase());
        if (!this.held.size) (this.wasdRefused = false), this.wasdFlush();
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
    // the first send after one interval too: a tiny first segment made observers step, stop, then walk
    // start where the token is drawn (pressed again right after a release, the server may not have the last bit yet)
    const v0 = this.tokens.get(id), x0 = v0 ? v0.dx : tok.x, y0 = v0 ? v0.dy : tok.y;
    const w = (this.wasd ??= { x: x0, y: y0, last: now, sent: now, sx: x0, sy: y0 });
    const per = this.state.settings.animMs || 280, dt = Math.min(100, now - w.last), g = this.grid, size = tok.size || 1;
    w.last = now;
    const ox = w.x, oy = w.y;
    const run = this.shift && !this.state.combat;
    const k = perSquare(g) * (run ? RUN_PACE : 1); // walking pace: a square (5 ft) per animMs, also on fine scenes; Shift runs
    const nx = Math.max(0, Math.min(g.cols - size, w.x + (vx / len) * (dt / per) * k));
    const ny = Math.max(0, Math.min(g.rows - size, w.y + (vy / len) * (dt / per) * k));
    // walls (and closed doors): the same straight-line check as the server; slide along a wall, else stand
    const sc = this.scene!, clear = (x: number, y: number) => segmentClear(sc, { x: ox, y: oy }, { x, y }, size);
    const slid = !clear(nx, ny);
    if (!slid) (w.x = nx), (w.y = ny);
    else if (nx !== ox && clear(nx, oy)) w.x = nx;
    else if (ny !== oy && clear(ox, ny)) w.y = ny;
    // our own token follows the keys at once; against the map edge it stands (no walking on the spot)
    const moved = w.x !== ox || w.y !== oy;
    if (moved || !dt) this.tokens.get(id)?.steerTo(w.x, w.y, moved ? w.x - ox : vx, moved ? w.y - oy : vy, now, this.shift);
    else this.tokens.get(id)?.steerStop(now);
    // starting or ending a slide bends the path: send the corner now, so each sent leg is a straight line the server accepts
    const corner = slid !== !!w.slid;
    w.slid = slid;
    if (corner) w.sent = 0; // due now, or as soon as the last send is answered
    if (now - w.sent >= WASD_SEND_MS && !this.keyBusy) this.wasdSend(id);
  }

  private wasdSend(id: Id) {
    const w = this.wasd;
    if (!w || (Math.abs(w.x - w.sx) < 0.01 && Math.abs(w.y - w.sy) < 0.01)) return;
    w.sent = performance.now();
    w.sx = w.x;
    w.sy = w.y;
    this.keyBusy = true;
    void this.p.send({ type: 'move', token: id, x: w.x, y: w.y, free: true, ...(this.shift ? { run: true } : {}) }).then(r => {
      this.keyBusy = false;
      if (r.ok || this.dead) return;
      this.error(id, errorText(r) || t('err.refused'));
      this.held.clear(); // refused (out of movement, not your turn): stop and snap back to the truth
      this.wasdRefused = true;
      this.wasd = null;
      this.tokens.get(id)?.steerEnd(this.state.settings.animMs || 280, performance.now());
    });
  }

  /** Keys released: send the last bit of the walk, then forget the target. */
  private wasdFlush() {
    const id = this.p.myToken;
    if (id && this.wasd) {
      this.tokens.get(id)?.steerStop(performance.now()); // stand still at once, not 150 ms later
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
    const speed = c ? moveSpeed(c) : 30;
    const walk = this.state.combat ? Math.max(0, speed - (eco?.moved || 0)) / (c ? crawlCost(c) : 1) : speed * 2;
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
    const squares = areaSquares({ shape: aim.shape, sizeFt: aim.sizeFt, widthFt: aim.widthFt, feet: g.feet, at, origin, dir: [dx, dy], cols: g.cols, rows: g.rows });
    const placed = aim.shape === 'circle' || aim.shape === 'cube' || aim.shape === 'wall';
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

  private rightClick(e: PointerEvent, sx: number, sy: number) {
    const aim = this.p.aim;
    if (!aim && this.wallT.cancel()) return this.drawPointer(); // right-click drops a wall line under way
    if (!aim) {
      // players click through map objects, but a right-click on one opens its menu (push, pull, attack)
      const v = this.tokenAt(sx, sy) || this.objectAt(sx, sy);
      const door = !v && this.p.onDoorMenu && !this.p.brush ? this.doorUnder(sx, sy) : undefined;
      if (v) this.p.onTokenMenu?.(v.id, e.clientX, e.clientY);
      else if (door) this.p.onDoorMenu!(door, e.clientX, e.clientY);
      else this.p.onGroundMenu?.();
      return;
    }
    if (aim.kind === 'token' && this.picked.length) this.p.onAim?.({ targets: [...this.picked] });
    else this.p.onAim?.(null);
  }

  /** Pointer-dependent drawing: aim cursor/template, range circle, feet labels. */
  private drawPointer() {
    if (this.dead) return;
    const g = this.grid, aim = this.p.aim, sc = this.scene;
    this.aimG.clear();
    if (this.ptr.inside && !aim) this.drawBrushReticle(this.ptr.sx, this.ptr.sy);
    else this.brushG.clear();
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
        if (v) reticle(v, 0xf97316, Math.max(3, this.unit * 0.06));
      }
      const v = this.ptr.inside ? this.tokenAt(this.ptr.sx, this.ptr.sy) : null;
      if (v) {
        const ok = this.aimTokenOk(v.id);
        reticle(v, ok ? 0xfde047 : 0xef4444, Math.max(2, this.unit * 0.045));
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
        } else if (aim.shape !== 'wall') { // a wall shows its squares only
          const [ux, uy] = a.dir, edge = (a.origin.size / 2) * g.size, len = L + edge;
          const half = aim.shape === 'cone' ? len * 0.5 : ((aim.widthFt || 5) / 2 / g.feet) * g.size; // a line is 5 ft wide unless it says
          const sx = cx + ux * edge, sy = cy + uy * edge, ex = cx + ux * len, ey = cy + uy * len;
          const s0 = aim.shape === 'cone' ? 0 : half;
          this.aimG.poly([sx - uy * s0, sy + ux * s0, ex - uy * half, ey + ux * half, ex + uy * half, ey - ux * half, sx + uy * s0, sy - ux * s0]);
        }
        this.aimG.stroke({ width: 2, color: col, pixelLine: true });
        text = a.ok ? aim.label : t('map.outOfRange', { label: aim.label });
      }
      this.app.canvas.style.cursor = 'crosshair';
    } else if (this.p.brush) {
      // the brush: what this drag painted so far, and the footprint under the pointer
      const b = this.p.brush, col = { reveal: 0xfde68a, hide: 0x1e2a5a, wall: 0xef4444, low: 0x46c8be, rough: 0xf0c060, erase: 0x9ca3af, spawn: 0x86efac, light: 0xffc44d, door: 0xd08a3c, surface: 0x60a5fa, area: 0xc4b5fd, kit: 0xf2c058 }[b.mode];
      const d = this.drag;
      if (d?.kind === 'brush') {
        for (const k of d.painted) square(...(k.split(',').map(Number) as [number, number]));
        this.aimG.fill({ color: col, alpha: 0.35 });
      }
      const runs = this.wallT.preview(); // the wall line / box: the cells it will fill
      if (runs.length) {
        for (const [x, y, w] of runs) this.aimG.rect(g.offsetX + x * g.size, g.offsetY + y * g.size, w * g.size, g.size);
        this.aimG.fill({ color: col, alpha: 0.35 });
        text = this.wallT.label();
      }
      // the footprint under the pointer: drawBrushReticle (above the tokens and a map's overlay)
      this.app.canvas.style.cursor = this.drag?.kind === 'pan' ? 'grabbing' : 'crosshair';
    } else this.app.canvas.style.cursor = this.drag?.kind === 'pan' ? 'grabbing' : 'default';
    // feet: while dragging a token, or hovering my reachable squares
    let planned = '';
    if (!aim) {
      const d = this.drag;
      if (d?.kind === 'token') {
        const v = this.tokens.get(d.id);
        if (v) {
          const ft = cellFeet(d.sq[0] - v.x, d.sq[1] - v.y, g.feet);
          const over = d.id === this.p.myToken && this.reachSig && !this.reach.has(key(d.sq[0], d.sq[1])) && ft > 0;
          text = t(over ? 'map.tooFar' : 'map.ft', { ft });
          this.label.style.fill = over ? 0xfca5a5 : 0xffffff;
        }
      } else if (this.ptr.inside && this.reach.size) {
        const sq = this.sqAt(this.ptr.sx, this.ptr.sy), me = this.p.myToken ? this.tokens.get(this.p.myToken) : undefined;
        const c = me ? this.cornerAt(me, sq[0], sq[1]) : sq;
        const ft = this.reach.get(key(c[0], c[1]));
        if (ft !== undefined) {
          text = t('map.ft', { ft });
          if (me && isFine(g)) this.aimG.rect(g.offsetX + c[0] * g.size, g.offsetY + c[1] * g.size, me.size * g.size, me.size * g.size);
          else square(sq[0], sq[1]);
          this.aimG.fill({ color: 0x93c5fd, alpha: 0.25 });
          planned = key(c[0], c[1]);
        }
      }
    }
    this.planPath(planned);
    if (aim || this.drag?.kind !== 'token') this.label.style.fill = 0xffffff;
    this.label.text = text;
    this.label.visible = !!text && this.ptr.inside;
    this.label.position.set(Math.round(this.ptr.sx + 16), Math.round(this.ptr.sy + 12));
  }

  /** The planned path to the hovered reachable square ("x,y", '' = none): a line from my token that draws itself in. */
  private planPath(sq: string) {
    if (sq === (this.path?.sig ?? '')) return;
    const f = sq ? this.reachPath.get(sq) : undefined, me = this.p.myToken ? this.tokens.get(this.p.myToken) : undefined;
    if (!f || !me) return void ((this.path = null), this.pathG.clear());
    const g = this.grid, m = me.size / 2;
    const pts = f().map(([x, y]) => ({ x: g.offsetX + (x + m) * g.size, y: g.offsetY + (y + m) * g.size }));
    this.path = { sig: sq, pts, t0: juiceFull() ? performance.now() : -1e9 };
    this.drawPath(performance.now());
  }

  /** The path line up to how far it has drawn in (redrawn per frame only while drawing in). */
  private drawPath(now: number) {
    const p = this.path, gr = this.pathG.clear();
    if (!p || p.pts.length < 2) return;
    let total = 0;
    for (let i = 1; i < p.pts.length; i++) total += Math.hypot(p.pts[i].x - p.pts[i - 1].x, p.pts[i].y - p.pts[i - 1].y);
    const shown = total * drawIn(now - p.t0);
    const line = () => { // the line up to `shown` px; returns where it ends
      let left = shown, ex = p.pts[0].x, ey = p.pts[0].y;
      gr.moveTo(ex, ey);
      for (let i = 1; i < p.pts.length && left > 0; i++) {
        const a = p.pts[i - 1], b = p.pts[i], l = Math.hypot(b.x - a.x, b.y - a.y), k = l > left ? left / l : 1;
        (ex = a.x + (b.x - a.x) * k), (ey = a.y + (b.y - a.y) * k);
        gr.lineTo(ex, ey);
        left -= l;
      }
      return { ex, ey };
    };
    const w = Math.max(2, this.unit * 0.05);
    line();
    gr.stroke({ width: w * 2.2, color: 0x000000, alpha: 0.35, cap: 'round', join: 'round' });
    const { ex, ey } = line();
    gr.stroke({ width: w, color: 0xbfdbfe, alpha: 0.9, cap: 'round', join: 'round' });
    gr.circle(ex, ey, w * 1.4).fill({ color: 0xbfdbfe, alpha: 0.95 });
  }

  /** The camera eases to a token whose turn starts, when it is off-screen or near the edge, and never while the
   *  viewer is busy: dragging, aiming, painting, walking with the keys, zooming; not on the stream page (its own camera). */
  private easeTo(v: TokenView, now: number) {
    if (this.p.watch || this.drag || this.p.aim || this.p.brush || this.held.size || this.zoomAt) return;
    const c = v.centre(this.grid), s = this.toScreen(c.x, c.y), W = this.app.screen.width, H = this.app.screen.height;
    if (!camNeeded(s.x, s.y, W, H)) return;
    this.camGo = { x0: this.panX, y0: this.panY, x1: W / 2 - c.x * this.zoom, y1: H * 0.42 - c.y * this.zoom, t0: now };
  }

  /** Screen shake (crits): `amp` screen px for `dur` ms from `at`. */
  private shakeScreen(at: number, dur: number, amp: number) { this.shakeJ = { t0: at, dur, amp }; }

  /* ------------------------------------------------------------------ events */

  /** A game event: played now, or queued while a token it involves is still walking (the engine sends
   *  'walk up to the target, then attack' in one go: it should read walk, then swing, then the number). */
  event(e: GameEvent) {
    if (this.dead) return;
    const ids = eventTokens(e), now = performance.now();
    if (ids.length) {
      const at = releaseAt(ids, id => Math.max(this.tokens.get(id)?.walkEndsAt() ?? 0, this.heldTill.get(id) ?? 0), now);
      // a swing: what happens to the target waits for the strike, not the wind-up
      if (e.type === 'anim' && e.target && ['atk', 'shoot'].includes(normAnim(e.anim))) this.heldTill.set(e.target, Math.max(this.heldTill.get(e.target) ?? 0, at + STRIKE_MS));
      if (at > now) {
        for (const id of ids) if (!(e.type === 'anim' && id === e.target)) this.heldTill.set(id, at);
        this.queue.push({ at, e });
        return;
      }
    }
    this.play(e);
  }

  private play(e: GameEvent) {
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
        if (v.steering) return void ((v.x = end[0]), (v.y = end[1])); // our own WASD walk: the keys lead, echoes only update the truth
        const running = v.walkingTo();
        if (running && running[0] === end[0] && running[1] === end[1] && e.path.length === 2 && v.running === !!e.run) return; // already walking there
        if (e.lift || !v.hasSprite) v.liftTo(end, now); // picked up and set down (also every token without a sprite)
        else v.walkPath(e.path, this.state.settings.animMs / (e.run && !this.state.combat ? RUN_PACE : 1), now, !!e.run);
        v.x = end[0];
        v.y = end[1];
        return;
      }
      case 'say': {
        if (e.token && view(e.token)) {
          const id = e.token, voice = tokenVoice(this.state, id);
          this.effects.say(id, e.text, e.ms, now, headOf(id), ch => blipLetter(id, voice, ch));
        }
        return;
      }
      case 'emote': {
        // the sprite's own animation (wave, cheer, laugh, angry) when it has one, else a bobbing icon
        const v = view(e.token);
        if (!v) return;
        if (v.hasAnim(e.emote)) v.play(e.emote, undefined, now);
        else if (isEmote(e.emote)) this.effects.emote(e.token, emoteGrid(e.emote), EMOTE_PALETTE, now, headOf(e.token));
        return;
      }
      case 'roll': {
        // initiative and other token rolls: a die spins over that head (all fighters at once)
        if (e.token && view(e.token)) {
          const sides = Number(/d(\d+)/.exec(e.expr)?.[1]) || 20;
          this.effects.dieRoll(e.total, sides, now, headOf(e.token));
          this.sound('dice.roll', view(e.token)!.centre(g), { n: 1, gain: 0.6 });
        }
        return;
      }
      case 'narrate':
        if (e.banner && !this.p.watch) this.effects.narrate(e.text, now, this.app.screen.width); // the stream page shows it as a subtitle
        return;
      case 'anim': {
        const v = view(e.token);
        if (!v) return;
        const a = normAnim(e.anim);
        const tv = view(e.target);
        const to = tv ? [tv.dx + tv.size / 2, tv.dy + tv.size / 2] : e.at ? [e.at[0] + 0.5, e.at[1] + 0.5] : null;
        const d = to ? facingTo(to[0] - (v.dx + v.size / 2), to[1] - (v.dy + v.size / 2), v.facing) : undefined;
        v.play(a, d, now);
        const ac = animCue(a, v.size / v.cellsPerSq);
        if (ac) this.sound(ac, v.centre(g));
        if (e.target && (a === 'atk' || a === 'shoot' || a === 'cast')) this.hitBy.set(e.target, { by: a === 'atk' ? 'melee' : a === 'shoot' ? 'ranged' : 'spell', t: now, from: e.token });
        if (a === 'atk' && tv && gapFeet({ x: v.x, y: v.y, size: v.size }, { x: tv.x, y: tv.y, size: tv.size }, g.feet) <= nearFt(g)) {
          // melee: the slash in front of the attacker at the strike
          const vec = VEC[d || v.facing], c = v.centre(g);
          this.effects.at('fx_scoop', c.x + vec[0] * this.unit * 0.7, c.y + vec[1] * this.unit * 0.7, now + STRIKE_MS, this.unit, Math.atan2(vec[1], vec[0]));
        }
        return; // a cast's wind-up glow comes with its 'fx' event, in the spell's own look
      }
      case 'damage': {
        const v = view(e.token);
        if (!v) return;
        const h = v.head(g, this.kit), c = v.centre(g);
        // a spell on its way: the number and the flinch wait for the impact, which draws its own hit
        const arrive = (this.areaLand && now - this.areaLand.now < 100 ? this.areaLand.at : undefined) ?? this.incoming.get(e.token);
        const spell = !!arrive && arrive > now - 100, at = spell ? Math.max(now, arrive) : now;
        const hb = this.hitBy.get(e.token), by = hb && now - hb.t < 4000 ? hb.by : undefined;
        for (const name of damageCues(e, { by, armored: armoredOf(this.charOf(this.scene?.tokens[e.token])), landing: spell })) this.sound(name, c, { at });
        const full = juiceFull(), reduced = !full;
        // where the blow came from (the attacker, else straight at its front) and who to freeze with it
        const attacker = hb && now - hb.t < 4000 ? hb.from : undefined;
        const dir = (): [number, number] => {
          const a = attacker ? this.tokens.get(attacker) : undefined, b = v.centre(this.grid), p = a?.centre(this.grid);
          return p && (p.x !== b.x || p.y !== b.y) ? [b.x - p.x, b.y - p.y] : [-VEC[v.facing][0], -VEC[v.facing][1]];
        };
        const later = (f: (t: number) => void) => {
          const go = () => !this.dead && this.tokens.has(e.token) && f(performance.now());
          if (at > now) setTimeout(go, at - now);
          else go();
        };
        // a damaging hit: the flinch; full juice adds the white flash, a hit-stop of target and attacker, the
        // knockback after it, and on a crit a short small screen shake
        const hit = (t1: number) => {
          if (v.down) v.shake(t1);
          else v.play('hurt', undefined, t1);
          if (!full) return;
          const stop = e.crit ? HITSTOP_MS + 30 : HITSTOP_MS;
          v.flash(t1);
          v.hitStop(t1, stop);
          if (attacker && by !== 'spell') this.tokens.get(attacker)?.hitStop(t1, stop);
          const [dx, dy] = dir();
          v.knockBack(dx, dy, !!e.crit, t1 + stop);
          if (e.crit) this.shakeScreen(t1 + stop, 170, 5);
        };
        if (e.miss) {
          this.effects.pop(t('map.miss'), 0xe5e7eb, h.x, h.y, at, 18, 800, { tag: true, reduced });
          if (full) later(t1 => v.dodge(...dir(), t1));
        } else if (e.noNum) {
          this.effects.at(e.crit ? 'fx_crit' : 'fx_hit', c.x, c.y, at, this.unit, 0, e.crit ? 1.3 : 1); // table rule: no numbers
          later(hit);
        } else if (e.heal) this.effects.pop(`+${e.amount}`, 0x4ade80, h.x, h.y, at, 22, 1000, { heal: true, reduced });
        else {
          this.effects.pop(e.crit ? `${e.amount}!` : `${e.amount}`, e.crit ? 0xff4d4d : 0xf87171, h.x, h.y, at, e.crit ? 32 : 22, e.crit ? 1100 : 900, { crit: e.crit, reduced });
          if (!spell || e.crit) this.effects.at(e.crit ? 'fx_crit' : 'fx_hit', c.x, c.y, at, this.unit, 0, e.crit ? 1.3 : 1);
          if (e.amount > 0) later(hit);
        }
        return;
      }
      case 'save': {
        // a saving throw's outcome: a small tag over the head, when the spell lands (like its damage number)
        const v = view(e.token);
        if (!v) return;
        const h = v.head(g, this.kit);
        const arrive = (this.areaLand && now - this.areaLand.now < 100 ? this.areaLand.at : undefined) ?? this.incoming.get(e.token);
        const at = arrive && arrive > now - 100 ? Math.max(now, arrive) : now;
        this.effects.pop(t(e.ok ? 'map.saved' : 'map.failed'), e.ok ? 0x93c5fd : 0xfca5a5, h.x, h.y - this.unit * 0.25, at, 14, 900, { tag: true, reduced: !juiceFull() });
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
        // a ranged weapon attack (server: fx 'shot:<weapon>'): its projectile flies, the hit number waits for it
        if (name.startsWith('shot:')) {
          if (!from || !to || (from.x === to.x && from.y === to.y)) return;
          const m = missileFor(name.slice(5));
          if (e.to) this.incoming.set(e.to, now + Math.max(120, (Math.hypot(to.x - from.x, to.y - from.y) / this.unit / m.speed) * 1000));
          this.effects.shot(m.fx, { x: from.x, y: from.y - this.unit * 0.2 }, to, now, this.unit, m.speed, (p, t) => this.effects.at('fx_hit', p.x, p.y, t, this.unit, 0, 0.6));
          return;
        }
        const look = spellFxOf(name), el = elementOf(name);
        if (look && look.s !== 'sheet') return void this.spellSound(el, from, to, now, this.spellFx(look, e, from, to, now));
        const fire = !!look || /fire|flame|burn|ember/.test(name);
        const known = this.kit.fxHas(name) ? name : null;
        if (look && from) this.effects.at('fire_charge', from.x, from.y - this.unit * 0.2, now, this.unit); // the fire sheet's wind-up
        if (look && e.to && from && to) this.incoming.set(e.to, now + Math.max(140, (Math.hypot(to.x - from.x, to.y - from.y) / this.unit / 9) * 1000));
        if (from && to && (from.x !== to.x || from.y !== to.y)) {
          const thrown = missileFor(name); // Throw: a dagger, a javelin, a hand axe, a stone...
          const missile = known || (fire ? 'fire_ball' : thrown.fx);
          if (!look && e.to) this.incoming.set(e.to, now + Math.max(120, (Math.hypot(to.x - from.x, to.y - from.y) / this.unit / thrown.speed) * 1000));
          this.effects.shot(missile, { x: from.x, y: from.y - this.unit * 0.2 }, to, now, this.unit, fire ? 9 : thrown.speed, (p, t) => {
            if (fire) {
              this.effects.at('fire_explode', p.x, p.y, t, this.unit, 0, 1.4);
              this.effects.at('fire_ember', p.x, p.y, t + 120, this.unit);
            } else this.effects.at('fx_hit', p.x, p.y, t, this.unit);
          });
        } else if (to || from) {
          const p = (to || from)!;
          const name2 = known || (fire ? 'fire_explode' : /slash|melee|cut/.test(name) ? 'fx_scoop' : /crit/.test(name) ? 'fx_crit' : 'fx_hit');
          this.effects.at(name2, p.x, p.y, now, this.unit, 0, name2 === 'fire_explode' ? 1.4 : 1, 900, GROUND_FX.has(name2));
          if (name2 === 'fire_explode') this.effects.at('fire_ember', p.x, p.y, now + 120, this.unit);
        }
        this.spellSound(el, from, to, now, e.to ? this.incoming.get(e.to) : undefined);
        return;
      }
      case 'ping': {
        const x = Number.isInteger(e.x) && Number.isInteger(e.y) ? e.x + 0.5 : e.x, y = Number.isInteger(e.x) && Number.isInteger(e.y) ? e.y + 0.5 : e.y;
        this.effects.ping(g.offsetX + x * g.size, g.offsetY + y * g.size, e.who, now);
        return;
      }
      case 'measure':
        this.drawL.showMeasure(e, now);
        return;
      case 'turn': {
        // the banner: "Your turn" for the player whose creature it is, whose turn for everyone else; full juice
        // also hops the token once and eases the camera to it when it is off-screen
        const tc = this.charOf(this.scene?.tokens[e.token]);
        const mine = this.p.me.role === 'player' && !!tc && holderOf(this.state, tc) === this.p.me.id, full = juiceFull();
        this.effects.flash(mine ? t('map.yourTurn') : t('map.turn', { name: e.name }), now, { mine, reduced: !full });
        this.sound(turnCue(mine));
        const v = view(e.token);
        if (v && full) {
          v.bounce(now);
          this.easeTo(v, now);
        }
        return;
      }
    }
  }

  /** A spell drawn in particles: its look from the spellfx.ts table; the damage number waits for it to land. */
  private spellFx(look: SpellFx, e: Extract<GameEvent, { type: 'fx' }>, from: P | null, to: P | null, now: number): number | undefined {
    // several darts / targets of one cast arrive together: stagger them
    const k = this.lastCast && this.lastCast.from === e.from && now - this.lastCast.t < 60 ? this.lastCast.n + 1 : 0;
    this.lastCast = { from: e.from, t: k ? this.lastCast!.t : now, n: k };
    const hit = castFx(this.effects, look, { u: this.unit, from, to, t0: now + k * 130, k, point: !e.to && !!e.at });
    if (hit !== undefined && e.to) this.incoming.set(e.to, hit);
    else if (hit !== undefined && !e.to) this.areaLand = { at: hit, now };
    return hit;
  }

  /* ------------------------------------------------------------------- sound */

  /** A game sound placed where it happens (world point p): panned across the view, quieter far from my token
   *  (or the view's middle). No point: centred. */
  private sound(name: CueName, p?: P | null, o: { at?: number; gain?: number; n?: number } = {}) {
    let pan = 0, gain = o.gain ?? 1;
    if (p) {
      const w = this.app.screen.width, s = this.toScreen(p.x, p.y), me = this.p.myToken ? this.tokens.get(this.p.myToken) : undefined;
      const mc = me?.centre(this.grid), l = mc ? this.toScreen(mc.x, mc.y) : { x: w / 2, y: this.app.screen.height / 2 };
      const pl = placeOf(s.x, s.y, l.x, l.y, w, this.unit * this.zoom);
      pan = pl.pan;
      gain *= pl.gain;
    }
    cue(name, { pan, gain, at: o.at, n: o.n });
  }

  /** A spell's sounds: its element's charge at the caster now, its impact where it lands when it lands (healing
   *  has no impact: the heal itself chimes). Plain missiles (thrown things) sound with their attack anim. */
  private spellSound(el: Element | null, from: P | null, to: P | null, now: number, hit?: number) {
    if (!el) return;
    if (from) this.sound(`spell.charge.${el}`, from);
    if (el !== 'healing' && (to || from)) this.sound(`spell.impact.${el}`, to || from, { at: Math.max(now + 60, hit ?? now + 250) });
  }

  /** A token's state changed: going down, dying, my own gold. */
  private heard(id: Id, v: TokenView, was: Character | undefined, c: Character | undefined) {
    if (!was || !c) return;
    const at = v.centre(this.grid);
    if (c.conditions.includes('dead') && !was.conditions.includes('dead')) this.sound('death', at);
    else if (isDown(c) && !isDown(was)) this.sound('down', at);
    if (id === this.p.myToken && c.sheet.gold !== was.sheet.gold) this.sound('coin', at);
  }

  /** Doors that opened or closed since the last state (not on arriving at a scene). */
  private doorSounds(sc: Scene) {
    const fresh = sc.id !== this.doorScene, g = this.grid;
    this.doorScene = sc.id;
    for (const d of sc.doors || []) {
      const was = this.doorsOpen.get(d.id);
      if (fresh || was === undefined || was === !!d.open || !d.cells.length) continue;
      const [x, y] = d.cells[0].split(',').map(Number);
      this.sound('door', { x: g.offsetX + (x + 0.5) * g.size, y: g.offsetY + (y + 0.5) * g.size });
    }
    this.doorsOpen = new Map((sc.doors || []).map(d => [d.id, !!d.open]));
  }

  /** A token picked up and set down: a puff and a soft whoosh as it leaves the ground, dust and a thud where it lands
   *  (the floor's own footstep sound, twice: both feet). */
  private carryFx(v: TokenView, l: { from: Sq; to: Sq; t0: number; dur: number }) {
    const g = this.grid, sc = this.scene!, feet = (p: Sq) => ({ x: g.offsetX + (p[0] + v.size / 2) * g.size, y: g.offsetY + (p[1] + v.size * 0.9) * g.size });
    const a = feet(l.from), b = feet(l.to), land = l.t0 + l.dur * 0.93, k = Math.sqrt(v.size);
    this.effects.dust(a.x, a.y, l.t0 + 40, this.unit, 8, k);
    this.effects.dust(b.x, b.y, land, this.unit, 24, k);
    this.sound('miss', a, { gain: 0.35 });
    const surf = surfaceOf(sc, l.to[0] + (v.size - 1) / 2, l.to[1] + v.size - 1, this.room);
    this.sound(`step.${surf}`, b, { at: land, gain: 1.6 });
    this.sound(`step.${surf}`, b, { at: land + 70, gain: 1.2 });
  }

  /** Footsteps on the walk cycle's contact frames: quiet, only for tokens on view, my own a little louder. */
  private footsteps(now: number) {
    const sc = this.scene, w = this.app.screen.width, h = this.app.screen.height, g = this.grid, full = juiceFull();
    if (!sc) return;
    for (const v of this.tokens.values()) {
      const lift = v.takeLift();
      if (lift) this.carryFx(v, lift);
      if (!v.stepped(now) || v.down) continue;
      const c = v.centre(g), s = this.toScreen(c.x, c.y);
      if (!onView(s.x, s.y, w, h, 40)) continue;
      const surf = surfaceOf(sc, v.dx + (v.size - 1) / 2, v.dy + v.size - 1, this.room);
      this.sound(`step.${surf}`, c, { gain: (v.id === this.p.myToken ? 1.3 : 0.8) * (v.running ? 1.15 : 1) });
      if (full && v.hasSprite && dustDue(now, v.dustAt)) { // a small puff at the feet, throttled
        v.dustAt = now;
        this.effects.puff(g.offsetX + (v.dx + v.size / 2) * g.size, g.offsetY + (v.dy + v.size * 0.9) * g.size, now, this.unit, Math.sqrt(v.size));
      }
    }
  }

  /* ------------------------------------------------------------------- frame */

  private tick() {
    if (this.dead) return;
    const now = performance.now(), g = this.grid, res = this.res;
    const dt = Math.min(100, now - (this.lastTick || now));
    this.zoomStep(dt);
    this.lastTick = now;
    this.followCam(dt);
    this.world.scale.set(this.zoom);
    // zoomed out: pixel sprites drawn smaller than 1:1 go smooth (nearest drops pixels and flickers),
    // and the grid fades out before its lines turn into moire
    this.kit.smooth(this.spx(this.zoom) < 0.999);
    this.gridG.alpha = Math.max(0, Math.min(1, (this.zoom * g.size * perSquare(g) - 14) / 26));
    const cg = this.camGo; // easing to the acting token; the viewer grabbing the map or zooming takes over
    if (cg) {
      if (this.drag || this.zoomAt) this.camGo = null;
      else {
        const k = camEase(now - cg.t0);
        this.panX = cg.x0 + (cg.x1 - cg.x0) * k;
        this.panY = cg.y0 + (cg.y1 - cg.y0) * k;
        if (k >= 1) this.camGo = null;
      }
    }
    let shx = 0, shy = 0;
    const st = now - this.shakeJ.t0;
    if (st >= 0 && st < this.shakeJ.dur) ({ x: shx, y: shy } = shake(st, this.shakeJ.dur, this.shakeJ.amp));
    this.world.position.set(Math.round((this.panX + shx) * res) / res, Math.round((this.panY + shy) * res) / res); // whole device pixels
    if (this.path && now - this.path.t0 < 200) this.drawPath(now); // the path line drawing itself in
    if (this.queue.length) {
      const due = this.queue.filter(q => q.at <= now);
      if (due.length) (this.queue = this.queue.filter(q => q.at > now)), due.forEach(q => this.play(q.e));
    }
    // holds that ran out: show the latest state now (after the queued hit has played)
    let freed = false;
    for (const [id, at] of this.heldTill) if (at <= now && !this.queue.some(q => eventTokens(q.e).includes(id))) this.heldTill.delete(id), (freed = true);
    if (freed) this.update();
    this.wasdStep(now);
    // condition icons: 40 px art at half size in device px when that is whole (2x screens), else 20 css px
    const icon = (res >= 2 ? Math.round(res / 2) / res : 0.5) / this.zoom;
    for (const v of this.tokens.values()) v.tick(now, g, this.kit, icon);
    this.footsteps(now);
    if (this.p.aim?.kind === 'token' && this.ptr.inside) this.drawPointer(); // targets may be walking
    this.effects.tick(now, this.unit, this.toScreen, this.app.screen.width, this.app.screen.height);
    this.drawL.tick(now);
    this.surfL.tick(now);
  }
}
