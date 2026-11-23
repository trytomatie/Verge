// UI font choice (per viewer, saved in localStorage verge.font). The fonts load from Google Fonts in
// index.html. font-size-adjust evens out their very different x-heights so the layout keeps its size.
import { useState } from 'react';
import { t } from '../../shared/i18n/index.ts';

export const FONTS: Record<string, { label: string; css: string; adjust?: number }> = {
  dotgothic: { label: 'DotGothic16', css: "'DotGothic16', ui-monospace, monospace" },
  pixelify: { label: 'Pixelify Sans', css: "'Pixelify Sans', ui-monospace, monospace", adjust: 0.5 },
  vt323: { label: 'VT323', css: "'VT323', ui-monospace, monospace", adjust: 0.55 },
  jersey: { label: 'Jersey 15', css: "'Jersey 15', ui-monospace, monospace", adjust: 0.55 },
  tiny5: { label: 'Tiny5', css: "'Tiny5', ui-monospace, monospace", adjust: 0.5 },
  press: { label: 'Press Start 2P', css: "'Press Start 2P', ui-monospace, monospace", adjust: 0.42 },
  pixelOp: { label: 'Silkscreen', css: "'Silkscreen', ui-monospace, monospace", adjust: 0.45 },
  serif: { label: 'Alegreya (book)', css: "'Alegreya', Georgia, serif", adjust: 0.5 },
  plain: { label: 'System', css: 'system-ui, sans-serif' },
};

const KEY = 'verge.font';

export function applyFont(id: string) {
  const f = FONTS[id] || FONTS.dotgothic;
  const r = document.documentElement.style;
  for (const v of ['--font', '--font-head', '--font-label']) r.setProperty(v, f.css);
  r.setProperty('font-size-adjust', f.adjust ? String(f.adjust) : 'none');
}

export function savedFont() {
  try {
    return localStorage.getItem(KEY) || 'dotgothic';
  } catch {
    return 'dotgothic';
  }
}

export function initFont() {
  applyFont(savedFont());
}

export function FontPicker() {
  const [id, setId] = useState(savedFont);
  const pick = (v: string) => {
    setId(v);
    applyFont(v);
    try {
      localStorage.setItem(KEY, v);
    } catch {}
  };
  return (
    <label className="row">
      {t('set.font')}
      <select className="field" value={id} onChange={e => pick(e.target.value)}>
        {Object.entries(FONTS).map(([k, f]) => <option key={k} value={k} style={{ fontFamily: f.css }}>{f.label}</option>)}
      </select>
    </label>
  );
}
