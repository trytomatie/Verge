// The DM's scene editor (Map Creator): import a map picture as a new scene, or edit a scene; align the grid
// on the picture (square size, offset, a "drag one square" / "drag a 3x3 box" helper), feet per square,
// fog from the start, auto-wall suggestions (walls or low furniture), the party's entry square, rename,
// set active, delete. It draws its own preview of the
// picture so any scene can be edited without switching the players' map. Opened through openSceneEditor().
// A fine grid (1 ft cells, shared/grid.ts) is set by its scale instead: pixels per foot, or a line dragged
// over something of known length; switching an existing scene converts it on save (server sceneUpdate).
import { useEffect, useRef, useState } from 'react';
import { t } from '../../../shared/i18n/index.ts';
import { autoWalls, gridFit, gridFromBox, GRID_LIMITS, onlyBlankScene, scaleFromLine, splitFurniture } from '../../../shared/scenes.ts';
import type { GameState, Id } from '../../../shared/types.ts';
import { send, toast } from '../ui.tsx';
import { Segmented, Toggle, UiIcon } from '../toggle.tsx';
import { spaceOf, type Space } from '../audio/cues.ts';
import { useUnits } from '../units.tsx';
import { metres } from '../../../shared/units.ts';
import { sceneNameFromFile } from '../../../shared/setup.ts';
import './setup.css';

const MAX_BYTES = 25 * 1024 * 1024;
const TYPES = ['image/png', 'image/jpeg', 'image/webp'];

/** "Bring the party" on scene switches (default on), remembered per browser. */
export function bringParty(on?: boolean) {
  try {
    if (on !== undefined) localStorage.setItem('verge.bringParty', on ? '1' : '0');
    return localStorage.getItem('verge.bringParty') !== '0';
  } catch {
    return on ?? true;
  }
}
/** Switches everyone to a scene, bringing the PCs along when the DM wants that (server switchScene). */
export const switchToScene = (id: Id) => send({ type: 'scene', id, party: bringParty() });

type Sugg = Map<string, 'wall' | 'low'>; // suggested squares: a wall (blocks sight) or low furniture (doesn't)

let opener: ((v: Id | 'new' | null) => void) | null = null;
/** Opens the editor: 'new' imports a map, an id edits that scene. */
export const openSceneEditor = (v: Id | 'new') => opener?.(v);

/** Mounted once on the DM screen (over the map); shows the editor while one is open. */
export function SceneEditorHost({ state }: { state: GameState }) {
  const [open, setOpen] = useState<Id | 'new' | null>(null);
  useEffect(() => {
    opener = setOpen;
    return () => void (opener = null);
  }, []);
  if (!open || (open !== 'new' && !state.scenes[open])) return null;
  return <SceneEditor key={open} state={state} id={open} close={() => setOpen(null)} />;
}

type G = { size: number; offsetX: number; offsetY: number; feet: number; cols: number; rows: number };
type Helper = 0 | 1 | 3 | 'line';
type View = { x: number; y: number; z: number }; // picture px at the canvas' top-left corner, canvas px per picture px

