// The drawing palette: the tools (pen, line, rectangle, circle, text, spell template, measure, eraser),
// colour, width, template shape and size, the label text, the layer (DM) and clearing. The DM opens it
// from the tool slots in the DM tools bar, players with the Draw button next to Dice.
import { useState } from 'react';
import { t } from '../../../shared/i18n/index.ts';
import { PALETTE, TEMPLATES, WIDTHS } from '../../../shared/drawings.ts';
import type { GameState } from '../../../shared/types.ts';
import { uiHave } from '../player/bar.tsx';
import { send } from '../ui.tsx';
import { TEMPLATE_FEET, toolIcon, TOOLS, type DrawState, type ToolId } from './tool.ts';

/** A tool's slot face: its icon when drawn, else a short label. */
export function ToolFace({ tool }: { tool: ToolId }) {
  const id = toolIcon(tool);
  return uiHave.has(id) ? <img src={`/assets/ui/1x/${id}.png`} alt="" draggable={false} /> : <span className="lbl">{t(tool === 'template' ? 'draw.short.template' : `draw.tool.${tool}`)}</span>;
}

/** dm: the DM's version (layer, clear all) without the tool row (the tools sit in the DM tools bar). */
export function DrawPalette({ state, dm, ds, onClose }: { state: GameState; dm: boolean; ds: DrawState; onClose: () => void }) {
  const { tool, opts, setTool, patch } = ds;
  const [sure, setSure] = useState(false); // "clear all" asks twice
  const off = !dm && !!state.settings.noPlayerDraw; // the DM turned drawing off: measure and erasing your own still work
  const drawing = (x: ToolId) => x !== 'measure' && x !== 'erase';
  return (
    <div className="win col drawpal" role="dialog" aria-label={t('draw.title')}>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <span className="ttl">{dm && tool ? t(`draw.tool.${tool}`) : t('draw.title')}</span>
        <button className="icon-btn" onClick={onClose} aria-label={t('ui.close')}>✕</button>
      </div>
      {!dm && <div className="row drawtools" role="toolbar">
        {TOOLS.map(x => (
          <button key={x} data-draw={x} className={`islot ${tool === x ? 'on' : ''} ${off && drawing(x) ? 'off' : ''}`} aria-pressed={tool === x} aria-label={t(`draw.tool.${x}`)}
            title={`${t(`draw.tool.${x}`)}: ${t(`draw.tip.${x}`)}`} disabled={off && drawing(x)} onClick={() => setTool(tool === x ? null : x)}>
            <ToolFace tool={x} />
          </button>
        ))}
      </div>}
      <span className="dim drawhint">{off ? t('err.drawOff') : tool ? t(`draw.tip.${tool}`) : t('draw.pick')}</span>
      <div className="row" role="radiogroup" aria-label={t('draw.color')}>
        {PALETTE.map(c => (
          <button key={c} className={`swatch ${opts.color === c ? 'on' : ''}`} style={{ background: c }} role="radio" aria-checked={opts.color === c} aria-label={c} onClick={() => patch({ color: c })} />
        ))}
      </div>
      <div className="row" role="radiogroup" aria-label={t('draw.width')}>
        <span className="dim">{t('draw.width')}</span>
        {WIDTHS.map(w => (
          <button key={w} className={`chip wbtn ${opts.width === w ? 'on' : ''}`} role="radio" aria-checked={opts.width === w} aria-label={`${w}`} onClick={() => patch({ width: w })}>
            <i style={{ height: w * 2, background: opts.color }} />
          </button>
        ))}
      </div>
      {tool === 'template' && (
        <div className="row wrap">
          {TEMPLATES.map(s => (
            <button key={s} className={`chip ${opts.shape === s ? 'on' : ''}`} aria-pressed={opts.shape === s} onClick={() => patch({ shape: s })}>{t(`draw.shape.${s}`)}</button>
          ))}
          <select className="field" aria-label={t('draw.size')} value={opts.sizeFt || 0} onChange={e => patch({ sizeFt: Number(e.target.value) })}>
            {TEMPLATE_FEET.map(f => <option key={f} value={f}>{f ? t('draw.ft', { ft: f }) : t('draw.auto')}</option>)}
          </select>
        </div>
      )}
      {tool === 'text' && (
        <input className="field" autoFocus maxLength={120} placeholder={t('draw.textPh')} aria-label={t('draw.text')} value={opts.text || ''} onChange={e => patch({ text: e.target.value })}
          onKeyDown={e => (e.key === 'Enter' || e.key === 'Escape') && e.currentTarget.blur()} />
      )}
      {dm && (
        <div className="row" role="radiogroup" aria-label={t('draw.layer')} title={t('draw.layerTip')}>
          <span className="dim">{t('draw.layer')}</span>
          {(['players', 'dm'] as const).map(l => (
            <button key={l} className={`chip ${opts.layer === l ? 'on' : ''}`} role="radio" aria-checked={opts.layer === l} onClick={() => patch({ layer: l })}>{t(`draw.layer.${l}`)}</button>
          ))}
        </div>
      )}
      <div className="row">
        <button className="chip" onClick={() => send({ type: 'clearDrawings', scope: 'mine' })}>{t('draw.clearMine')}</button>
        {dm && (
          <button className={`chip ${sure ? 'on' : ''}`} title={t('draw.clearAllTip')} onMouseLeave={() => setSure(false)}
            onClick={() => (sure ? (send({ type: 'clearDrawings', scope: 'all' }), setSure(false)) : setSure(true))}>
            {sure ? t('draw.sure') : t('draw.clearAll')}
          </button>
        )}
      </div>
    </div>
  );
}
