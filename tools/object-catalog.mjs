// The object catalog (assets/objects/catalog.json + one picture per object): map objects (Token.prop) shared by
// every campaign. Each entry: id, name, kind (what a blockout layout calls it: crate, door-ew...), set (a look:
// keep, town...), file, px (picture pixels per 5 ft square) and its rules: block ('full' blocks movement and sight,
// 'low' blocks movement and gives half cover, none: walk past it), movable (players can push or pull it), hp
// (it can be broken: weapon attacks always hit), door (shown only while the door on its square is closed).
//
//   node tools/object-catalog.mjs add <picture.png> --id <id> --kind <kind> [--set <set>] [--name <name>]
//        [--block full|low] [--movable] [--hp N] [--door] [--container] [--seat] [--use "<what using it does>"] [--px 64]
//     copies the picture to assets/objects/<id>.png and adds (or replaces) the entry
//   node tools/object-catalog.mjs side <id> <picture.png>
//     adds the picture of the object turned 90 degrees (blockout E/T/K; shown while the token faces left or right)
//   node tools/object-catalog.mjs list
//   node tools/object-catalog.mjs scene <blockout.json> --name <name> --map </c/maps/map.png> [--over </c/maps/over.png>]
//        [--set town,keep]
//     the same, preceded by the scene: the painted empty map, its overlay, the blockout's walls (collision: walls,
//     houses) and doors (Scene.doors), made the active scene
//   node tools/object-catalog.mjs place <blockout.json> [--set town,keep]
//     prints the DM's placeToken lines for every object of a blockout (tools/blockout.mjs), each kind taken from the
//     catalog, the first listed set that has it first; pipe them into tools/bot.ts --dm
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'objects');
const file = path.join(dir, 'catalog.json');
const argv = process.argv.slice(2);
const [cmd, ...rest] = argv;
const flag = k => rest.includes(`--${k}`);
const val = k => (flag(k) ? rest[rest.indexOf(`--${k}`) + 1] : undefined);
const pos = rest.filter((a, i) => !a.startsWith('--') && !(rest[i - 1]?.startsWith('--') && !['--movable', '--door', '--container', '--seat'].includes(rest[i - 1])));
const load = () => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { objects: [] });
/** Copies a picture into the catalog under `<base>.<content hash>.png`, so a changed picture gets a new name and no
 *  browser keeps showing the old one from its cache; the replaced file goes. Returns the new file name. */
function store(pic, base, old) {
  const buf = fs.readFileSync(pic), name = `${base}.${crypto.createHash('sha1').update(buf).digest('hex').slice(0, 8)}.png`;
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, name), buf);
  if (old && old !== name && fs.existsSync(path.join(dir, old))) fs.rmSync(path.join(dir, old));
  return name;
}

if (cmd === 'add') {
  const [pic] = pos, id = val('id'), kind = val('kind');
  if (!pic || !id || !kind || !/^[a-z0-9-]+$/.test(id)) throw new Error('add <picture.png> --id <id: a-z 0-9 -> --kind <kind> ...');
  const cat = load();
  const e = {
    id,
    name: val('name') || id.replace(/-/g, ' '),
    kind,
    ...(val('set') ? { set: val('set') } : {}),
    file: store(pic, id, cat.objects.find(o => o.id === id)?.file),
    px: Number(val('px') || 64),
    ...(val('block') === 'full' || val('block') === 'low' ? { block: val('block') } : {}),
    ...(flag('movable') ? { movable: true } : {}),
    ...(val('hp') ? { hp: Number(val('hp')) } : {}),
    ...(flag('door') ? { door: true } : {}),
    ...(flag('container') ? { container: true } : {}),
    ...(flag('seat') ? { seat: true } : {}),
    ...(val('use') ? { use: val('use') } : {}),
  };
  cat.objects = [...cat.objects.filter(o => o.id !== id), e].sort((a, b) => a.id.localeCompare(b.id));
  fs.writeFileSync(file, JSON.stringify(cat, null, 2) + '\n');
  console.log(`catalog: ${id} (${cat.objects.length} objects)`);
} else if (cmd === 'side') {
  // the picture of an object turned 90 degrees (shown while its token faces left or right)
  const [id, pic] = pos, cat = load(), e = cat.objects.find(o => o.id === id);
  if (!e || !pic) throw new Error('side <id> <picture.png>: the id must be in the catalog');
  e.side = store(pic, `${id}-side`, e.side);
  fs.writeFileSync(file, JSON.stringify(cat, null, 2) + '\n');
  console.log(`catalog: ${id} has a side picture`);
} else if (cmd === 'list') {
  for (const o of load().objects) console.log(`${o.id.padEnd(16)} ${o.kind.padEnd(10)} ${(o.set || '').padEnd(6)} ${(o.block || '-').padEnd(5)} ${o.movable ? 'movable' : '       '} ${o.hp ? `hp ${o.hp}` : ''}${o.door ? ' door' : ''}`);
} else if (cmd === 'place' || cmd === 'scene') {
  const [blockFile] = pos, sets = (val('set') || '').split(',').filter(Boolean);
  const { objects, walls, low, doors, px, cols, rows } = JSON.parse(fs.readFileSync(blockFile, 'utf8'));
  if (cmd === 'scene') {
    // the scene itself: the painted empty map, its wall overlay, the blockout's walls (collision) and doors
    const name = val('name'), map = val('map'), over = val('over');
    if (!name || !map) throw new Error('scene <blockout.json> --name <name> --map </c/maps/...> [--over </c/maps/...>] [--set town,keep]');
    const m = { url: map, w: cols * px, h: rows * px, ...(over ? { over } : {}) };
    console.log(`sceneAdd name=${JSON.stringify(name)} map=${JSON.stringify(m)} grid=${JSON.stringify({ size: px, cols, rows })} walls=${JSON.stringify(walls)}${low?.length ? ` low=${JSON.stringify(low)}` : ''} activate=true`);
    if (doors?.length) console.log(`doors add=${JSON.stringify(doors.map(k => [k]))}`);
  }
  const cat = load().objects, wallSet = new Set(walls);
  const pick = kind => [...cat].filter(o => o.kind === kind).sort((a, b) => rank(a) - rank(b))[0];
  const rank = o => (sets.includes(o.set) ? sets.indexOf(o.set) : sets.length);
  for (const o of objects) {
    const kind = o.kind !== 'door' ? o.kind : wallSet.has(`${o.x - 1},${o.y}`) || wallSet.has(`${o.x + 1},${o.y}`) ? 'door-ew' : 'door-ns';
    const e = pick(kind);
    if (!e) { console.error(`no catalog object for ${kind} (${o.x},${o.y})`); continue; }
    const prop = { url: `/assets/objects/${e.file}`, px: e.px, obj: e.id, ...(e.block ? { block: e.block } : {}), ...(e.movable ? { movable: true } : {}), ...(e.hp ? { hp: { max: e.hp } } : {}), ...(e.door ? { door: true } : {}), ...(e.side ? { side: `/assets/objects/${e.side}` } : {}), ...(e.container ? { container: true } : {}), ...(e.use ? { use: e.use } : {}), ...(e.seat ? { seat: true } : {}) };
    console.log(`placeToken name=${JSON.stringify(e.name)} x=${o.x} y=${o.y}${o.facing ? ` facing=${o.facing}` : ''} prop=${JSON.stringify(prop)}`);
  }
} else {
  console.log('usage: node tools/object-catalog.mjs add|list|place ... (see the top of this file)');
  process.exit(1);
}
