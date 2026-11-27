// Map markers (shared/markers.ts, assets/objects marker-* sets): loot piles show a picture (Token.pic) picked by
// their name, thrown weapons the weapon's picture, dead monsters' loot their remains; the catalog holds them all.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import type { GameState, NpcTemplate } from '../shared/types.ts';
import type { CatalogObject } from '../shared/objects.ts';
import { createTable } from '../server/table.ts';
import { viewFor } from '../server/view.ts';
import { ENGINE_MARKERS, markerUrl, pileMarker, remainsMarker, weaponMarker } from '../shared/markers.ts';
import { cleanTemplate } from '../shared/statblock.ts';
import { en } from '../shared/i18n/en.ts';
import { de } from '../shared/i18n/de.ts';
import { makeState, sheet } from './fixture.ts';

const DM = { role: 'dm' } as const;
const P1 = { role: 'player', id: 'p1' } as const;
const dir = path.join(import.meta.dirname, '..', 'assets', 'objects');
const catalog: CatalogObject[] = JSON.parse(fs.readFileSync(path.join(dir, 'catalog.json'), 'utf8')).objects;
const markers = catalog.filter(o => o.set?.startsWith('marker-'));

/** Width and height from a PNG's header. */
function pngSize(file: string) {
  const b = fs.readFileSync(file);
  return [b.readUInt32BE(16), b.readUInt32BE(20)];
}

function setup(mut?: (s: GameState) => void) {
  const s = makeState();
  Object.assign(s.scenes.s1.grid, { cols: 20, rows: 10 });
  s.characters.wen.player = 'p1';
  s.players.p1.charId = 'wen';
  mut?.(s);
  const q: number[] = [];
  const table = createTable(s, { rng: sides => (q.length ? q.shift()! : Math.ceil(sides / 2)) });
  const piles = () => Object.values(table.state.scenes.s1.tokens).filter(t => t.loot);
  return { table, q, piles };
}

test('markers: 64 in the catalog, 64 px a square, each picture there, every name in English and German', () => {
  assert.equal(markers.length, 64);
  for (const o of markers) {
    assert.equal(o.px, 64, o.id);
    assert.ok(fs.existsSync(path.join(dir, o.file)), o.file);
    assert.deepEqual(pngSize(path.join(dir, o.file)), [64, 64], o.file);
    assert.equal(o.block === undefined || o.block === 'low', true, o.id);
    assert.ok(en[`objname.${o.id}`] && de[`objname.${o.id}`], `names for ${o.id}`);
    assert.ok(en[`objset.${o.set}`] && de[`objset.${o.set}`], `set name ${o.set}`);
  }
  // the kinds never shadow a furniture object's kind in a blockout (a street lantern stays a street lantern)
  const kinds = new Set(catalog.filter(o => !o.set?.startsWith('marker-')).map(o => o.kind));
  assert.ok(markers.every(o => !kinds.has(o.kind)));
  for (const id of ENGINE_MARKERS) assert.ok(markers.some(o => markerUrl(o.id) === markerUrl(id) && o.file === `${id}.png`), `engine marker ${id} in the catalog`);
});

test('markers: a weapon by its name, a pile by its name, remains by creature type', () => {
  assert.equal(weaponMarker('Javelin'), '/assets/objects/javelin.png');
  assert.equal(weaponMarker('Dagger +1'), markerUrl('dagger'));
  assert.equal(weaponMarker('Light Hammer'), markerUrl('light-hammer'));
  assert.equal(weaponMarker('Handaxe'), markerUrl('handaxe'));
  assert.equal(weaponMarker('Dart'), markerUrl('darts'));
  assert.equal(weaponMarker('Net'), markerUrl('net'));
  assert.equal(weaponMarker('Trident'), markerUrl('trident'));
  assert.equal(weaponMarker('Spear'), markerUrl('spear'));
  assert.equal(weaponMarker('Frying pan'), markerUrl('weapon-pile'));
  assert.equal(pileMarker('Chest'), markerUrl('chest-closed'));
  assert.equal(pileMarker('Old chest'), markerUrl('chest-closed'));
  assert.equal(pileMarker('Bag'), markerUrl('loot-sack'));
  assert.equal(pileMarker('Gold coins'), markerUrl('coins-small'));
  assert.equal(remainsMarker('humanoid (goblinoid)'), markerUrl('bones-gear'));
  assert.equal(remainsMarker('beast'), markerUrl('remains'));
  assert.equal(remainsMarker(undefined), markerUrl('remains'));
});

