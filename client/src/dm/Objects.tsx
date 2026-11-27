// The DM's Objects tab: the object catalog (assets/objects/catalog.json, shared/objects.ts). Drag an object onto
// the map to place it there (one square; Alt/Shift = hidden), the same way as an NPC from the library.
import { useEffect, useState } from 'react';
import type { CatalogObject } from '../../../shared/objects.ts';
import { hasKey, t } from '../../../shared/i18n/index.ts';
import { NPC_DRAG } from '../map/api.ts';

/** Dragged objects travel as NPC drops with this prefix (DmView's onDropNpc places them from the catalog). */
export const OBJ_PREFIX = 'obj:';

let cache: CatalogObject[] | null = null;
let loading: Promise<CatalogObject[]> | null = null;

/** The catalog, loaded once per page. */
export function loadObjectCatalog(): Promise<CatalogObject[]> {
  if (cache) return Promise.resolve(cache);
  loading ??= fetch('/assets/objects/catalog.json')
    .then(r => (r.ok ? r.json() : { objects: [] }))
    .then((j: { objects?: CatalogObject[] }) => (cache = j.objects || []))
    .catch(() => (cache = []));
  return loading;
}

export function useObjectCatalog(): CatalogObject[] {
  const [list, setList] = useState<CatalogObject[]>(cache || []);
  useEffect(() => void loadObjectCatalog().then(setList), []);
  return list;
}

/** What an object does on the map, in the DM's words. */
function rules(o: CatalogObject) {
  const r = [o.block === 'full' ? t('obj.blockFull') : o.block === 'low' ? t('obj.blockLow') : '', o.movable ? t('obj.movable') : '', o.hp ? t('obj.hp', { hp: o.hp }) : '', o.door ? t('obj.door') : '', o.container ? t('obj.container') : '', o.use ? o.use : ''];
  return r.filter(Boolean).join(' · ');
}

/** A set's or an object's name in the DM's language (the marker sets and markers have texts; others show as named). */
const setName = (set: string) => (hasKey(`objset.${set}`) ? t(`objset.${set}`) : set);
const objName = (o: CatalogObject) => (hasKey(`objname.${o.id}`) ? t(`objname.${o.id}`) : o.name);

export function ObjectsTab() {
  const list = useObjectCatalog();
  // the map furniture sets first, the markers (loot, weapons, hazards...) after them
  const sets = [...new Set(list.map(o => o.set || ''))].sort((a, b) => Number(a.startsWith('marker-')) - Number(b.startsWith('marker-')));
  if (!list.length) return <div className="dim">{t('obj.none')}</div>;
  return (
    <div className="col dm-library">
      <div className="dim">{t('obj.hint')}</div>
      {sets.map(set => (
        <div key={set} className="col">
          {set && <div className="dim" style={{ marginTop: 6 }}>{t('obj.set', { set: setName(set) })}</div>}
          {list.filter(o => (o.set || '') === set).map(o => (
            <div
              key={o.id}
              className="row chip"
              draggable
              title={t('obj.dragTip')}
              onDragStart={e => {
                e.dataTransfer.setData(NPC_DRAG, OBJ_PREFIX + o.id);
                e.dataTransfer.effectAllowed = 'copy';
              }}
              style={{ textAlign: 'left', gap: 8, alignItems: 'center', cursor: 'grab' }}
            >
              <img src={`/assets/objects/${o.file}`} alt="" style={{ width: 32, height: 32, flex: 'none', objectFit: 'contain', imageRendering: 'pixelated' }} />
              <span className="col grow" style={{ minWidth: 0 }}>
                <span>{objName(o)}</span>
                <span className="dim" style={{ fontSize: '0.85em' }}>{rules(o)}</span>
              </span>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