function SceneEditor({ state, id, close }: { state: GameState; id: Id | 'new'; close: () => void }) {
  const sc = id === 'new' ? undefined : state.scenes[id];
  const [file, setFile] = useState<File | null>(null);
  const [src, setSrc] = useState(sc?.map?.url || '');
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  const [name, setName] = useState(sc?.name || '');
  const [g, setG] = useState<G>(sc?.grid || { size: 100, offsetX: 0, offsetY: 0, feet: 5, cols: 20, rows: 15 });
  const [fog, setFog] = useState(false);
  // a new campaign's first real scene (only the blank Start scene so far) opens right away
  const [activate, setActivate] = useState(() => id === 'new' && onlyBlankScene(state));
  const [helper, setHelper] = useState<Helper>(0); // squares across the box the DM drags, or 'line' (fine scale)
  const [lineFt, setLineFt] = useState(5); // how long the dragged line is (fine grid)
  const [sugg, setSugg] = useState<Sugg>(new Map());
  const [entry, setEntry] = useState(sc?.entry || '');
  const [space, setSpace] = useState<Space | ''>(sc?.space || ''); // how it sounds; '' = guessed
  const [picking, setPicking] = useState(false); // the next click on the picture sets the entry
  const [busy, setBusy] = useState(false);
  const [sure, setSure] = useState(false);
  const fileIn = useRef<HTMLInputElement>(null);

  // squares follow the picture: whole squares that fit with this size and offset
  const fine = g.feet === 1;
  const m = useUnits() === 'm'; // the DM's display units (scale and feet per square shown in metres)
  const fit = img ? gridFit(img.naturalWidth, img.naturalHeight, g.size, g.offsetX, g.offsetY, fine) : { cols: g.cols, rows: g.rows };
  const grid: G = { ...g, ...fit };
  const set = (patch: Partial<G>) => setG(o => {
    const n = { ...o, ...patch }, lim = n.feet === 1 ? GRID_LIMITS.fineSize : GRID_LIMITS.size;
    n.size = Math.max(lim[0], Math.min(lim[1], Math.round(n.size * 100) / 100));
    const wrap = (v: number) => Math.round((((v % n.size) + n.size) % n.size) * 10) / 10;
    return { ...n, offsetX: wrap(n.offsetX), offsetY: wrap(n.offsetY) };
  });

  useEffect(() => {
    if (!src) return setImg(null);
    const im = new Image();
    im.onload = () => setImg(im);
    im.src = src;
  }, [src]);
  useEffect(() => () => void (file && URL.revokeObjectURL(src)), [file, src]);

  const pick = (f: File | undefined) => {
    if (!f) return;
    if (!TYPES.includes(f.type) || f.size > MAX_BYTES) return toast(t('scn.badFile'));
    setFile(f);
    setSrc(URL.createObjectURL(f));
    setSugg(new Map());
    if (!name) setName(sceneNameFromFile(f.name)); // "2 Guild Hall 0d2dbcdf.png" -> "Guild Hall"
  };

  // fine grid: suggestions and clicks work on 5 ft blocks of cells (the tuning is per 5 ft square)
  const block = fine ? 5 : 1;
  const cellsOf = (q: string) => {
    if (block === 1) return [q];
    const [x, y] = q.split(',').map(Number), out: string[] = [];
    for (let j = 0; j < block; j++) for (let i = 0; i < block; i++) if (x * block + i < grid.cols && y * block + j < grid.rows) out.push(`${x * block + i},${y * block + j}`);
    return out;
  };
  const suggest = () => {
    if (!img) return;
    const cols = Math.ceil(grid.cols / block), rows = Math.ceil(grid.rows / block), sq = grid.size * block;
    const k = 8, c = document.createElement('canvas');
    c.width = cols * k;
    c.height = rows * k;
    const cx = c.getContext('2d', { willReadFrequently: true })!;
    cx.drawImage(img, grid.offsetX, grid.offsetY, cols * sq, rows * sq, 0, 0, c.width, c.height);
    const have = new Set(sc?.walls || []);
    const { walls, low } = splitFurniture(autoWalls(cx.getImageData(0, 0, c.width, c.height).data, cols, rows, k), cols, rows);
    const wallCells = walls.flatMap(q => cellsOf(q).map(c => [c, 'wall'] as const)), lowCells = low.flatMap(q => cellsOf(q).map(c => [c, 'low'] as const));
    setSugg(new Map([...wallCells, ...lowCells].filter(([q]) => !have.has(q))));
  };
  const keysOf = (kind: 'wall' | 'low') => [...sugg].filter(([, v]) => v === kind).map(([q]) => q);
  // a click on the picture: sets the entry while picking, else cycles the square: wall -> furniture -> none
  const click = (q: string) => {
    if (picking) return (setEntry(q), setPicking(false));
    const [x, y] = q.split(',').map(Number);
    const cells = cellsOf(`${Math.floor(x / block)},${Math.floor(y / block)}`); // fine grid: the 5 ft block under the click
    setSugg(s => {
      const n = new Map(s), v = n.get(q);
      for (const c of cells) {
        if (!v) n.set(c, 'wall');
        else if (v === 'wall') n.set(c, 'low');
        else n.delete(c);
      }
      return n;
    });
  };

  async function create() {
    if (!file || !name.trim()) return;
    setBusy(true);
    try {
      const r = await fetch(`/api/maps?name=${encodeURIComponent(name)}`, { method: 'POST', body: file, headers: { 'content-type': file.type } });
      const map = await r.json();
      if (!r.ok) return toast(map.error || t('err.refused'));
      const res = await send({ type: 'sceneAdd', name, map, grid, fog, activate, party: bringParty(), walls: keysOf('wall'), low: keysOf('low'), entry: entry || undefined });
      if (res.ok) {
        toast(t('scn.created', { name }));
        close();
      }
    } finally {
      setBusy(false);
    }
  }
  async function save() {
    if (!sc) return;
    // switching to or from the fine grid converts the scene first (server), then the new scale applies
    const switched = fine !== (sc.grid.feet === 1);
    const r = await send({ type: 'sceneUpdate', id: sc.id, name, fine, grid: sc.map ? { size: grid.size, offsetX: grid.offsetX, offsetY: grid.offsetY, feet: grid.feet } : grid, entry: switched ? undefined : entry, space: space || null });
    if (r.ok && keysOf('wall').length) await send({ type: 'walls', scene: sc.id, add: keysOf('wall') });
    if (r.ok && keysOf('low').length) await send({ type: 'walls', scene: sc.id, add: keysOf('low'), low: true });
    if (r.ok) toast(t('scn.saved'));
    setSugg(new Map());
  }
  const remove = () => (sure ? send({ type: 'sceneRemove', id: sc!.id }).then(r => r.ok && close()) : setSure(true));

  const W = (n: number) => n * grid.feet;
  // the fine-grid switch: 1 ft cells (a fifth of the square size) or back to 5 ft squares
  const setFine = (on: boolean) => {
    setSugg(new Map());
    setHelper(0);
    if (on === fine) return;
    setG(o => ({ ...o, feet: on ? 1 : 5, size: Math.round(o.size * (on ? 0.2 : 5) * 100) / 100, offsetX: on ? 0 : o.offsetX, offsetY: on ? 0 : o.offsetY,
      cols: on ? o.cols * 5 : Math.ceil(o.cols / 5), rows: on ? o.rows * 5 : Math.ceil(o.rows / 5) }));
    if (entry) {
      const [x, y] = entry.split(',').map(Number);
      setEntry(on ? `${x * 5 + 2},${y * 5 + 2}` : `${Math.floor(x / 5)},${Math.floor(y / 5)}`);
    }
  };
  const title = sc ? t('scn.titleEdit', { name: sc.name }) : t('scn.titleNew');
  return (
    <div className="scened-back" onMouseDown={e => e.target === e.currentTarget && close()}>
    <div className="scened win" role="dialog" aria-label={title} onKeyDown={e => e.key === 'Escape' && (e.stopPropagation(), close())}>
      <div className="scened-view"
        onDragOver={e => e.preventDefault()} onDrop={e => (e.preventDefault(), id === 'new' && pick(e.dataTransfer.files[0]))}>
        {img ? (
          <Preview img={img} grid={grid} walls={fine === (sc?.grid.feet === 1) ? sc?.walls : undefined} low={fine === (sc?.grid.feet === 1) ? sc?.low : undefined} sugg={sugg} entry={entry} helper={helper}
            onBox={b => (setHelper(0), b && set(b))} onLine={(x0, y0, x1, y1) => {
              setHelper(0);
              const size = scaleFromLine(x0, y0, x1, y1, lineFt);
              if (size) set({ size });
            }} onSquare={click} />
        ) : id === 'new' ? (
          <button className="scened-drop" onClick={() => fileIn.current?.click()}>{t('scn.drop')}</button>
        ) : <div className="scened-drop dim">{t('scn.noMap')}</div>}
        <input ref={fileIn} type="file" accept={TYPES.join(',')} hidden onChange={e => pick(e.target.files?.[0])} />
      </div>

      <div className="scened-side col">
        <span className="ttl scened-title">{title}</span>
        {/* the settings scroll; Create / Save and Close stay at the bottom, always in view */}
        <div className="col scened-body">
        <label className="col">{t('scn.name')}<input className="field" value={name} maxLength={60} onChange={e => setName(e.target.value)} /></label>
        {id === 'new' && img && <button className="chip" onClick={() => fileIn.current?.click()}>{t('scn.otherFile')}</button>}
        {id === 'new' && !img && <AskAi state={state} />}

        <span className="ttl">{t('scn.grid')}</span>
        <Toggle on={fine} onChange={setFine} label={t('scn.fine')} title={t('scn.fineTip')} />
        {sc && !sc.map ? (
          <>
            <Num label={t('scn.cols')} value={g.cols} step={1} onChange={v => set({ cols: Math.max(1, Math.min(fine ? 1000 : 200, Math.round(v))) })} />
            <Num label={t('scn.rows')} value={g.rows} step={1} onChange={v => set({ rows: Math.max(1, Math.min(fine ? 1000 : 200, Math.round(v))) })} />
          </>
        ) : fine ? (
          <>
            {/* shown in the chosen units (shared/units.ts), kept in feet: 1 m = 1 / 0.3 ft */}
            {/* first the easy way (drag a line over something of known length), then the numbers */}
            {m ? <Num label={t('scn.lineM')} value={metres(lineFt)} step={1.5} onChange={v => setLineFt(Math.max(1, Math.min(500, Math.round(v / 0.3))))} />
              : <Num label={t('scn.lineFt')} value={lineFt} step={5} onChange={v => setLineFt(Math.max(1, Math.min(500, Math.round(v))))} />}
            <div className="row wrap">
              <button className={`chip scened-lead ${helper === 'line' ? 'on' : ''}`} disabled={!img} onClick={() => setHelper(helper === 'line' ? 0 : 'line')} title={t('scn.lineTip', { ft: lineFt })}>{t('scn.line')}</button>
            </div>
            <span className="dim">{t('scn.lineTip', { ft: lineFt })}</span>
            <span className="scened-sub">{t('setup.scn.exact')}</span>
            {m ? <Num label={t('scn.pxPerM')} value={Math.round((g.size / 0.3) * 10) / 10} step={1} onChange={v => set({ size: v * 0.3 })} />
              : <Num label={t('scn.pxPerFt')} value={g.size} step={0.5} onChange={v => set({ size: v })} />}
          </>
        ) : (
          <>
            {/* first the easy way: drag over one square of the picture's grid (or a 3x3 box); the pixel fields after */}
            <div className="row wrap">
              <button className={`chip scened-lead ${helper === 1 ? 'on' : ''}`} disabled={!img} onClick={() => setHelper(helper === 1 ? 0 : 1)} title={t('scn.boxTip', { n: 1 })}>{t('scn.box1')}</button>
              <button className={`chip ${helper === 3 ? 'on' : ''}`} disabled={!img} onClick={() => setHelper(helper === 3 ? 0 : 3)} title={t('scn.boxTip', { n: 3 })}>{t('scn.box3')}</button>
            </div>
            <span className="dim">{typeof helper === 'number' && helper > 0 ? t('scn.boxTip', { n: helper }) : t('setup.scn.dragFirst')}</span>
            <span className="scened-sub">{t('setup.scn.exact')}</span>
            <Num label={t('scn.size')} value={g.size} step={1} onChange={v => set({ size: v })} />
            <Num label={t('scn.offX')} value={g.offsetX} step={1} onChange={v => set({ offsetX: v })} />
            <Num label={t('scn.offY')} value={g.offsetY} step={1} onChange={v => set({ offsetY: v })} />
          </>
        )}
        {!fine && (m ? <Num label={t('scn.metres')} value={metres(g.feet)} step={1.5} onChange={v => set({ feet: Math.max(5, Math.min(100, Math.round(v / 0.3 / 5) * 5)) })} />
          : <Num label={t('scn.feet')} value={g.feet} step={5} onChange={v => set({ feet: Math.max(5, Math.min(100, Math.round(v))) })} />)}
        <span className="dim">{t(fine ? 'scn.cells' : 'scn.squares', { cols: grid.cols, rows: grid.rows, w: W(grid.cols), h: W(grid.rows) })}</span>

        <span className="ttl">{t('scn.walls')}</span>
        <div className="row wrap">
          <button className="chip" disabled={!img} onClick={suggest} title={t('scn.wallsTip')}>{t('scn.suggest')}</button>
          {sugg.size > 0 && <button className="chip" onClick={() => setSugg(new Map())}>{t('scn.clearSugg')}</button>}
        </div>
        <span className="dim">{sugg.size ? t('scn.suggN', { n: keysOf('wall').length, m: keysOf('low').length }) : t('scn.wallsTip')}</span>

        <span className="ttl">{t('scn.entry')}</span>
        <div className="row wrap">
          <button className={`chip ${picking ? 'on' : ''}`} disabled={!img} onClick={() => setPicking(!picking)} title={t('scn.entryTip')}><UiIcon id="icon_dm_entry" />{t('scn.entrySet')}</button>
          {entry && <button className="chip" onClick={() => setEntry('')}>{t('scn.entryClear')}</button>}
        </div>
        <span className="dim">{picking ? t('scn.entryTip') : entry ? t('scn.entryAt', { pos: entry }) : t('scn.entryNone')}</span>

        {sc && (
          <>
            <span className="ttl">{t('scn.sound')}</span>
            <Segmented label={t('scn.sound')} title={t('scn.soundTip')} value={space} onChange={setSpace}
              options={[{ v: '', label: t('scn.soundAuto', { space: t(`scn.space.${spaceOf({ ...sc, name, space: undefined }, (state.audio?.ambience || []).map(x => x.src))}`) }) },
                ...(['outdoor', 'indoor', 'cave'] as const).map(v => ({ v, label: t(`scn.space.${v}`) }))]} />
            <label className="row" title={t('scn.lair.tip')}>
              <input type="checkbox" checked={!!sc.lair} onChange={e => void send({ type: 'sceneUpdate', id: sc.id, lair: e.target.checked })} /> {t('scn.lair')}
            </label>
          </>
        )}

        {id === 'new' ? (
          <>
            <label className="row"><input type="checkbox" checked={fog} onChange={e => setFog(e.target.checked)} /> {t('scn.fog')}</label>
            <label className="row"><input type="checkbox" checked={activate} onChange={e => setActivate(e.target.checked)} /> {t('scn.activate')}</label>
          </>
        ) : state.activeScene === sc!.id ? <span className="dim">{t('scn.isActive')}</span> : (
          <button className="chip" onClick={() => switchToScene(sc!.id)}>{t('scn.activate')}</button>
        )}

        {sc && state.activeScene !== sc.id && <button className="btn red" onClick={remove} onBlur={() => setSure(false)}>{sure ? t('scn.deleteSure') : t('scn.delete')}</button>}
        </div>
        <div className="row wrap scened-foot">
          {id === 'new'
            ? <button className="btn gold" disabled={!file || !name.trim() || busy} onClick={create}>{busy ? t('scn.uploading') : t('scn.create')}</button>
            : <button className="btn gold" disabled={!name.trim()} onClick={save}>{sugg.size ? t('scn.saveWalls', { n: sugg.size }) : t('scn.save')}</button>}
          <button className="btn" onClick={close}>{t('scn.close')}</button>
          {id === 'new' && !file && <span className="dim">{t('setup.scn.pickFirst')}</span>}
        </div>
      </div>
    </div>
    </div>
  );
}

