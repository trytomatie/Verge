// The drawing tool both screens hand to the map (MapView `draw`): which tool is armed and its options.
// Colour, width, layer, template shape/size and the label text are remembered (localStorage verge.draw).
import { useState } from 'react';
import { PALETTE, TEMPLATES, WIDTHS } from '../../../shared/drawings.ts';
import type { DrawTool } from '../map/api.ts';

export type ToolId = DrawTool['tool'];
export const TOOLS: ToolId[] = ['pen', 'line', 'rect', 'circle', 'text', 'template', 'measure', 'erase'];
/** Icon names for the tools (drawn later; until then the slot shows its label). */
export const toolIcon = (t: ToolId) => `icon_draw_${t}`;
export const TEMPLATE_FEET = [0, 5, 10, 15, 20, 30, 40, 60]; // 0 = sized by the drag

type Opts = Omit<DrawTool, 'tool'>;
const KEY = 'verge.draw';
const DEFAULTS: Opts = { color: PALETTE[4], width: 2, layer: 'players', text: '', shape: 'sphere', sizeFt: 0 };

function loadOpts(): Opts {
  try {
    const o = { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || '{}') } as Opts;
    if (!(PALETTE as readonly string[]).includes(o.color)) o.color = DEFAULTS.color;
    if (!(WIDTHS as readonly number[]).includes(o.width)) o.width = DEFAULTS.width;
    if (!(TEMPLATES as readonly string[]).includes(o.shape!)) o.shape = DEFAULTS.shape;
    if (o.layer !== 'dm') o.layer = 'players';
    return o;
  } catch {
    return DEFAULTS;
  }
}

/** [the armed tool or null, its options, arm/disarm a tool, change options]. */
export function useDrawTool() {
  const [tool, setTool] = useState<ToolId | null>(null);
  const [opts, setOpts] = useState<Opts>(loadOpts);
  const patch = (p: Partial<Opts>) =>
    setOpts(o => {
      const n = { ...o, ...p };
      try {
        localStorage.setItem(KEY, JSON.stringify(n));
      } catch {
        /* private mode */
      }
      return n;
    });
  const draw: DrawTool | null = tool ? { tool, ...opts } : null;
  return { draw, tool, opts, setTool, patch };
}
export type DrawState = ReturnType<typeof useDrawTool>;
