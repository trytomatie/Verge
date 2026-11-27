// The DM's paint packs (Scenes tab; server/mappack.ts, docs/map-workflow.md): maps the AI DM laid out with
// map_blockout. Copy the blockout, the style sample and the prompt into a fresh ChatGPT chat, then paste (or pick)
// the painting here: the server fits it, cuts the wall overlay and builds the scene with its walls, doors and objects.
import { useCallback, useEffect, useState } from 'react';
import { t } from '../../../shared/i18n/index.ts';

interface Pack { id: string; name: string; status: 'paint' | 'done'; cols: number; rows: number; style: boolean; scene?: string }
type Note = { id: string; text: string; bad?: boolean };

const fileUrl = (id: string, f: string) => `/api/mappacks/file?id=${encodeURIComponent(id)}&f=${f}`;

/** Copies a pack file to the clipboard: the picture as a PNG, the prompt as text. */
async function copy(id: string, f: 'blockout.png' | 'style.png' | 'prompt.txt') {
  const r = await fetch(fileUrl(id, f));
  if (!r.ok) throw new Error(String(r.status));
  if (f === 'prompt.txt') return navigator.clipboard.writeText(await r.text());
  const blob = await r.blob();
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob.type === 'image/png' ? blob : new Blob([blob], { type: 'image/png' }) })]);
}

/** The first picture on the clipboard, or null. */
async function clipboardPicture(): Promise<Blob | null> {
  for (const item of await navigator.clipboard.read()) {
    const type = item.types.find(x => x.startsWith('image/'));
    if (type) return item.getType(type);
  }
  return null;
}

/** The packs, polled while on is true (the Scenes tab is open: its Maps to paint sub-tab shows how many wait). */
export function usePaintPacks(on: boolean) {
  const [packs, setPacks] = useState<Pack[]>([]);
  const load = useCallback(() => void fetch('/api/mappacks').then(r => (r.ok ? r.json() : [])).then(setPacks).catch(() => {}), []);
  useEffect(() => {
    if (!on) return;
    load();
    const h = setInterval(load, 4000); // the AI makes packs any time; a cheap list
    return () => clearInterval(h);
  }, [on, load]);
  return { packs, load, waiting: packs.filter(p => p.status === 'paint').length };
}

export function PaintPacks({ packs, load, sceneName, openScene }: { packs: Pack[]; load: () => void; sceneName: (id: string) => string | undefined; openScene: (id: string) => void }) {
  const [note, setNote] = useState<Note | null>(null);
  const [busy, setBusy] = useState('');

  const say = (id: string, text: string, bad?: boolean) => setNote({ id, text, bad });
  const doCopy = (p: Pack, f: 'blockout.png' | 'style.png' | 'prompt.txt', done: string) =>
    copy(p.id, f).then(() => say(p.id, done), () => say(p.id, t('pack.copyFail'), true));
  const paint = async (p: Pack, pic: Blob | null) => {
    if (!pic) return say(p.id, t('pack.noPicture'), true);
    setBusy(p.id);
    say(p.id, t('pack.building'));
    try {
      const r = await fetch(`/api/mappacks/paint?id=${encodeURIComponent(p.id)}`, { method: 'POST', body: pic, headers: { 'content-type': pic.type || 'image/png' } });
      const j = await r.json();
      if (!r.ok) return say(p.id, j.error || String(r.status), true);
      say(p.id, j.missing?.length ? t('pack.builtMissing', { n: j.objects, missing: j.missing.join(', ') }) : t('pack.built', { n: j.objects }));
      load();
    } catch {
      say(p.id, t('pack.copyFail'), true);
    } finally {
      setBusy('');
    }
  };
  const remove = (p: Pack) => void fetch(`/api/mappacks/delete?id=${encodeURIComponent(p.id)}`, { method: 'POST' }).then(load);

  return (
    <div className="col paint-packs">
      <div className="dim">{t(packs.length ? 'pack.title' : 'pack.none')}</div>
      {packs.map(p => (
        <div key={p.id} className="col chip" style={{ gap: 6, alignItems: 'stretch' }} data-pack={p.id}>
          <div className="row" style={{ gap: 8, alignItems: 'center' }}>
            <img src={fileUrl(p.id, 'blockout.png')} alt="" style={{ width: 72, height: 48, objectFit: 'contain', imageRendering: 'pixelated', flex: 'none' }} />
            <span className="col grow" style={{ minWidth: 0 }}>
              <span>{p.name}</span>
              <span className="dim" style={{ fontSize: '0.85em' }}>{p.status === 'done' ? t('pack.done', { scene: (p.scene && sceneName(p.scene)) || p.name }) : t('pack.size', { cols: p.cols, rows: p.rows })}</span>
            </span>
          </div>
          {p.status === 'paint' ? (
            <>
              <div className="dim" style={{ fontSize: '0.85em' }}>{t(p.style ? 'pack.how' : 'pack.howNoStyle')}</div>
              <div className="row" style={{ gap: 4, flexWrap: 'wrap' }}>
                <button className="btn" onClick={() => doCopy(p, 'blockout.png', t('pack.copiedBlockout'))}>{t('pack.copyBlockout')}</button>
                {p.style && <button className="btn" onClick={() => doCopy(p, 'style.png', t('pack.copiedStyle'))}>{t('pack.copyStyle')}</button>}
                <button className="btn" onClick={() => doCopy(p, 'prompt.txt', t('pack.copiedPrompt'))}>{t('pack.copyPrompt')}</button>
              </div>
              <div className="row" style={{ gap: 4, flexWrap: 'wrap' }}>
                <button className="btn" disabled={busy === p.id} onClick={() => clipboardPicture().then(pic => paint(p, pic), () => say(p.id, t('pack.noPicture'), true))}>{t('pack.paste')}</button>
                <label className="btn">
                  {t('pack.pick')}
                  <input type="file" accept="image/png,image/jpeg,image/webp" hidden disabled={busy === p.id} onChange={e => void paint(p, e.target.files?.[0] || null)} />
                </label>
                <button className="btn" onClick={() => remove(p)}>{t('pack.delete')}</button>
              </div>
            </>
          ) : (
            <div className="row" style={{ gap: 4 }}>
              {p.scene && sceneName(p.scene) && <button className="btn" onClick={() => openScene(p.scene!)}>{t('pack.open')}</button>}
              <button className="btn" onClick={() => remove(p)}>{t('pack.delete')}</button>
            </div>
          )}
          {note?.id === p.id && <div className="dim" role="status" style={{ fontSize: '0.85em', ...(note.bad ? { color: 'var(--warn)' } : {}) }}>{note.text}</div>}
        </div>
      ))}
    </div>
  );
}
