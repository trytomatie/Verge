// A map blockout from the command line: the drawing lives in server/blockout.ts (the layout characters are listed
// there), which the map paint packs use too (server/mappack.ts, docs/map-workflow.md).
//
//   node tools/blockout.mjs <layout.txt> <out prefix> [--px 64] [--wall 0.6] [--empty] [--outside ,]
//     writes <out>.png (the blockout), <out>-mask.png (walls, top and face, as seen: white) and <out>.json
//     ({ px, cols, rows, walls: ["x,y"] (walls, houses: Scene.walls), low, doors: ["x,y"] (Scene.doors),
//     objects: [{ kind, x, y, box: [x, y, w, h] px }] }).
//     --empty leaves out doors and furniture (open doorways, bare rooms): those become map objects (Token.prop)
//     placed on the painted map, their pictures painted from a template (sprite-sheet.mjs).
import fs from 'node:fs';
import { blockout } from '../server/blockout.ts';

const argv = process.argv.slice(2);
const [layoutFile, out] = argv.filter((a, i) => !a.startsWith('--') && !argv[i - 1]?.startsWith('--'));
const val = k => (argv.includes(`--${k}`) ? argv[argv.indexOf(`--${k}`) + 1] : undefined);
const { png, mask, data } = await blockout(fs.readFileSync(layoutFile, 'utf8'), {
  px: val('px') ? Number(val('px')) : undefined,
  wall: val('wall') ? Number(val('wall')) : undefined,
  empty: argv.includes('--empty'),
  outside: val('outside'),
});
fs.writeFileSync(`${out}.png`, png);
fs.writeFileSync(`${out}-mask.png`, mask);
fs.writeFileSync(`${out}.json`, JSON.stringify(data));
console.log(`blockout ${data.cols}x${data.rows} squares, ${data.cols * data.px}x${data.rows * data.px} px -> ${out}.png, ${out}-mask.png, ${out}.json`);