test('markers: the DM\'s loot piles get a picture by name, players see it; a container object keeps its own', () => {
  const { table, piles } = setup();
  assert.ok(table.act(DM, { type: 'lootPile', x: 5, y: 5, items: ['Rope'] }).ok);
  assert.ok(table.act(DM, { type: 'lootPile', x: 6, y: 5, name: 'Bag', gold: 3 }).ok);
  assert.ok(table.act(DM, { type: 'lootPile', x: 7, y: 5, name: 'Odd', gold: 3, pic: 'https://evil.example/x.png' }).ok);
  const by = (x: number) => piles().find(p => p.x === x)!;
  assert.equal(by(5).name, 'Chest');
  assert.equal(by(5).pic, markerUrl('chest-closed'));
  assert.equal(by(6).pic, markerUrl('loot-sack'));
  assert.equal(by(7).pic, markerUrl('loot-sack'), 'an outside link is never stored');
  assert.equal(JSON.stringify(by(5)).length < 200, true, 'only the path is stored');
  const seen = Object.values(viewFor(table.state, P1).scenes.s1.tokens).find(t => t.x === 5 && t.loot);
  assert.equal(seen?.pic, markerUrl('chest-closed'), 'players get the picture');
  // a crate (container object) on a square takes the loot and keeps its own picture
  const crate = catalog.find(o => o.id === 'crate')!;
  assert.ok(table.act(DM, { type: 'placeToken', name: 'crate', x: 9, y: 5, prop: { url: `/assets/objects/${crate.file}`, px: 64, container: true } }).ok);
  assert.ok(table.act(DM, { type: 'lootPile', x: 9, y: 5, items: ['Rope'] }).ok);
  assert.equal(by(9).pic, undefined);
  assert.equal(by(9).prop?.url, `/assets/objects/${crate.file}`);
  // a bag dropped from a pack
  table.state.characters.wen.sheet.inventory = ['Rope'];
  assert.ok(table.act(P1, { type: 'dropItem', char: 'wen', item: 'Rope' }).ok);
  assert.equal(piles().find(p => p.name === 'Bag' && p.x !== 6)?.pic, markerUrl('loot-sack'));
});

test('markers: a thrown weapon lands showing its picture; a second kind on the square makes a weapon pile', () => {
  const { table, q, piles } = setup(s => {
    Object.assign(s.characters.wen.sheet, { gearRules: true, hp: { cur: 20, max: 20, temp: 0 }, attacks: [{ name: 'Dagger', bonus: 5, damage: '1d4+3 piercing' }, { name: 'Handaxe', bonus: 5, damage: '1d6+3 slashing' }], inventory: ['Dagger (2)', 'Handaxe'], equip: { main: 'Dagger' } });
    s.library.kob.sheet.hp = { cur: 60, max: 60, temp: 0 };
  });
  const k = table.act(DM, { type: 'placeToken', libraryId: 'kob', x: 4, y: 1 }).data as { token: string };
  q.push(18, 2);
  assert.ok(table.act(P1, { type: 'use', char: 'wen', action: 'act:throw', item: 'w:0', targets: [k.token] }).ok);
  assert.equal(piles().length, 1);
  assert.equal(piles()[0].name, 'Dagger');
  assert.equal(piles()[0].pic, markerUrl('dagger'));
  q.push(18, 2);
  assert.ok(table.act(P1, { type: 'use', char: 'wen', action: 'act:throw', item: 'w:0', targets: [k.token] }).ok);
  assert.equal(piles()[0].pic, markerUrl('dagger'), 'two daggers: still a dagger');
  q.push(18, 2);
  assert.ok(table.act(P1, { type: 'use', char: 'wen', action: 'act:throw', item: 'Handaxe', targets: [k.token] }).ok);
  assert.equal(piles().length, 1);
  assert.deepEqual(piles()[0].loot!.items.sort(), ['Dagger (2)', 'Handaxe']);
  assert.equal(piles()[0].pic, markerUrl('weapon-pile'));
});

test('markers: dead monsters\' loot shows their remains: bones and gear for people, a beast\'s remains otherwise', () => {
  const tpl = (name: string, type: string): NpcTemplate => {
    const t = cleanTemplate({ side: 'enemy', cr: '1', type, sheet: { ...sheet(name, { hp: { cur: 30, max: 30, temp: 0 } }), inventory: ['Shortsword'] } });
    assert.ok(typeof t !== 'string');
    return t;
  };
  const { table, piles } = setup(s => {
    s.library.bandit = { ...tpl('Bandit', 'humanoid (human)'), id: 'bandit' };
    s.library.wolf = { ...tpl('Wolf', 'beast'), id: 'wolf' };
  });
  const b = table.act(DM, { type: 'placeToken', libraryId: 'bandit', x: 6, y: 1 }).data as { char: string };
  const w = table.act(DM, { type: 'placeToken', libraryId: 'wolf', x: 8, y: 4 }).data as { char: string };
  table.act(DM, { type: 'startCombat' });
  for (const x of [b, w]) table.act(DM, { type: 'setHp', char: x.char, hp: 0 });
  table.act(DM, { type: 'endCombat' });
  assert.equal(piles().find(p => p.name === 'Bandit')?.pic, markerUrl('bones-gear'));
  assert.equal(piles().find(p => p.name === 'Wolf')?.pic, markerUrl('remains'));
});
