// The DM's quick bar: QUICK_SLOTS tool slots down the map's left edge, always on screen whatever the dock
// shows (Party or DM tools). Its slots are the tools bar's: ToolsBar hands over the same tool definitions
// and slot drawing, so a click does exactly what that tool does there. Filled by dragging a tool from the
// "All tools" drawer, a tools bar slot or the NPC library onto it; drag between its slots to reorder,
// right-click (or drag off) to clear. Saved per DM (barLayout.ts loadQuick / saveQuick). No number keys:
// 1-8 belong to the tools bar's open page.
import { type DragEvent, type ReactNode, useLayoutEffect, useRef, useState } from 'react';
import { t } from '../../../shared/i18n/index.ts';
import { NPC_DRAG } from '../map/api.ts';
import { clearQuick, loadQuick, QUICK_SLOTS, saveQuick, setQuick, type Layout } from '../player/barLayout.ts';

/** The part of a tools bar slot's definition the quick bar needs (ToolsBar's Def). */
export type QuickDef = { label: string; tip: string; off?: boolean; sound?: boolean; badge?: string; npc?: string; run: () => void };
type Props<D extends QuickDef> = {
  dm: string;
  def: (id: string | null) => D | undefined;
  icon: (d: D) => ReactNode;
  slotProps: (d: D) => Record<string, unknown>;
  lamp: (d: D) => ReactNode;
  drawn: (d: D) => boolean;
  toolDrag: string; // ToolsBar's drag data type: { tool, from? }, here { tool, q } from a quick slot
};

export function QuickBar<D extends QuickDef>({ dm, def, icon, slotProps, lamp, drawn, toolDrag }: Props<D>) {
  const [slots, setSlots] = useState<Layout>(() => loadQuick(dm));
  const commit = (f: (l: Layout) => Layout) => setSlots(prev => (n => (n !== prev && saveQuick(dm, n), n))(f(prev)));
  // as many rows as fit between the map frame's top and the dock (its tabs too), the rest in a second column
  const ref = useRef<HTMLDivElement>(null);
  const [rows, setRows] = useState(QUICK_SLOTS);
  useLayoutEffect(() => {
    const host = ref.current?.parentElement;
    if (!host) return;
    const fit = () => {
      const barH = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--bar-h')) || 0;
      // a column of r slots is 46r + 18 px (gaps, padding, frame); 8 px over it, 32 px for the dock tabs under it
      setRows(Math.max(1, Math.min(QUICK_SLOTS, Math.floor((host.clientHeight - barH - 56) / 46))));
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(host);
    const mo = new MutationObserver(fit); // --bar-h changes (the dock's bar shows, hides or resizes)
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['style'] });
    return () => (ro.disconnect(), mo.disconnect());
  }, []);
  const [tip, setTip] = useState<{ i: number; d: D; left: number; top: number } | null>(null); // fixed, right of the slot (the bar may scroll)

  const over = (ev: DragEvent) => {
    const tps = ev.dataTransfer.types;
    if (!tps.includes(toolDrag) && !tps.includes(NPC_DRAG)) return;
    ev.preventDefault();
    ev.dataTransfer.dropEffect = 'copy'; // a tools bar slot keeps its tool (its drag-off clears only on 'none')
  };
  const drop = (i: number) => ({
    onDragOver: over,
    onDrop: (ev: DragEvent) => {
      ev.preventDefault();
      let d: { tool?: unknown; q?: unknown } | undefined;
      try {
        d = JSON.parse(ev.dataTransfer.getData(toolDrag) || 'null') ?? undefined;
      } catch {
        d = undefined;
      }
      const npc = ev.dataTransfer.getData(NPC_DRAG);
      const id = typeof d?.tool === 'string' ? d.tool : npc ? `npc:${npc}` : undefined;
      if (id) commit(l => setQuick(l, i, id, typeof d?.q === 'number' ? d.q : undefined));
    },
  });

  return (
    <div ref={ref} className="win quickbar" role="toolbar" aria-orientation="vertical" aria-label={t('dm.quick')}
      style={{ gridTemplateRows: `repeat(${rows}, 44px)`, gridTemplateColumns: `repeat(${Math.ceil(slots.length / rows)}, 44px)` }}>
      {slots.map((id, i) => {
        const d = def(id);
        if (!id || !d) return <div key={`e${i}`} className="islot empty" data-quick={i} title={t('dm.quickEmptyTip')} {...drop(i)} />;
        return (
          <button key={`${id}${i}`} data-quick={i} data-tool={id} aria-label={d.label} {...slotProps(d)} {...drop(i)}
            draggable
            onDragStart={ev => {
              setTip(null);
              ev.dataTransfer.setData(toolDrag, JSON.stringify({ tool: id, q: i }));
              if (d.npc) ev.dataTransfer.setData(NPC_DRAG, d.npc); // onto the map: spawns there
              ev.dataTransfer.effectAllowed = 'copyMove';
            }}
            onDragEnd={ev => ev.dataTransfer.dropEffect === 'none' && commit(l => clearQuick(l, i))}
            onContextMenu={ev => ev.preventDefault()} // removing is drag-off only
            onMouseEnter={ev => (r => setTip({ i, d, left: r.right + 10, top: r.top }))(ev.currentTarget.getBoundingClientRect())} onMouseLeave={() => setTip(x => (x?.i === i ? null : x))}
            // keyboard users get the same tip (name, what it does) when a slot takes the focus
            onFocus={ev => (r => setTip({ i, d, left: r.right + 10, top: r.top }))(ev.currentTarget.getBoundingClientRect())} onBlur={() => setTip(x => (x?.i === i ? null : x))}
            onClick={() => !d.off && d.run()}>
            {icon(d)}
            {d.sound && <i className="sfxbadge" aria-hidden />}
            {lamp(d)}
            {d.badge && drawn(d) && <span className="n">{d.badge}</span>}
          </button>
        );
      })}
      {tip && (
        <div className="win col tip quickbar-tip" role="tooltip" style={{ left: tip.left, top: tip.top }}>
          <b>{(def(slots[tip.i]) ?? tip.d).label}</b>
          <span>{(def(slots[tip.i]) ?? tip.d).tip}</span>
          <span className="tip-foot dim">{t('dm.quickSlotHint')}</span>
        </div>
      )}
    </div>
  );
}