/** "Ask the AI": the DM describes a map; the connected AI DM makes the picture and answers with create_scene
 *  (request=<id>); when it's done the new scene opens here for review. */
function AskAi({ state }: { state: GameState }) {
  const [text, setText] = useState('');
  const [rid, setRid] = useState<Id | null>(null);
  const req = rid ? state.requests?.find(r => r.id === rid) : undefined;
  useEffect(() => {
    if (req?.status === 'done' && req.result && state.scenes[req.result]) openSceneEditor(req.result);
  }, [req?.status]); // eslint-disable-line react-hooks/exhaustive-deps
  const ask = async () => {
    const r = await send({ type: 'aiRequest', kind: 'scene', text });
    if (r.ok) setRid((r.data as { id: Id }).id);
  };
  return (
    <div className="col scened-ask">
      <span className="ttl">{t('scn.askAi')}</span>
      <textarea className="field" rows={3} value={text} maxLength={2000} placeholder={t('scn.askPh')} onChange={e => setText(e.target.value)} />
      <button className="chip" disabled={!text.trim() || req?.status === 'open'} onClick={ask}>{t('scn.askSend')}</button>
      {state.settings.aiRole === 'off' && <span className="dim">{t('scn.askOff')}</span>}
      {req && <span className="dim">{req.status === 'failed' ? t('scn.askFailed', { reason: req.reason || '' }) : t(`scn.ask.${req.status}`)}</span>}
    </div>
  );
}

function Num({ label, value, step, onChange }: { label: string; value: number; step: number; onChange: (v: number) => void }) {
  return (
    <label className="row numf">
      <span className="grow">{label}</span>
      <button className="chip" onClick={e => (e.preventDefault(), onChange(value - step))} aria-label={`${label} -`}>-</button>
      <input className="field" type="number" value={value} step={step} onChange={e => e.target.value !== '' && onChange(Number(e.target.value))} />
      <button className="chip" onClick={e => (e.preventDefault(), onChange(value + step))} aria-label={`${label} +`}>+</button>
    </label>
  );
}

/** The picture with the grid on top: wheel zooms, drag pans, a click toggles a wall suggestion; with a
 *  helper on, a drag draws the box that sets the square size and offset. */
function Preview({ img, grid, walls, low, sugg, entry, helper, onBox, onLine, onSquare }: {
  img: HTMLImageElement; grid: G; walls?: string[]; low?: string[]; sugg: Sugg; entry: string; helper: Helper;
  onBox: (b: ReturnType<typeof gridFromBox>) => void; onLine: (x0: number, y0: number, x1: number, y1: number) => void; onSquare: (q: string) => void;
}) {
  const cv = useRef<HTMLCanvasElement>(null);
  const [view, setView] = useState<View | null>(null);
  const [box, setBox] = useState<[number, number, number, number] | null>(null);
  const drag = useRef<{ sx: number; sy: number; v: View; moved: boolean; px: number; py: number } | null>(null);

  // fit the whole picture once the canvas has a size; keep the canvas at device pixels
  useEffect(() => {
    const c = cv.current!;
    const ro = new ResizeObserver(() => {
      const r = c.getBoundingClientRect();
      c.width = Math.max(1, Math.round(r.width * devicePixelRatio));
      c.height = Math.max(1, Math.round(r.height * devicePixelRatio));
      setView(v => v || fitView(c, img));
    });
    ro.observe(c);
    return () => ro.disconnect();
  }, [img]);

  useEffect(() => {
    const c = cv.current;
    if (!c || !view) return;
    const cx = c.getContext('2d')!;
    cx.setTransform(1, 0, 0, 1, 0, 0);
    cx.fillStyle = '#08070a';
    cx.fillRect(0, 0, c.width, c.height);
    cx.setTransform(view.z, 0, 0, view.z, -view.x * view.z, -view.y * view.z);
    cx.imageSmoothingEnabled = view.z < 1;
    cx.drawImage(img, 0, 0);
    const { size, offsetX: ox, offsetY: oy, cols, rows } = grid;
    // dim what lies outside the squares
    cx.fillStyle = 'rgba(8, 6, 12, .6)';
    cx.beginPath();
    cx.rect(0, 0, img.naturalWidth, img.naturalHeight);
    cx.rect(ox + cols * size, oy, -cols * size, rows * size);
    cx.fill('evenodd');
    const sq = (list: Iterable<string>, fill: string, stroke?: string) => {
      cx.fillStyle = fill;
      if (stroke) cx.strokeStyle = stroke;
      for (const k of list) {
        const [x, y] = k.split(',').map(Number);
        cx.fillRect(ox + x * size, oy + y * size, size, size);
        if (stroke) cx.strokeRect(ox + x * size + 2 / view.z, oy + y * size + 2 / view.z, size - 4 / view.z, size - 4 / view.z);
      }
    };
    cx.lineWidth = 2 / view.z;
    const lowSet = new Set(low || []);
    sq((walls || []).filter(k => !lowSet.has(k)), 'rgba(179, 67, 63, .45)');
    sq(lowSet, 'rgba(60, 170, 160, .4)');
    const kinds = [...sugg];
    sq(kinds.filter(([, v]) => v === 'wall').map(([k]) => k), 'rgba(240, 143, 30, .35)', 'rgba(240, 143, 30, .95)');
    sq(kinds.filter(([, v]) => v === 'low').map(([k]) => k), 'rgba(70, 200, 190, .3)', 'rgba(70, 200, 190, .95)');
    if (entry) sq([entry], 'rgba(120, 230, 120, .45)', 'rgba(150, 255, 150, 1)');
    cx.lineWidth = Math.max(1, devicePixelRatio) / view.z;
    cx.strokeStyle = 'rgba(242, 192, 88, .8)';
    cx.beginPath();
    const step = grid.feet === 1 ? 5 : 1; // fine grid: a line every 5 ft
    for (let i = 0; i <= cols; i += step) (cx.moveTo(ox + i * size, oy), cx.lineTo(ox + i * size, oy + rows * size));
    for (let j = 0; j <= rows; j += step) (cx.moveTo(ox, oy + j * size), cx.lineTo(ox + cols * size, oy + j * size));
    cx.stroke();
    if (box && helper === 'line') {
      cx.strokeStyle = '#7fd4ff';
      cx.lineWidth = 2 / view.z;
      cx.beginPath();
      cx.moveTo(box[0], box[1]);
      cx.lineTo(box[2], box[3]);
      cx.stroke();
    } else if (box) {
      cx.strokeStyle = '#7fd4ff';
      cx.lineWidth = 2 / view.z;
      cx.setLineDash([6 / view.z, 4 / view.z]);
      cx.strokeRect(box[0], box[1], box[2] - box[0], box[3] - box[1]);
      cx.setLineDash([]);
    }
  });

  // canvas px from a mouse event, then picture px
  const at = (e: { clientX: number; clientY: number }) => {
    const r = cv.current!.getBoundingClientRect();
    const px = (e.clientX - r.left) * devicePixelRatio, py = (e.clientY - r.top) * devicePixelRatio;
    return { px, py, ix: view!.x + px / view!.z, iy: view!.y + py / view!.z };
  };
  return (
    <canvas ref={cv} className={`scened-canvas ${helper ? 'boxing' : ''}`}
      onWheel={e => {
        if (!view) return;
        const { px, py, ix, iy } = at(e);
        const z = Math.max(0.05, Math.min(8, view.z * (e.deltaY < 0 ? 1.2 : 1 / 1.2)));
        setView({ z, x: ix - px / z, y: iy - py / z });
      }}
      onPointerDown={e => {
        if (!view || e.button !== 0) return;
        (e.target as Element).setPointerCapture(e.pointerId);
        const p = at(e);
        drag.current = { sx: p.ix, sy: p.iy, v: view, moved: false, px: p.px, py: p.py };
        if (helper) setBox([p.ix, p.iy, p.ix, p.iy]);
      }}
      onPointerMove={e => {
        const d = drag.current;
        if (!d) return;
        const p = at(e);
        if (Math.hypot(p.px - d.px, p.py - d.py) > 4) d.moved = true;
        if (helper) setBox([d.sx, d.sy, p.ix, p.iy]);
        else if (d.moved) setView({ ...d.v, x: d.v.x - (p.px - d.px) / d.v.z, y: d.v.y - (p.py - d.py) / d.v.z });
      }}
      onPointerUp={e => {
        const d = drag.current;
        drag.current = null;
        if (!d) return;
        const p = at(e);
        if (helper) {
          setBox(null);
          if (d.moved) {
            if (helper === 'line') onLine(d.sx, d.sy, p.ix, p.iy);
            else onBox(gridFromBox(d.sx, d.sy, p.ix, p.iy, helper));
          }
          return;
        }
        if (d.moved) return;
        const x = Math.floor((p.ix - grid.offsetX) / grid.size), y = Math.floor((p.iy - grid.offsetY) / grid.size);
        if (x >= 0 && y >= 0 && x < grid.cols && y < grid.rows) onSquare(`${x},${y}`);
      }} />
  );
}

function fitView(c: HTMLCanvasElement, img: HTMLImageElement): View {
  const z = Math.min(c.width / img.naturalWidth, c.height / img.naturalHeight);
  return { z, x: -(c.width / z - img.naturalWidth) / 2, y: -(c.height / z - img.naturalHeight) / 2 };
}
